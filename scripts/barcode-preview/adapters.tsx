import { createElement, type ComponentProps, type ReactNode } from "react";
import { getFunctionName } from "convex/server";

export function QueryGate({
  children,
}: {
  children: (id: string) => ReactNode;
}) {
  return children("demo-warehouse");
}
const previewWarehouses = [
  { id: "demo-warehouse", code: "WH-1", name: "Demo Warehouse" },
];
const selectPreviewWarehouse = () => {};
export function useWorkspace() {
  return {
    navigationPermissions: [],
    warehouses: previewWarehouses,
    selectWarehouse: selectPreviewWarehouse,
  };
}
export function useDraftKey() {
  return "preview-actor";
}
export function useCan() {
  return true;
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
export type PreviewTicketPhotoRead = {
  ok: true;
  candidates: {
    factoryOrder?: string | null;
    productBarcodeText?: string | null;
  };
};
export const previewConfig: {
  ticketPhotoReads: PreviewTicketPhotoRead[];
  holdTicketPhotoRead: boolean;
  releaseTicketPhotoRead: (() => void) | null;
} = {
  ticketPhotoReads: [],
  holdTicketPhotoRead: false,
  releaseTicketPhotoRead: null,
};
const previewRecords = [
  {
    id: "scan-a",
    factoryOrder: "FO001",
    productBarcodeText: "PRODUCT-A",
    locationText: "Dock",
    mapped: false,
    source: "MANUAL",
    createdAt: 1000,
    version: 1,
  },
  {
    id: "scan-b",
    factoryOrder: "FO002",
    productBarcodeText: "PRODUCT-B",
    locationCode: "F1-L1",
    locationText: "F1-L1",
    mapped: true,
    source: "BARCODE",
    createdAt: 2000,
    version: 1,
  },
  {
    id: "scan-c",
    factoryOrder: "FO003",
    productBarcodeText: "PRODUCT-C",
    locationText: "Dock",
    mapped: false,
    source: "AI",
    createdAt: 3000,
    version: 1,
  },
] as const;
export function useAction() {
  return async () => {
    throw new Error("AI disabled in barcode preview");
  };
}
export function useMutation(reference: Parameters<typeof getFunctionName>[0]) {
  return async (args: unknown) => {
    // Photo uploads are disabled in the preview.
    if (getFunctionName(reference) === "finishedGoods/attachments:beginUpload")
      return { ok: false, requestId: "preview-upload" };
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
  args:
    | {
        text?: string;
        code?: string;
        filter?: string;
        search?: string;
        searchField?: string;
        exactCode?: boolean;
      }
    | "skip",
) {
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (name.endsWith(":listJobScans")) {
    previewCalls.push({ kind: name, args });
    const term = args.search?.trim().toLowerCase() ?? "";
    const items = previewRecords.filter((record) => {
      if (
        args.filter &&
        args.filter !== "ALL" &&
        record.mapped !== (args.filter === "MAPPED")
      )
        return false;
      if (!term) return true;
      const fields =
        args.searchField === "factoryOrder"
          ? [record.factoryOrder]
          : args.searchField === "productBarcodeText"
            ? [record.productBarcodeText]
            : [record.factoryOrder, record.productBarcodeText];
      return fields.some((value) => {
        const normalized = value.toLowerCase();
        return args.exactCode ? normalized === term : normalized.includes(term);
      });
    });
    return {
      ok: true,
      value: {
        status: "ready",
        scanned: items.length,
        items,
        isDone: true,
        continueCursor: "",
      },
    };
  }
  if (name.endsWith(":jobScanBuildingOptions"))
    return { ok: true, value: { buildings: [] } };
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
/** The app's own `useQuery` asks through this one. */
export function useQuery_experimental({
  query,
  args,
}: {
  query: Parameters<typeof getFunctionName>[0];
  args: Parameters<typeof useQuery>[1];
}) {
  const data = useQuery(query, args);
  return data === undefined
    ? { status: "pending" as const }
    : { status: "success" as const, data };
}
export function useConvex() {
  return {
    action: async (
      reference: Parameters<typeof getFunctionName>[0],
      args: unknown,
    ) => {
      const name = getFunctionName(reference);
      if (name === "finishedGoods/jobScans:readJobTicketForSearch") {
        previewCalls.push({ kind: name, args });
        if (previewConfig.holdTicketPhotoRead) {
          await new Promise<void>((resolve) => {
            previewConfig.releaseTicketPhotoRead = () => {
              previewConfig.holdTicketPhotoRead = false;
              previewConfig.releaseTicketPhotoRead = null;
              resolve();
            };
          });
        }
        const value = previewConfig.ticketPhotoReads.shift() ?? {
          ok: true,
          candidates: {
            factoryOrder: "FO001",
            productBarcodeText: "PRODUCT-A",
          },
        };
        return { ok: true, value };
      }
      if (name !== "finishedGoods/locationImage:extractLocationLabel")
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
