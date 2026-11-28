"use client";

import { useId, useRef } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import {
  duplicateReviewFingerprint,
  type duplicateTicketGroups,
  type TicketDraft,
} from "./ticketDraft";

export function DuplicateTicketReview({
  groups,
  reviews,
  onReview,
  onJump,
  onRemove,
}: {
  groups: ReturnType<typeof duplicateTicketGroups>;
  reviews: ReadonlySet<string>;
  onReview: (fingerprint: string, checked: boolean) => void;
  onJump: (key: string) => void;
  onRemove: (ticket: TicketDraft) => void;
}) {
  const t = useTranslations("JobScan");
  const headingId = useId();
  const queue = useRef<HTMLElement>(null);
  if (!groups.length) return null;

  return (
    <section ref={queue} aria-labelledby={headingId} className="space-y-2">
      <h2 id={headingId} className="text-base font-semibold">
        {t("reviewDuplicates")}
      </h2>
      {groups.map((group) => {
        const fingerprint = duplicateReviewFingerprint(group);
        const first = group[0]!.ticket.values;
        const job = first.factoryOrder!.trim();
        const product = first.productBarcodeText!.trim();
        const identity = JSON.stringify([job, product]);
        return (
          <section
            key={identity}
            className="rounded-md border border-border p-3"
          >
            <h3
              tabIndex={-1}
              data-duplicate-group=""
              className="scroll-mt-3 font-mono text-sm font-semibold wrap-anywhere focus-ring"
            >
              {job} · {product}
            </h3>
            <ul className="divide-y divide-border">
              {group.map(({ ticket, number }) => (
                <li
                  key={ticket.key}
                  className="flex flex-wrap items-center justify-between gap-x-2 py-1"
                >
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-11 px-0"
                    onClick={() => onJump(ticket.key)}
                  >
                    {t("goToTicket", { number })}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 text-danger"
                    aria-label={t("removeDuplicateTicket", { number })}
                    onClick={(event) => {
                      const groupHeading = event.currentTarget
                        .closest("section")
                        ?.querySelector<HTMLElement>("[data-duplicate-group]");
                      onRemove(ticket);
                      const target = groupHeading?.isConnected
                        ? groupHeading
                        : queue.current?.querySelector<HTMLElement>(
                            "[data-duplicate-group]",
                          );
                      if (target) target.focus();
                      else {
                        const remaining = group.find(
                          (member) => member.ticket.key !== ticket.key,
                        );
                        if (remaining) onJump(remaining.ticket.key);
                      }
                    }}
                  >
                    {t("removeDuplicateShort")}
                  </Button>
                </li>
              ))}
            </ul>
            <CheckboxField
              label={t(
                group.length === 2 ? "keepBothTickets" : "keepAllTickets",
              )}
              description={t("duplicateReview")}
              checked={reviews.has(fingerprint)}
              onChange={(event) => onReview(fingerprint, event.target.checked)}
            />
          </section>
        );
      })}
    </section>
  );
}
