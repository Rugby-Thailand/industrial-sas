import { fromThaiKeys } from "@/features/storageKit";

/** The printed labels, as `palletByCode` and `placeByCode` read them. */
const LABEL = /^ISAS:(PALLET|LOCATION):1:(\S+)$/i;
const PALLET = /^(P-?)?0*(\d{1,6})$/;

interface Label {
  readonly id: string;
  readonly text: string;
}
export type Read =
  /** A printed label holds the ID, so nobody has to be asked. */
  | ({ readonly kind: "pallet" } & Label)
  | ({ readonly kind: "place" } & Label)
  /** Typed, or printed for people: what it names is asked later. */
  | { readonly kind: "text"; readonly code: string; readonly text: string }
  /** A label of something else. */
  | { readonly kind: "other" };

/** What a scan names, as far as a phone without a signal can tell. */
export function readCode(scanned: string): Read {
  // A scanner types Thai letters while the keyboard is Thai.
  const text = fromThaiKeys(scanned.trim());
  const label = LABEL.exec(text);
  if (label) {
    const kind = label[1]!.toUpperCase();
    return {
      kind: kind === "PALLET" ? "pallet" : "place",
      id: label[2]!,
      text: `ISAS:${kind}:1:${label[2]!}`,
    };
  }
  if (/^ISAS:/i.test(text)) return { kind: "other" };
  return { kind: "text", code: text.toUpperCase(), text: scanned.trim() };
}

/** "418" and "p-418" are P-000418. Null when it is no number of a pallet. */
export function palletCode(code: string, digitsAlone = true) {
  const [, prefix, digits] = PALLET.exec(code) ?? [];
  return digits && (prefix || digitsAlone)
    ? `P-${digits.padStart(6, "0")}`
    : null;
}
