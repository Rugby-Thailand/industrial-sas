import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const write = args[0] === "--write";
const entries = (write ? args.slice(1) : args).map((arg) => arg.split("="));
const key = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
if (
  !entries.length ||
  entries.some(
    ([from, to, extra]) =>
      !key.test(from ?? "") ||
      !key.test(to ?? "") ||
      to.length > 40 ||
      extra !== undefined ||
      from === to,
  )
) {
  throw new Error(
    "Usage: node scripts/i18n/rename-finished-goods-copy.mjs [--write] old-key=new-key […]",
  );
}
if (
  new Set(entries.map(([from]) => from)).size !== entries.length ||
  new Set(entries.map(([, to]) => to)).size !== entries.length
) {
  throw new Error("Each source and destination key must be unique.");
}

const edits = new Map();
for (const localeFile of readdirSync(path.join(root, "messages"))) {
  if (!localeFile.endsWith(".json")) continue;
  const file = path.join("messages", localeFile);
  const source = readFileSync(path.join(root, file), "utf8");
  const copy = JSON.parse(source).FinishedGoods.copy;
  let updated = source;
  for (const [from, to] of entries) {
    const token = new RegExp(`"${from}"(?=\\s*:)`, "g");
    if (
      !Object.hasOwn(copy, from) ||
      Object.hasOwn(copy, to) ||
      [...source.matchAll(token)].length !== 1
    ) {
      throw new Error(`${file} cannot uniquely rename ${from} to ${to}`);
    }
    updated = updated.replace(token, JSON.stringify(to));
  }
  edits.set(file, updated);
}

const tracked = execFileSync(
  "git",
  ["ls-files", "-z", "src", "scripts", "tests"],
  {
    cwd: root,
    encoding: "utf8",
  },
).split("\0");
for (const file of tracked) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
  const source = readFileSync(path.join(root, file), "utf8");
  let updated = source;
  for (const [from, to] of entries) {
    // Translation calls use copy.key and typed locale fixtures use copy["key"].
    const references = new RegExp(
      `(["'])copy\\.${from}\\1|copy\\[\\s*(["'])${from}\\2\\s*\\]`,
      "g",
    );
    updated = updated.replace(references, (match) => match.replace(from, to));
    const unhandled = new RegExp(`(?<![a-z0-9-])${from}(?![a-z0-9-])`);
    if (unhandled.test(updated)) {
      throw new Error(`Check the remaining reference to ${from} in ${file}`);
    }
  }
  if (updated !== source) edits.set(file, updated);
}

if (write) {
  for (const [file, content] of edits) {
    writeFileSync(path.join(root, file), content);
  }
}
console.log(`${write ? "Updated" : "Would update"} ${edits.size} files`);
for (const file of edits.keys()) console.log(file);
