"use client";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

/** Initials on a tag colour picked from the code, until customers have logos. */
const TINT = [
  "bg-cat-1/15 ring-cat-1/40",
  "bg-cat-2/15 ring-cat-2/40",
  "bg-cat-3/15 ring-cat-3/40",
  "bg-cat-4/20 ring-cat-4/45",
  "bg-cat-5/15 ring-cat-5/40",
  "bg-cat-6/15 ring-cat-6/40",
  "bg-cat-7/15 ring-cat-7/40",
];

/** Legal forms and honorifics that would give every company the same initial. */
const NAME_NOISE =
  /^(?:บริษัท|บจก\.?|บมจ\.?|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|หจก\.?|ร้าน|คุณ)\s*|\s*(?:จำกัด|\(มหาชน\)|co\.?,?|ltd\.?|pcl\.?|inc\.?|limited)\s*$/giu;

export function customerInitials(name: string) {
  let core = name.trim();
  for (let before = ""; before !== core;) {
    before = core;
    core = core.replace(NAME_NOISE, "").trim();
  }
  if (!core) core = name.trim();
  const words = core
    .split(/\s+/u)
    .filter((word) => /^[\p{L}\p{N}]/u.test(word));
  if (words.length >= 2 && /^[A-Za-z0-9]/.test(words[0] ?? ""))
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  // Thai and single words: the first consonant or letter.
  const first = core.match(/[\p{L}\p{N}]/u)?.[0] ?? "?";
  // A leading Thai vowel such as เ is not an initial; use the consonant.
  if (/[\u0E00-\u0E7F]/u.test(first)) return core.match(/[ก-ฮ]/u)?.[0] ?? first;
  return first.toUpperCase();
}

export function CustomerAvatar({
  name,
  code,
}: {
  readonly name: string;
  readonly code: string;
}) {
  const hue = [...code].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 7;
  return (
    <Avatar className="size-9 rounded-lg" aria-hidden="true">
      <AvatarFallback
        className={cn(
          "rounded-lg text-xs tracking-wide ring-1 ring-inset",
          TINT[hue],
        )}
      >
        {customerInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
