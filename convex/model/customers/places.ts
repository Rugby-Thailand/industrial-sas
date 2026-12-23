/**
 * Where a customer receives goods and who to call there. Pure: validation,
 * names and receiving hours, shared by the server and the screens.
 */
import { fail, ok, type Result } from "../result";

export const VEHICLES = [
  "PICKUP_4W",
  "TRUCK_6W",
  "TRUCK_10W",
  "TRAILER",
] as const;
export const UNLOADING = ["CUSTOMER_FORKLIFT", "WE_UNLOAD", "EITHER"] as const;
export const CONTACT_ROLES = [
  "PURCHASING",
  "RECEIVING",
  "QA",
  "PLANNING",
  "BILLING",
  "OTHER",
] as const;
export type Vehicle = (typeof VEHICLES)[number];
export type Unloading = (typeof UNLOADING)[number];
export type ContactRole = (typeof CONTACT_ROLES)[number];

export const PLACE_LIMITS = {
  sites: 30,
  contacts: 50,
  text: 200,
  rules: 1_000,
  url: 500,
  postcode: 10,
  phone: 32,
  email: 254,
  hours: 7,
  bookAheadHours: 336,
} as const;

/** Days are ISO weekdays, Monday 1 to Sunday 7; times are 24-hour `HH:MM`. */
export interface ReceivingHours {
  readonly days: readonly number[];
  readonly from: string;
  readonly to: string;
}
export interface SiteAddress {
  readonly label?: string | undefined;
  readonly line?: string | undefined;
  readonly subdistrict?: string | undefined;
  readonly district?: string | undefined;
  readonly province?: string | undefined;
  readonly postcode?: string | undefined;
}
export interface SiteInput extends SiteAddress {
  readonly mapUrl?: string | undefined;
  readonly receivingHours?: readonly ReceivingHours[] | undefined;
  readonly maxVehicle?: Vehicle | undefined;
  readonly bookAheadHours?: number | undefined;
  readonly unloading?: Unloading | undefined;
  readonly siteRules?: string | undefined;
}
export interface ContactInput {
  readonly name?: string | undefined;
  readonly role: ContactRole;
  /** Job title as the customer writes it, such as “หัวหน้าคลัง”. */
  readonly position?: string | undefined;
  readonly phone?: string | undefined;
  readonly email?: string | undefined;
}

type FieldError = { code: "FIELD_INVALID"; field: string };
const invalid = (field: string) =>
  fail<FieldError>({ code: "FIELD_INVALID", field });
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function texts<Key extends string>(
  limits: Readonly<Record<Key, number>>,
  input: { readonly [K in NoInfer<Key>]?: string | undefined },
): Result<{ [K in Key]?: string }, FieldError> {
  const value: { [K in Key]?: string } = {};
  for (const key of Object.keys(limits) as Key[]) {
    const text = input[key]?.trim();
    if (!text) continue;
    if (text.length > limits[key]) return invalid(key);
    value[key] = text;
  }
  return ok(value);
}

