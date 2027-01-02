import { describe, expect, it, vi } from "vitest";

import {
  ALICE,
  allowed,
  chatsWorld,
  DAY,
  GROUP,
  held,
  HOUR,
  MINUTE,
  sends,
  SITE,
  status,
  unsends,
  withFakeServers,
  type ChatsWorld,
} from "../fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { FETCH } from "../../convex/customerLine/incoming";
import { CHAT_LIMITS, FILE_PATH } from "../../convex/model/customerLine/chats";

/** Files of the chats, from LINE into our storage and from us to LINE. */
const fake = withFakeServers();
const PHOTO = "4001";
const photo = (fields: object = {}) =>
  sends(
    { type: "image", contentProvider: { type: "line" }, ...fields },
    { group: GROUP, id: PHOTO },
  );
const bytes = (size: number, type = "image/jpeg") =>
  new Response(new Uint8Array(size), { headers: { "content-type": type } });
const { chatMessages } = api.customerLine;

const fileOf = async (w: ChatsWorld) => (await w.messages())[0]?.files?.[0];
const links = async (w: ChatsWorld, as = w.admin) => {
  const { _id: chatId } = await w.chatRow();
  const messageIds = (await w.messages()).map(({ _id }) => _id);
  const found = await as.mutation(chatMessages.files, { chatId, messageIds });
  return found.ok ? found.value : [];
};

