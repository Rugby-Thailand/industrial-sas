interface PublicDenial {
  readonly kind: "AUTHORIZATION_DENIED";
  readonly code: string;
  readonly requestId: string;
  readonly message: string;
}

export type TenantOutcome<Value> =
  | { readonly ok: true; readonly requestId: string; readonly value: Value }
  | {
      readonly ok: false;
      readonly requestId: string;
      readonly denial: PublicDenial;
    };

export type ReadScope = "ORG" | "WAREHOUSE";

export type LedgerPanelState<Row> =
  | { readonly kind: "BACKEND_MISSING" }
  | { readonly kind: "SIGN_IN_REQUIRED" }
  | { readonly kind: "WAREHOUSE_MISSING" }
  | { readonly kind: "LOADING" }
  | { readonly kind: "DENIED"; readonly requestId: string }
  | {
      readonly kind: "LEDGER_ERROR";
      readonly code: string;
      readonly requestId: string;
    }
  | { readonly kind: "ERROR"; readonly code: string }
  | {
      readonly kind: "READY";
      readonly rows: readonly Row[];
      readonly nextCursor: string | null;
      readonly complete: boolean;
      readonly requestId: string;
    };

export const UNKNOWN_FAILURE_CODE = "UNKNOWN";

export function failureCodeOf(failure: unknown): string {
  if (typeof failure !== "object" || failure === null) {
    return UNKNOWN_FAILURE_CODE;
  }
  const data = (failure as { readonly data?: unknown }).data;
  if (typeof data !== "object" || data === null) return UNKNOWN_FAILURE_CODE;
  const code = (data as { readonly code?: unknown }).code;
  return typeof code === "string" && code.length > 0
    ? code
    : UNKNOWN_FAILURE_CODE;
}
