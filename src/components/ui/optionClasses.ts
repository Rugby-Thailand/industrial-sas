import { STATUS_TONES } from "./statusTones";

const { edge, surface, ink } = STATUS_TONES.accent;

/**
 * The light selected look (docs/design/colors.md): StatusBadge's accent
 * tone, `border-link bg-selected text-link`. It keeps its fill on hover,
 * drops its edge while disabled, and adds a 2 px outline in forced colours,
 * where the system replaces fills and edge colours. Solid accent is for a
 * screen's one primary action only.
 */
export const SELECTED = `${edge} ${surface} ${ink} hover:bg-selected disabled:border-transparent forced-colors:outline-2`;

/** An option that isn't selected: the card's surface. */
const UNSELECTED = "border-border bg-surface text-text hover:bg-raised";

/** A toggle's colours; keep `aria-pressed` on the element too. */
export const optionClasses = (pressed: boolean) =>
  pressed ? SELECTED : UNSELECTED;
