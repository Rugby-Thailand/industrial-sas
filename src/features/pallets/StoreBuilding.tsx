import type { StorePage } from "@/lib/convex/stockApi";
import { WhereYouPack } from "./WhereYouPack";

/**
 * The building the storing page works in, named in its head. With one building
 * there is nothing to say.
 */
export function StoreBuilding({
  page: { building, buildings },
  disabled = false,
  onChoose,
}: {
  readonly page: Pick<StorePage, "building" | "buildings">;
  readonly disabled?: boolean;
  readonly onChoose: (buildingId: string) => void;
}) {
  if (buildings.length < 2 || !building) return null;
  return (
    <WhereYouPack
      use="store"
      buildings={buildings}
      building={building}
      disabled={disabled}
      onChoose={(next) => {
        if (next !== building.id) onChoose(next);
      }}
    />
  );
}

/** "2 wait in B", when nothing waits here. A tap works there. */
export function WaitsElsewhere({
  waiting: { elsewhere },
  label,
  onChoose,
}: {
  readonly waiting: StorePage["waiting"];
  readonly label: (building: string, count: number) => string;
  readonly onChoose: (buildingId: string) => void;
}) {
  if (!elsewhere) return null;
  return (
    <button
      type="button"
      className="mx-auto min-h-11 cursor-pointer rounded-md px-3 text-link underline focus-ring"
      onClick={() => onChoose(elsewhere.building.id)}
    >
      {label(elsewhere.building.code, elsewhere.count)}
    </button>
  );
}
