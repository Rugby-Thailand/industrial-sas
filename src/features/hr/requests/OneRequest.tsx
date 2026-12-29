"use client";

import { ArrowRight, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";

import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/PageHeader";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { HrGate, HrInlineError } from "../HrShared";
import { CancelForm } from "./CancelForm";
import { correctHref, SENT_HREF, takesCorrection } from "./look";
import { RequestFacts, RequestPast } from "./RequestStory";
import { useCancel } from "./useCancel";

type One = Extract<RefValue<typeof hrRefs.myRequest>, { readonly ok: true }>;

/**
 * One request of my own with everything that happened to it. Links in notices
 * and messages open it (`/hr/leave/[id]`, `/hr/requests/[id]`).
 */
export function HrOneRequestScreen({
  requestId,
}: {
  readonly requestId: string;
}) {
  const t = useTranslations("Hr.oneRequest");
  return (
    <>
      <PageHeader compact title={t("title")} backFallbackHref={SENT_HREF} />
      <HrGate code={HR_CODES.self}>
        <Load key={requestId} id={requestId} />
      </HrGate>
    </>
  );
}

function Load({ id }: { readonly id: string }) {
  const outcome = useHrQuery(hrRefs.myRequest, { id }, false);
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) =>
        value.ok ? <Request one={value} /> : <HrInlineError code={value.code} />
      }
    </OutcomeGate>
  );
}

function Request({ one }: { readonly one: One }) {
  return (
    <article className="max-w-3xl space-y-5">
      <RequestFacts story={one} />
      <Actions one={one} />
      <RequestPast story={one} />
    </article>
  );
}

/** What the sender may still do with it, or who can when they may not. */
function Actions({
  one: { item, employeeId, today, changedSince },
}: {
  readonly one: One;
}) {
  const t = useTranslations("Hr.oneRequest");
  const form = useTranslations("Hr.requestForm");
  const cancel = useCancel(item, employeeId, today);
  const { step } = cancel;
  const started =
    item.source === "LEAVE" && item.status === "APPROVED" && item.from <= today;
  const correct = takesCorrection(item);
  const day = item.source === "CORRECTION";
  if (!started && !correct && !day && step === null) return null;
  return (
    <div className="space-y-2 text-sm leading-6">
      {started ? <p className="text-muted">{t("started")}</p> : null}
      {changedSince ? <p className="text-text">{t("changedSince")}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {correct ? (
          <Button asChild>
            <Link href={correctHref(item)}>
              <Pencil aria-hidden="true" />
              {form("correct")}
            </Link>
          </Button>
        ) : null}
        {step === null || cancel.asking ? null : (
          <Button
            type="button"
            variant="outline"
            pending={cancel.write.pending}
            disabled={cancel.write.locked}
            onClick={cancel.ask}
          >
            {form(`cancelYes.${step}`)}
          </Button>
        )}
        {day ? (
          <Button asChild variant="ghost" className="text-link first:-ml-3">
            <Link href={`${ROUTES.hrTime}?day=${item.from}`}>
              {t("openDay")}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </div>
      <CancelForm item={item} cancel={cancel} />
    </div>
  );
}
