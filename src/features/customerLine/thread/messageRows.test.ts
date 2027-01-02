import { describe, expect, it } from "vitest";

import type { ChatMessage, MessagePage } from "../lineApi";
import {
  daysOf,
  goesOn,
  newestOf,
  NOTHING,
  numbersOf,
  takenAlong,
  textParts,
  withNewest,
  withOlder,
  type Known,
} from "./messageRows";

const MINUTE = 60_000;
const message = (
  n: number,
  fields: Partial<Record<keyof ChatMessage, unknown>> = {},
): ChatMessage =>
  ({
    _id: `m${n}`,
    at: n * MINUTE,
    from: "CUSTOMER",
    kind: "TEXT",
    by: "Wipa",
    personId: "p1",
    mine: false,
    text: `text ${n}`,
    files: [],
    deleted: false,
    ...fields,
  }) as ChatMessage;
/** As the server answers: the newest first. */
const page = (
  from: number,
  to: number,
  continueCursor: string | null,
): MessagePage => ({
  page: Array.from({ length: to - from + 1 }, (_, i) => message(to - i)),
  continueCursor,
});
const ids = ({ rows }: Known) => rows.map(({ _id }) => _id).join(" ");

describe("the messages of a chat", () => {
  it("reads back page by page, and the newest stay live", () => {
    let known = withNewest(NOTHING, page(5, 7, "before 5"));
    expect(ids(known)).toBe("m5 m6 m7");
    known = withOlder(known, "before 5", page(3, 4, "before 3"));
    known = withOlder(known, "before 3", page(1, 2, null));
    expect(ids(known)).toBe("m1 m2 m3 m4 m5 m6 m7");
    expect(known.next).toBeNull();

    // One more came, so the newest page starts one later: none is lost.
    known = withNewest(known, page(6, 8, "before 6"));
    expect(ids(known)).toBe("m1 m2 m3 m4 m5 m6 m7 m8");
    expect(known.next).toBeNull();
  });

  it("drops a message that is gone from a live page, and only there", () => {
    let known = withNewest(NOTHING, page(3, 5, "before 3"));
    known = withOlder(known, "before 3", page(1, 2, null));
    const without = (answer: MessagePage, id: string) => ({
      ...answer,
      page: answer.page.filter(({ _id }) => _id !== id),
    });
    known = withOlder(known, "before 3", without(page(1, 2, null), "m1"));
    expect(ids(known)).toBe("m2 m3 m4 m5");
    known = withNewest(known, without(page(3, 5, "before 3"), "m4"));
    expect(ids(known)).toBe("m2 m3 m5");
  });

  it.each([
    ["with only the newest page read", false],
    ["with the page before it read too", true],
  ])(
    "drops one that is gone from the edge, where two are of one moment, %s",
    (_what, older) => {
      const twin = message(3, { _id: "twin" });
      const before = { page: [message(3), message(2)], continueCursor: null };
      // The twin came after m3, and is the first one of the newest page.
      let known = withNewest(NOTHING, {
        page: [message(5), message(4), twin],
        continueCursor: "before twin",
      });
      if (older) known = withOlder(known, "before twin", before);
      const was = older ? "m2 m3 twin m4 m5" : "twin m4 m5";
      expect(ids(known)).toBe(was);
      known = withNewest(known, {
        page: [message(5), message(4), message(3)],
        continueCursor: "before m3",
      });
      expect(ids(known)).toBe(older ? "m2 m3 m4 m5" : "m3 m4 m5");
    },
  );

  it("keeps one of the same moment that only moved to the page before", () => {
    const twin = message(3, { _id: "twin" });
    let known = withNewest(NOTHING, {
      page: [message(4), twin, message(3)],
      continueCursor: "before m3",
    });
    known = withNewest(known, {
      page: [message(5), message(4), twin],
      continueCursor: "before twin",
    });
    expect(ids(known)).toBe("m3 twin m4 m5");
  });

  it("starts again where so much came that the pages do not touch", () => {
    let known = withNewest(NOTHING, page(1, 3, null));
    known = withNewest(known, page(20, 22, "before 20"));
    expect(ids(known)).toBe("m20 m21 m22");
    expect(known.next).toBe("before 20");
    // An answer that was still on its way for the old place changes nothing.
    expect(withOlder(known, "before 5", page(3, 4, null))).toBe(known);
  });
});

