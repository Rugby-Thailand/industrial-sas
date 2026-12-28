/**
 * The code at the door, for a driver with their own phone. The server and the
 * driver's page both use it, so it stays small.
 */

/** 32 random bytes in base64url. Anything else is not worth a look. */
const CODE = /^[A-Za-z0-9_-]{43}$/;
export const CODE_BYTES = 32;
export const isDriverCode = (text: string) => CODE.test(text);

/** Where the page is. The code comes after `#`, which no server ever sees. */
export const DRIVER_PATH = "/driver";

export const DRIVER_LIMITS = {
  /**
   * Open codes at once, that one person made and that a warehouse has. With
   * all of them open the largest yes reads about 3,850 index ranges of the 4,096
   * that one change may, and about 3,770 without any (2026-12-28): fewer would
   * save next to nothing.
   */
  ofPerson: 10,
  ofWarehouse: 40,
  /** Codes somebody makes. */
  make: { key: "stock.driverCode", limit: 30, windowMs: 10 * 60_000 },
  /** How often one code may ask to write its note. */
  say: { limit: 30, windowMs: 10 * 60_000 },
  /** As many pallets as one truck takes. */
  pallets: 50,
  /** Longer than any number of a pallet. */
  number: 24,
  /** Pallets the page lists. A building with more says so. */
  listed: 150,
} as const;

/**
 * `free` can be ticked and `on` is on the truck already. `scan` goes as well,
 * but somebody here reads its sticker first, and no driver can say that for
 * them. `stays` is all the rest: the phone of a stranger never hears why.
 */
export type DriverPalletState = "free" | "on" | "scan" | "stays";
