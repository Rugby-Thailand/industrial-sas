/** The same numbers for the same seed, so that a failure can be repeated. */
export function chance(seed: number) {
  let state = seed * 7_919 + 13;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (most: number) => Math.floor(next() * most);
  return {
    below,
    likely: (share: number) => next() < share,
    one: <T>(list: readonly T[]): T | undefined => list[below(list.length)],
    some<T>(list: readonly T[], most: number): T[] {
      const left = [...list];
      const count = 1 + below(Math.min(most, left.length));
      return Array.from({ length: Math.min(count, left.length) }, () =>
        left.splice(below(left.length), 1),
      ).flat();
    },
  };
}
