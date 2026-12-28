/**
 * A job from one photo, on the real functions of the server. The camera's
 * picture, the file storage and the reading service are fakes.
 */
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  refresh,
  refused,
  shownRefusals,
  signIn,
} from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({
  warehouseId: "",
  rights: new Set<string>(),
  /** What the phone itself read from the bars of the photo. */
  codes: [] as string[],
}));
vi.mock("@/hooks/useCan", () => ({
  useCan: (feature: string, action: string) =>
    who.rights.has(`${feature}.${action}`),
}));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(who.warehouseId),
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    organization: { timezone: "Asia/Bangkok" },
    readiness: { kind: "READY_TO_QUERY" },
    selectedWarehouseId: who.warehouseId,
    navigationPermissions: [],
  }),
}));
vi.mock("@/i18n/navigation", () => {
  const go = (mode: "pushState" | "replaceState") => (href: string) =>
    window.history[mode]({}, "", `/en${href}`);
  const router = {
    push: go("pushState"),
    replace: go("replaceState"),
    back: () => window.history.back(),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    usePathname: () => window.location.pathname.slice(3),
    useRouter: () => router,
  };
});
// The phone's canvas work: the picture goes on as it is.
vi.mock(
  "@/features/finishedGoods/jobScan/prepareJobTicketPhoto",
  async (original) => ({
    ...(await original<object>()),
    prepareJobTicketPhoto: async (
      file: File,
      { onAiReady }: { onAiReady: (image: File) => Promise<void> },
    ) => {
      await (onAiReady as (image: File, evidence: object) => Promise<void>)(
        file,
        { codes: who.codes },
      );
      return { image: file };
    },
  }),
);

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { packingRefs, packJobRefs } from "@/lib/convex/stockApi";
import { CODE } from "../../../convex/model/authorization/featureRegistry";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { dashboardRows } from "@tests/fixtures/dashboard-world";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectWritten,
} from "@tests/fixtures/stock-world";
import thai from "../../../messages/th/pallets.json";
import * as settings from "../../../convex/stock/settings";
import { JobsScreen, PackScreen } from ".";
import { packMemory } from "./packMemory";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../convex/**/*.{js,ts}",
      "!../../../convex/**/*.{test,d}.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../", "../"), load]),
);
const PAGE = "/en/storage-map/pack";
const CUSTOMER = "บริษัท ฟาบริเนท จำกัด (สำนักงานใหญ่)";
const PRODUCT = "VMI BOX TRAY BXVMI004 Rev.02";
const bangkok = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * 86_400_000,
  );
