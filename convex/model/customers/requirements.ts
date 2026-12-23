/**
 * What a customer requires when their goods are packed and shipped. A field
 * the app understands produces its own line; `rules` hold only what has no
 * field. Pure: shared by the server, the profile, packing and ship-out.
 */
import { fail, ok, type Result } from "../result";

export const PALLET_TYPES = ["WOOD", "PLASTIC", "CUSTOMER_OWNED"] as const;
export const SHIPPING_DOCUMENTS = [
  "DELIVERY_NOTE_COPIES",
  "PACKING_LIST",
  "INSPECTION_REPORT",
  "PO_NUMBER",
] as const;
export const RULE_SCOPES = ["ALWAYS", "PACKING", "SHIPPING"] as const;

export type PalletType = (typeof PALLET_TYPES)[number];
export type ShippingDocument = (typeof SHIPPING_DOCUMENTS)[number];
export type RuleScope = (typeof RULE_SCOPES)[number];
/** Where the lines are shown: the work being done. */
export type RequirementWork = Exclude<RuleScope, "ALWAYS">;

export const REQUIREMENT_LIMITS = {
  rules: 10,
  ruleText: 200,
  labelNote: 300,
  stackHeightMm: { min: 100, max: 10_000 },
} as const;

export interface RequirementFields {
  readonly palletType?: PalletType | undefined;
  readonly maxStackHeightMm?: number | undefined;
  readonly mixedLotsAllowed?: boolean | undefined;
  readonly partialDeliveryAllowed?: boolean | undefined;
  readonly documents?: readonly ShippingDocument[] | undefined;
  readonly labelNote?: string | undefined;
}
export interface RequirementRule {
  readonly text: string;
  readonly appliesTo: RuleScope;
}
export interface CustomerRequirements extends RequirementFields {
  readonly rules: readonly RequirementRule[];
}

/** One thing to do, still to be worded by the screen that shows it. */
export type RequirementLine =
  | { readonly kind: "palletType"; readonly value: PalletType }
  | { readonly kind: "maxStackHeight"; readonly value: number }
  | { readonly kind: "mixedLots"; readonly value: boolean }
  | { readonly kind: "partialDelivery"; readonly value: boolean }
  | { readonly kind: "documents"; readonly value: readonly ShippingDocument[] }
  | { readonly kind: "labelNote"; readonly value: string }
  | {
      readonly kind: "rule";
      readonly value: string;
      readonly appliesTo: RuleScope;
    };

const SCOPES: Record<
  Exclude<RequirementLine["kind"], "rule">,
  readonly RuleScope[]
> = {
  mixedLots: ["ALWAYS"],
  palletType: ["PACKING", "SHIPPING"],
  maxStackHeight: ["PACKING", "SHIPPING"],
  labelNote: ["PACKING"],
  partialDelivery: ["SHIPPING"],
  documents: ["SHIPPING"],
};

/** Every line, the ones that always apply first. */
export function requirementLines(
  requirements: CustomerRequirements | null | undefined,
): readonly RequirementLine[] {
  if (!requirements) return [];
  const lines: RequirementLine[] = [];
  if (requirements.mixedLotsAllowed !== undefined)
    lines.push({ kind: "mixedLots", value: requirements.mixedLotsAllowed });
  if (requirements.palletType)
    lines.push({ kind: "palletType", value: requirements.palletType });
  if (requirements.maxStackHeightMm !== undefined)
    lines.push({
      kind: "maxStackHeight",
      value: requirements.maxStackHeightMm,
    });
  if (requirements.labelNote)
    lines.push({ kind: "labelNote", value: requirements.labelNote });
  if (requirements.partialDeliveryAllowed !== undefined)
    lines.push({
      kind: "partialDelivery",
      value: requirements.partialDeliveryAllowed,
    });
  if (requirements.documents?.length)
    lines.push({ kind: "documents", value: requirements.documents });
  for (const rule of requirements.rules)
    lines.push({ kind: "rule", value: rule.text, appliesTo: rule.appliesTo });
  return [
    ...lines.filter((line) => scopesOf(line).includes("ALWAYS")),
    ...lines.filter((line) => !scopesOf(line).includes("ALWAYS")),
  ];
}

const scopesOf = (line: RequirementLine): readonly RuleScope[] =>
  line.kind === "rule" ? [line.appliesTo] : SCOPES[line.kind];

/** "Allowed" asks nothing of anyone, so it is a fact on the card, not a reminder. */
const asksForSomething = (line: RequirementLine) =>
  !(
    (line.kind === "mixedLots" || line.kind === "partialDelivery") &&
    line.value
  );

/** The lines a person packing or shipping must follow. */
export const requirementLinesFor = (
  requirements: CustomerRequirements | null | undefined,
  work: RequirementWork,
) =>
  requirementLines(requirements).filter((line) => {
    const scopes = scopesOf(line);
    return (
      asksForSomething(line) &&
      (scopes.includes("ALWAYS") || scopes.includes(work))
    );
  });

/** The lines nobody may miss, whatever they are doing. */
export const alwaysLines = (
  requirements: CustomerRequirements | null | undefined,
) =>
  requirementLines(requirements).filter(
    (line) => asksForSomething(line) && scopesOf(line).includes("ALWAYS"),
  );

type FieldError = { code: "FIELD_INVALID"; field: string };
const invalid = (field: string) =>
  fail<FieldError>({ code: "FIELD_INVALID", field });

/** Trimmed and bounded, without empty fields, duplicate rules or repeats. */
export function validateRequirements(
  input: CustomerRequirements,
): Result<CustomerRequirements, FieldError> {
  const { min, max } = REQUIREMENT_LIMITS.stackHeightMm;
  const height = input.maxStackHeightMm;
  if (
    height !== undefined &&
    (!Number.isInteger(height) || height < min || height > max)
  )
    return invalid("maxStackHeightMm");
  const labelNote = input.labelNote?.trim() || undefined;
  if (labelNote && labelNote.length > REQUIREMENT_LIMITS.labelNote)
    return invalid("labelNote");
  if (input.rules.length > REQUIREMENT_LIMITS.rules) return invalid("rules");
  const rules: RequirementRule[] = [];
  const seen = new Set<string>();
  for (const [index, rule] of input.rules.entries()) {
    const text = rule.text.trim().replace(/\s+/gu, " ");
    if (!text || text.length > REQUIREMENT_LIMITS.ruleText)
      return invalid(`rules.${index}`);
    const key = `${rule.appliesTo}:${text.toLocaleLowerCase("en-US")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push({ text, appliesTo: rule.appliesTo });
  }
  // Kept in the fixed order, so the same choice always reads the same way.
  const documents = SHIPPING_DOCUMENTS.filter((document) =>
    input.documents?.includes(document),
  );
  return ok({
    ...(input.palletType ? { palletType: input.palletType } : {}),
    ...(height === undefined ? {} : { maxStackHeightMm: height }),
    ...(input.mixedLotsAllowed === undefined
      ? {}
      : { mixedLotsAllowed: input.mixedLotsAllowed }),
    ...(input.partialDeliveryAllowed === undefined
      ? {}
      : { partialDeliveryAllowed: input.partialDeliveryAllowed }),
    ...(documents.length ? { documents } : {}),
    ...(labelNote ? { labelNote } : {}),
    rules,
  });
}

export const hasRequirements = (
  requirements: CustomerRequirements | null | undefined,
) => requirementLines(requirements).length > 0;
