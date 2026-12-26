/**
 * The signs on the factory's wall: a round sticker says which customer, its
 * colour and the company's code together. Shared by the server and the screens.
 */

/** Colour 16, red, stays free for "Cancelled block". */
export const CANCELLED_SIGN_COLOUR = 16;
/** A customer or a company takes one of colours 1–15. */
export const SIGN_COLOURS: readonly number[] = Array.from(
  { length: CANCELLED_SIGN_COLOUR - 1 },
  (_, index) => index + 1,
);
export const MAX_COMPANIES = 8;
/** Longer codes can't be read inside a sign. */
export const MAX_COMPANY_CODE_LENGTH = 4;
export const MAX_COMPANY_NAME_LENGTH = 60;

export const isSignColour = (colour: number) => SIGN_COLOURS.includes(colour);
