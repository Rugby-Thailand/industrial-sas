import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Pallet status and retirement fields are written only through
 * `palletStatusPatch` and `palletRetirementPatch`
 * (`convex/model/finishedGoods/palletLifecycle.ts`), so `statusChangedAt`,
 * `storedAt` and `retirementKind` never drift from the status they describe.
 *
 * Every insert, patch and replace in production Convex code is checked:
 * - The table comes from a string literal, a `const` holding one, or a
 *   parameter typed as string literals. A pallet write's payload must be an
 *   object literal whose top-level keys skip the lifecycle fields, and whose
 *   spreads are the approved helpers, `compact({...})`, object literals or
 *   conditionals of those.
 * - A database write whose table cannot be resolved must pass the same
 *   payload check, or be one of the reviewed generic writers below.
 */
const ROOT = process.cwd();
const TABLE = "finishedGoodsPallets";
const WRITES = new Set(["insert", "patch", "replace"]);
/** Receivers that are database handles even when the table is a variable. */
const DB_HANDLES = new Set(["db", "tenantDb", "port"]);
const LIFECYCLE_FIELDS = new Set([
  "status",
  "statusChangedAt",
  "storedAt",
  "retiredAt",
  "retirementKind",
  "retirementReason",
]);
const LIFECYCLE = "convex/model/finishedGoods/palletLifecycle";
const COMMANDS = "convex/finishedGoods/commands";
/** The feature's root re-exports the same helpers to other features. */
const FINISHED_GOODS = "convex/finishedGoods";
/** Spreads that never carry an inline lifecycle field, by exporting module. */
const APPROVED_SPREADS = new Set([
  `${LIFECYCLE}#palletStatusPatch`,
  `${LIFECYCLE}#palletRetirementPatch`,
  `${LIFECYCLE}#palletReturnPatch`,
  `${COMMANDS}#stamp`,
  `${COMMANDS}#created`,
  `${FINISHED_GOODS}#stamp`,
  `${FINISHED_GOODS}#created`,
]);
/** Drops undefined values only, so its object-literal argument is checked. */
const COMPACT = new Set([`${COMMANDS}#compact`, `${FINISHED_GOODS}#compact`]);

/**
 * Writers whose table and payload are parameters: they forward writes that
 * are checked where they are made. Counts are exact, so a new unverifiable
 * write fails here until it is reviewed.
 */
const REVIEWED_GENERIC_WRITERS: Readonly<Record<string, number>> = {
  // The tenant write port and the storage ports under it.
  "convex/lib/tenantDb.ts": 3,
  "convex/lib/tenantStorage.ts": 3,
  "convex/lib/tenantRequestTargets.ts": 3,
  // Projection and search wrappers that record a caller's write, then forward it.
  "convex/lib/finishedGoodsSummary.ts": 3,
  "convex/lib/searchIndexWrites.ts": 3,
  // Master-data rows and HR organisation rows, never pallets.
  "convex/lib/masterDataStore.ts": 2,
  "convex/hr/org.ts": 2,
  // Raw backfill and sweep progress rows, patched by ID.
  "convex/finishedGoods/searchIndexBackfill.ts": 1,
  "convex/storageLayouts/zoneOccupancyBackfill.ts": 1,
  // Deletes a whole warehouse, its pallets with everything that counts them.
  "convex/onboarding/deleteWarehouse.ts": 1,
  // Records a stock command's writes, then forwards them.
  "convex/stock/recorder.ts": 3,
  // Forgets what it has read of a record, then forwards the write to it.
  "convex/stock/readOnce.ts": 3,
  // Puts back the fields a stock command changed, and ends the placements,
  // moves and plans it made. Pallets it made end through the helpers.
  "convex/stock/undoing.ts": 3,
};

interface Finding {
  readonly at: string;
  readonly kind: "pallet" | "unresolved";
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

function unwrap(expression: ts.Expression): ts.Expression {
  let node = expression;
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    node = node.expression;
  return node;
}

/** Local import name → `<repo path without extension>#<exported name>`. */
function importsOf(source: ts.SourceFile, file: string) {
  const found = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.importClause?.isTypeOnly
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const target = posix.join(
      dirname(file).split(sep).join("/"),
      statement.moduleSpecifier.text,
    );
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue;
      const exported = (element.propertyName ?? element.name).text;
      found.set(element.name.text, `${target}#${exported}`);
    }
  }
  return found;
}

