import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CUSTOMER_PROBLEM_AI_RATE_LIMIT } from "../../convex/customers/problemAi";
import * as problems from "../../convex/customers/problems";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { NAVIGATION_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import { numberKey } from "../../convex/model/stock/packJobs";
import { FLOOR_STAFF, customerWorld } from "../fixtures/customer-world";
import { jobScan } from "../fixtures/dashboard-world";
import { call, expectAllowed, expectDenied } from "../fixtures/domain-results";

const transport = vi.fn<typeof fetch>();
/** What the model says, whether it is true or not, after something else. */
const says = (value: object, meanwhile = async () => {}) =>
  transport.mockImplementationOnce(async () => {
    await meanwhile();
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                found: true,
                kind: null,
                quantity: null,
                words: null,
                customer: null,
                jobs: [],
                unsure: [],
                ...value,
              }),
            },
          },
        ],
      }),
    );
  });

beforeEach(() => {
  vi.stubGlobal("fetch", transport);
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  transport.mockReset();
});

const modules = {
  "../convex/customers/problemAi.ts": () =>
    import("../../convex/customers/problemAi"),
  "../convex/lib/tenantFunctions.ts": () =>
    import("../../convex/lib/tenantFunctions"),
};

async function setup(options?: Parameters<typeof customerWorld>[0]) {
  const base = await customerWorld(options, modules);
  const { world, seed, customerId } = base;
  const propose = async (args: {
    customerId?: string;
    text?: string;
    photo?: { url: string; contentType: string };
  }) =>
    world.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
      .action(api.customers.problemAi.propose, args);
  /** What the form gets for words that hold everything the model may say. */
  const read = async (text: string, args: { customerId?: string } = {}) => {
    const answer = expectAllowed(await propose({ text, ...args }));
    expect(answer).toMatchObject({ ok: true });
    return answer.value as Record<string, unknown>;
  };
  const beta = await seed((_ctx, { customer }) => customer("B", "Beta Foods"));
  /** A job on pallets in the warehouse the member sees. */
  const job = (number: string, whose: Id<"customers">, fields: object = {}) =>
    seed((ctx, { stamps }) =>
      ctx.db.insert("stockPackJobs", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        number,
        numberKey: numberKey(number),
        customerId: whose,
        ordered: 100,
        perPallet: 10,
        status: "OPEN",
        source: "MANUAL",
        lastNo: 0,
        here: 0,
        left: 0,
        palletsHere: 0,
        palletsLeft: 0,
        ...stamps,
        ...fields,
      } as never),
    );
  return { ...base, customerId, beta, propose, read, job };
}

it("fills in what it found here, saves nothing and counts the call", async () => {
  const { world, customerId, read, job, product } = await setup();
  const box = await product("P-1");
  await job("W26-0412", customerId, { productId: box });
  says({
    kind: "MISSING",
    quantity: 20,
    customer: "acme parts",
    jobs: ["w26-0412"],
  });
  expect(await read("Acme Parts: 20 pieces missing, job w26-0412")).toEqual({
    kind: { value: "MISSING", sure: true },
    quantity: { value: 20, sure: true },
    customer: { customerId, name: "Acme Parts", sure: true },
    jobs: { value: ["W26-0412"], sure: true },
    products: {
      value: [{ productId: box, name: "Product P-1" }],
      sure: true,
    },
  });
  const stored = await world.t.run(async (ctx) => ({
    problems: await ctx.db.query("customerComplaints").collect(),
    usage: await ctx.db.query("aiUsageOperations").collect(),
  }));
  expect(stored.problems).toEqual([]);
  expect(stored.usage).toMatchObject([
    { feature: "CUSTOMER_PROBLEM", status: "SUCCEEDED" },
  ]);
});

it("gives back no customer, job or product that is not here", async () => {
  const { world, read, job, customerId, seed } = await setup();
  // The same number, in the other organization and in a warehouse not seen.
  await job("W26-1", customerId, { orgId: world.orgB });
  await job("W26-1", customerId, { warehouseId: world.warehouses.bravoA });
  const gone = await seed((_ctx, { customer }) =>
    customer("G", "Gamma Gone", { status: "ARCHIVED" }),
  );
  const text = "Nobody Ltd or Gamma Gone, job W26-1, 5 pieces";
  for (const customer of ["Nobody Ltd", "Gamma Gone"]) {
    says({ kind: "MISSING", quantity: 5, customer, jobs: ["W26-1"] });
    expect(await read(text)).toEqual({
      kind: { value: "MISSING", sure: true },
      quantity: { value: 5, sure: true },
    });
  }
  // A job here whose customer is archived: the job, and nobody to save it for.
  await job("W26-3", gone);
  says({ kind: "MISSING", jobs: ["W26-3"] });
  expect(await read("Job W26-3")).toEqual({
    kind: { value: "MISSING", sure: true },
    jobs: { value: ["W26-3"], sure: false },
  });
  // Made up altogether: none of it is in the words.
  says({
    kind: "OTHER",
    quantity: 99,
    customer: "Acme Parts",
    jobs: ["W26-2"],
  });
  expect(await read("The boxes came late")).toEqual({
    kind: { value: "OTHER", sure: true },
  });
});

