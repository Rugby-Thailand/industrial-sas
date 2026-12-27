/**
 * Packing bays, the print station of each, and what a business chooses for
 * its sticker. A warehouse with nothing saved has no bays and prints the
 * sticker as it always did.
 */

export interface Bay {
  /** Given once: a pallet packed at a removed bay never gets another's name. */
  readonly id: string;
  readonly name: string;
}

export const MAX_BAYS = 12;
export const MAX_BAY_NAME = 30;

export const STICKER_COLOURS = ["hand", "printer", "none"] as const;

export interface StickerStyle {
  readonly customer: boolean;
  readonly barcode: boolean;
  readonly madeOn: boolean;
  readonly copies: 1 | 2;
  /**
   * The customer's colour: a round sticker put on by hand, printed by a colour
   * printer, or not shown at all, only its number.
   */
  readonly colour: (typeof STICKER_COLOURS)[number];
}

export const DEFAULT_STICKER: StickerStyle = {
  customer: true,
  barcode: true,
  madeOn: true,
  copies: 1,
  colour: "hand",
};

export type ChosenSticker = Partial<StickerStyle>;

export const stickerStyle = (
  row: { readonly sticker?: ChosenSticker } | null,
): StickerStyle => ({ ...DEFAULT_STICKER, ...row?.sticker });

/** An open station says it is there this often, while its page is seen. */
export const BEAT_MS = 30_000;
/** Silent for this long, it counts as closed: two signs of life missed. */
export const OPEN_MS = 70_000;
/**
 * A page that took a job and has not said "printed" after this long gets it
 * taken away. It was closed, or its print window still stands open.
 */
export const CLAIM_MS = 90_000;
/** Nothing older prints by itself, and then it is deleted. */
export const PRINT_KEPT_MS = 24 * 60 * 60 * 1000;

export const isOpenStation = (seenAt: number | undefined, now: number) =>
  seenAt !== undefined && now - seenAt < OPEN_MS;

/** May a station take this job now? */
export const isFree = (
  job: {
    readonly createdAt: number;
    readonly claimedAt?: number;
  },
  now: number,
) =>
  now - job.createdAt < PRINT_KEPT_MS &&
  (job.claimedAt === undefined || now - job.claimedAt >= CLAIM_MS);