/** `const NAME = "text"` declarations; a name declared any other way is unknown. */
function constantsOf(source: ts.SourceFile) {
  const found = new Map<string, string | null>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const initializer = node.initializer && unwrap(node.initializer);
      const value =
        ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const &&
        initializer &&
        ts.isStringLiteralLike(initializer)
          ? initializer.text
          : null;
      const known = found.get(node.name.text);
      found.set(
        node.name.text,
        known === undefined || known === value ? value : null,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function literalTypes(type: ts.TypeNode | undefined): string[] | null {
  if (!type) return null;
  const members = ts.isUnionTypeNode(type) ? type.types : [type];
  const tables: string[] = [];
  for (const member of members) {
    if (!ts.isLiteralTypeNode(member) || !ts.isStringLiteral(member.literal))
      return null;
    tables.push(member.literal.text);
  }
  return tables;
}

/** The tables a write's first argument can name, or null when unknown. */
function tablesOf(
  argument: ts.Expression,
  constants: ReadonlyMap<string, string | null>,
): string[] | null {
  const table = unwrap(argument);
  if (ts.isStringLiteralLike(table)) return [table.text];
  if (!ts.isIdentifier(table)) return null;
  for (let node: ts.Node = table; node.parent; node = node.parent) {
    if (!ts.isFunctionLike(node.parent)) continue;
    const parameter = node.parent.parameters.find(
      (candidate) =>
        ts.isIdentifier(candidate.name) && candidate.name.text === table.text,
    );
    if (parameter) return literalTypes(parameter.type);
  }
  const value = constants.get(table.text);
  return value ? [value] : null;
}

function propertyName(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  )
    return name.text;
  return null;
}

function payloadChecker(imports: ReadonlyMap<string, string>) {
  const objectProblems = (object: ts.ObjectLiteralExpression): string[] =>
    object.properties.flatMap((property) => {
      if (ts.isSpreadAssignment(property))
        return spreadProblems(property.expression);
      const name = property.name ? propertyName(property.name) : null;
      if (name === null) return ["computed property name"];
      return LIFECYCLE_FIELDS.has(name) ? [`inline ${name}`] : [];
    });
  const spreadProblems = (expression: ts.Expression): string[] => {
    const spread = unwrap(expression);
    if (ts.isObjectLiteralExpression(spread)) return objectProblems(spread);
    if (ts.isConditionalExpression(spread))
      return [
        ...spreadProblems(spread.whenTrue),
        ...spreadProblems(spread.whenFalse),
      ];
    if (
      ts.isBinaryExpression(spread) &&
      spread.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    )
      return spreadProblems(spread.right);
    if (ts.isCallExpression(spread) && ts.isIdentifier(spread.expression)) {
      const helper = imports.get(spread.expression.text);
      if (helper && APPROVED_SPREADS.has(helper)) return [];
      const argument = spread.arguments[0] && unwrap(spread.arguments[0]);
      if (
        helper !== undefined &&
        COMPACT.has(helper) &&
        spread.arguments.length === 1 &&
        argument &&
        ts.isObjectLiteralExpression(argument)
      )
        return objectProblems(argument);
    }
    return [`spreads ${spread.getText()}`];
  };
  return (payload: ts.Expression): string[] => {
    const object = unwrap(payload);
    return ts.isObjectLiteralExpression(object)
      ? objectProblems(object)
      : ["payload is not an object literal"];
  };
}

function auditWrites(file: string, text: string): Finding[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const constants = constantsOf(source);
  const problemsOf = payloadChecker(importsOf(source, file));
  const found: Finding[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      WRITES.has(node.expression.name.text) &&
      node.arguments.length >= 2
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      const at = `${file}:${line + 1}`;
      const payload = node.arguments[node.arguments.length - 1]!;
      const tables = tablesOf(node.arguments[0]!, constants);
      const receiver = node.expression.expression;
      const handle = ts.isPropertyAccessExpression(receiver)
        ? receiver.name.text
        : ts.isIdentifier(receiver)
          ? receiver.text
          : "";
      if (tables?.includes(TABLE))
        found.push({ at, kind: "pallet", problems: problemsOf(payload) });
      else if (tables === null && DB_HANDLES.has(handle)) {
        const problems = problemsOf(payload);
        if (problems.length)
          found.push({
            at,
            kind: "unresolved",
            problems: ["table unresolved", ...problems],
          });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const FIXTURE = "convex/finishedGoods/fixture.ts";
const problems = (text: string) =>
  auditWrites(FIXTURE, text).map(({ kind, problems }) => [kind, ...problems]);

describe("pallet lifecycle writes", () => {
  it("rejects inline lifecycle fields, including hidden ones", () => {
    expect(
      problems(`
        import { compact } from "./commands";
        await db.insert("finishedGoodsPallets", { code, status: "STORED" });
        await db.patch("finishedGoodsPallets", id, { retiredAt: now });
        await db.patch("finishedGoodsPallets", id, { ...compact({ status }) });
        await db.patch("finishedGoodsPallets", id, {
          ...(stored ? { storedAt: now } : {}),
        });
        await db.patch("finishedGoodsPallets", id, { ["status"]: "STORED" });
      `),
    ).toEqual([
      ["pallet", "inline status"],
      ["pallet", "inline retiredAt"],
      ["pallet", "inline status"],
      ["pallet", "inline storedAt"],
      ["pallet", "computed property name"],
    ]);
  });

  it("rejects spreads and payloads it cannot verify", () => {
    expect(
      problems(`
        import { compact } from "./commands";
        import { palletStatusPatch } from "./somewhereElse";
        await db.patch("finishedGoodsPallets", id, { ...makePatch(status) });
        await db.patch("finishedGoodsPallets", id, { ...(on ? fields : {}) });
        await db.patch("finishedGoodsPallets", id, { ...compact(fields) });
        await db.patch("finishedGoodsPallets", id, { ...fields });
        await db.patch("finishedGoodsPallets", id, { ...(on || fields) });
        await db.patch("finishedGoodsPallets", id, {
          ...palletStatusPatch("STORED", now),
        });
        await db.replace("finishedGoodsPallets", id, doc);
      `),
    ).toEqual([
      ["pallet", "spreads makePatch(status)"],
      ["pallet", "spreads fields"],
      ["pallet", "spreads compact(fields)"],
      ["pallet", "spreads fields"],
      ["pallet", "spreads on || fields"],
      ["pallet", 'spreads palletStatusPatch("STORED", now)'],
      ["pallet", "payload is not an object literal"],
    ]);
  });

  it("resolves table constants and literal-typed parameters", () => {
    expect(
      problems(`
        const PALLETS = "finishedGoodsPallets";
        const UNITS = "finishedGoodsPallets" as const;
        await db.patch(PALLETS, id, { status: "STORED" });
        await db.insert(UNITS, { status: "STORED" });
        async function write(table: "finishedGoodsPallets" | "storageZones") {
          await db.patch(table, id, { status: "STORED" });
        }
      `),
    ).toEqual([
      ["pallet", "inline status"],
      ["pallet", "inline status"],
      ["pallet", "inline status"],
    ]);
  });

  it("rejects a database write whose table and payload it cannot verify", () => {
    expect(
      problems(`
        let table = pick();
        await ctx.tenantDb.patch(table, id, { status: "STORED" });
        await ctx.db.patch(row._id, fields);
        await ctx.db.patch(row._id, { ...(done ? fields : {}) });
      `),
    ).toEqual([
      ["unresolved", "table unresolved", "inline status"],
      ["unresolved", "table unresolved", "payload is not an object literal"],
      ["unresolved", "table unresolved", "spreads fields"],
    ]);
  });

  it("accepts writes through the lifecycle helpers and verifiable spreads", () => {
    expect(
      auditWrites(
        FIXTURE,
        `
        import { compact, created, stamp as touch } from "./commands";
        import {
          palletRetirementPatch,
          palletStatusPatch,
        } from "../model/finishedGoods/palletLifecycle";
        await db.insert("finishedGoodsPallets", {
          code,
          ...compact({ weightKg }),
          ...(firstId ? { packingBatchId: firstId } : {}),
          ...palletStatusPatch("AWAITING_MEASUREMENT", Date.now()),
          ...created(ctx),
        });
        await db.patch("finishedGoodsPallets", id, {
          placementId: undefined,
          ...(ready && { fillPercent }),
          ...palletStatusPatch(status, now, pallet),
          ...palletRetirementPatch("SHIPPED", now),
          ...touch(ctx),
        });
        await db.patch("finishedGoodsPlacements", id, { status: "RELEASED" });
        async function restore(table: "storageZones" | "storageFloors") {
          await ctx.tenantDb.replace(table, id, fields);
        }
        await ctx.db.patch(row._id, { processed: count });
        name.replace(/\\s+/g, " ");
      `,
      ),
    ).toEqual([
      { at: `${FIXTURE}:7`, kind: "pallet", problems: [] },
      { at: `${FIXTURE}:14`, kind: "pallet", problems: [] },
    ]);
  });

  it("finds no production write that skips the helpers", () => {
    const findings = sourceFiles(join(ROOT, "convex")).flatMap((file) =>
      auditWrites(relative(ROOT, file), readFileSync(file, "utf8")),
    );
    const pallet = findings.filter((finding) => finding.kind === "pallet");
    // The scan must keep seeing the real write sites, or it proves nothing.
    expect(pallet.length).toBeGreaterThanOrEqual(17);
    expect(pallet.filter((finding) => finding.problems.length)).toEqual([]);
    const unresolved: Record<string, number> = {};
    for (const finding of findings)
      if (finding.kind === "unresolved") {
        const file = finding.at.replace(/:\d+$/, "");
        unresolved[file] = (unresolved[file] ?? 0) + 1;
      }
    expect(unresolved).toEqual(REVIEWED_GENERIC_WRITERS);
  });
});
