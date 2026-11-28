/** The exact ID shape accepted as warehouse link scope. */
export const isWarehouseLinkId = (id: string): boolean =>
  /^[A-Za-z0-9_-]{1,64}$/.test(id);
