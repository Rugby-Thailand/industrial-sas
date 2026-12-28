/** The import of jobs from a file on the real functions of the server. */
import {
  act,
  configure,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeFunctionReference } from "convex/server";
import { axe } from "jest-axe";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { refresh, refused, signIn } from "@tests/fixtures/live-convex";

const who = vi.hoisted(() => ({ warehouseId: "" }));
vi.mock("@/hooks/useCan", () => ({ useCan: () => true }));
vi.mock("@/components/system/QueryGate", () => ({
  QueryGate: ({ children }: { children: (id: string) => ReactNode }) =>
    children(who.warehouseId),
}));
vi.mock("@/i18n/navigation", () => {
  const go = (mode: "pushState" | "replaceState") => (href: string) =>
    window.history[mode](
      {},
      "",
      `/${window.location.pathname.split("/")[1]}${href}`,
    );
  const router = { push: go("pushState"), replace: go("replaceState") };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    usePathname: () => window.location.pathname.slice(3),
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { jobImportRefs, packJobRefs } from "@/lib/convex/stockApi";
import { ORG_A } from "@tests/fixtures/hr-backend";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "@tests/fixtures/convex-tenant-world";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { dashboardRows } from "@tests/fixtures/dashboard-world";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { addDays } from "../../../convex/model/hr/calendar";
import { ImportJobs } from ".";
import { JobFormDialog } from "./JobForm";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../../convex/_generated/*.{js,ts}",
      "../../../convex/stock/*.ts",
      "../../../convex/customers/*.ts",
      "../../../convex/finishedGoods/*.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../../", "../"), load]),
);
const day = (days: number) =>
  addDays(
    new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
    days,
  );

let world: ConvexTenantWorld;
let stopHistory: () => void;

beforeEach(async () => {
  window.localStorage.clear();
  world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  who.warehouseId = world.warehouses.alphaA;
  await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("C-001", "สยามพริ้นท์"),
  );
  const identity = { subject: "user_fixture_a", org_id: ORG_A };
  signIn(world, identity);
  const register = (ref: unknown, name: string) =>
    registerTestMutation(
      ref as never,
      async (args: Record<string, unknown>) => {
        const answer: unknown = await world.t
          .withIdentity(identity)
          .mutation(makeFunctionReference<"mutation">(name), args);
        await refresh();
        return answer;
      },
    );
  register(jobImportRefs.run, "stock/jobsImport:run");
  register(jobImportRefs.takeBack, "stock/jobsImport:takeBack");
  register(packJobRefs.change, "stock/jobs:change");
  window.history.replaceState(
    { appNavigationIndex: 0, __NA: true },
    "",
    "/th/storage-map/jobs",
  );
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", "/th/storage-map/jobs/import");
});
afterEach(async () => {
  stopHistory();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(refused).toEqual([]);
});

const csv = (rows: readonly string[]) =>
  [
    "เลขที่งาน,ลูกค้า,สินค้า,รหัสสินค้า,จำนวนสั่ง,จำนวนต่อพาเลท,วันส่ง",
    ...rows,
  ].join("\n");
const choose = (text: string) => {
  const file = new File([text], "jobs.csv", { type: "text/csv" });
  // jsdom has no `arrayBuffer` on a file.
  file.arrayBuffer = async () => new TextEncoder().encode(text).buffer;
  fireEvent.change(screen.getByLabelText("เลือกไฟล์", { selector: "input" }), {
    target: { files: [file] },
  });
};
const jobs = () =>
  world.t.run((ctx) => ctx.db.query("stockPackJobs").collect());
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const render = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <ImportJobs />
    </NavigationGuardProvider>,
    { locale: "th" },
  );

it("shows what will happen, saves once, and takes it back", async () => {
  const view = render();
  const file = csv([
    `FO-1,สยามพริ้นท์,กล่อง,,500,100,${day(2)}`,
    `FO-2,สยามพริ้นท์,กล่อง,,500,100,${day(3)}`,
    `FO-3,ใครไม่รู้,กล่อง,,500,100,${day(3)}`,
    `FO-4,สยามพริ้นท์,กล่อง,,มาก,100,${day(3)}`,
  ]);
  choose(file);
  const save = await screen.findByRole("button", { name: "บันทึก 2 งาน" });
  expect(await jobs()).toEqual([]);
  expect(screen.getByText("ไม่พบลูกค้าชื่อ “ใครไม่รู้”")).toBeVisible();
  expect(screen.getByText(/มาก/)).toBeVisible();
  expect(await axe(view.container)).toHaveNoViolations();
  fireEvent.click(save);
  await screen.findByText("บันทึกแล้ว");
  expect((await jobs()).map(({ number }) => number)).toEqual(["FO-1", "FO-2"]);
  // Both kinds of rows are still there to correct: read here and by the server.
  expect(await screen.findByText(/ใครไม่รู้/)).toBeVisible();
  expect(screen.getByText(/มาก/)).toBeVisible();

  // The same file again changes nothing.
  await press("ไฟล์อื่น");
  choose(file);
  expect(
    await screen.findByRole("button", { name: "ไม่มีอะไรต้องบันทึก" }),
  ).toBeDisabled();
  await press("ไฟล์อื่น");

  await press("ยกเลิกการนำเข้า");
  await screen.findByText("ยกเลิกงานใหม่ 2 งาน");
  await press("ยกเลิกการนำเข้า");
  await waitFor(async () =>
    expect((await jobs()).map(({ closedBecause }) => closedBecause)).toEqual([
      "CANCELLED",
      "CANCELLED",
    ]),
  );
});

it("shows a value that was changed here and takes the file's with one tap", async () => {
  render();
  choose(csv([`FO-1,สยามพริ้นท์,กล่อง,,500,100,${day(2)}`]));
  await press("บันทึก 1 งาน");
  await screen.findByText("บันทึกแล้ว");
  const [job] = await jobs();
  await world.t.run((ctx) => ctx.db.patch(job!._id, { ordered: 900 }));
  await act(() => refresh());
  await press("ไฟล์อื่น");
  await press(/ไม่ตรงกับไฟล์/);
  expect(await screen.findByText("ในไฟล์: จำนวน 500")).toBeVisible();
  await press("ใช้ค่านี้");
  await waitFor(async () =>
    expect((await jobs())[0]).toMatchObject({ ordered: 500 }),
  );
});

it("remembers what a file says of a job that was typed here", async () => {
  render();
  const file = csv([`FO-1,สยามพริ้นท์,กล่อง,,500,100,${day(2)}`]);
  choose(file);
  await press("บันทึก 1 งาน");
  await screen.findByText("บันทึกแล้ว");
  const [job] = await jobs();
  // As somebody types it: no file has said anything of it.
  await world.t.run((ctx) =>
    ctx.db.patch(job!._id, { imported: undefined, importKey: undefined }),
  );
  await act(() => refresh());
  await press("ไฟล์อื่น");
  choose(file);
  await press("จำข้อมูลจากไฟล์ไว้");
  await screen.findByText("บันทึกแล้ว");
  expect((await jobs())[0]).toMatchObject({ imported: { ordered: 500 } });
  await press("ไฟล์อื่น");
  choose(file);
  expect(
    await screen.findByRole("button", { name: "ไม่มีอะไรต้องบันทึก" }),
  ).toBeDisabled();
});

it("names the jobs that stay when an import is taken back", async () => {
  render();
  choose(
    csv([
      `FO-1,สยามพริ้นท์,กล่อง,,500,100,${day(2)}`,
      `FO-2,สยามพริ้นท์,กล่อง,,500,100,${day(2)}`,
    ]),
  );
  await press("บันทึก 2 งาน");
  await screen.findByText("บันทึกแล้ว");
  const [job] = await jobs();
  await world.t.run((ctx) =>
    ctx.db.patch(job!._id, { lastNo: 1, here: 100, palletsHere: 1 }),
  );
  await act(() => refresh());
  await press("ไฟล์อื่น");
  await press("ยกเลิกการนำเข้า");
  expect(await screen.findByText(/^1 งานจะคงไว้ตามเดิม.*FO-1$/)).toBeVisible();
  await press("ยกเลิกงานที่เหลือ");
  expect(await screen.findByText("ยกเลิกแล้ว · คงไว้ 1 งาน")).toBeVisible();
});

it("is reached from the form of a new job", async () => {
  window.history.pushState({}, "", "/th/storage-map/jobs");
  renderWithIntl(
    <NavigationGuardProvider>
      <JobFormDialog
        open
        warehouseId={who.warehouseId}
        job={undefined}
        onClose={() => undefined}
        onCloseAutoFocus={() => undefined}
        onDone={() => undefined}
        onOpenJob={() => undefined}
      />
    </NavigationGuardProvider>,
    { locale: "th" },
  );
  await press("นำเข้างานจากไฟล์");
  await waitFor(() =>
    expect(window.location.pathname).toBe("/th/storage-map/jobs/import"),
  );
});

it("says why a file cannot be read, and goes back from the preview", async () => {
  render();
  choose("a,b\n1,2");
  expect(await screen.findByRole("alert")).toHaveTextContent("ไม่พบช่อง");
  choose(csv([`FO-1,สยามพริ้นท์,กล่อง,,500,100,${day(2)}`]));
  await screen.findByRole("button", { name: "บันทึก 1 งาน" });
  act(() => window.history.back());
  expect(
    await screen.findByRole("button", { name: "เลือกไฟล์" }),
  ).toBeVisible();
  expect(window.location.pathname).toBe("/th/storage-map/jobs/import");
});
