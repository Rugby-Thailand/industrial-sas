import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import * as documents from "../../convex/customers/documents";
import { CUSTOMER_SETUP_AI_RATE_LIMIT } from "../../convex/customers/setupAi";
import { call, expectAllowed, expectDenied } from "../fixtures/domain-results";
import { FLOOR_STAFF, customerWorld } from "../fixtures/customer-world";

const transport = vi.fn<typeof fetch>();
const answer = (value: object) =>
  new Response(
    JSON.stringify({
      choices: [
        { message: { content: JSON.stringify({ found: true, ...value }) } },
      ],
    }),
  );
const CONTACT = {
  name: "Somchai",
  role: "RECEIVING",
  position: null,
  phone: "02-111-2222",
  email: null,
};
const TEXT = "Somchai, receiving, 02 111 2222";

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
  "../convex/customers/setupAi.ts": () =>
    import("../../convex/customers/setupAi"),
  "../convex/lib/tenantFunctions.ts": () =>
    import("../../convex/lib/tenantFunctions"),
};

async function setup(options?: Parameters<typeof customerWorld>[0]) {
  const base = await customerWorld(options, modules);
  const propose = (args: {
    target: "REQUIREMENTS" | "SITE" | "CONTACT";
    customerId?: string;
    text?: string;
    file?: { url: string; contentType: string };
  }) =>
    base.world.t
      .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
      .action(api.customers.setupAi.proposeCustomerSetup, {
        customerId: base.customerId,
        ...args,
      });
  return { ...base, propose };
}

it("proposes a contact, saves nothing and counts the call as customer setup", async () => {
  const { world, propose } = await setup();
  transport.mockResolvedValueOnce(answer(CONTACT));
  expect(
    expectAllowed(await propose({ target: "CONTACT", text: TEXT })),
  ).toEqual({
    ok: true,
    value: {
      contact: { name: "Somchai", role: "RECEIVING", phone: "02-111-2222" },
    },
  });
  const stored = await world.t.run(async (ctx) => ({
    contacts: await ctx.db.query("customerContacts").collect(),
    usage: await ctx.db.query("aiUsageOperations").collect(),
  }));
  expect(stored.contacts).toEqual([]);
  expect(stored.usage).toMatchObject([
    { feature: "CUSTOMER_SETUP", status: "SUCCEEDED" },
  ]);
});

it("refuses text it cannot send and answers it cannot trust", async () => {
  const { propose } = await setup();
  expect(expectAllowed(await propose({ target: "SITE", text: " " }))).toEqual({
    ok: false,
    error: { code: "PROMPT_INVALID" },
  });
  expect(expectAllowed(await propose({ target: "SITE" }))).toMatchObject({
    error: { code: "PROMPT_INVALID" },
  });
  expect(transport).not.toHaveBeenCalled();

  transport.mockResolvedValueOnce(answer({ ...CONTACT, phone: "02-999-0000" }));
  expect(
    expectAllowed(await propose({ target: "CONTACT", text: TEXT })),
  ).toEqual({ ok: false, error: { code: "AI_UNREADABLE" } });
  transport.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ found: false }) } }],
      }),
    ),
  );
  expect(
    expectAllowed(await propose({ target: "CONTACT", text: TEXT })),
  ).toEqual({
    ok: false,
    error: { code: "UNSUPPORTED", fallback: "MANUAL_EDIT" },
  });
});

it("sends a provider only to this organization's own uploaded file", async () => {
  const { world, customerId, propose } = await setup();
  const file = { contentType: "application/pdf" };
  for (const url of [
    "https://evil.example/manual.pdf",
    "https://photos-test.account.r2.test/org/other/customer-documents/x?X-Amz-Signature=1",
  ])
    expect(
      expectAllowed(
        await propose({ target: "REQUIREMENTS", file: { ...file, url } }),
      ),
    ).toMatchObject({ error: { code: "PROMPT_INVALID" } });
  expect(transport).not.toHaveBeenCalled();

  const started = expectAllowed(
    await call(world, documents.startCustomerDocument, {
      customerId,
      kind: "PACKAGING_STANDARD",
      title: "Manual",
      size: 10,
      ...file,
    }),
  );
  await call(world, documents.finishCustomerDocument, {
    customerId,
    requestId: "finish",
    documentId: started["documentId"],
  });
  const [link] = expectAllowed(
    await call(world, documents.signCustomerDocuments, {
      customerId,
      documentIds: [started["documentId"]],
    }),
  ) as unknown as { url: string }[];
  transport.mockResolvedValueOnce(
    answer({
      palletType: "WOOD",
      maxStackHeightMm: null,
      mixedLotsAllowed: null,
      partialDeliveryAllowed: null,
      documents: null,
      labelNote: null,
      rules: [],
    }),
  );
  expect(
    expectAllowed(
      await propose({
        target: "REQUIREMENTS",
        file: { ...file, url: link!.url },
      }),
    ),
  ).toEqual({
    ok: true,
    value: { requirements: { palletType: "WOOD", rules: [] } },
  });
});

it("answers only for an active customer, and from one source", async () => {
  const { world, customerId, propose } = await setup();
  const refused = { ok: false, error: { code: "PROMPT_INVALID" } };
  const url = `https://photos-test.account.r2.test/org/${world.orgA}/customer-documents/${crypto.randomUUID()}?X-Amz-Signature=1`;
  const file = { url, contentType: "application/pdf" };
  expect(
    expectAllowed(await propose({ target: "CONTACT", text: TEXT, file })),
  ).toEqual(refused);
  await world.t.run((ctx) => ctx.db.patch(customerId, { status: "ARCHIVED" }));
  expect(
    expectAllowed(await propose({ target: "CONTACT", text: TEXT })),
  ).toEqual(refused);
  const foreign = await world.t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db.get(customerId))!;
    return ctx.db.insert("customers", {
      ...row,
      orgId: world.orgB,
      status: "ACTIVE",
    });
  });
  for (const id of [foreign, "gone"])
    expect(
      expectAllowed(
        await propose({ target: "CONTACT", text: TEXT, customerId: id }),
      ),
    ).toEqual(refused);
  expect(transport).not.toHaveBeenCalled();

  // The file on its own is a source.
  await world.t.run((ctx) => ctx.db.patch(customerId, { status: "ACTIVE" }));
  transport.mockResolvedValueOnce(answer(CONTACT));
  expect(
    expectAllowed(await propose({ target: "CONTACT", file })),
  ).toMatchObject({ ok: true, value: { contact: { name: "Somchai" } } });
});

it("needs the right to edit customers and stops after too many calls", async () => {
  const staff = await setup(FLOOR_STAFF);
  expectDenied(await staff.propose({ target: "CONTACT", text: TEXT }));

  const { propose } = await setup();
  transport.mockImplementation(async () => answer(CONTACT));
  for (let i = 0; i < CUSTOMER_SETUP_AI_RATE_LIMIT.limit; i += 1)
    await propose({ target: "CONTACT", text: TEXT });
  expect(
    expectAllowed(await propose({ target: "CONTACT", text: TEXT })),
  ).toMatchObject({
    ok: false,
    error: { code: "RATE_LIMITED" },
    retryAfterMs: expect.any(Number),
  });
  expect(transport).toHaveBeenCalledTimes(CUSTOMER_SETUP_AI_RATE_LIMIT.limit);
});