describe("who wrote", () => {
  it("numbers two people with one name, and nobody else", () => {
    const rows = [
      message(1, { by: "Ann", personId: "p2" }),
      message(2, { by: "Ann", personId: "p1" }),
      message(3, { by: "Ann", personId: "p2" }),
      message(4, { by: "Wipa", personId: "p3" }),
      message(5, { by: null, personId: undefined }),
    ];
    expect([...numbersOf(rows)]).toEqual([
      ["p1", 1],
      ["p2", 2],
    ]);
  });

  it("puts messages together only when one person surely wrote both", () => {
    const first = message(1);
    expect(goesOn(first, message(2))).toBe(true);
    expect(goesOn(first, message(9))).toBe(false);
    expect(goesOn(first, message(2, { personId: "p9" }))).toBe(false);
    // The same name, and two people.
    const unnamed = { by: null, personId: undefined };
    expect(goesOn(message(1, unnamed), message(2, unnamed))).toBe(false);
    expect(goesOn(undefined, first)).toBe(false);
  });
});

it("finds the newest one that somebody wrote, and not the app", () => {
  const note = (n: number) => message(n, { from: "APP", kind: "NOTE" });
  const asked = message(3, { from: "APP", kind: "QUESTION" });
  const staff = message(1, { from: "STAFF" });
  expect(newestOf([staff, note(2), asked, note(4)])?._id).toBe("m1");
  expect(newestOf([note(1), asked])).toBeUndefined();
});

describe("what a problem takes along", () => {
  const photo = (n: number, fields: Partial<ChatMessage> = {}) =>
    message(n, {
      kind: "IMAGE",
      text: undefined,
      files: [{ state: "READY", type: "image/jpeg" }],
      ...fields,
    });
  const taken = (rows: readonly ChatMessage[], id: string) =>
    takenAlong(rows, id).map(({ _id }) => _id);

  it("is what one person sent in a row, from wherever they tap", () => {
    const rows = [
      message(1),
      message(20),
      photo(21),
      message(22, { kind: "STICKER" }),
      message(23, { deleted: true }),
      photo(24),
      message(25, { personId: "p2", by: "Ann" }),
      message(26),
    ];
    for (const id of ["m20", "m21", "m24"])
      expect(taken(rows, id)).toEqual(["m20", "m21", "m24"]);
    expect(taken(rows, "m26")).toEqual(["m26"]);
    expect(taken(rows, "m9")).toEqual([]);
  });

  it("goes on past a line about a delivery, which it leaves out", () => {
    const app = { from: "APP", by: "Nok", personId: undefined } as const;
    const rows = [
      message(20),
      message(21, { ...app, kind: "NOTE" }),
      photo(22),
      message(23, { ...app, kind: "QUESTION" }),
      message(24),
    ];
    expect(taken(rows, "m22")).toEqual(["m20", "m22"]);
    expect(taken(rows, "m24")).toEqual(["m24"]);
    expect(taken(rows, "m21")).toEqual([]);
  });

  it("is never more than a problem has, and the nearest ones first", () => {
    const words = Array.from({ length: 30 }, (_, n) => message(n));
    expect(taken(words, "m0")).toEqual(
      words.slice(0, 20).map(({ _id }) => _id),
    );
    expect(taken(words, "m29")).toHaveLength(20);
    expect(taken(words, "m29")[0]).toBe("m10");

    const photos = [
      ...Array.from({ length: 12 }, (_, n) => photo(n)),
      message(12),
    ];
    // The words after too many photos still come along.
    expect(taken(photos, "m11")).toEqual(
      [...Array.from({ length: 10 }, (_, n) => n + 2), 12].map((n) => `m${n}`),
    );
  });
});

it("finds the days of a chat", () => {
  const dayOf = (at: number) => (at < 3 * MINUTE ? "one" : "two");
  expect(
    daysOf(
      [1, 2, 3].map((n) => message(n)),
      dayOf,
    ),
  ).toEqual([
    { day: "one", from: 0, to: 2 },
    { day: "two", from: 2, to: 3 },
  ]);
});

describe("web addresses in a message", () => {
  const links = (text: string) =>
    textParts(text).flatMap((part) => ("href" in part ? [part.href] : []));

  it("keeps every letter of the message", () => {
    const text = "ดูที่ https://a.test/x?y=1, แล้วโทร (http://b.test).\nขอบคุณ";
    expect(
      textParts(text)
        .map((part) => part.text)
        .join(""),
    ).toBe(text);
    expect(links(text)).toEqual(["https://a.test/x?y=1", "http://b.test/"]);
  });

  it("ends an address where Thai words go on", () => {
    expect(links("https://a.test/boxค่ะ")).toEqual(["https://a.test/box"]);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,hello",
    "file:///etc/passwd",
    "https://bank.test@other.test/login",
    "https://",
  ])("does not open %s", (text) => {
    expect(links(`see ${text} now`)).toEqual([]);
  });
});
