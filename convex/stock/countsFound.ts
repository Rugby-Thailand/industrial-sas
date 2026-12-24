/** A pallet that was missing is in stock again. */

/**
 * The opposite of `palletRetirementPatch`: `undefined` clears a field in a
 * patch. Spread it together with `palletStatusPatch`.
 */
export const palletReturnPatch = (): {
  retiredAt: undefined;
  retirementKind: undefined;
  retirementReason: undefined;
} => ({
  retiredAt: undefined,
  retirementKind: undefined,
  retirementReason: undefined,
});
