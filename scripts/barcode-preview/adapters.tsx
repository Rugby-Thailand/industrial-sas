import { createElement, type ComponentProps, type ReactNode } from "react";
import { getFunctionName } from "convex/server";
import type { WorkspaceContextValue } from "@/components/providers/WorkspaceProvider";

export function QueryGate({
  children,
}: {
  children: (id: string) => ReactNode;
}) {
  return children("demo-warehouse");
}
const workspace: WorkspaceContextValue = {
  authenticated: true,
  readiness: { kind: "READY_TO_QUERY" },
  organization: undefined,
  warehouses: [{ id: "demo-warehouse", code: "DEMO", name: "Demo warehouse" }],
  selectedWarehouseId: "demo-warehouse",
  selectable: true,
  complete: true,
  loading: false,
  failed: false,
  denied: false,
  permissionsReady: true,
  navigationPermissions: [],
  selectWarehouse: () => {},
};

export function useWorkspace() {
  return workspace;
}
export function useDraftKey() {
  return "preview-actor";
}
export function useCanManage() {
  return true;
}
export function useUploadThing() {
  return {
    startUpload: async () => {
      throw new Error("Uploads disabled in preview");
    },
  };
}
export function useSearchParams() {
  return new URLSearchParams(window.location.search);
}
export function useRouter() {
  return { push: () => {}, replace: () => {}, back: () => {} };
}
export function Link(props: ComponentProps<"a">) {
  return <a {...props} />;
}
export default function Image({
  unoptimized: _,
  ...props
}: ComponentProps<"img"> & { unoptimized?: boolean }) {
  return createElement("img", props);
}
export const previewCalls: { kind: string; args: unknown }[] = [];
export function useAction() {
  return async () => {
    throw new Error("AI disabled in barcode preview");
  };
}
export function useMutation() {
  return async (args: unknown) => {
    previewCalls.push({ kind: "save", args });
    return {
      ok: true,
      requestId: "preview-write",
      value: { written: true, documentId: "demo-scan", replayed: false },
    };
  };
}
export function useQuery(
  reference: Parameters<typeof getFunctionName>[0],
  args: { text?: string; code?: string } | "skip",
) {
  return queryAnswer(reference, args);
}
function queryAnswer(
  reference: Parameters<typeof getFunctionName>[0],
  args: { text?: string; code?: string } | "skip",
) {
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (name === "finishedGoods/jobScanDrafts:readJobScanDraft")
    return { ok: true, value: { enabled: false } };
  if (name.includes("resolveJobScanLocation"))
    return {
      ok: true,
      value: { ok: false, error: { code: "LOCATION_NOT_FOUND" } },
    };
  const items = [
    { zoneId: "demo-zone", code: "F2-L28-18", name: "Demo slot" },
  ].filter(
    (row) =>
      !args.text || row.code.toLowerCase().includes(args.text.toLowerCase()),
  );
  return {
    ok: true,
    value: {
      items,
      status: "ready",
      isDone: true,
      continueCursor: "",
      page: 1,
      pages: 1,
      total: items.length,
    },
  };
}
/** The linked-warehouse gate reads its exact lookup without throwing. */
export function useQueries(
  queries: Record<
    string,
    {
      query: Parameters<typeof getFunctionName>[0];
      args: { text?: string; code?: string };
    }
  >,
) {
  return Object.fromEntries(
    Object.entries(queries).map(([key, { query, args }]) => [
      key,
      queryAnswer(query, args),
    ]),
  );
}
export function useQuery_experimental({
  query,
  args,
}: {
  query: Parameters<typeof getFunctionName>[0];
  args: { text?: string; code?: string } | "skip";
}) {
  const data = queryAnswer(query, args);
  return data === undefined
    ? { status: "pending" as const }
    : { status: "success" as const, data };
}
export function useConvexAuth() {
  return { isAuthenticated: true, isLoading: false };
}
export function useConvex() {
  return {
    action: async (reference: Parameters<typeof getFunctionName>[0]) => {
      if (
        getFunctionName(reference) !==
        "finishedGoods/locationImage:extractLocationLabel"
      )
        throw new Error("Unexpected preview action");
      return {
        ok: true,
        value: {
          ok: true,
          candidates: [{ code: "F2-L28-18", labelText: null }],
        },
      };
    },
    query: async (
      reference: Parameters<typeof getFunctionName>[0],
      args: { code: string; warehouseId: string },
    ) => {
      previewCalls.push({ kind: getFunctionName(reference), args });
      return {
        ok: true,
        value:
          args.code === "F2-L28-18"
            ? {
                ok: true,
                location: {
                  zoneId: "demo-zone",
                  code: args.code,
                  name: "Demo slot",
                },
              }
            : { ok: false, error: { code: "LOCATION_UNAVAILABLE" } },
      };
    },
  };
}
