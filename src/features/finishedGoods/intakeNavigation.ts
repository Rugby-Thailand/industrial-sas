import {
  measurePath,
  packageScanPath,
  palletPath,
  storagePath,
} from "@/lib/navigation";

export function intakeUnitPath(
  unit: { palletId: string; status: string; needsDimensions: boolean },
  batchId: string,
  simplePacking: boolean,
) {
  if (unit.status === "RESERVED") return palletPath(unit.palletId);
  if (simplePacking) return packageScanPath({ unitId: unit.palletId, batchId });
  return unit.needsDimensions
    ? measurePath(unit.palletId)
    : storagePath(unit.palletId);
}
