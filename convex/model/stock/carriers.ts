/**
 * The delivery companies that drive the trucks of a warehouse. The business
 * does not follow the road itself: somebody looks on the company's own page,
 * which the app only makes the address of. It never opens that page. The
 * server and the settings page both use this.
 */
export interface Carrier {
  readonly id: string;
  readonly name: string;
  /** Where somebody looks where a sending is. May hold `NUMBER_HERE`. */
  readonly page?: string;
  /** So long it usually takes from the door to the customer. */
  readonly hours?: number;
  /** A truck that leaves is with this one, until somebody says otherwise. */
  readonly usual?: true;
}

/** Where the number of the sending goes in the address of the page. */
export const NUMBER_HERE = "{number}";

export const CARRIER_LIMITS = {
  carriers: 20,
  name: 60,
  page: 500,
  /** Two weeks. */
  hours: 336,
  /** Characters of the number that the company gives a sending. */
  number: 60,
} as const;

/** The site is fixed, so a number can only ever change what comes after it. */
const SITE = /^https:\/\/[^/?#\\@\s]+(?=[/?#]|$)/i;

/** The address with this number in it. Null: it is no page we open. */
function addressOf(page: string, number: string): string | null {
  const site = SITE.exec(page)?.[0];
  if (!site || site.includes(NUMBER_HERE) || /\s/.test(page)) return null;
  try {
    const url = new URL(
      page.replaceAll(NUMBER_HERE, encodeURIComponent(number)),
    );
    return url.protocol === "https:" &&
      url.hostname.includes(".") &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/**
 * The page where somebody sees this sending. Null while there is none, or
 * while it needs the number and nobody typed that yet.
 */
export function carrierPage(
  page: string | undefined,
  number: string | undefined,
): string | null {
  if (page === undefined) return null;
  if (!number && page.includes(NUMBER_HERE)) return null;
  return addressOf(page, number ?? "");
}

export type CarrierProblem =
  "CARRIERS_COUNT" | "CARRIER_NAME" | "CARRIER_PAGE" | "CARRIER_HOURS";

export const isCarrierPage = (page: string) =>
  page.length <= CARRIER_LIMITS.page && addressOf(page, "1") !== null;
export const isCarrierHours = (hours: number) =>
  Number.isInteger(hours) && hours >= 1 && hours <= CARRIER_LIMITS.hours;

/** What is wrong with these companies, as the code of a refusal. */
export function carriersProblem(
  carriers: readonly Carrier[],
): CarrierProblem | null {
  const ids = new Set(carriers.map(({ id }) => id));
  if (
    carriers.length > CARRIER_LIMITS.carriers ||
    ids.size < carriers.length ||
    carriers.some(({ id }) => !id || id.length > CARRIER_LIMITS.name) ||
    carriers.filter(({ usual }) => usual).length > 1
  )
    return "CARRIERS_COUNT";
  const names = new Set<string>();
  for (const { name, page, hours } of carriers) {
    const key = name.trim().toLowerCase();
    if (!key || name.length > CARRIER_LIMITS.name || names.has(key))
      return "CARRIER_NAME";
    names.add(key);
    if (page !== undefined && !isCarrierPage(page)) return "CARRIER_PAGE";
    if (hours !== undefined && !isCarrierHours(hours)) return "CARRIER_HOURS";
  }
  return null;
}

export const sameCarriers = (a: readonly Carrier[], b: readonly Carrier[]) => {
  const text = (carriers: readonly Carrier[]) =>
    JSON.stringify(
      carriers.map(({ id, name, page = "", hours = 0, usual = false }) => [
        id,
        name,
        page,
        hours,
        usual,
      ]),
    );
  return text(a) === text(b);
};

const HOUR = 60 * 60 * 1000;

/** When it should be there. Undefined: nobody said how long that takes. */
export const expectedOf = (
  carrier: Pick<Carrier, "hours"> | undefined,
  sentAt: number,
): number | undefined =>
  carrier?.hours === undefined ? undefined : sentAt + carrier.hours * HOUR;

/** What a truck that leaves now is given by itself. */
export function usualDelivery(carriers: readonly Carrier[], sentAt: number) {
  const usual = carriers.find((one) => one.usual);
  if (!usual) return {};
  const expectedAt = expectedOf(usual, sentAt);
  return {
    carrier: { id: usual.id, name: usual.name },
    ...(expectedAt === undefined ? {} : { expectedAt }),
  };
}
