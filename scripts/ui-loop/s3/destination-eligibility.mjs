// Conservative position emptiness: reject any occupied footprint overlapping
// the support, even at a different elevation. Root also verifies authoritative
// position/reservation rows from its fresh checkpoint before opening writes.
export function emptyPosition(candidate, zone) {
  if (
    !candidate.supportPositionId ||
    candidate.supportPalletId ||
    candidate.measuredAreaPartial ||
    zone.unmeasuredPalletCount
  )
    return false;
  const support = candidate.support;
  if (
    ![support.xMm, support.yMm, support.widthMm, support.depthMm].every(
      Number.isFinite,
    ) ||
    support.widthMm <= 0 ||
    support.depthMm <= 0
  )
    return false;
  return !zone.occupied.some(
    (p) =>
      ![p.xMm, p.yMm, p.widthMm, p.depthMm].every(Number.isFinite) ||
      (p.xMm < support.xMm + support.widthMm &&
        p.xMm + p.widthMm > support.xMm &&
        p.yMm < support.yMm + support.depthMm &&
        p.yMm + p.depthMm > support.yMm),
  );
}

export function emptyFloor(candidate, zone) {
  return Boolean(
    candidate.zoneId &&
    !candidate.supportPositionId &&
    !candidate.supportPalletId &&
    !candidate.measuredAreaPartial &&
    !zone.unmeasuredPalletCount &&
    zone.occupied.length === 0,
  );
}
