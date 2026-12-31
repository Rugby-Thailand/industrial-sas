import { palletCount } from "../../../../convex/model/stock/receiving";

/**
 * How a delivery lies along the slider: its pallets side by side, each as wide
 * as the others, also a last one with only a few pieces.
 */
export interface PalletTrack {
  readonly due: number;
  readonly perPallet: number;
  readonly pallets: number;
  /** Pallets drawn as one, so a large delivery fits on a phone. */
  readonly group: number;
  readonly slots: number;
}

const MOST_SLOTS = 8;

export function palletTrack(due: number, perPallet: number): PalletTrack {
  const pallets = palletCount(due, perPallet);
  const group = Math.max(1, Math.ceil(pallets / MOST_SLOTS));
  return { due, perPallet, pallets, group, slots: Math.ceil(pallets / group) };
}

/** Where a slot begins, and how much it holds when all of it came. */
function slotOf({ due, perPallet, group }: PalletTrack, slot: number) {
  const start = slot * group * perPallet;
  return { start, full: Math.min(group * perPallet, due - start) };
}

const clamp = (share: number) => Math.min(1, Math.max(0, share));

/** How full one slot is, from 0 to 1. */
export function shareOfSlot(track: PalletTrack, slot: number, pieces: number) {
  const { start, full } = slotOf(track, slot);
  return clamp((pieces - start) / full);
}

/** How far along the slider an amount is, from 0 to 1. */
export function shareOf(track: PalletTrack, pieces: number) {
  let filled = 0;
  for (let slot = 0; slot < track.slots; slot += 1)
    filled += shareOfSlot(track, slot, pieces);
  return filled / track.slots;
}

/**
 * The amount under a finger: the nearest quarter of a pallet, or whole pallets
 * where several are drawn as one, or everything. An odd number is typed.
 */
export function piecesAt(track: PalletTrack, share: number, whole: boolean) {
  const { due, perPallet, group, slots } = track;
  const along = clamp(share) * slots;
  const slot = Math.min(slots - 1, Math.floor(along));
  const { start, full } = slotOf(track, slot);
  const raw = start + (along - slot) * full;
  const step = group > 1 ? perPallet : Math.min(perPallet, due) / 4;
  const below = Math.floor(raw / step) * step;
  const above = Math.min(due, below + step);
  const near = raw - below < above - raw ? below : above;
  return near === due ? due : Number(near.toFixed(whole ? 0 : 3));
}