it("marks a name that is only like one, and a customer known by the job", async () => {
  const { customerId, beta, read, job, seed } = await setup();
  await job("W26-7", beta);
  says({ customer: "Acme" });
  expect(await read("From Acme")).toEqual({
    customer: { customerId, name: "Acme Parts", sure: false },
  });
  says({ jobs: ["W26-7"] });
  expect(await read("Job W26-7")).toEqual({
    customer: { customerId: beta, name: "Beta Foods", sure: false },
    jobs: { value: ["W26-7"], sure: true },
  });
  // The name and the job say the same.
  says({ customer: "Beta", jobs: ["W26-7"] });
  expect(await read("Beta, job W26-7")).toMatchObject({
    customer: { customerId: beta, sure: true },
  });
  // Two could be meant, so neither is.
  await seed((_ctx, { customer }) => customer("A2", "Acme Partners"));
  says({ kind: "MISSING", customer: "Acme" });
  expect(await read("From Acme")).toEqual({
    kind: { value: "MISSING", sure: true },
  });
});

it("leaves out the jobs and products of another customer", async () => {
  const { world, customerId, beta, read, job, product, seed } = await setup();
  const theirs = await product("P-2", { customerId: beta });
  await job("W26-7", beta, { productId: theirs });
  await seed((ctx) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId: world.orgA,
      ...jobScan(world, "W26-8", 1, { customerId, numberKey: "W26-8" }),
    } as never),
  );
  says({
    kind: "BAD_QUALITY",
    customer: "Beta Foods",
    jobs: ["W26-7", "W26-8"],
  });
  // The customer is known already, so the name in the words does not matter.
  expect(await read("Beta Foods W26-7 W26-8", { customerId })).toEqual({
    kind: { value: "BAD_QUALITY", sure: true },
    jobs: { value: ["W26-8"], sure: true },
  });
});

it("asks no AI about a customer who is not here, and names nobody else's jobs", async () => {
  const { world, beta, propose, read, job, seed } = await setup();
  await job("W26-7", beta);
  const [gone, foreign] = await seed(async (ctx, { customer }) => {
    const other = await customer("F", "Foreign");
    await ctx.db.patch(other, { orgId: world.orgB });
    return [
      await customer("G", "Gamma Gone", { status: "ARCHIVED" }),
      other,
    ] as const;
  });
  for (const customerId of [gone, foreign, "nobody"])
    expect(
      expectAllowed(
        await propose({ text: "Job W26-7 is missing", customerId }),
      ),
    ).toMatchObject({ ok: false, error: { code: "PROMPT_INVALID" } });
  expect(transport).not.toHaveBeenCalled();

  // Archived while the AI was reading.
  const soon = await seed((_ctx, { customer }) => customer("S", "Soon Gone"));
  says({ kind: "MISSING", jobs: ["W26-7"] }, () =>
    world.t.run((ctx) => ctx.db.patch(soon, { status: "ARCHIVED" })),
  );
  expect(await read("Job W26-7 is missing", { customerId: soon })).toEqual({
    kind: { value: "MISSING", sure: true },
  });
});

it("reads the picture that was just added, and no other address", async () => {
  const { world, propose } = await setup();
  const photo = expectAllowed(
    await call(world, problems.startPhoto, {
      contentType: "image/png",
      size: 10,
    }),
  );
  const [link] = expectAllowed(
    await call(world, problems.signPhotos, { fileIds: [photo.documentId] }),
  ) as unknown as { url: string }[];
  for (const refused of [
    { url: "https://evil.example/a.png", contentType: "image/png" },
    { url: link!.url, contentType: "application/pdf" },
  ])
    expect(expectAllowed(await propose({ photo: refused }))).toMatchObject({
      error: { code: "PROMPT_INVALID" },
    });
  expect(expectAllowed(await propose({}))).toMatchObject({
    error: { code: "PROMPT_INVALID" },
  });
  expect(transport).not.toHaveBeenCalled();

  says({ kind: "MISSING", words: "ของขาด 20 ชิ้น", unsure: ["words"] });
  expect(
    expectAllowed(
      await propose({ photo: { url: link!.url, contentType: "image/png" } }),
    ),
  ).toEqual({
    ok: true,
    value: {
      kind: { value: "MISSING", sure: true },
      words: { value: "ของขาด 20 ชิ้น", sure: false },
    },
  });
  expect(transport.mock.calls[0]![1]!.body).toContain(
    JSON.stringify(link!.url),
  );
});

it("needs the right to change customers, and stops after its limit", async () => {
  const floor = await setup(FLOOR_STAFF);
  expectDenied(await floor.propose({ text: "20 missing" }));
  // Sees customers but no warehouse, so a job is not confirmed to be there,
  // not even for somebody who packs in it.
  const sees = (key: string, ...more: string[]) =>
    setup({
      roleA: key,
      extraRoles: [
        {
          key,
          permissionCodes: [
            CODE.customers.read,
            CODE.customers.update,
            ...more,
          ],
        },
      ],
    });
  const packer = await sees(
    "PACKING_EDITOR",
    NAVIGATION_PERMISSION.finishedGoodsOperations,
  );
  const office = await sees("CUSTOMER_EDITOR");
  for (const { job, beta, read } of [packer, office]) {
    await job("W26-7", beta);
    says({ kind: "MISSING", jobs: ["W26-7"] });
    expect(await read("W26-7 missing")).toEqual({
      kind: { value: "MISSING", sure: true },
    });
  }
  transport.mockClear();
  says({ kind: "MISSING" });
  await office.propose({ text: "20 missing" });
  for (let i = 2; i < CUSTOMER_PROBLEM_AI_RATE_LIMIT.limit; i += 1) {
    says({ kind: "MISSING" });
    await office.propose({ text: "20 missing" });
  }
  expect(
    expectAllowed(await office.propose({ text: "20 missing" })),
  ).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
  expect(transport).toHaveBeenCalledTimes(
    CUSTOMER_PROBLEM_AI_RATE_LIMIT.limit - 1,
  );
});
