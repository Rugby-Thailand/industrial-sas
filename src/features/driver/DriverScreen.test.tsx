/** The phone of a driver, on the real functions of the server, and signed out. */
import {
  act,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { axe } from "jest-axe";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  asked,
  refresh,
  refused,
  setSignal,
  signIn,
  told,
} from "@tests/fixtures/live-convex";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { driverWorld, type DriverWorld } from "@tests/fixtures/driver-world";
import type { PalletId } from "@tests/fixtures/truck-world";
import { driverMessages } from "@/i18n/clientMessages";
import { messagesFor } from "@/i18n/messages";
import type { AppLocale } from "@/i18n/routing";
import { driverRefs } from "@/lib/convex/driverApi";
import { api } from "../../../convex/_generated/api";
import * as settings from "../../../convex/stock/settings";
import { DriverScreen } from "./DriverScreen";
import { TAKE_CODE } from "./takeCode";

// The first answer waits for the server's files, also on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

let own: DriverWorld;
let code: string;
/** What this phone sent, and what holds it back. */
let sent: unknown[];
let gate: Promise<void> | undefined;
/** The script of the page. Once: every one of them listens to the address. */
const runScript = () => new Function(TAKE_CODE)() as void;
let scripted = false;

/** A code is scanned: the camera opens its address in this tab. */
function scanned(hash: string) {
  window.history.pushState({}, "", `/driver/en#${hash}`);
  if (scripted) act(() => void window.dispatchEvent(new Event("hashchange")));
  else runScript();
  scripted = true;
}
function show(locale: AppLocale = "en") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Asia/Bangkok"
      // Only what the page gets: a word that is missing fails the test.
      messages={driverMessages(messagesFor(locale))}
      onError={(error) => {
        throw error;
      }}
    >
      <DriverScreen />
    </NextIntlClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const press = async (name: string | RegExp) =>
  fireEvent.click(await button(name));
/** Somebody else does something, and the phone hears of it. */
const meanwhile = async <T,>(work: () => Promise<T>) => {
  const value = await work();
  await act(refresh);
  return value;
};
const noted = async () => {
  const said = (await own.codes()).find(({ note }) => note);
  return said?.note?.customers.flatMap(({ pallets }) =>
    pallets.map(({ id }) => id),
  );
};
const isNoted = (...ids: PalletId[]) =>
  waitFor(async () =>
    expect([...((await noted()) ?? [])].sort()).toEqual([...ids].sort()),
  );

beforeEach(async () => {
  own = await driverWorld();
  code = await own.make();
  window.sessionStorage.clear();
  delete (window as { driverCode?: string }).driverCode;
  sent = [];
  gate = undefined;
  signIn(own.world, null);
  registerTestMutation(
    driverRefs.say,
    async (args: { code: string; pallets: string[]; rev: number }) => {
      sent.push(args);
      await gate;
      const answer = await own.world.t.mutation(api.stock.driver.say, args);
      await refresh();
      return answer;
    },
  );
});
afterEach(() => {
  setSignal(true);
  expect(refused).toEqual([]);
});

