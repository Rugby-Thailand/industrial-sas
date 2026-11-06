// Bounded renderer-only phase: at most32 current assets, no app/auth traffic.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
const [loop, before, from] = process.argv.slice(2),
  start = Number(from);
if (
  !/^\d+$/.test(loop ?? "") ||
  !/^\d+$/.test(before ?? "") ||
  !Number.isSafeInteger(start) ||
  start < 0
)
  throw Error("Pass loop, before, and start index");
const dir = `output/ui-loop/s4/loop-${loop}`,
  bytes = readFileSync(`${dir}/captures.json`);
const names = JSON.parse(bytes)
  .results.slice(start, start + 32)
  .map((capture) => capture.name);
if (!names.length) throw Error("Empty annotation batch");
const renderer = readFileSync("scripts/ui-loop/annotate.mjs");
const mismatch = "buildings-empty__th-mobile-light--registered";
const groups = [
  {
    names: names.filter((name) => before !== "2" || name !== mismatch),
    title: "Current-source evidence; scores and coverage remain as recorded",
  },
  ...(before === "2" && names.includes(mismatch)
    ? [
        {
          names: [mismatch],
          title:
            "Before PNG: building list loading; later ARIA: settled empty. Registered section empty in both. After: fresh consistent settled pair.",
        },
      ]
    : []),
].filter((group) => group.names.length);
const results = groups.map((group) => {
  const result = spawnSync(
    "node",
    [
      "scripts/ui-loop/annotate.mjs",
      "--stage",
      "4",
      "--loop",
      loop,
      "--before",
      before,
      "--only",
      group.names.join(","),
      "--title",
      group.title,
    ],
    { stdio: "inherit" },
  );
  return { ...group, exitCode: result.status };
});
if (
  !bytes.equals(readFileSync(`${dir}/captures.json`)) ||
  !renderer.equals(readFileSync("scripts/ui-loop/annotate.mjs"))
)
  throw Error("Renderer or capture inputs changed");
writeFileSync(
  `${dir}/annotation-batch-${start}.json`,
  JSON.stringify(
    {
      start,
      names,
      results,
      rendererSha256: createHash("sha256").update(renderer).digest("hex"),
      capturesSha256: createHash("sha256").update(bytes).digest("hex"),
      limits: [
        "Only actual matching before/after filenames are compared; new supplemental states have no invented earlier view.",
      ],
    },
    null,
    2,
  ) + "\n",
);
process.exitCode = results.every((result) => result.exitCode === 0) ? 0 : 1;