export function validateSite(input: SiteInput): Result<SiteInput, FieldError> {
  const text = texts(
    {
      label: PLACE_LIMITS.text,
      line: PLACE_LIMITS.text,
      subdistrict: PLACE_LIMITS.text,
      district: PLACE_LIMITS.text,
      province: PLACE_LIMITS.text,
      postcode: PLACE_LIMITS.postcode,
      mapUrl: PLACE_LIMITS.url,
      siteRules: PLACE_LIMITS.rules,
    },
    input,
  );
  if (!text.ok) return text;
  // Opened from the page, so only a web address may be stored.
  if (text.value.mapUrl && !/^https:\/\/[^\s]+$/iu.test(text.value.mapUrl))
    return invalid("mapUrl");
  if (!text.value.label && !text.value.line) return invalid("label");
  const hours = input.receivingHours ?? [];
  if (hours.length > PLACE_LIMITS.hours) return invalid("receivingHours");
  const receivingHours: ReceivingHours[] = [];
  for (const range of hours) {
    const days = [...new Set(range.days)].sort((a, b) => a - b);
    if (
      !days.length ||
      days.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
      !TIME.test(range.from) ||
      !TIME.test(range.to) ||
      range.from >= range.to
    )
      return invalid("receivingHours");
    receivingHours.push({ days, from: range.from, to: range.to });
  }
  const ahead = input.bookAheadHours;
  if (
    ahead !== undefined &&
    (!Number.isInteger(ahead) ||
      ahead < 1 ||
      ahead > PLACE_LIMITS.bookAheadHours)
  )
    return invalid("bookAheadHours");
  return ok({
    ...text.value,
    ...(receivingHours.length ? { receivingHours } : {}),
    ...(input.maxVehicle ? { maxVehicle: input.maxVehicle } : {}),
    ...(ahead === undefined ? {} : { bookAheadHours: ahead }),
    ...(input.unloading ? { unloading: input.unloading } : {}),
  });
}

export function validateContact(
  input: ContactInput,
): Result<ContactInput, FieldError> {
  const text = texts(
    {
      name: PLACE_LIMITS.text,
      position: PLACE_LIMITS.text,
      phone: PLACE_LIMITS.phone,
      email: PLACE_LIMITS.email,
    },
    input,
  );
  if (!text.ok) return text;
  if (text.value.email && !EMAIL.test(text.value.email))
    return invalid("email");
  if (!text.value.name && !text.value.phone && !text.value.email)
    return invalid("name");
  return ok({ ...text.value, role: input.role });
}

/** What people call the site: its label, else the start of its address. */
export const siteName = (site: SiteAddress): string =>
  site.label ?? site.line ?? site.province ?? "";

export const addressLines = (site: SiteAddress): string[] =>
  [
    site.line,
    [site.subdistrict, site.district].filter(Boolean).join(" "),
    [site.province, site.postcode].filter(Boolean).join(" "),
  ].filter((line): line is string => Boolean(line));

const ROLE_WORDS: readonly (readonly [ContactRole, RegExp])[] = [
  ["PURCHASING", /purchas|buyer|procure|จัดซื้อ/iu],
  ["RECEIVING", /receiv|warehouse|store|logistic|รับสินค้า|คลัง|สโตร์/iu],
  ["QA", /\bq[ac]\b|quality|คุณภาพ/iu],
  ["PLANNING", /plan|วางแผน/iu],
  ["BILLING", /bill|account|finance|บัญชี|วางบิล|การเงิน/iu],
];
/** The role an old free-text title names, or OTHER. The title itself is kept. */
export const contactRoleOf = (title: string | undefined): ContactRole =>
  ROLE_WORDS.find(([, words]) => title && words.test(title))?.[0] ?? "OTHER";

export type ReceivingState =
  | { readonly kind: "OPEN"; readonly until: string }
  | { readonly kind: "OPENS"; readonly at: string }
  | { readonly kind: "CLOSED" };

/** Whether the site takes goods at a local weekday and `HH:MM`; null without hours. */
export function receivingState(
  hours: readonly ReceivingHours[] | undefined,
  day: number,
  time: string,
): ReceivingState | null {
  if (!hours?.length) return null;
  const today = hours
    .filter((range) => range.days.includes(day))
    .sort((a, b) => a.from.localeCompare(b.from));
  const open = today.find((range) => range.from <= time && time < range.to);
  if (open) return { kind: "OPEN", until: open.to };
  const next = today.find((range) => range.from > time);
  return next ? { kind: "OPENS", at: next.from } : { kind: "CLOSED" };
}

/** Consecutive weekdays joined, for “Mon–Fri, Sun”. */
export function dayRuns(
  days: readonly number[],
): readonly (readonly [number, number])[] {
  const runs: [number, number][] = [];
  for (const day of [...days].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && last[1] === day - 1) last[1] = day;
    else runs.push([day, day]);
  }
  return runs;
}
