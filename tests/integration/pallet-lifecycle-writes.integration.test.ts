import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Pallet status and retirement fields are written only through
 * `palletStatusPatch` and `palletRetirementPatch`
 * (`convex/model/finishedGoods/palletLifecycle.ts`), so `statusChangedAt`,
 * `storedAt` and `retirementKind` never drift from the status they describe.
 * This scans every pallet insert, patch and replace in production Convex code.
 */
const ROOT = process.cwd();
const TABLE = "finishedGoodsPallets";
const WRITES = new Set(["insert", "patch", "replace"]);
const LIFECYCLE_FIELDS = new Set([
  "status",
  "statusChangedAt",
  "storedAt",
  "retiredAt",
  "retirementKind",
  "retirementReason",
]);

interface PalletWrite {
  readonly at: string;
  readonly problems: readonly string[];
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === "_generated" ? [] : sourceFiles(path);
    return entry.name.endsWith(".ts") &&
      !/\.(test|spec)\.ts$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
      ? [path]
      : [];
  });
}

function propertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

/** Problems in one write payload: inline lifecycle fields or unverifiable spreads. */
function payloadProblems(payload: ts.Expression): string[] {
  if (!ts.isObjectLiteralExpression(payload))
    return ["payload is not an object literal"];
  const problems: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) {
          const spread = property.expression;
          if (ts.isIdentifier(spread) || ts.isPropertyAccessExpression(spread))
            problems.push(`spreads ${spread.getText()}`);
          continue;
        }
        const name =
          property.name === undefined ? null : propertyName(property.name);
        if (name === null) problems.push("computed property name");
        else if (LIFECYCLE_FIELDS.has(name)) problems.push(`inline ${name}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(payload);
  return problems;
}

function palletWrites(file: string, text: string): PalletWrite[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: PalletWrite[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      WRITES.has(node.expression.name.text) &&
      node.arguments.length >= 2 &&
      ts.isStringLiteralLike(node.arguments[0]!) &&
      node.arguments[0].text === TABLE
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push({
        at: `${file}:${line + 1}`,
        problems: payloadProblems(node.arguments[node.arguments.length - 1]!),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("pallet lifecycle writes", () => {
  it("rejects inline status and retirement fields, including hidden ones", () => {
    const fixture = `
      await db.insert("finishedGoodsPallets", { code, status: "STORED" });
      await db.patch("finishedGoodsPallets", id, { retiredAt: now });
      await db.patch("finishedGoodsPallets", id, { ...compact({ status }) });
      await db.patch("finishedGoodsPallets", id, {
        ...(stored ? { storedAt: now } : {}),
      });
      await db.patch("finishedGoodsPallets", id, { ...fields });
      await db.replace("finishedGoodsPallets", id, doc);
      await db.patch("finishedGoodsPallets", id, { ["status"]: "STORED" });
    `;
    expect(
      palletWrites("fixture.ts", fixture).map((write) => write.problems),
    ).toEqual([
      ["inline status"],
      ["inline retiredAt"],
      ["inline status"],
      ["inline storedAt"],
      ["spreads fields"],
      ["payload is not an object literal"],
      ["computed property name"],
    ]);
  });

  it("accepts writes through the lifecycle helpers", () => {
    const fixture = `
      await db.insert("finishedGoodsPallets", {
        code,
        ...palletStatusPatch("AWAITING_MEASUREMENT", Date.now()),
        ...created(ctx),
      });
      await db.patch("finishedGoodsPallets", id, {
        placementId: undefined,
        ...palletStatusPatch(status, now, pallet),
        ...palletRetirementPatch("SHIPPED", now),
        ...stamp(ctx),
      });
      await db.patch("finishedGoodsPlacements", id, { status: "RELEASED" });
    `;
    expect(palletWrites("fixture.ts", fixture)).toEqual([
      { at: "fixture.ts:2", problems: [] },
      { at: "fixture.ts:7", problems: [] },
    ]);
  });

  it("finds no production pallet write that skips the helpers", () => {
    const writes = sourceFiles(join(ROOT, "convex")).flatMap((file) =>
      palletWrites(relative(ROOT, file), readFileSync(file, "utf8")),
    );
    // The scan must keep seeing the real write sites, or it proves nothing.
    expect(writes.length).toBeGreaterThanOrEqual(15);
    expect(writes.filter((write) => write.problems.length > 0)).toEqual([]);
  });
});
