import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { recordChatMessage } from "../../convex/lib/chatMessages";
import { tenantWriter } from "../../convex/lib/staffLineBindings";
import {
  ADMIN,
  LINE_A,
  MEMBER_B,
  api,
  fixture,
  link,
} from "./staff-line-fixture";

/**
 * Chat text is never shown on a screen or returned by a public function
 * (5.16). The table is named only where it is defined, written, read for
 * internal context or deleted; a module that reads text back must be
 * internal and reviewed into READERS.
 */
const ROOT = process.cwd();
/** Files that name the table as a string (the schema uses a property key). */
const TABLE_OWNERS = [
  "convex/chat/retention.ts",
  "convex/lib/chatMessages.ts",
  "convex/lib/schemaPolicy.ts",
];
/** Internal-only modules allowed to call recentChatMessages. */
const READERS: string[] = [
  // An agent's 30-minute context (5.9); sent only to the agent's provider.
  "convex/chat/context.ts",
];
const PUBLIC_CONSTRUCTORS =
  /\b(queryWithOrg|mutationWithOrg|actionWithOrg|query|mutation|action|httpAction)\s*\(/;

const convexSources = (directory = join(ROOT, "convex")): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === "_generated" ? [] : convexSources(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)
      ? [relative(ROOT, path)]
      : [];
  });

describe("chat text privacy", () => {
  const sources = convexSources().map((path) => ({
    path,
    text: readFileSync(join(ROOT, path), "utf8"),
  }));

  it("names the chatMessages table only in its owners", () => {
    const naming = sources
      .filter(({ text }) => /["'`]chatMessages["'`]/.test(text))
      .map(({ path }) => path)
      .sort();
    expect(naming).toEqual([...TABLE_OWNERS].sort());
  });

  it("reads text back only in reviewed internal modules", () => {
    const readers = sources
      .filter(
        ({ path, text }) =>
          path !== "convex/lib/chatMessages.ts" &&
          /\brecentChatMessages\b/.test(text),
      )
      .map(({ path }) => path);
    expect(readers).toEqual(READERS);
    for (const path of READERS)
      expect(
        PUBLIC_CONSTRUCTORS.test(
          sources.find((source) => source.path === path)!.text,
        ),
      ).toBe(false);
  });

  it("returns no stored text from the Staff LINE public functions", async () => {
    const f = await fixture();
    const { nonce } = await link(f, LINE_A, MEMBER_B);
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    const binding = (await f.bindings()).find((row) => row.state === "active")!;
    const marker = "PRIVATE-CHAT-MARKER-5.16";
    await f.t.run(async (ctx) => {
      const tdb = tenantWriter(ctx.db, f.world.orgA);
      for (const direction of ["in", "out"] as const)
        await recordChatMessage(tdb, {
          bindingId: binding._id,
          direction,
          text: marker,
          agent: marker,
        });
    });
    const admin = f.t.withIdentity(ADMIN);
    const member = f.t.withIdentity(MEMBER_B);
    const results = [
      await admin.query(api.status, {}),
      await admin.query(api.linkedPeople, {}),
      await admin.query(api.context, {}),
      await member.query(api.context, {}),
      await member.query(api.status, {}),
    ];
    expect(results.some((result) => result.ok)).toBe(true);
    expect(JSON.stringify(results)).not.toContain(marker);
  });
});
