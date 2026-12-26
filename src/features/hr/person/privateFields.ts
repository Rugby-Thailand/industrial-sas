import type { MaskedField } from "./useReveal";

export const PERSONAL = [
  "title",
  "firstName",
  "lastName",
  "firstNameEn",
  "lastNameEn",
  "nickname",
  "gender",
  "birthDate",
  "nationalId",
  "nationality",
  "religion",
  "maritalStatus",
] as const;
export const CONTACT = [
  "email",
  "phone",
  "lineId",
  "address",
  "province",
  "postalCode",
] as const;
export const EMERGENCY = [
  "emergencyName",
  "emergencyRelationship",
  "emergencyPhone",
] as const;
export type ProfileKey =
  | (typeof PERSONAL)[number]
  | (typeof CONTACT)[number]
  | (typeof EMERGENCY)[number];

/** Stored details as the server answers them: those in `masked` are dots. */
export interface ProfileAnswer {
  readonly profile: Readonly<Partial<Record<ProfileKey, string>>>;
  readonly masked: readonly MaskedField[];
  readonly version: number;
}
export interface PaymentAnswer {
  readonly payment: {
    readonly method: "BANK" | "CASH";
    readonly bankName?: string;
    readonly accountNumber?: string;
    readonly accountName?: string;
    readonly bankBranchCode?: string;
  } | null;
  readonly masked: readonly MaskedField[];
  readonly version: number;
}

/** A field as a form holds it; `null` keeps a stored value nobody was shown. */
export type Kept = string | null;

/** What a form starts from. Dots never become a value somebody could save. */
export const startOf = <Key extends string>(
  keys: readonly Key[],
  values: Readonly<Partial<Record<Key, string>>>,
  masked: readonly string[],
) =>
  Object.fromEntries(
    keys.map((key) => [key, masked.includes(key) ? null : (values[key] ?? "")]),
  ) as Record<Key, Kept>;

/** Only what somebody changed; an empty string clears the stored value. */
export const changedOnly = <Key extends string>(
  keys: readonly Key[],
  before: Readonly<Record<Key, Kept>>,
  after: Readonly<Record<Key, Kept>>,
) =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const value = after[key]?.trim();
      return value === undefined || value === before[key] ? [] : [[key, value]];
    }),
  ) as Partial<Record<Key, string>>;
