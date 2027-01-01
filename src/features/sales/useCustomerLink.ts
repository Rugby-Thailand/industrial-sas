"use client";

import { useMutation } from "convex/react";

import { useAction, useQuery_experimental } from "@/lib/convex/react";
import { QUOTATION_PATH } from "../../../convex/model/sales/links";
import {
  salesActions,
  salesRefs,
  salesWrites,
  type CustomerLink,
} from "./salesApi";
import { refused, type SalesAnswer } from "./useSalesCommand";
import type { Desk } from "./useQuotationDesk";

type Made =
  | {
      readonly ok: true;
      readonly value:
        | { readonly ok: true; readonly linkCode?: string }
        | {
            readonly ok: false;
            readonly code: string;
            readonly field?: string;
          };
    }
  | { readonly ok: false };

/** Somebody changed the link since this page read it. */
const changed = (
  { code, field }: { code: string; field?: string },
  conflict: "LINK_CHANGED" | "LINK_CLOSE_CHANGED" = "LINK_CHANGED",
) => refused(code === "VERSION_CONFLICT" ? conflict : code, field);

/**
 * The customer's link. The server gives a code one time and never again, so
 * nothing here makes one by itself: every copy, QR code and print asks once.
 */
export function useCustomerLink({ quotation, rights, command }: Desk) {
  const { quotationId, revision, status } = quotation;
  const answer = useQuery_experimental({
    query: salesRefs.link,
    // The Cost maker has nothing to do with the customer.
    args:
      rights.has("CONTACT") || rights.has("PRICE") || rights.has("APPROVE")
        ? { quotationId }
        : "skip",
  });
  const makeCode = useAction(salesActions.makeLink);
  const closeLink = useMutation(salesWrites.closeLink);
  const link: CustomerLink | null =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  // The first link of a quotation is number 1.
  const linkNo = link?.linkNo ?? 1;
  const saved = { quotationId, revision, status };

  /** An address that opens the customer's page; `null` when refused. */
  async function make(name: "copy" | "qr" | "print"): Promise<string | null> {
    let code: string | undefined;
    const done = await command.run(
      `link:${name}`,
      linkNo,
      async (requestId): Promise<SalesAnswer> => {
        const ask = (id: string): Promise<Made> =>
          makeCode({ requestId: id, quotationId, linkNo });
        let made = await ask(requestId);
        // It worked before, but the code went lost with that answer.
        if (made.ok && made.value.ok && made.value.linkCode === undefined)
          made = await ask(crypto.randomUUID());
        if (!made.ok) return made;
        if (!made.value.ok) return changed(made.value);
        code = made.value.linkCode;
        return code
          ? { ok: true, value: { ok: true, ...saved } }
          : refused("UNKNOWN");
      },
    );
    return done && code
      ? `${window.location.origin}${QUOTATION_PATH}#${code}`
      : null;
  }

  const close = (onDone: () => void) =>
    command.run(
      "link:close",
      linkNo,
      async (requestId) => {
        const closed = await closeLink({ requestId, quotationId, linkNo });
        return closed.ok && !closed.value.ok
          ? changed(
              {
                code: closed.value.code,
                ...(closed.value.field ? { field: closed.value.field } : {}),
              },
              "LINK_CLOSE_CHANGED",
            )
          : closed;
      },
      onDone,
    );

  return { link, make, close };
}
export type Link = ReturnType<typeof useCustomerLink>;
