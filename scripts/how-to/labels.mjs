// The app's own Thai wording, so a caption always names the button on screen.
import { readdirSync, readFileSync } from "node:fs";

const folder = new URL("../../messages/th/", import.meta.url);
const messages = Object.assign(
  {},
  ...readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8"))),
);

/** `th("JobScan.shipOutCount", { count: 2 })`; throws when a label is gone. */
export function th(path, values = {}) {
  const text = path.split(".").reduce((node, key) => node?.[key], messages);
  if (typeof text !== "string") throw new Error(`No Thai label at ${path}`);
  return text.replace(
    /\{(\w+)[^{}]*\}/gu,
    (match, name) => values[name] ?? match,
  );
}