describe("the code in the address", () => {
  it("is taken out of it, and stays with this tab", async () => {
    scanned(code);
    expect(window.location.href).not.toContain(code);
    expect(window.location.pathname + window.location.hash).toBe("/driver/en");
    const { unmount } = show();
    await button(/^Siam/);
    unmount();
    // The phone loads the page again, or opens it in the other language.
    delete (window as { driverCode?: string }).driverCode;
    show("th");
    await button(/^Siam/);
    // The page asks one thing, and no more is there to ask.
    expect([...asked]).toEqual(["stock/driver:look"]);
  });

  it("makes room for the next one, with nothing of the last ticked", async () => {
    scanned(code);
    show();
    await press(/^Siam/);
    await button("I took 3");
    const next = await meanwhile(() => own.make());
    await screen.findByText("This code has ended");
    scanned(next);
    expect(window.location.hash).toBe("");
    expect(await button(/^Siam/)).toHaveAttribute("aria-pressed", "false");
  });

  it.each([
    ["none", ""],
    ["one that was cut", "abc"],
    ["one that nobody made", "a".repeat(43)],
  ])("that is %s opens nothing", async (_, wrong) => {
    if (wrong) scanned(wrong);
    const { container } = show();
    expect(await screen.findByText("This code has ended")).toBeVisible();
    expect(screen.getByText("Ask somebody here for a new one.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    // One that cannot be a code is not even asked for.
    expect(asked.size).toBe(wrong.length === 43 ? 1 : 0);
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("what was loaded", () => {
  it("is a tap for each customer, or for single pallets, and one button", async () => {
    const { s, h } = own;
    await own.store([s[0]!]);
    scanned(code);
    const { container } = show();
    const siam = await button(/^Siam/);
    expect(siam).toHaveTextContent("Siam3 palletsA01");
    expect(await button("Tap what you took")).toBeDisabled();
    fireEvent.click(siam);
    expect(siam).toHaveAttribute("aria-pressed", "true");
    await press("Pallets of Hana");
    const [first] = await own.numbers([h[0]!]);
    await press(first!);
    expect(await button(/^Hana/)).toHaveAttribute("aria-pressed", "mixed");
    expect(await button(/^Hana/)).toHaveTextContent("1 of 2 pallets");
    expect((await axe(container)).violations).toEqual([]);
    await press("I took 4");
    expect(await screen.findByText("You said 4")).toBeVisible();
    await isNoted(...s, h[0]!);
    // A tap more, and it can be said again.
    fireEvent.click(await button(/^Siam/));
    await press("I took 1");
    await isNoted(h[0]!);
    // It is taken back whole.
    fireEvent.click(await button(first!));
    await press("I took nothing");
    await button("Tap what you took");
    await waitFor(async () => expect(await noted()).toBeUndefined());
  });

  it("says of a pallet that it stays, and not why", async () => {
    const { s, h } = own;
    await own.hold([s[0]!]);
    await own.putting([h[0]!, h[1]!]);
    scanned(code);
    show();
    const siam = await button(/^Siam/);
    expect(siam).toHaveTextContent("Siam2 pallets");
    const hana = await button(/^Hana/);
    expect(hana).toBeDisabled();
    expect(hana).toHaveTextContent("Hanastays here");
    await press("Pallets of Siam");
    const [held] = await own.numbers([s[0]!]);
    expect(await button(new RegExp(held!))).toBeDisabled();
    fireEvent.click(siam);
    await press("I took 2");
    await isNoted(s[1]!, s[2]!);
    expect(JSON.stringify(told())).not.toMatch(/hold|DAMAGED|truck/i);
  });

  it("shows what somebody here scans, and it cannot be ticked", async () => {
    const { customerId } = (await own.world.get(own.siam))!;
    await own.done(settings.saveCustomer, { customerId, set: { scan: true } });
    scanned(code);
    show();
    const siam = await button(/^Siam/);
    expect(siam).toHaveTextContent("Siamsomebody here scans it");
    expect(siam).toBeDisabled();
    await press("Pallets of Siam");
    const [first] = await own.numbers([own.s[0]!]);
    const one = await button(new RegExp(first!));
    expect(one).toHaveTextContent(`${first}somebody here scans it`);
    expect(one).toBeDisabled();
    // The rest goes as ever.
    await press(/^Hana/);
    await press("I took 2");
    await screen.findByText("You said 2");
    // Hana wants that as well now, so what was said does not count any more.
    const hana = (await own.world.get(own.hana))!.customerId;
    await meanwhile(() =>
      own.done(settings.saveCustomer, {
        customerId: hana,
        set: { scan: true },
      }),
    );
    await waitFor(() => expect(screen.queryByText("You said 2")).toBeNull());
    await press("I took nothing");
    await waitFor(async () => expect(await noted()).toBeUndefined());
  });

  it("waits for a signal, and nothing is tapped twice", async () => {
    let open = () => {};
    gate = new Promise((resolve) => {
      open = resolve;
    });
    scanned(code);
    show();
    const siam = await button(/^Siam/);
    setSignal(false);
    fireEvent.click(siam);
    expect(await screen.findByText(/^No signal/)).toBeVisible();
    const took = await button("I took 3");
    fireEvent.click(took);
    await waitFor(() => expect(took).toBeDisabled());
    expect(siam).toBeDisabled();
    setSignal(true);
    await act(async () => open());
    expect(await screen.findByText("You said 3")).toBeVisible();
    expect(sent).toHaveLength(1);
  });

  it("says when it is not taken, and keeps what is ticked", async () => {
    scanned(code);
    show();
    await press(/^Siam/);
    registerTestMutation(driverRefs.say, () => {
      throw new Error("lost");
    });
    await press("I took 3");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That did not work. Try again.",
    );
    registerTestMutation(driverRefs.say, () => ({
      ...{ said: false, why: "TOO_OFTEN" },
    }));
    await press("I took 3");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/^Changed too often/),
    );
    expect(await button(/^Siam/)).toHaveAttribute("aria-pressed", "true");
  });
});

describe("fewer go with a planned truck than are here", () => {
  /** One of the three pallets of Siam goes, and both of Hana. */
  const planned = async () => {
    const truck = await own.plan([[[own.siam, 1]], [own.hana]]);
    scanned(await own.make(truck));
    return truck;
  };
  const one = (number: string) =>
    screen.getByRole("button", { name: new RegExp(`^${number}`) });

  it("so a tap on the customer opens the list, and the driver says which", async () => {
    const truck = await planned();
    const { container } = show();
    const [s1, s2, s3] = await own.numbers(own.s);
    const siam = await button(/^Siam/);
    expect(siam).toHaveTextContent("Siam1 of these 3 goes with you");
    expect(siam).toHaveAttribute("aria-expanded", "false");
    expect(siam).not.toHaveAttribute("aria-pressed");
    fireEvent.click(siam);
    // Nothing is guessed: the numbers are there, and none of them is ticked.
    expect(siam).toHaveAttribute("aria-expanded", "true");
    for (const number of [s1!, s2!, s3!])
      expect(one(number)).toHaveAttribute("aria-pressed", "false");
    expect(await button("Tap what you took")).toBeDisabled();

    fireEvent.click(one(s1!));
    await button("I took 1");
    fireEvent.click(one(s3!));
    // One too many: the row and the button say how many go, and it waits.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Siam: only 1 goes with you$/,
    );
    expect(siam).toHaveTextContent("1 of these 3 goes with you");
    expect(await button("I took 2")).toBeDisabled();
    expect((await axe(container)).violations).toEqual([]);

    fireEvent.click(one(s1!));
    expect(screen.queryByRole("alert")).toBeNull();
    // All of Hana go, so one tap takes them all, as ever.
    await press(/^Hana/);
    await press("I took 3");
    expect(await screen.findByText("You said 3")).toBeVisible();
    await isNoted(own.s[2]!, ...own.h);
    const view = (await own.codes()).find(({ truckId }) => truckId === truck)!;
    // The list closes with another tap, and nothing is lost.
    fireEvent.click(siam);
    expect(siam).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("You said 3")).toBeVisible();
    await meanwhile(() => own.yes({}, undefined, view));
    await screen.findByText("This code has ended");
    expect((await own.sendings()).map(({ pallets }) => pallets)).toEqual([
      [own.s[2]],
      expect.arrayContaining(own.h),
    ]);
  });

  it("in Thai too", async () => {
    await planned();
    show("th");
    const siam = await button(/^Siam/);
    expect(siam).toHaveTextContent("Siamไปแค่ 1 จาก 3 พาเลท");
    fireEvent.click(siam);
    for (const number of await own.numbers(own.s)) fireEvent.click(one(number));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Siam ไปแค่ 1 พาเลท",
    );
  });

  it("and what was said is too many once somebody here loads another", async () => {
    const truck = await own.plan([[[own.siam, 2]]]);
    scanned(await own.make(truck));
    show();
    const [s1, s2, s3] = await own.numbers(own.s);
    fireEvent.click(await button(/^Siam/));
    fireEvent.click(one(s1!));
    fireEvent.click(one(s2!));
    await press("I took 2");
    await screen.findByText("You said 2");
    await meanwhile(() => own.scan(truck, own.s[2]!));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Siam: only 1 goes with you",
    );
    expect(screen.queryByText("You said 2")).toBeNull();
    expect(one(s3!)).toHaveTextContent("on the truck");
    fireEvent.click(one(s1!));
    await press("I took 1");
    await isNoted(own.s[1]!);
  });

  it("and another planned truck takes one that was said: it is said again", async () => {
    const other = await own.plan([[[own.siam, 1]]]);
    await planned();
    show();
    const [s1, s2] = await own.numbers(own.s);
    fireEvent.click(await button(/^Siam/));
    fireEvent.click(one(s1!));
    await press(/^Hana/);
    await press("I took 3");
    await screen.findByText("You said 3");
    await meanwhile(async () => {
      await own.scan(other, own.s[0]!);
      await own.goes(other);
    });
    expect(
      await screen.findByText(
        "This does not count any more. Check it and say it again.",
      ),
    ).toBeVisible();
    expect(await noted()).toBeUndefined();
    // What is still here stays ticked, and the other one is gone.
    expect(await button(/^Hana/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: s1! })).toBeNull();
    fireEvent.click(one(s2!));
    await press("I took 3");
    await isNoted(own.s[1]!, ...own.h);
  });
});

