/** Who stands where on a truck, the first at the cab. Null: it was taken off. */
export type Places = readonly (string | null)[];

/**
 * A pallet keeps its place while others come and go, as on the real truck.
 * The next one goes where one was taken off, or else at the end.
 */
export function placesOf(before: Places, on: readonly string[]): Places {
  const stands = new Set(on);
  const places = before.map((id) =>
    id !== null && stands.has(id) ? id : null,
  );
  const known = new Set(places);
  for (const id of on) {
    if (known.has(id)) continue;
    const gap = places.indexOf(null);
    if (gap < 0) places.push(id);
    else places[gap] = id;
  }
  while (places.at(-1) === null) places.pop();
  return places.length === before.length &&
    places.every((id, i) => id === before[i])
    ? before
    : places;
}