/** As a sheet writes it: 27/12/2569. */
const buddhist = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day}/${month}/${year! + 543}`;
};
const TODAY = bangkok(0);
const LEAVES = bangkok(10);
/** What the reading service answers for the photo. */
const SHEET = {
  factory_order: "FO69070073",
  delivery_date: buddhist(LEAVES),
  part_name: PRODUCT,
  customer: CUSTOMER,
  manufacturing_date: buddhist(TODAY),
  quantity: 2000,
  factory_quantity: 500,
  customer_quantity: 500,
  product_barcode_text: "FBN-BXVMI004-BOX-00F",
};

let world: Awaited<ReturnType<typeof createStockWorld>>;
let sheet: Partial<Record<keyof typeof SHEET, unknown>>;
let stopHistory = () => {};

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set([
    "stock.handleGoods",
    "scanRecords.create",
    "buildings.read",
  ]);
  who.codes = [];
  sheet = SHEET;
  await world.t.run((ctx) =>
    ctx.db.patch(world.otherBuildingId, { status: "ARCHIVED" }),
  );
  for (const [name, value] of Object.entries({
    R2_BUCKET: "photos-test",
    R2_ENDPOINT: "https://account.r2.test",
    R2_ACCESS_KEY_ID: "test-access-key",
    R2_SECRET_ACCESS_KEY: "test-secret-key",
    AI_IMAGE_PROVIDER: "openrouter",
    OPENROUTER_API_KEY: "fixture-key",
  }))
    vi.stubEnv(name, value);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Response(null)
        : Response.json({
            choices: [{ message: { content: JSON.stringify(sheet) } }],
          }),
    ),
  );
  URL.createObjectURL = () => "blob:sheet";
  URL.revokeObjectURL = () => {};
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  const person = world.t.withIdentity(identity);
  const write = (
    ref: Parameters<typeof registerTestMutation>[0],
    name: string,
    kind: "action" | "mutation" = "mutation",
  ) =>
    registerTestMutation(ref, async (args: Record<string, unknown>) => {
      const answer: unknown =
        kind === "action"
          ? await person.action(makeFunctionReference<"action">(name), args)
          : await person.mutation(
              makeFunctionReference<"mutation">(name),
              args,
            );
      await refresh();
      return answer;
    });
  write(fgRefs.beginTicketUpload, "finishedGoods/attachments:beginUpload");
  write(fgRefs.finishTicketUpload, "finishedGoods/attachments:finishUpload");
  write(
    fgRefs.extractJobTicket,
    "finishedGoods/jobScans:extractJobTicket",
    "action",
  );
  write(packJobRefs.addFromPhoto, "stock/jobs:addFromPhoto");
  write(packingRefs.full, "stock/packing:full");
  write(packJobRefs.takeBack, "stock/jobs:takeBack");
  window.history.replaceState({ appNavigationIndex: 0, __NA: true }, "", PAGE);
  stopHistory = trackAppHistory();
});
afterEach(async () => {
  cleanup();
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The customer and the product of the example sheet are in the app. */
async function known() {
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("C-001", CUSTOMER),
  );
  await world.t.run((ctx) =>
    ctx.db.patch(world.products.film, {
      name: PRODUCT,
      sku: SHEET.product_barcode_text,
    }),
  );
  return customerId;
}
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <PackScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
const press = async (name: string | RegExp) => {
  await screen.findByRole("button", { name });
  await waitFor(() =>
    expect(screen.getByRole("button", { name })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name }));
};
const CAMERA = "The job is not here: photograph its sheet";
async function photograph() {
  // The header and the empty list both lead there.
  const [camera] = await screen.findAllByRole("button", { name: CAMERA });
  fireEvent.click(camera!);
  fireEvent.change(
    await screen.findByLabelText("Choose a photo", {
      selector: "input",
    }),
    {
      target: {
        files: [new File(["sheet"], "sheet.jpg", { type: "image/jpeg" })],
      },
    },
  );
}
/** A line of a value the app is sure of: the word, then the value. */
const line = (word: string) =>
  screen.findByRole("button", { name: new RegExp(`^${word}`, "u") });
const jobs = () => world.rows("stockPackJobs");
const assets = () => world.rows("jobTicketAssets");

it("goes from an unknown sheet to a first Full in one photo and two taps", async () => {
  who.rights.add("customers.read");
  const customerId = await known();
  show();
  await photograph();
  // One line each, and no field: there is nothing to look after.
  expect(await line("Job number")).toHaveTextContent("FO69070073");
  expect(await line("Product")).toHaveTextContent(PRODUCT);
  expect(await line("Customer")).toHaveTextContent(CUSTOMER);
  expect(await line("Pieces")).toHaveTextContent("2,000, so 4 pallets");
  await line("Leaves on");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(screen.queryByText("Not read from the sheet")).toBeNull();
  expect(screen.getByText(/^Made /u)).toBeVisible();
  // Nothing is saved before the tap.
  expect(await jobs()).toEqual([]);

  await press("Add job");
  await press("Full");
  await screen.findByRole("list", { name: "Pallet number" });

  const [asset] = await assets();
  expect(asset).toMatchObject({ state: "ATTACHED" });
  expect(await jobs()).toMatchObject([
    {
      source: "PHOTO",
      number: "FO69070073",
      customerId,
      productId: world.products.film,
      productText: PRODUCT,
      productBarcode: "FBN-BXVMI004-BOX-00F",
      madeOn: TODAY,
      ordered: 2000,
      perPallet: 500,
      photoAssetId: asset!._id,
      lastNo: 1,
    },
  ]);
  // It is evidence of a job, never a saved ticket, and it is paid for like one.
  expect(await world.rows("finishedGoodsJobScans")).toEqual([]);
  expect(await world.rows("aiUsageOperations")).toMatchObject([
    { feature: "JOB_TICKET_SCAN", status: "SUCCEEDED" },
  ]);
});

it("still reads a sheet's photo with paper sheets switched off", async () => {
  await known();
  expectWritten(
    await call(world, settings.save, {
      warehouseId: world.warehouseId,
      requestId: "sheets-off",
      set: { sheets: false },
    }),
  );
  show();
  await photograph();
  expect(await line("Job number")).toHaveTextContent("FO69070073");
  expect(await line("Pieces")).toHaveTextContent("2,000");
  await press("Add job");
  await press("Full");
  await screen.findByRole("list", { name: "Pallet number" });
  expect(await jobs()).toMatchObject([{ source: "PHOTO", lastNo: 1 }]);
});

it("leaves an unknown product to the office, and shows no Full", async () => {
  await known();
  sheet = {
    ...SHEET,
    part_name: "DIVIDER PARTITION 6x4",
    product_barcode_text: "HAN-DIV6X4",
  };
  show();
  await photograph();
  expect(await screen.findByText("DIVIDER PARTITION 6x4")).toBeVisible();
  expect(screen.getByText(/the office chooses the product/)).toBeVisible();
  // The list opens only when it is asked for.
  expect(screen.queryByRole("searchbox")).toBeNull();
  await press("Find in list");
  expect(
    await screen.findByText(/The sheet says: DIVIDER PARTITION 6x4\./),
  ).toBeVisible();
  await press("Add job");
  expect(
    await screen.findByText("The office has to choose the product first"),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Full" })).toBeNull();
  const [job] = await jobs();
  expect(job).toMatchObject({ productText: "DIVIDER PARTITION 6x4" });
  expect(job).not.toHaveProperty("productId");
  // Back goes to the list, where the job says what it lacks.
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 35));
  });
  expect(await screen.findByText("No product")).toBeVisible();
});

it("never guesses a customer, and marks what was not read", async () => {
  await known();
  sheet = {
    ...SHEET,
    customer: "บริษัท ฟาบริเนท",
    delivery_date: "",
  };
  show();
  await photograph();
  expect(
    await screen.findByText(
      "This customer is not in the app. Ask the office to add the job.",
    ),
  ).toBeVisible();
  expect(screen.getByText(/The sheet says: บริษัท ฟาบริเนท/u)).toBeVisible();
  expect(screen.getByText("Not read from the sheet")).toBeVisible();
  expect(screen.getByRole("button", { name: "Add job" })).toBeDisabled();
  expect(await jobs()).toEqual([]);
  // The photo of a job that is not saved runs out, and the clean-up takes it.
  expect(await assets()).toMatchObject([{ state: "READY" }]);
  await press("Take the photo again");
  expect(
    await screen.findByRole("button", { name: "Choose a photo" }),
  ).toBeVisible();
});

it("opens the job when its sheet is here already", async () => {
  await known();
  await insertPackJob(world, "FO69070073", {
    productId: world.products.film,
  });
  show();
  await photograph();
  expect(
    await screen.findByText("Job FO69070073 is here already."),
  ).toBeVisible();
  await press("Open that job");
  expect(await screen.findByRole("button", { name: "Full" })).toBeVisible();
  expect(await jobs()).toHaveLength(1);
});

/** A sheet of the example job is in stock, as the office scanned it. */
const onPaper = () =>
  world.t.run((ctx) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId: world.orgA,
      warehouseId: world.warehouseId,
      factoryOrder: "FO69070073",
      numberKey: "FO69070073",
      productBarcodeText: "FILM",
      locationText: "Loose",
      mapped: false,
      source: "MANUAL",
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    } as never),
  );
const address = () => window.location.pathname + window.location.search;
const SHEETS_PAGE = "/en/storage-map/sheets?number=FO69070073";

it("leads from the photo of a sheet in stock to its pallets", async () => {
  await known();
  await onPaper();
  show();
  await photograph();
  expect(await screen.findByText("1 sheet of FO69070073 here")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
  await press("Change into pallets");
  await waitFor(() => expect(address()).toBe(SHEETS_PAGE));
  expect(await jobs()).toEqual([]);
});

it("leads there too when the number was read wrong and somebody corrects it", async () => {
  who.rights.add("scanRecords.update");
  await known();
  await onPaper();
  sheet = { ...SHEET, factory_order: "FO6907007" };
  show();
  await photograph();
  fireEvent.click(await line("Job number"));
  fireEvent.change(await screen.findByLabelText("Job number"), {
    target: { value: "FO69070073" },
  });
  await press("Add job");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Job FO69070073 is still on paper sheets. Change those into pallets first.",
  );
  expect(await jobs()).toEqual([]);
  // Nobody is asked whether to throw the photo away: it is not needed.
  await press("Change into pallets");
  await waitFor(() => expect(address()).toBe(SHEETS_PAGE));
});

it("shows no camera to somebody who may not read sheets", async () => {
  who.rights = new Set(["stock.handleGoods"]);
  show();
  expect(await screen.findByText("Nothing to pack")).toBeVisible();
  expect(screen.queryByRole("button", { name: CAMERA })).toBeNull();
});

it("offers the product with the sheet's name and another code, and waits", async () => {
  await known();
  await world.t.run((ctx) =>
    ctx.db.patch(world.products.film, { sku: "OTHER-CODE" }),
  );
  show();
  await photograph();
  expect(await screen.findByText(`${PRODUCT} · OTHER-CODE`)).toBeVisible();
  // It was found, only its code is another one.
  expect(
    screen.getByText(/^Its code is not the one on the sheet/),
  ).toBeVisible();
  expect(screen.queryByText(/^Not found in the app/)).toBeNull();
  await press("Is it this one?");
  await press("Add job");
  await waitFor(async () =>
    expect(await jobs()).toMatchObject([{ productId: world.products.film }]),
  );
  // Its way back to the bay is over before the next test opens the page.
  await screen.findByRole("button", { name: "Full" });
});

it("does nothing on Enter while the photo is on its way", async () => {
  await known();
  let arrive = () => {};
  const stored = new Promise<void>((resolve) => (arrive = resolve));
  const reading = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") await stored;
    return reading(url, init);
  });
  show();
  await photograph();
  const form = (await line("Job number")).closest("form")!;
  await act(async () => {
    fireEvent.submit(form);
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(await jobs()).toEqual([]);
  await act(async () => arrive());
  await press("Add job");
  await screen.findByRole("button", { name: "Full" });
  expect((await jobs())[0]).toHaveProperty("photoAssetId");
});

it("keeps the photo while its job is being saved", async () => {
  await known();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  registerTestMutation(packJobRefs.addFromPhoto, async () => {
    await held;
    return { ok: true, value: { written: false, error: { code: "UNKNOWN" } } };
  });
  show();
  await photograph();
  await press("Add job");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Take the photo again" }),
    ).toBeDisabled(),
  );
  await act(async () => release());
});

it("says in Thai that the day is past its delivery, not later than today", () => {
  expect(thai.PalletsFloor.photo.mark.dayPassed).toBe("เลยกำหนดส่งแล้ว");
});

const WRONG = "The number is wrong";

it("opens the form for a number that was misread, at the number", async () => {
  await known();
  await insertPackJob(world, "FO69070073", { productId: world.products.film });
  show();
  await photograph();
  await press(WRONG);
  const number = await screen.findByLabelText("Job number");
  expect(number).toHaveValue("FO69070073");
  await waitFor(() => expect(number).toHaveFocus());
  fireEvent.change(number, { target: { value: "FO69070078" } });
  await press("Add job");
  await screen.findByRole("button", { name: "Full" });
  expect(await jobs()).toHaveLength(2);
});

it("lets a number be corrected when its sheets are here", async () => {
  await known();
  await onPaper();
  show();
  await photograph();
  await press(WRONG);
  expect(await screen.findByLabelText("Job number")).toHaveValue("FO69070073");
});

const reads = (error: string) =>
  registerTestMutation(fgRefs.extractJobTicket, async () => ({
    ok: true,
    value: { ok: false, error: { code: error } },
  }));

it("says that the reading failed although the phone read the bars", async () => {
  who.codes = ["FBN-BXVMI004-BOX-00F"];
  reads("AI_FAILED");
  show();
  await photograph();
  expect(
    await screen.findByText("The sheet could not be read. Only the bars were."),
  ).toBeVisible();
});

it("says to wait when there were too many photos", async () => {
  who.codes = ["FBN-BXVMI004-BOX-00F"];
  reads("RATE_LIMITED");
  show();
  await photograph();
  expect(
    await screen.findByText(
      "Too many photos just now. Type it in, or wait ten minutes.",
    ),
  ).toBeVisible();
});

it("does not open the phone tomorrow with a job it cannot pack", async () => {
  await known();
  sheet = {
    ...SHEET,
    part_name: "DIVIDER PARTITION 6x4",
    product_barcode_text: "HAN-DIV6X4",
  };
  show();
  await photograph();
  await press("Add job");
  await screen.findByText("The office has to choose the product first");
  expect(packMemory.read(world.warehouseId).jobId).toBeNull();
});

it("fills in more on a pallet than the whole job, and marks it", async () => {
  await known();
  sheet = { ...SHEET, quantity: 300 };
  show();
  await photograph();
  expect(await screen.findByLabelText("On a pallet")).toHaveValue("500");
  expect(screen.getByText("More than the whole job")).toBeVisible();
});

it("reads numbers that the sheet writes in Thai digits", async () => {
  await known();
  sheet = { ...SHEET, quantity: "๒,๐๐๐", factory_quantity: "๕๐๐" };
  show();
  await photograph();
  expect(await line("Pieces")).toHaveTextContent("2,000, so 4 pallets");
});

it("shows the production day, and leaves it out on a tap", async () => {
  await known();
  show();
  await photograph();
  expect(await screen.findByText(/^Made /u)).toBeVisible();
  await press("Leave the production day out");
  expect(screen.queryByText(/^Made /u)).toBeNull();
  await press("Add job");
  await screen.findByRole("button", { name: "Full" });
  expect((await jobs())[0]).not.toHaveProperty("madeOn");
});

it("shows no camera to somebody who may not see the buildings", async () => {
  who.rights.delete("buildings.read");
  show();
  expect(await screen.findByText("Nothing to pack")).toBeVisible();
  expect(screen.queryByRole("button", { name: CAMERA })).toBeNull();
});

it("says so instead of reading for ever when a question is refused", async () => {
  await known();
  show();
  fireEvent.click((await screen.findAllByRole("button", { name: CAMERA }))[0]!);
  const input = await screen.findByLabelText("Choose a photo", {
    selector: "input",
  });
  shownRefusals.add("stock/board:products").add("stock/jobs:list");
  await world.t.run(async (ctx) => {
    for (const grant of await ctx.db.query("rolePermissions").collect())
      if (grant.permissionCode === CODE.buildings.read)
        await ctx.db.delete(grant._id);
  });
  fireEvent.change(input, {
    target: {
      files: [new File(["sheet"], "sheet.jpg", { type: "image/jpeg" })],
    },
  });
  await waitFor(() =>
    expect(screen.queryByText("Reading the sheet…")).toBeNull(),
  );
  expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
});

const back = () =>
  act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

it("asks before Back throws a reading away", async () => {
  await known();
  show();
  await photograph();
  await line("Job number");
  await back();
  expect(await screen.findByRole("dialog")).toBeVisible();
  // Leaving after all: the question is asked once, and the list is back.
  fireEvent.click(screen.getByRole("button", { name: /discard|leave/iu }));
  expect(await screen.findByText("Nothing to pack")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await jobs()).toEqual([]);
});

it("does not ask after the job is saved", async () => {
  await known();
  show();
  await photograph();
  await press("Add job");
  await screen.findByRole("button", { name: "Full" });
  await back();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("goes back from the camera to typing in the office's dialog", async () => {
  who.rights.add("stock.planWork");
  renderWithIntl(
    <NavigationGuardProvider>
      <JobsScreen />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  fireEvent.click(
    (await screen.findAllByRole("button", { name: "Add a job" }))[0]!,
  );
  await press("New job from a photo");
  await press("Type it instead");
  expect(await screen.findByLabelText("Job number")).toBeVisible();
});

it("takes a job that was added by mistake back, and frees its number", async () => {
  await known();
  show();
  await photograph();
  await press("Add job");
  expect(await screen.findByText("Job FO69070073 added")).toBeVisible();
  await press("Undo");
  expect(
    await screen.findByText(
      "FO69070073 was taken back. Its number is free again.",
    ),
  ).toBeVisible();
  const [job] = await jobs();
  expect(job).toMatchObject({ status: "CLOSED", closedBecause: "CANCELLED" });
  expect(job).not.toHaveProperty("numberKey");
});
