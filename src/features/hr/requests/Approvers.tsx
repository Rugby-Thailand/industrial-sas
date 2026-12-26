"use client";

import { ArrowRight, IdCard } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment } from "react";

import { EntityAvatar } from "@/components/ui/EntityAvatar";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";

import { shortName } from "../parts/shortName";

export type Route = Extract<
  RefValue<typeof hrRefs.requestRoute>,
  { readonly ok: true }
>["steps"];

/** What became of a request once the server has it. */
export interface Sent {
  readonly approved: boolean;
  /** Who has it now and next; empty when that is not known here. */
  readonly route: Route;
}

const HR_STEP: Route[number] = { label: "HR", hr: true, names: [], more: 0 };

/**
 * The server's answer decides, not the approvers the form showed: they may
 * not have arrived, or the flow may have changed. Leave and time fixes answer
 * without a status that matters here; they always wait.
 */
export function sentOf(answer: unknown, route: Route | undefined): Sent {
  const { status, hr } = (answer ?? {}) as { status?: string; hr?: boolean };
  if (status === "APPROVED") return { approved: true, route: [] };
  const shown = route ?? [];
  return {
    approved: false,
    route: hr === true && shown[0]?.hr !== true ? [HR_STEP] : shown,
  };
}

/** Who decides, one after the other, in words. */
export function useRouteWords() {
  const t = useTranslations("Hr.requestForm");
  return (step: Route[number]): string => {
    const [first, ...others] = step.names;
    if (step.hr || first === undefined) return t("hr");
    const more = others.length + step.more;
    return more === 0
      ? shortName(first)
      : t("nameOrMore", { name: shortName(first), count: more });
  };
}

/** “ส่งถึง ณัฐชา → ฝ่ายบุคคล”. */
export function Approvers({ route }: { readonly route: Route }) {
  const t = useTranslations("Hr.requestForm");
  const words = useRouteWords();
  if (route.length === 0)
    return (
      <p className="text-sm leading-6 text-muted">{t("noApprovalNeeded")}</p>
    );
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-sm leading-6 text-muted">
      {t("to")}
      {route.map((step, index) => (
        <Fragment key={index}>
          {index === 0 ? null : (
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          )}
          <b className="font-semibold text-text">{words(step)}</b>
        </Fragment>
      ))}
    </p>
  );
}

/** The same path as a picture. */
export function ApproverFaces({ route }: { readonly route: Route }) {
  return (
    <span aria-hidden="true" className="flex items-center gap-2 text-muted">
      {route.map((step, index) => (
        <Fragment key={index}>
          {index === 0 ? null : <ArrowRight className="size-4 shrink-0" />}
          {step.hr || step.names[0] === undefined ? (
            <span className="grid size-9 place-items-center rounded-full bg-raised">
              <IdCard className="size-5" />
            </span>
          ) : (
            <EntityAvatar name={step.names[0]} />
          )}
        </Fragment>
      ))}
    </span>
  );
}
