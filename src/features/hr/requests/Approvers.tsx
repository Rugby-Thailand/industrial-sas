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
