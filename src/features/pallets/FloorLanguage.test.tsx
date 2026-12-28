/** The floor in the language of a phone, and the poster for the wall. */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ORG_A } from "@tests/fixtures/hr-backend";
import { refresh, refused } from "@tests/fixtures/live-convex";
import { planPage, press, settled } from "@tests/fixtures/plan-page";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { expectWritten } from "@tests/fixtures/stock-world";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FloorLanguageProvider, useFloorLanguage } from "@/i18n/FloorLanguage";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { makeFunctionReference } from "convex/server";
import lao from "../../i18n/floor/lo.json";
import burmese from "../../i18n/floor/my.json";
import * as settings from "../../../convex/stock/settings";
import { FloorScreen, SignSettingsScreen } from ".";
import { WallPoster } from "./settings/WallPoster";
import { useDayWords } from "./useDayWords";

let own: Awaited<ReturnType<typeof planPage>>;
beforeEach(async () => {
  vi.stubGlobal("print", vi.fn());
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  });
  own = await planPage({});
  registerTestMutation(
    stockSettingsRefs.save,
    async (args: Record<string, unknown>) => {
      const answer: unknown = await own.world.t
        .withIdentity({ subject: "user_fixture_a", org_id: ORG_A })
        .mutation(
          makeFunctionReference<"mutation">("stock/settings:save"),
          args,
        );
      await refresh();
      return answer;
    },
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});

const TH = { language: "ภาษา", scan: "สแกนพาเลท" };
const words = (languages: object) =>
  own.meanwhile(async () =>
    expectWritten(await own.ask(settings.save, { set: { languages } })),
  );
const start = (locale: "th" | "en" = "th") =>
  own.show(
    <FloorLanguageProvider fonts="">
      <FloorScreen />
    </FloorLanguageProvider>,
    "floor",
    locale,
  );
const openList = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button).toHaveAttribute("aria-haspopup", "menu"));
  fireEvent.keyDown(button, { key: "Enter" });
  return within(await screen.findByRole("menu"));
};

it("speaks another language on this phone, until that is switched off", async () => {
  await words({ my: true });
  const { container } = start();
  const list = await openList(TH.language);
  expect(
    list.getAllByRole("menuitem").map((item) => [item.lang, item.textContent]),
  ).toEqual([
    ["th", "ไทย"],
    ["en", "English"],
    ["my", "မြန်မာ"],
  ]);
  fireEvent.click(list.getByText("မြန်မာ"));
  const { scan } = burmese.PalletsFloor.today;
  const button = await screen.findByRole("button", { name: scan });
  expect(button.closest("[lang]")).toHaveAttribute("lang", "my");
  // The address is still the Thai one, for the pages without these words.
  expect(window.location.pathname).toBe("/th/storage-map/floor");
  expect(await axe(container)).toHaveNoViolations();

  await words({ my: false });
  expect(await screen.findByRole("button", { name: TH.scan })).toBeVisible();
  expect(screen.queryByRole("button", { name: scan })).toBeNull();
  // The phone forgets it: there is no list any more to take it back.
  expect(window.localStorage.getItem("floor:language")).toBeNull();
});

it("goes to the Thai address for a language of the floor", async () => {
  await words({ my: true });
  start("en");
  const list = await openList("Language");
  expect(list.getByText("English").closest("[role=menuitem]")).toHaveAttribute(
    "aria-current",
    "true",
  );
  fireEvent.click(list.getByText("မြန်မာ"));
  await waitFor(() =>
    expect(window.location.pathname).toBe("/th/storage-map/floor"),
  );
});

it("holds the choice on a phone that keeps nothing", async () => {
  await words({ my: true });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  start();
  const list = await openList(TH.language);
  fireEvent.click(list.getByText("မြန်မာ"));
  const { scan, languages } = burmese.PalletsFloor.today;
  expect(await screen.findByRole("button", { name: scan })).toBeVisible();
  const again = await openList(languages);
  fireEvent.click(again.getByText("ไทย"));
  expect(await screen.findByRole("button", { name: TH.scan })).toBeVisible();
});

