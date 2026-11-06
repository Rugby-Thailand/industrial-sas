// Provenance and completeness checks only. Scoring remains in the frozen harness.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
export const blindGuard =
  "Inspect every attached/listed image as pixels. Do not read earlier scores, other auditors' outputs, implementer notes, changes files, ledger, git diff, secrets, or environment files. Do not run other agents or models. Report any inability to inspect image pixels honestly.";
const hashFile = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
export function auditInputs(dir, model, group) {
  const path = resolve(dir, `prompt-${model}-g${group}.md`);
  const frozenPrompt = readFileSync(path, "utf8");
  const identityPath = resolve(dir, "source-identity.json");
  const identity = JSON.parse(readFileSync(identityPath, "utf8"));
  const sourceRoot = resolve(dir, "source");
  for (const file of identity.files)
    if (hashFile(resolve(sourceRoot, file.path)) !== file.sha256)
      throw Error(`Frozen source changed: ${file.path}`);
  // Only source paths are relocated. The frozen grading instructions,
  // benchmark, decisions, screen descriptions and images remain verbatim.
  const relocated = frozenPrompt.replace(
    /Source for these screens: (.+)\. Use it to confirm/,
    (_, paths) =>
      `Source for these screens: ${paths
        .split(", ")
        .map((p) => resolve(sourceRoot, p))
        .join(", ")}. Use it to confirm`,
  );
  const prompt = `Source evidence is frozen at commit ${identity.sourceCommit}, application SHA-256 ${identity.appHash}. Read all application source, imports and tests only under ${sourceRoot}; the live worktree may contain later work. Cite the original repository-relative file paths and line numbers. Do not inspect live src/, messages/ or convex/ files. Product, rubric, decisions and benchmark paths below remain authoritative.\n\n${relocated}`;
  const images = [...prompt.matchAll(/^\d+\. (.+\.png)$/gm)].map((m) => m[1]);
  if (!images.length || images.length > 12)
    throw Error("Expected 1–12 frozen-harness images");
  const screens = [...prompt.matchAll(/^### Screen `([^`]+)`/gm)].map(
    (m) => m[1],
  );
  const runtimePath = prompt.match(/^- Verified runtime checks.*: (.+)$/m)?.[1];
  return {
    prompt,
    images,
    screens,
    provenance: {
      sourceCommit: identity.sourceCommit,
      appHash: identity.appHash,
      relocatedPromptHash: createHash("sha256").update(prompt).digest("hex"),
      files: Object.fromEntries(
        [
          path,
          identityPath,
          ...images,
          ...images.map((file) => file.replace(/\.png$/, ".aria.yml")),
          ...(runtimePath ? [runtimePath] : []),
          "scripts/ui-loop/s4/audit-evidence.mjs",
          `scripts/ui-loop/s4/${model === "sol" ? "sol-audit" : "kiro-audit"}.mjs`,
          "PRODUCT.md",
          "docs/plans/design-system.md",
          "scripts/ui-loop/audit.schema.json",
          "docs/plans/ui-improvement-loop-2026-11-04/rubric.md",
          "docs/plans/ui-improvement-loop-2026-11-04/decisions.md",
          "docs/research/ui-competitive-benchmark-2026-11-04.md",
        ].map((file) => [file, hashFile(file)]),
      ),
    },
  };
}
export function validateAudit(raw, expectedScreens) {
  if (!Array.isArray(raw.screens) || typeof raw.notes !== "string")
    throw Error("Invalid audit envelope");
  const actual = raw.screens.map((s) => s.id).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...expectedScreens].sort()))
    throw Error("Missing, duplicate or unexpected audited screen");
  const keys = [
    "taskFocus",
    "hierarchy",
    "feedback",
    "ergonomics",
    "language",
    "accessibility",
    "consistency",
  ];
  for (const screen of raw.screens) {
    if (
      typeof screen.bestReference !== "string" ||
      typeof screen.reachesNineIf !== "string" ||
      !Array.isArray(screen.findings)
    )
      throw Error(`Invalid audit fields: ${screen.id}`);
    if (
      JSON.stringify(Object.keys(screen.dimensions).sort()) !==
      JSON.stringify([...keys].sort())
    )
      throw Error(`Invalid dimensions: ${screen.id}`);
    for (const key of keys)
      if (
        !Number.isInteger(screen.dimensions[key]) ||
        screen.dimensions[key] < 1 ||
        screen.dimensions[key] > 10
      )
        throw Error(`Invalid dimension value: ${screen.id}/${key}`);
    for (const f of screen.findings)
      if (
        !["P0", "P1", "P2", "P3"].includes(f.severity) ||
        !["ui", "behaviour", "coverage"].includes(f.type) ||
        ["title", "evidence", "fix", "benchmark"].some(
          (k) => typeof f[k] !== "string",
        )
      )
        throw Error(`Invalid finding: ${screen.id}`);
  }
  return actual;
}
