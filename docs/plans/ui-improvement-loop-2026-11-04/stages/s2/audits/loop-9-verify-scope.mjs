import ts from "typescript";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const base = "5d5321e82ee81d9366c120115757c0d2727fc459";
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
const results = app.map((path) => {
  const before = execFileSync("git", ["show", `${base}:${path}`], {
    encoding: "utf8",
  });
  const after = readFileSync(path, "utf8");
  const a = callbacks(before, path),
    b = callbacks(after, path);
  if (path.endsWith("JobScanScreen.tsx")) {
    const normalize = (v) => v.replaceAll('.join(" · ")', '.join(" ")');
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      if (JSON.stringify(a.map(normalize)) !== JSON.stringify(b.map(normalize)))
        throw Error("Unexpected intake callback change");
      return {
        path,
        beforeSha256: sha(before),
        afterSha256: sha(after),
        nonRenderCallbacks: a.length,
        allNonRenderCallbacksEqual: false,
        exception:
          "Existing blocker fragment join changes space to middot only; normalized AST equality passed.",
      };
    }
  }
  if (JSON.stringify(a) !== JSON.stringify(b))
    throw Error(`Non-render callback change: ${path}`);
  return {
    path,
    beforeSha256: sha(before),
    afterSha256: sha(after),
    nonRenderCallbacks: a.length,
    allNonRenderCallbacksEqual: true,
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
for (const locale of ["en", "th"]) {
  const path = `messages/${locale}.json`,
    a = JSON.parse(
      execFileSync("git", ["show", `${base}:${path}`], { encoding: "utf8" }),
    ),
    b = JSON.parse(readFileSync(path, "utf8"));
  for (const key of Object.keys(a))
    if (key !== "JobScan" && JSON.stringify(a[key]) !== JSON.stringify(b[key]))
      throw Error(`Foreign namespace ${key}`);
  const keys = [
    ...new Set([...Object.keys(a.JobScan), ...Object.keys(b.JobScan)]),
  ].filter(
    (k) => JSON.stringify(a.JobScan[k]) !== JSON.stringify(b.JobScan[k]),
  );
  translationChanges[locale] = keys;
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
  "output/ui-loop/s2/loop-9/scope-verification.json",
  JSON.stringify(receipt, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    applicationFiles: results.length,
    unchangedCore: defaults.length,
    translationChanges,
  }),
);