describe("somebody else meanwhile", () => {
  it("on another phone with this code is seen, and the last one counts", async () => {
    const { s, h } = own;
    scanned(code);
    show();
    await press(/^Siam/);
    await meanwhile(() => own.says(code, h));
    // No tap is gone, and nothing of the other phone is hidden.
    expect(await screen.findByText("Another phone said 2")).toBeVisible();
    expect(await button(/^Siam/)).toHaveAttribute("aria-pressed", "true");
    await press("I took 3");
    await screen.findByText("You said 3");
    await isNoted(...s);
    expect(screen.queryByText(/Another phone/)).toBeNull();

    await press(/^Hana/);
    await meanwhile(() => own.says(code, [s[0]!]));
    await press("Show it");
    expect(await screen.findByText("You said 1")).toBeVisible();
    expect(await button(/^Hana/)).toHaveAttribute("aria-pressed", "false");
  });

  it("between the look and the tap does not lose either", async () => {
    const { s, h } = own;
    scanned(code);
    show();
    await press(/^Siam/);
    await button("I took 3");
    // The page has not heard of it when the driver taps.
    await own.says(code, h);
    await press("I took 3");
    expect(await screen.findByText("Another phone said 2")).toBeVisible();
    await isNoted(...h);
    await press("I took 3");
    await isNoted(...s);
  });

  it("says no: the ticks stay, and the driver hears that it does not count", async () => {
    scanned(code);
    show();
    await press(/^Siam/);
    await press("I took 3");
    await screen.findByText("You said 3");
    await meanwhile(() => own.no());
    expect(
      await screen.findByText(
        "This does not count any more. Check it and say it again.",
      ),
    ).toBeVisible();
    await press("I took 3");
    await isNoted(...own.s);
  });

  it("puts one on hold that was said: it has to be said again", async () => {
    scanned(code);
    show();
    await press(/^Siam/);
    await press("I took 3");
    await screen.findByText("You said 3");
    await meanwhile(() => own.hold([own.s[0]!]));
    await press("I took 2");
    await isNoted(own.s[1]!, own.s[2]!);
  });

  it("says yes: the code is over on this phone, also when it loads again", async () => {
    scanned(code);
    const { unmount } = show();
    await press(/^Siam/);
    await press("I took 3");
    await screen.findByText("You said 3");
    await meanwhile(() => own.yes());
    expect(await screen.findByText("This code has ended")).toBeVisible();
    expect(screen.getByText("Ask somebody here if you can go.")).toBeVisible();
    // The tab keeps nothing of it.
    expect(window.sessionStorage).toHaveLength(0);
    expect(window).not.toHaveProperty("driverCode");
    unmount();
    show();
    expect(await screen.findByText("This code has ended")).toBeVisible();
  });
});
