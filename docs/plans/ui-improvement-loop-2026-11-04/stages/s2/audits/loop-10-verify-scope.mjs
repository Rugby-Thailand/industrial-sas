import ts from "typescript";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const base = "d891c4883b99a2b412b9fd487572d583a9598339";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const paths = execFileSync("git", ["diff", "--name-only", base], {
  encoding: "utf8",
})
  .trim()
  .split("\n");
const printer = ts.createPrinter({ removeComments: true });
function callbacks(text, path) {
  const file = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const result = [];
  const hasJsx = (n) =>
    ts.isJsxElement(n) ||
    ts.isJsxSelfClosingElement(n) ||
    ts.isJsxFragment(n) ||
    Boolean(ts.forEachChild(n, hasJsx));
  function walk(n) {
    if (
      (ts.isArrowFunction(n) ||
        ts.isFunctionExpression(n) ||
        ts.isFunctionDeclaration(n)) &&
      !hasJsx(n)
    )
      result.push(printer.printNode(ts.EmitHint.Unspecified, n, file));
    ts.forEachChild(n, walk);
  }
  walk(file);
  return result.sort();
}
const app = paths.filter((p) => p.startsWith("src/") && !p.includes(".test."));
const approvedAdded = {
  "src/features/finishedGoods/jobScan/JobScanRecordEditor.tsx": [
    "(field) => !ticket.values[field]?.trim()",
  ],
  "src/features/finishedGoods/jobScan/JobScanRecordRow.tsx": [
    "() => {\n    afterMenuClose.current = onEdit;\n}",
  ],
};
const results = app.map((path) => {
  const before = execFileSync("git", ["show", `${base}:${path}`], {
      encoding: "utf8",
    }),
    after = readFileSync(path, "utf8");
  const a = callbacks(before, path),
    b = callbacks(after, path),
    removed = [...a],
    added = [];
  for (const value of b) {
    const i = removed.indexOf(value);
    if (i < 0) added.push(value);
    else removed.splice(i, 1);
  }
  if (
    removed.length ||
    JSON.stringify(added) !== JSON.stringify(approvedAdded[path] ?? [])
  )
    throw Error(`Unexpected callback delta: ${path}`);
  return {
    path,
    beforeSha256: sha(before),
    afterSha256: sha(after),
    existingNonRenderCallbacks: a.length,
    allExistingNonRenderCallbacksPreserved: true,
    approvedAdded: approvedAdded[path] ?? [],
  };
});
const unchanged = [
  "src/features/finishedGoods/jobScan/useStillPhotoCamera.ts",
  "src/features/finishedGoods/CameraFrame.tsx",
  "src/features/finishedGoods/useBarcodeCamera.ts",
  "src/features/finishedGoods/barcodeDecoder.ts",
  "src/features/finishedGoods/jobScan/ticketDraft.ts",
  "src/features/finishedGoods/barcodeImage.ts",
];
const defaults = unchanged.map((path) => {
  const before = execFileSync("git", ["show", `${base}:${path}`]);
  const after = readFileSync(path);
  if (!before.equals(after))
    throw Error(`Unchanged API/lifecycle changed: ${path}`);
  return { path, sha256: sha(after), exactBytesEqual: true };
});
const translationChanges = {};
function changes(a, b, p = "") {
  const result = [];
  for (const key of new Set([
    ...Object.keys(a ?? {}),
    ...Object.keys(b ?? {}),
  ])) {
    const path = p ? `${p}.${key}` : key;
    if (
      a?.[key] &&
      b?.[key] &&
      typeof a[key] === "object" &&
      typeof b[key] === "object"
    )
      result.push(...changes(a[key], b[key], path));
    else if (JSON.stringify(a?.[key]) !== JSON.stringify(b?.[key]))
      result.push(path);
  }
  return result.sort();
}
for (const locale of ["en", "th"]) {
  const path = `messages/${locale}.json`,
    a = JSON.parse(
      execFileSync("git", ["show", `${base}:${path}`], { encoding: "utf8" }),
    ),
    b = JSON.parse(readFileSync(path, "utf8"));
  const actual = changes(a, b),
    expected = [
      "JobScan.manual",
      "JobScan.noCorrectionChanges",
      ...(locale === "th" ? ["FinishedGoods.packageScan.reviewSummary"] : []),
    ].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw Error(`Translation scope changed ${locale}: ${actual}`);
  translationChanges[locale] = actual;
}
const receipt = {
  base,
  files: results,
  preservedCameraDecoderAndNumericDefaults: defaults,
  translationChanges,
  backendFilesChanged: paths.filter((p) => p.startsWith("convex/")),
  limit:
    "AST equality verifies non-render functions/callbacks only. JSX event placement, rendering, focus, layout and navigation still require actual caller/runtime tests; this is not a behavior or gate pass.",
};
if (receipt.backendFilesChanged.length) throw Error("Backend changed");
writeFileSync(
  "output/ui-loop/s2/loop-10/scope-verification.json",
  JSON.stringify(receipt, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    applicationFiles: results.length,
    unchangedCore: defaults.length,
    translationChanges,
  }),
);