describe("files customers send", () => {
  it("puts a photo into the storage of its business, and shows it there only", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(1_234, "image/jpeg; x=1"));
    expect((await w.call([photo()])).status).toBe(200);
    // LINE has its answer before the file is asked for.
    expect(fake.servers.asked).toEqual([]);
    await w.now();
    const file = await fileOf(w);
    expect(file).toEqual({
      state: "READY",
      key: expect.stringMatching(
        new RegExp(`^org/${w.orgA}/customer-chats/[0-9a-f-]{36}$`),
      ),
      type: "image/jpeg",
      size: 1_234,
    });
    expect(fake.servers.stored.get(file!.key!)).toMatchObject({ size: 1_234 });
    const { _id: chatId } = await w.chatRow();
    expect((await w.thread(chatId))[0]!.files).toEqual([
      { state: "READY", type: "image/jpeg", size: 1_234 },
    ]);
    const [link] = await links(w);
    expect(link).toMatchObject({ place: 0 });
    expect(new URL(link!.url).pathname).toBe(`/${file!.key}`);
    expect((await fetch(link!.url)).status).toBe(200);
    expect(await links(w, w.other)).toEqual([]);
  });

  it("gives no address for a message of another chat", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(9));
    await w.hear(photo(), sends({ type: "text", text: "Alone" }));
    const other = await w.chatRow(ALICE);
    const [message] = await w.messages();
    expect(
      allowed(
        await w.admin.mutation(chatMessages.files, {
          chatId: other._id,
          messageIds: [message!._id],
        }),
      ),
    ).toEqual([]);
  });

  it("saves a file that no browser shows under the customer's name for it", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(9, "text/html"));
    await w.hear(
      photo({ type: "file", fileName: "ใบสั่งซื้อ.html", fileSize: 9 }),
    );
    expect(await fileOf(w)).toMatchObject({ name: "ใบสั่งซื้อ.html" });
    const [link] = await links(w);
    expect(
      new URL(link!.url).searchParams.get("response-content-disposition"),
    ).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent("ใบสั่งซื้อ.html")}`,
    );
  });

  it("waits while LINE prepares a video, without counting that as a failure", async () => {
    const w = await chatsWorld();
    const answers = fake.servers.answers.content;
    answers.push(...Array.from({ length: 5 }, () => status(202)));
    fake.servers.files.set(PHOTO, () => bytes(7, "video/mp4"));
    await w.hear(photo({ type: "video", duration: 9 }));
    expect(await fileOf(w)).toMatchObject({ state: "LOADING" });
    for (let i = 0; i < 5; i += 1) await w.pass(FETCH.waitMs);
    expect(await fileOf(w)).toMatchObject({
      state: "READY",
      type: "video/mp4",
    });
  });

  it("tries again when our storage is down, and uses one place for it", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(7));
    fake.servers.answers.store.push(status(503), status(503));
    await w.hear(photo());
    const first = await fileOf(w);
    expect(first).toMatchObject({ state: "LOADING", tries: 1 });
    await w.pass(FETCH.retryMs[0]!);
    expect(await fileOf(w)).toMatchObject({ state: "LOADING", tries: 2 });
    await w.pass(FETCH.retryMs[1]!);
    expect(await fileOf(w)).toMatchObject({ state: "READY", key: first!.key });
    expect([...fake.servers.stored.keys()]).toEqual([first!.key]);
  });

  it("gives up after three tries, and at once when LINE has it no more", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, status(500));
    await w.hear(photo());
    for (const wait of FETCH.retryMs) await w.pass(wait);
    await w.pass(HOUR);
    expect(await fileOf(w)).toEqual({ state: "GONE" });
    expect(
      fake.servers.asked.filter((path) => path.includes(PHOTO)),
    ).toHaveLength(3);

    await w.hear(
      sends({ type: "audio", duration: 1 }, { group: GROUP, id: "4002" }),
    );
    expect((await w.messages())[1]!.files).toEqual([{ state: "GONE" }]);
  });

  it("leaves what is over 50 MB in LINE, also when LINE did not say the size", async () => {
    const w = await chatsWorld();
    await w.hear(
      photo({
        type: "file",
        fileName: "plan.zip",
        fileSize: CHAT_LIMITS.incomingBytes + 1,
      }),
    );
    expect(await fileOf(w)).toEqual({
      state: "TOO_LARGE",
      name: "plan.zip",
      size: CHAT_LIMITS.incomingBytes + 1,
    });
    expect(fake.servers.asked.join()).not.toContain(PHOTO);

    let sent = 0;
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            sent += 1;
            controller.enqueue(new Uint8Array(1024 * 1024));
          },
        }),
        { headers: { "content-type": "video/mp4" } },
      );
    fake.servers.files.set("4002", endless);
    await w.hear(sends({ type: "video" }, { group: GROUP, id: "4002" }));
    expect((await w.messages())[1]!.files).toEqual([{ state: "TOO_LARGE" }]);
    expect(sent).toBeLessThan(55);
    expect(fake.servers.stored.size).toBe(0);
  });

  it("keeps a file of 50 MB whole", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () =>
      bytes(CHAT_LIMITS.incomingBytes, "video/mp4"),
    );
    await w.hear(photo({ type: "video" }));
    const file = await fileOf(w);
    expect(file).toMatchObject({
      state: "READY",
      size: CHAT_LIMITS.incomingBytes,
    });
    expect(fake.servers.stored.get(file!.key!)!.size).toBe(
      CHAT_LIMITS.incomingBytes,
    );
  });

  it("says a file is not there when there is no storage at all", async () => {
    const w = await chatsWorld();
    vi.stubEnv("R2_BUCKET", "");
    await w.hear(photo());
    for (const wait of FETCH.retryMs) await w.pass(wait);
    expect(await fileOf(w)).toEqual({ state: "GONE" });
    // The message itself is saved and waits.
    expect((await w.chatRow()).waitingSince).toBeDefined();
  });

  it("starts again on its own when the first run never started", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(7));
    await w.call([photo()]);
    await w.lose("customerLine/incomingFetch:run");
    await w.now();
    expect(await fileOf(w)).toEqual({ state: "LOADING" });
    await w.pass(FETCH.leaseMs);
    expect(await fileOf(w)).toMatchObject({ state: "READY" });
  });

  it("starts again on its own when the one who fetched it stopped", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(7));
    expect((await w.call([photo()])).status).toBe(200);
    const [message] = await w.messages();
    const messageId = message!._id;
    // Somebody takes it and is never heard of again.
    expect(
      await w.t.mutation(internal.customerLine.incoming.claim, { messageId }),
    ).not.toBeNull();
    await w.now();
    expect(await fileOf(w)).toMatchObject({ state: "LOADING", tries: 1 });
    await w.pass(FETCH.leaseMs);
    await w.now();
    expect(await fileOf(w)).toMatchObject({ state: "READY" });
  });
});

describe("a file the customer deletes", () => {
  it("is not stored when that happens while LINE gives it", async () => {
    const w = await chatsWorld();
    const slow = held(() => bytes(7));
    fake.servers.files.set(PHOTO, slow.reply);
    const store = vi.fn(() => new Response(null));
    fake.servers.answers.store.push(store);
    await w.call([photo()]);
    const fetching = w.pass(0);
    await slow.arrived;
    expect((await w.call([unsends(PHOTO, { group: GROUP })])).status).toBe(200);
    slow.go();
    await fetching;
    await w.now();
    // Not for a moment: our storage was never asked.
    expect(store).not.toHaveBeenCalled();
    expect(fake.servers.stored.size).toBe(0);
    expect(await fileOf(w)).toBeUndefined();
  });

  it("is deleted when that happens while our storage takes it", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(7));
    const slow = held(() => new Response(null));
    fake.servers.answers.store.push(slow.reply);
    await w.call([photo()]);
    const storing = w.pass(0);
    await slow.arrived;
    const { key } = (await fileOf(w))!;
    expect((await w.call([unsends(PHOTO, { group: GROUP })])).status).toBe(200);
    const before = fake.servers.deleted.length;
    slow.go();
    await storing;
    await w.now();
    // Once more after it was written, and once more when nobody can be at it.
    expect(fake.servers.deleted.slice(before)).toEqual([key]);
    await w.pass(FETCH.leaseMs);
    expect(fake.servers.deleted.slice(before)).toEqual([key, key]);
    expect(await fileOf(w)).toBeUndefined();
  });

  it("is deleted when it was there for long", async () => {
    const w = await chatsWorld();
    fake.servers.files.set(PHOTO, () => bytes(7));
    await w.hear(photo());
    expect(fake.servers.stored.size).toBe(1);
    await w.pass(DAY);
    await w.hear(unsends(PHOTO, { group: GROUP }));
    expect(fake.servers.stored.size).toBe(0);
    expect(await links(w)).toEqual([]);
  });
});

/** What a browser does with one file. */
async function upload(
  w: ChatsWorld,
  chatId: string,
  name: string,
  contentType: string,
  size: number,
  preview?: number,
) {
  const started = allowed(
    await w.admin.mutation(chatMessages.startFile, {
      chatId,
      name,
      contentType,
      size,
      ...(preview === undefined
        ? {}
        : { preview: { contentType: "image/jpeg", size: preview } }),
    }),
  );
  if ("code" in started) throw new Error(`Refused: ${started.code}`);
  await fake.servers.put(started.uploadUrl, contentType, size);
  if (started.previewUrl)
    await fake.servers.put(started.previewUrl, "image/jpeg", preview!);
  const finished = await w.admin.mutation(chatMessages.finishFile, {
    chatId,
    fileId: started.fileId,
  });
  expect(allowed(finished)).toBeNull();
  return started.fileId;
}
const open = (w: ChatsWorld, address: string) => {
  expect(address.startsWith(`${SITE}${FILE_PATH}`)).toBe(true);
  return w.t.fetch(address.slice(SITE.length), { method: "GET" });
};

describe("files staff send", () => {
  it("takes none for a chat that cannot be answered", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    await w.t.run((ctx) =>
      ctx.db.patch("customerLineChats", chatId, { away: true }),
    );
    expect(
      allowed(
        await w.admin.mutation(chatMessages.startFile, {
          chatId,
          name: "offer.pdf",
          contentType: "application/pdf",
          size: 9,
        }),
      ),
    ).toEqual({ code: "LINE_CHAT_CLOSED" });
    expect(await w.rows("customerLineUploads")).toEqual([]);
  });

  it("sends text, photo and PDF in one push, and each code opens its one file", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const fileIds = [
      await upload(w, chatId, "pallet.jpg", "image/jpeg", 2_000_000, 90_000),
      await upload(w, chatId, "small.png", "image/png", 500),
      await upload(w, chatId, "ใบส่งของ.pdf", "application/pdf", 700),
    ];
    expect(await w.answer(chatId, { text: "Here it is.", fileIds })).toEqual({
      messageId: expect.any(String),
    });
    await w.now();
    expect(fake.servers.pushes).toHaveLength(1);
    const { to, messages } = fake.servers.pushes[0]!;
    expect(to).toBe(GROUP);
    expect(messages).toMatchObject([
      { type: "text", text: "Here it is." },
      { type: "image" },
      { type: "image" },
      { type: "text", text: expect.stringContaining("ใบส่งของ.pdf\n") },
    ]);
    const large = messages[1]!;
    const small = messages[2]!;
    const pdf = messages[3]!.text!.split("\n")[1]!;
    const sizes = await Promise.all(
      [
        large.originalContentUrl!,
        large.previewImageUrl!,
        small.originalContentUrl!,
        small.previewImageUrl!,
        pdf,
      ].map(async (address) => {
        const response = await open(w, address);
        return (await response.arrayBuffer()).byteLength;
      }),
    );
    expect(sizes).toEqual([2_000_000, 90_000, 500, 500, 700]);

    const response = await open(w, pdf);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/pdf",
      "x-robots-tag": "noindex",
      "x-content-type-options": "nosniff",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent("ใบส่งของ.pdf")}`,
    });
    expect(response.headers.has("x-amz-id")).toBe(false);

    // The codes are at LINE only: in no row, and in no work that is kept.
    const codes = [large, small]
      .flatMap((part) => [part.originalContentUrl!, part.previewImageUrl!])
      .concat(pdf)
      .map((address) => address.split("/").at(-1)!);
    const kept = JSON.stringify([
      await w.rows("customerLineFileRoutes"),
      await w.rows("customerLineMessages"),
      await w.t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      ),
    ]);
    for (const code of codes) expect(kept).not.toContain(code);
    expect(kept).toContain(fake.servers.pushes[0]!.key);
    expect(await w.thread(chatId)).toMatchObject([
      {
        kind: "IMAGE",
        state: "SENT",
        mine: true,
        by: "Fixture A",
        files: [
          { name: "pallet.jpg" },
          { name: "small.png" },
          { name: "ใบส่งของ.pdf" },
        ],
      },
      { from: "CUSTOMER" },
    ]);
  });

  it("opens nothing with another code, for a deleted message or a closed business", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const fileIds = [
      await upload(w, chatId, "plan.pdf", "application/pdf", 700),
    ];
    await w.answer(chatId, { fileIds });
    await w.now();
    const address = fake.servers.pushes[0]!.messages[0]!.text!.split("\n")[1]!;
    const [route] = await w.rows("customerLineFileRoutes");
    const opens = async (path: string) =>
      (await w.t.fetch(path, { method: "GET" })).status;
    const path = address.slice(SITE.length);
    expect(await opens(path)).toBe(200);
    for (const wrong of [
      `${path.slice(0, -1)}${path.endsWith("A") ? "B" : "A"}`,
      `${FILE_PATH}${route!.codeHash}`,
      `${FILE_PATH}${fileIds[0]}`,
      `${path}/1`,
      `${path}x`,
      FILE_PATH,
    ])
      expect(await opens(wrong)).toBe(404);

    // A code that leads to another business, or to what a customer sent.
    const patch = (fields: { ownerOrganizationId: Id<"organizations"> }) =>
      w.t.run((ctx) => ctx.db.patch(route!._id, fields));
    await patch({ ownerOrganizationId: w.orgB });
    expect(await opens(path)).toBe(404);
    await patch({ ownerOrganizationId: w.orgA });
    expect(await opens(path)).toBe(200);

    const company = (state: "ACTIVE" | "SUSPENDED") =>
      w.t.run((ctx) => ctx.db.patch(w.orgA, { status: state }));
    await company("SUSPENDED");
    expect(await opens(path)).toBe(404);
    await company("ACTIVE");
    await w.t.run((ctx) => ctx.db.delete(route!.messageId));
    expect(await opens(path)).toBe(404);
  });

  it("gives a second try codes of its own, and the first ones still open", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const fileIds = [await upload(w, chatId, "a.png", "image/png", 500)];
    fake.servers.answers.push.push(fake.servers.lost);
    await w.answer(chatId, { fileIds });
    await w.now();
    await w.pass(HOUR);
    const [first, second] = fake.servers.pushes;
    expect(second!.key).toBe(first!.key);
    const address = (push: typeof first) =>
      push!.messages[0]!.originalContentUrl!;
    expect(address(second)).not.toBe(address(first));
    for (const push of [first, second])
      expect((await open(w, address(push))).status).toBe(200);
    // LINE had the first one, and the customer got it once.
    expect(fake.servers.arrived).toHaveLength(1);
    expect((await w.thread(chatId))[0]).toMatchObject({ state: "SENT" });
  });

  it("takes only files LINE can show, and not too many", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const start = async (
      contentType: string,
      size: number,
      preview?: { contentType: string; size: number },
    ) => {
      const answer = allowed(
        await w.admin.mutation(chatMessages.startFile, {
          chatId,
          name: "x",
          contentType,
          size,
          ...(preview ? { preview } : {}),
        }),
      );
      return "code" in answer ? answer.code : "OK";
    };
    const jpeg = "image/jpeg";
    expect(await start("image/webp", 10)).toBe("INVALID_FILE");
    expect(await start("text/html", 10)).toBe("INVALID_FILE");
    expect(await start(jpeg, CHAT_LIMITS.photoBytes + 1)).toBe("INVALID_FILE");
    expect(await start("application/pdf", CHAT_LIMITS.pdfBytes + 1)).toBe(
      "INVALID_FILE",
    );
    expect(await start(jpeg, 0)).toBe("INVALID_FILE");
    expect(await start(jpeg, CHAT_LIMITS.previewBytes + 1)).toBe(
      "PREVIEW_NEEDED",
    );
    const large = { contentType: jpeg, size: CHAT_LIMITS.previewBytes + 1 };
    expect(await start(jpeg, 2_000_000, large)).toBe("INVALID_FILE");
    expect(await w.rows("customerLineUploads")).toEqual([]);

    const fileIds: Id<"customerLineUploads">[] = [];
    for (let i = 0; i < 5; i += 1)
      fileIds.push(await upload(w, chatId, `${i}.png`, "image/png", 10));
    expect(await w.answer(chatId, { fileIds })).toEqual({
      code: "TOO_MANY_FILES",
    });
    for (let i = 5; i < 300; i += 1) await start(jpeg, 10);
    expect(await start(jpeg, 10)).toBe("TOO_OFTEN");
    await w.pass(DAY + MINUTE);
    expect(await start(jpeg, 10)).toBe("OK");
  });

  it("takes only one's own finished upload for the same chat", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    await w.hear(sends({ type: "text", text: "Alone" }));
    const person = (await w.chatRow(ALICE))._id;
    const mine = await upload(w, chatId, "a.png", "image/png", 10);
    const expired = { code: "UPLOAD_EXPIRED" };
    expect(await w.answer(person, { fileIds: [mine] })).toEqual(expired);
    expect(await w.answer(chatId, { fileIds: [mine] }, w.second)).toEqual(
      expired,
    );
    const started = allowed(
      await w.admin.mutation(chatMessages.startFile, {
        chatId,
        name: "b.png",
        contentType: "image/png",
        size: 10,
      }),
    );
    if ("code" in started) throw new Error("Expected an upload");
    // Its bytes never arrived.
    expect(await w.answer(chatId, { fileIds: [started.fileId] })).toEqual(
      expired,
    );
    expect(await w.answer(chatId, { fileIds: [mine] })).toHaveProperty(
      "messageId",
    );
    // A file goes with one answer.
    expect(await w.answer(chatId, { fileIds: [mine] })).toEqual(expired);
  });
});
