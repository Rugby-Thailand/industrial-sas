// Customer workspace URL state, re-exported from `@/lib/navigation`.

interface ParamReader {
  get(name: string): string | null;
}

/** Customer workspace URL state (workspace-contract.md § URL state). */
const CUSTOMER_WORKSPACE_SECTIONS = [
  "overview",
  "jobs",
  "products",
  "stock",
  "documents",
  "details",
] as const;
export type CustomerWorkspaceSection =
  (typeof CUSTOMER_WORKSPACE_SECTIONS)[number];
export type CustomerWorkspaceJobFilter = "all" | "mapped" | "unmapped";
export interface CustomerWorkspaceUrlState {
  readonly section: CustomerWorkspaceSection;
  /** A warehouse ID, or "all" permitted warehouses. */
  readonly warehouse: string;
  /** Meaningful only for the jobs section. */
  readonly filter: CustomerWorkspaceJobFilter;
}
const WAREHOUSE_SECTIONS: readonly CustomerWorkspaceSection[] = [
  "jobs",
  "products",
  "stock",
];

/**
 * Normalized workspace state. Members without warehouse data see only the
 * overview, documents and details; the caller replaces a URL whose normalized form differs.
 */
export function readCustomerWorkspaceUrl(
  params: ParamReader,
  { canViewWarehouseData }: { readonly canViewWarehouseData: boolean },
): CustomerWorkspaceUrlState {
  const rawSection = params.get("section");
  const known = (CUSTOMER_WORKSPACE_SECTIONS as readonly string[]).includes(
    rawSection ?? "",
  )
    ? (rawSection as CustomerWorkspaceSection)
    : "overview";
  const section =
    !canViewWarehouseData && WAREHOUSE_SECTIONS.includes(known)
      ? "overview"
      : known;
  const rawWarehouse = params.get("warehouse")?.trim() ?? "";
  const warehouse =
    canViewWarehouseData && /^[A-Za-z0-9_-]{1,64}$/.test(rawWarehouse)
      ? rawWarehouse
      : "all";
  const rawFilter = params.get("filter");
  const filter =
    section === "jobs" && (rawFilter === "mapped" || rawFilter === "unmapped")
      ? rawFilter
      : "all";
  return { section, warehouse, filter };
}
