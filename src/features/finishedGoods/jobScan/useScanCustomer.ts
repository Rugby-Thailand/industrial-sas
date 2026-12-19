"use client";

import { useQuery } from "@/lib/convex/react";
import { useQueryParams } from "@/lib/deepLink";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { api } from "../../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../../convex/model/authorization/navigationPermissions";
import { normalizeCustomerName } from "../../../../convex/model/customers/customers";
import { CUSTOMER_ID } from "./jobScanDraft";

/**
 * The customer the scan is for: the `customer` query, else the one a restored
 * batch was scanned for. `requestedId` is what a draft stores.
 */
export function useScanCustomer(restoredId?: string) {
  const requested = useQueryParams().get("customer") ?? restoredId;
  const { navigationPermissions } = useWorkspace();
  const requestedId =
    requested && CUSTOMER_ID.test(requested) ? requested : undefined;
  const shouldLookup =
    !!requestedId &&
    navigationPermissions.includes(NAVIGATION_PERMISSION.customers);
  const outcome = useQuery(
    api.customers.catalogue.getCustomer,
    shouldLookup ? { customerId: requestedId } : "skip",
  );
  const customer = shouldLookup && outcome?.ok ? outcome.value : null;
  return {
    requestedId,
    pending: shouldLookup && outcome === undefined,
    customer:
      customer?.status === "ACTIVE"
        ? {
            customerId: customer.customerId,
            name: customer.name,
            code: customer.code,
            normalizedName: normalizeCustomerName(customer.name),
          }
        : undefined,
  };
}
