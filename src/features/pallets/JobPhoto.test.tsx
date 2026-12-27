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

import { refresh, refused, signIn } from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({
  warehouseId: "",
  rights: new Set<string>(),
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
      await onAiReady(file);
      return { image: file };
    },
  }),
);

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { packingRefs, packJobRefs } from "@/lib/convex/stockApi";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { dashboardRows } from "@tests/fixtures/dashboard-world";
import { ORG_A } from "@tests/fixtures/hr-backend";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { insertPackJob } from "@tests/fixtures/pack-jobs";
import { createStockWorld } from "@tests/fixtures/stock-world";
import { PackScreen } from ".";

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
/** What the reading service answers for the photo. */
const SHEET = {
  factory_order: "FO69070073",
  delivery_date: "6/1/2570",
  part_name: PRODUCT,
  customer: CUSTOMER,
  manufacturing_date: "27/12/2569",
  quantity: 2000,
  factory_quantity: 500,
  customer_quantity: 500,
  product_barcode_text: "FBN-BXVMI004-BOX-00F",
};

let world: Awaited<ReturnType<typeof createStockWorld>>;
let sheet: Partial<typeof SHEET>;
let stopHistory = () => {};

beforeEach(async () => {
  window.localStorage.clear();
  world = await createStockWorld({ modules: MODULES });
  who.warehouseId = world.warehouseId;
  who.rights = new Set(["stock.handleGoods", "scanRecords.create"]);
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
    ctx.db.patch(world.products.film, { name: PRODUCT }),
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
const jobs = () => world.rows("stockPackJobs");
const assets = () => world.rows("jobTicketAssets");

it("goes from an unknown sheet to a first Full in one photo and two taps", async () => {
  const customerId = await known();
  show();
  await photograph();
  await screen.findByLabelText("Job number");
  expect(screen.getByLabelText("Job number")).toHaveValue("FO69070073");
  expect(screen.getByLabelText("Leaves on")).toHaveValue("2027-01-06");
  expect(screen.getByLabelText("Pieces")).toHaveValue("2000");
  expect(screen.getByLabelText("On a pallet")).toHaveValue("500");
  expect(screen.getByRole("img", { name: "4 to make" })).toBeInTheDocument();
  expect(screen.queryByText("Not read from the sheet")).toBeNull();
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
      madeOn: "2026-12-27",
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

it("leaves an unknown product to the office, and shows no Full", async () => {
  await known();
  sheet = { ...SHEET, part_name: "DIVIDER PARTITION 6x4" };
  show();
  await photograph();
  expect(await screen.findByText("DIVIDER PARTITION 6x4")).toBeVisible();
  expect(screen.getByText(/the office chooses the product/)).toBeVisible();
  // The list opens only when it is asked for.
  expect(screen.queryByRole("searchbox")).toBeNull();
  await press("Find in list");
  expect(
    screen.getByText(/The sheet says: DIVIDER PARTITION 6x4\./),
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
  expect(screen.getByText("The sheet says: บริษัท ฟาบริเนท")).toBeVisible();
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
