import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { Refusal } from "../lineApi";
import {
  addFiles,
  forgetBox,
  readBox,
  reloadBoxes,
  removeFile,
  removeUpload,
  sendBox,
  sentPicture,
  setReminder,
  settleBox,
  uploadAgain,
  write,
  type Answer,
  type PutFile,
} from "./answerStore";

const A = "answer:chat-a:user";
const B = "answer:chat-b:user";
const HOUR = 3_600_000;

beforeEach(() => {
  reloadBoxes();
  window.sessionStorage.clear();
});

const pdf = (name: string) =>
  new File(["x"], name, { type: "application/pdf" });
let uploaded = 0;
const put: PutFile = async (file) => ({
  fileId: `file-${(uploaded += 1)}` as Id<"customerLineUploads">,
  file,
});
/** The server, which the test lets answer. */
function server() {
  const asked: Answer[] = [];
  const open: ((refusal: Refusal | null | Error) => void)[] = [];
  return {
    asked,
    send: (answer: Answer) =>
      new Promise<Refusal | null>((resolve, reject) => {
        asked.push(answer);
        open.push((result) =>
          result instanceof Error ? reject(result) : resolve(result),
        );
      }),
    answer: (result: Refusal | null | Error) => open.shift()!(result),
  };
}
const names = (key: string) => readBox(key).files.map(({ name }) => name);