it.each([
  ["pack", "my"],
  ["store", "my"],
  ["load", "my"],
  ["plan", null],
  ["settings", null],
] as const)("speaks it on the page %s: %s", async (path, language) => {
  await words({ my: true });
  window.localStorage.setItem("floor:language", '"my"');
  const Said = () => (
    <>
      <p>{useFloorLanguage().language ?? "none"}</p>
      <Dialog open>
        <DialogContent>
          <DialogTitle>title</DialogTitle>
        </DialogContent>
      </Dialog>
    </>
  );
  own.show(
    <FloorLanguageProvider fonts="">
      <Said />
    </FloorLanguageProvider>,
    path,
    "th",
  );
  await act(refresh);
  expect(await screen.findByText(language ?? "none")).toBeInTheDocument();
  // A dialog is drawn outside, and says it as well.
  const dialog = screen.getByRole("dialog");
  if (language) expect(dialog).toHaveAttribute("lang", language);
  else expect(dialog).not.toHaveAttribute("lang");
});

it("keeps the language for the next page, and goes back to Thai", async () => {
  await words({ lo: true, my: true });
  window.localStorage.setItem("floor:language", '"lo"');
  start();
  const { scan, languages } = lao.PalletsFloor.today;
  expect(await screen.findByRole("button", { name: scan })).toBeVisible();
  const list = await openList(languages);
  fireEvent.click(list.getByText("ไทย"));
  expect(await screen.findByRole("button", { name: TH.scan })).toBeVisible();
  expect(window.localStorage.getItem("floor:language")).toBeNull();
});

it("writes the days in that language, which Chrome itself does not know", async () => {
  await words({ km: true });
  window.localStorage.setItem("floor:language", '"km"');
  const Day = () => <p>{useDayWords().full("2026-12-28")}</p>;
  own.show(
    <FloorLanguageProvider fonts="">
      <Day />
    </FloorLanguageProvider>,
    "floor",
    "th",
  );
  expect(await screen.findByText("ចន្ទ 28 ធ្នូ")).toBeVisible();
});

it("has the one button for Thai and English while no other is on", async () => {
  window.localStorage.setItem("floor:language", '"km"');
  start("en");
  const button = await screen.findByRole("button", { name: "Switch to Thai" });
  expect(button).not.toHaveAttribute("aria-haspopup");
  // The English address stays English, whatever was chosen before.
  expect(
    await screen.findByRole("button", { name: "Scan a pallet" }),
  ).toBeVisible();
});

it("switches a language on, and prints the wall's signs in it", async () => {
  const arrive: (() => void)[] = [];
  const load = vi.fn(
    () =>
      new Promise<FontFace[]>((done) => {
        arrive.push(() => done([]));
      }),
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load },
  });
  own.show(<SignSettingsScreen />, "settings/signs");
  const toggle = await screen.findByRole("switch", { name: "Burmese" });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  await waitFor(async () =>
    expect(await own.world.rows("stockSettings")).toEqual([
      expect.objectContaining({ languages: { my: true } }),
    ]),
  );
  await waitFor(() => expect(toggle).toBeChecked());

  await press("Print the wall poster");
  // Not before the letters are there, those of Burmese too.
  await waitFor(() =>
    expect(load).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining("မြန်မာ"),
    ),
  );
  await settled();
  expect(window.print).not.toHaveBeenCalled();
  for (const one of arrive) one();
  await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  const paper = document.querySelector("[data-print-root]")!;
  expect(paper.querySelector("style")).toHaveTextContent("size: A4 portrait");
  const rows = [...paper.querySelectorAll("li")].map((row) =>
    [...row.querySelectorAll("[lang]")].map((word) => word.textContent),
  );
  expect(rows).toHaveLength(8);
  expect(rows[0]).toEqual(["ลูกค้า", "Customer", burmese.Signs.names.customer]);
  fireEvent(window, new Event("afterprint"));
  await waitFor(() =>
    expect(document.querySelector("[data-print-root]")).toBeNull(),
  );
});

it("prints a company's own hearts, with a long name on two lines", async () => {
  const name = "บริษัท ตัวอย่างบรรจุภัณฑ์อุตสาหกรรม จำกัด (มหาชน)";
  own.show(
    <WallPoster
      signs={[]}
      languages={[]}
      companies={[
        { code: "AB", name, colour: 11 },
        { code: "CD", name: "Second", colour: 5, customer: 3 },
      ]}
      onDone={() => {}}
    />,
    "settings/signs",
  );
  await waitFor(() => expect(window.print).toHaveBeenCalled());
  const rows = document.querySelectorAll("[data-print-root] li");
  // Customer, raw material, finished goods, ready and cancelled.
  expect(rows).toHaveLength(5);
  // The round sticker is of the company that has one.
  expect(rows[0]).toHaveTextContent("CD");
  for (const row of [rows[1]!, rows[2]!])
    expect(within(row as HTMLElement).getByText(name)).toHaveClass(
      "line-clamp-2",
    );
});
