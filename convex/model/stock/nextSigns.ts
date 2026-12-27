/**
 * What still happens to a pallet, in the signs of the factory's wall. A pallet
 * without one is ready to leave. A business switches off the signs of the
 * machines it does not have: a pallet that still carries one counts as ready.
 */
import type { StepState } from "./flow";

export const NEXT_SIGNS = ["PRINT", "CUT", "MIX"] as const;
export type NextSign = (typeof NEXT_SIGNS)[number];
/** What somebody chooses: a machine, or that it is finished. */
export type NextChoice = NextSign | "READY";

export const SIGN_KINDS = { PRINT: "print", CUT: "cut", MIX: "mix" } as const;
export type SignKind = (typeof SIGN_KINDS)[NextSign];
/** Which signs a business chose to have or not. The rest it has. */
export type ChosenSigns = Readonly<Partial<Record<SignKind, boolean>>>;

export const signOn = (chosen: ChosenSigns | undefined, sign: NextSign) =>
  chosen?.[SIGN_KINDS[sign]] ?? true;

/** The signs in use. None while the rule is off. */
export const signsInUse = (
  rule: StepState,
  chosen: ChosenSigns | undefined,
): readonly NextSign[] =>
  rule === "off" ? [] : NEXT_SIGNS.filter((sign) => signOn(chosen, sign));

/** The machine a pallet still goes to, as far as the business uses signs. */
export const nextSignOf = (
  inUse: readonly NextSign[],
  { next }: { readonly next?: NextSign | undefined },
): NextSign | null => (next && inUse.includes(next) ? next : null);

/** Where a pallet mostly goes from here: printed goods are die cut next. */
export const usualAfter = (
  inUse: readonly NextSign[],
  now: NextSign | null,
): NextChoice => (now === "PRINT" && inUse.includes("CUT") ? "CUT" : "READY");
