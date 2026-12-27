/**
 * How the dashboard and the customer pages count open jobs on pallets, for
 * the reads and for the pages that explain their figures. Pure.
 */

/**
 * The order these jobs are read in, over every customer and warehouse asked
 * for: a read that reaches its limit leaves out what is due last.
 */
export const DUE_STEPS = ["late", "soon", "later"] as const;
export type DueStep = (typeof DUE_STEPS)[number];

/**
 * Whether the figure of a step is "at least": `cut` is the first step a read
 * did not finish, null when it read everything.
 */
export const isAtLeast = (step: DueStep, cut: DueStep | null) =>
  cut !== null && DUE_STEPS.indexOf(step) >= DUE_STEPS.indexOf(cut);

/**
 * These jobs stand on pallets, in several places. So every building leaves all
 * of them out, and so does every storage type but "Pallet".
 */
export const leavesPalletJobsOut = ({
  buildingIds = [],
  storageFormats = [],
}: {
  readonly buildingIds?: readonly string[] | undefined;
  readonly storageFormats?: readonly string[] | undefined;
}) =>
  buildingIds.length > 0 ||
  (storageFormats.length > 0 && !storageFormats.includes("PALLET"));
