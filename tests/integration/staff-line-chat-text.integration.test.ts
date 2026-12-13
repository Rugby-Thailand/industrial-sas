import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import { TAB_BUTTONS } from "../../convex/model/chat/menuLayout";
import { ADMIN, LINE_A, api, fixture } from "./staff-line-fixture";

const question = Object.values(TAB_BUTTONS)
  .flat()
  .find((button) => button.id === "stock.space")!.question.en;

async function linkedFixture() {
  const f = await fixture();
  await f.linkA();
  return f;
}
const messages = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.t.run((ctx) => ctx.db.query("chatMessages").collect());

describe("Staff LINE chat text", () => {
  it("keeps the typed question and the accepted answer as readable text", async () => {
    const f = await linkedFixture();
    await f.post([f.text(LINE_A, question)]);
    const rows = await messages(f);
    expect(rows.map((row) => row.direction)).toEqual(["in", "out"]);
    expect(rows[0]!.text).toBe(question);
    expect(rows[1]!.text.length).toBeGreaterThan(0);
    // Readable words only: no links, postback data or reply handles.
    expect(rows[1]!.text).not.toMatch(/https?:|=|reply\d/);
    expect(rows.every((row) => row.membershipId === f.membershipA)).toBe(true);
  });

  it("keeps no answer that LINE refused", async () => {
    const f = await linkedFixture();
    f.line.replyStatus.push(400);
    await f.post([f.text(LINE_A, question)]);
    expect((await messages(f)).map((row) => row.direction)).toEqual(["in"]);
  });

  it("keeps no text for an unlinked person", async () => {
    const f = await fixture();
    await f.post([f.text(LINE_A, question)]);
    expect(await messages(f)).toEqual([]);
  });

  it("deletes both directions at unlink", async () => {
    const f = await linkedFixture();
    await f.post([f.text(LINE_A, question)]);
    expect(await messages(f)).toHaveLength(2);
    const [binding] = await f.bindings();
    await f.t
      .withIdentity(ADMIN)
      .mutation(api.unlinkMember, { bindingId: binding!._id });
    await f.t.mutation(internal.chat.retention.purgeUnlinked, {
      orgId: f.world.orgA,
    });
    expect(await messages(f)).toEqual([]);
  });
});
