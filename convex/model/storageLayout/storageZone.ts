/** What the QR code printed on a place says. */
export function makeStorageZoneQrValue(locationId: string): string {
  return `ISAS:LOCATION:1:${locationId}`;
}

/** Every change moves both `version` and `updatedAt` on, even when the clock is frozen. */
export function nextStorageRecordRevision(row: {
  readonly version?: number | undefined;
  readonly updatedAt: number;
}) {
  return {
    version: (row.version ?? 0) + 1,
    updatedAt: Math.max(Date.now(), row.updatedAt + 1),
  };
}
