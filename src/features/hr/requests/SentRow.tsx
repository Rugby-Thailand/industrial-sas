"use client";

import { Pencil, Undo2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { Link } from "@/i18n/navigation";

import { baht } from "../parts/money";
import { RowIcon } from "../parts/RowIcon";
import { CancelForm } from "./CancelForm";
import {
  correctHref,
  KIND_ICON,
  requestHref,
  takesCorrection,
  type MyRequest,
} from "./look";
import { RequestStatus } from "./RequestStatus";
import { useCancel } from "./useCancel";
import { useRequestWords } from "./useRequestWords";

/** How much money a request is about, where it is about money. */
const amountOf = (item: MyRequest): number | null =>
  item.source !== "REQUEST"
    ? null
    : item.details.kind === "EXPENSE"
      ? item.details.totalSatang
      : item.details.kind === "ADVANCE"
        ? item.details.amountSatang
        : null;

/** One sent request: where it is, and what its sender may still do. */
export function SentRow({
  item,
  employeeId,
  today,
}: {
  readonly item: MyRequest;
  readonly employeeId: string;
  readonly today: string;
}) {
  const t = useTranslations("Hr.requestForm");
  const words = useRequestWords(today);
  const cancel = useCancel(item, employeeId, today);
  const button = useRef<HTMLButtonElement>(null);
  // Closing the question puts the focus back where it was asked from.
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !cancel.asking) button.current?.focus();
    wasAsking.current = cancel.asking;
  }, [cancel.asking]);
  const href = requestHref(item);
  const amount = amountOf(item);
  return (
    <ListRow
      leading={<RowIcon icon={KIND_ICON[item.kind]} />}
      title={words.title(item)}
      facts={item.reason || undefined}
      status={<RequestStatus item={item} />}
      {...(amount === null ? {} : { value: baht(amount) })}
      {...(href === null ? {} : { href })}
      {...(cancel.step === null
        ? {}
        : {
            arrow: false as const,
            actions: (
              <IconButton
                ref={button}
                label={t(cancel.step === "KEEP" ? "keepRow" : "cancelRow", {
                  name: words.title(item),
                })}
                aria-expanded={cancel.asking}
                pending={cancel.write.pending}
                disabled={cancel.write.locked}
                onClick={cancel.asking ? cancel.back : cancel.ask}
              >
                {cancel.step === "KEEP" ? (
                  <Undo2 aria-hidden="true" />
                ) : (
                  <X aria-hidden="true" />
                )}
              </IconButton>
            ),
          })}
      footer={
        item.note !== undefined ||
        takesCorrection(item) ||
        cancel.asking ||
        cancel.failed ? (
          <div className="space-y-2 pb-1 pl-11 text-sm leading-6">
            {item.note !== undefined || takesCorrection(item) ? (
              <div className="flex flex-wrap items-center gap-x-4">
                {item.note === undefined ? null : (
                  <p className="min-w-0 flex-1 basis-48 wrap-anywhere text-text">
                    “{item.note}”
                  </p>
                )}
                {takesCorrection(item) ? (
                  <Button asChild variant="ghost" className="-ml-3 text-link">
                    <Link href={correctHref(item)}>
                      <Pencil aria-hidden="true" />
                      {t("correct")}
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : null}
            <CancelForm item={item} cancel={cancel} />
          </div>
        ) : undefined
      }
    />
  );
}
