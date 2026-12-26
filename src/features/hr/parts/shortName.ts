import { initialsOf } from "@/lib/initials";

/**
 * A person in a tight row: the first name and the initial of the last, such
 * as `อาทิตย์ ว.`, because first names repeat. One word stays as it is.
 */
export function shortName(name: string): string {
  const words = name
    .replace(/\([^)]*\)/gu, " ")
    .trim()
    .split(/\s+/u);
  const last = words.at(-1);
  if (words.length < 2 || !last || !words[0]) return name.trim();
  return `${words[0]} ${initialsOf(last)}.`;
}