describe("the draft", () => {
  it("belongs to one chat, and is there again after a reload", async () => {
    write(A, "for A");
    addFiles(A, [pdf("a.pdf")], put);
    write(B, "for B");
    await vi.waitFor(() => expect(names(A)).toEqual(["a.pdf"]));

    reloadBoxes();
    expect(readBox(A).text).toBe("for A");
    expect(names(A)).toEqual(["a.pdf"]);
    expect(readBox(B)).toMatchObject({ text: "for B", files: [] });
  });

  it("leaves nothing in the browser once it is empty or the chat is deleted", () => {
    write(A, "words");
    write(A, "");
    write(B, "words");
    forgetBox(B);
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("is no longer kept once nothing is in it", async () => {
    const nothing = readBox("answer:never-written-in:user");
    write(A, "words");
    write(A, "");
    expect(readBox(A)).toBe(nothing);

    const { send, answer } = server();
    write(A, "yes");
    const sent = sendBox(A, send);
    expect(readBox(A)).not.toBe(nothing);
    answer(null);
    await sent;
    expect(readBox(A)).toBe(nothing);
  });

  it("does not trip over what somebody else left in the storage", () => {
    window.sessionStorage.setItem(
      A,
      JSON.stringify({ text: 4, files: [{ fileId: 1 }], sending: "no" }),
    );
    expect(readBox(A)).toMatchObject({ text: "", files: [], sending: [] });
  });

  it("has a time only as long as it has an answer", () => {
    setReminder(A, 5);
    expect(readBox(A).remindAt).toBeUndefined();
    write(A, "words");
    expect(readBox(A).remindAt).toBeUndefined();
    setReminder(A, 5);
    write(A, "other words");
    expect(readBox(A).remindAt).toBe(5);
    write(A, "");
    write(A, "words");
    expect(readBox(A).remindAt).toBeUndefined();

    addFiles(B, [pdf("b.pdf")], () => new Promise(() => undefined));
    setReminder(B, 5);
    expect(readBox(B).remindAt).toBe(5);
    removeUpload(B, readBox(B).uploads[0]!.id);
    expect(readBox(B).remindAt).toBeUndefined();

    // Not for the next one either, while another is on its way.
    void sendBox(A, server().send);
    setReminder(A, 5);
    write(A, "more words");
    expect(readBox(A).remindAt).toBeUndefined();
  });
});

describe("sending", () => {
  it("sends one answer for two taps", async () => {
    const { asked, send, answer } = server();
    write(A, "  yes  ");
    const first = sendBox(A, send);
    const second = sendBox(A, send);
    expect(readBox(A)).toMatchObject({ text: "", sending: [{ text: "yes" }] });
    answer(null);
    await expect(Promise.all([first, second])).resolves.toEqual([null, null]);
    expect(asked).toEqual([{ clientId: expect.any(String), text: "yes" }]);
    expect(readBox(A).sending).toEqual([]);
  });

  it("goes to the chat it was written in, whatever is open by then", async () => {
    const { send, answer } = server();
    write(A, "for A");
    const sent = sendBox(A, send);
    write(B, "for B");
    answer({ code: "LINE_CHAT_CLOSED" });
    await sent;
    expect(readBox(A)).toMatchObject({
      text: "for A",
      refusal: { code: "LINE_CHAT_CLOSED" },
    });
    expect(readBox(B)).toMatchObject({ text: "for B", sending: [] });
    expect(readBox(B).refusal).toBeUndefined();
  });

  it("gives everything back when it was refused, before what was typed since", async () => {
    const { send, answer } = server();
    const later = Date.now() + HOUR;
    addFiles(A, [pdf("a.pdf")], put);
    await vi.waitFor(() => expect(names(A)).toEqual(["a.pdf"]));
    write(A, "first");
    setReminder(A, later);
    const sent = sendBox(A, send);
    write(A, "second");
    answer({ code: "ANSWERED_ALREADY", by: "Nok" });
    await expect(sent).resolves.toEqual({
      code: "ANSWERED_ALREADY",
      by: "Nok",
    });
    expect(readBox(A)).toMatchObject({
      text: "first\nsecond",
      remindAt: later,
      sending: [],
    });
    expect(names(A)).toEqual(["a.pdf"]);
  });

  it("keeps the ID of the same answer, and takes a new one for another", async () => {
    const { asked, send, answer } = server();
    const again = async (result: Refusal | null | Error) => {
      const sent = sendBox(A, send);
      answer(result);
      await sent;
    };
    write(A, "yes");
    await again(new Error("offline"));
    expect(readBox(A)).toMatchObject({
      text: "yes",
      refusal: { code: "UNKNOWN" },
    });
    await again({ code: "ANSWERED_ALREADY" });
    write(A, "yes, tomorrow");
    await again(null);
    write(A, "yes, tomorrow");
    await again(null);
    const [one, two, three, four] = asked.map(({ clientId }) => clientId);
    expect(two).toBe(one);
    expect(three).not.toBe(one);
    // The same words on purpose are another message.
    expect(four).not.toBe(three);
  });

  it("sends no time that passed while the words waited", async () => {
    const { asked, send, answer } = server();
    write(A, "yes");
    setReminder(A, Date.now() - 1);
    const sent = sendBox(A, send);
    answer(null);
    await sent;
    expect(asked[0]).not.toHaveProperty("remindAt");
  });

  it("asks for the files again once the server forgot them", async () => {
    const { send, answer } = server();
    addFiles(A, [pdf("a.pdf")], put);
    await vi.waitFor(() => expect(names(A)).toHaveLength(1));
    write(A, "yes");
    const sent = sendBox(A, send);
    answer({ code: "UPLOAD_EXPIRED" });
    await sent;
    expect(readBox(A)).toMatchObject({ text: "yes", files: [] });
  });
});

describe("an answer that a reload cut off", () => {
  async function cutOff() {
    const { asked, send } = server();
    write(A, "yes");
    void sendBox(A, send);
    reloadBoxes();
    return asked[0]!.clientId;
  }

  it("is gone when the chat has it", async () => {
    const clientId = await cutOff();
    settleBox(A, new Set([clientId]));
    expect(readBox(A)).toMatchObject({ text: "", sending: [] });
  });

  it("comes back when the chat does not, and goes again as the same one", async () => {
    const clientId = await cutOff();
    settleBox(A, new Set());
    expect(readBox(A)).toMatchObject({
      text: "yes",
      sending: [],
      refusal: { code: "CUT_OFF" },
    });
    const { asked, send, answer } = server();
    const sent = sendBox(A, send);
    answer(null);
    await sent;
    expect(asked[0]!.clientId).toBe(clientId);
  });

  it("leaves one alone that is still on its way", async () => {
    const { send, answer } = server();
    write(A, "yes");
    const sent = sendBox(A, send);
    settleBox(A, new Set());
    expect(readBox(A)).toMatchObject({ text: "", sending: [{ text: "yes" }] });
    answer(null);
    await sent;
  });

  it("takes words out of the box that arrived although the answer got lost", async () => {
    const { asked, send, answer } = server();
    write(A, "yes");
    setReminder(A, Date.now() + HOUR);
    const sent = sendBox(A, send);
    answer(new Error("offline"));
    await sent;
    addFiles(A, [pdf("a.pdf")], () => new Promise(() => undefined));
    settleBox(A, new Set([asked[0]!.clientId]));
    // Its time went with it, and not with the next answer.
    expect(readBox(A)).toMatchObject({ text: "", remindAt: undefined });
    expect(readBox(A).uploads).toHaveLength(1);
  });
});

describe("files", () => {
  it("takes four, and says so about the fifth", async () => {
    addFiles(
      A,
      ["1", "2", "3", "4", "5"].map((n) => pdf(`${n}.pdf`)),
      put,
    );
    expect(readBox(A).refusal).toEqual({ code: "TOO_MANY_FILES" });
    await vi.waitFor(() => expect(names(A)).toHaveLength(4));
  });

  it("stays away when it was removed while it went up", async () => {
    let arrive = () => {};
    const slow: PutFile = async (file) => {
      await new Promise<void>((resolve) => (arrive = resolve));
      return put(file);
    };
    addFiles(A, [pdf("a.pdf")], slow);
    removeUpload(A, readBox(A).uploads[0]!.id);
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readBox(A)).toMatchObject({ files: [], uploads: [] });
  });

  it("can go up again, and can be taken out", async () => {
    let works = false;
    const weak: PutFile = async (file) => {
      if (!works) throw new Error("offline");
      return put(file);
    };
    addFiles(A, [pdf("a.pdf")], weak);
    await vi.waitFor(() =>
      expect(readBox(A).uploads).toMatchObject([{ failed: "UPLOAD_FAILED" }]),
    );
    works = true;
    uploadAgain(A, readBox(A).uploads[0]!, weak);
    await vi.waitFor(() => expect(names(A)).toEqual(["a.pdf"]));
    removeFile(A, readBox(A).files[0]!.fileId);
    expect(names(A)).toEqual([]);
  });
});

describe("the pictures this browser sent", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are shown until they are let go of, and never by an address that is dead", async () => {
    const alive = new Set<string>();
    let made = 0;
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: () => {
          const url = `blob:${(made += 1)}`;
          alive.add(url);
          return url;
        },
        revokeObjectURL: (url: string) => alive.delete(url),
      }),
    );
    const photos = async () => {
      const four = ["1", "2", "3", "4"].map((n) => `${n}.png`);
      addFiles(
        A,
        four.map((name) => new File(["x"], name, { type: "image/png" })),
        put,
      );
      await vi.waitFor(() => expect(names(A)).toEqual(four));
      const { asked, send, answer } = server();
      const sent = sendBox(A, send);
      answer(null);
      await sent;
      return asked[0]!.clientId;
    };
    const first = await photos();
    expect(alive).toContain(sentPicture(first, 3));
    let last = first;
    for (let more = 0; more < 10; more += 1) last = await photos();
    expect(sentPicture(first, 3)).toBeUndefined();
    expect(alive).toContain(sentPicture(last, 3));
  });
});
