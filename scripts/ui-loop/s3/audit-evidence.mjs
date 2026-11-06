// Freeze only audit read scope and path mapping. The shared rubric/scorer are unchanged.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export function auditInputs(dir, model, group) {
  const originalPath = resolve(dir, `prompt-${model}-g${group}.md`);
  const original = readFileSync(originalPath, "utf8");
  const boundaryPath = resolve(dir, "frozen-boundary.json");
  let prompt = original;
  let cwd = process.cwd();
  let identitySha256;
  if (existsSync(boundaryPath)) {
    const boundary = JSON.parse(readFileSync(boundaryPath, "utf8"));
    cwd = boundary.bundle;
    const identityBytes = readFileSync(resolve(cwd, "identity.json"));
    identitySha256 = hash(identityBytes);
    if (identitySha256 !== boundary.bundleIdentitySha256)
      throw Error("Frozen baseline identity changed");
    const identity = JSON.parse(identityBytes);
    for (const [path, digest] of Object.entries(identity.files))
      if (hash(readFileSync(resolve(cwd, path))) !== digest)
        throw Error(`Frozen audit evidence changed: ${path}`);
    // Absolute evidence/schema paths are mapped; all relative paths resolve from
    // the bundle cwd. Preserve original prompt files and all grading language.
    prompt = original.replaceAll(process.cwd() + "/", cwd + "/");
    prompt = prompt.replace(
      "## Read first (read-only; you may open any file in this repository)",
      "## Read first (read-only; you may open only files in the frozen evidence bundle)",
    );
    prompt = `Binding read scope: ${cwd} ONLY. This immutable evidence bundle contains source commit ${identity.sourceCommit} and its captured build ${identity.buildId}. Resolve all relative paths and imports inside it. Do not read the live worktree, sibling directories, git history, external sources, prior audit results, or implementer notes. Cite original repository-relative file paths and line numbers. The read-scope/path mapping does not change any rubric, benchmark, decision, screen or score instruction.\n\n${prompt}`;
  } else if (dir.endsWith("/loop-0")) {
    throw Error("Baseline audits require the immutable source-evidence bundle");
  }
  const images = [...prompt.matchAll(/^\d+\. (.+\.png)$/gm)].map((m) => m[1]);
  if (!images.length || images.length > 12) throw Error("Expected 1–12 images");
  const screens = [...prompt.matchAll(/^### Screen `([^`]+)`/gm)].map(
    (m) => m[1],
  );
  const schema = resolve(cwd, "scripts/ui-loop/audit.schema.json");
  return {
    prompt,
    images,
    screens,
    cwd,
    schema,
    provenance: {
      originalPromptSha256: hash(original),
      mappedPromptSha256: hash(prompt),
      identitySha256,
      readScope: cwd,
      scopeEnforcement:
        model === "sol"
          ? "Codex read-only CLI sandbox plus explicit exclusive evidence read instruction; not an OS-level read jail"
          : "Kiro trust-all-tools with explicit exclusive evidence read/write instructions and frozen-bundle cwd; no CLI or OS read sandbox claimed",
      images: Object.fromEntries(images.map((p) => [p, hash(readFileSync(p))])),
    },
  };
}
export function validateScreens(raw, screens) {
  const actual = raw.screens?.map((s) => s.id).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...screens].sort()))
    throw Error("Missing, duplicate or unexpected audit screen");
  return actual;
}
