export interface BoundedCount {
  readonly count: number;
  readonly more: boolean;
}

/** "3", or "9+" when the server stopped counting at its bound. */
export function formatBoundedCount(count: BoundedCount): string {
  return count.more ? `${count.count}+` : String(count.count);
}
