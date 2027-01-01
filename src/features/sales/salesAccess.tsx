"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";

import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useQuery_experimental } from "@/lib/convex/react";
import {
  STEP_PERMISSION,
  STEPS,
  type Rights,
  type Step,
} from "../../../convex/model/sales/quotations";
import { salesRefs } from "./salesApi";

/** The steps this person has; `null` until that is known. */
export function useSalesRights(): Rights | null {
  const grants = useEffectiveGrants();
  return useMemo(
    () =>
      grants?.ready
        ? new Set(
            STEPS.filter((step) =>
              grants.grantedCodes.includes(STEP_PERMISSION[step]),
            ),
          )
        : null,
    [grants],
  );
}

/** Everything about quotations is only for people with one of its steps. */
export function SalesGate({
  children,
}: {
  readonly children: (rights: Rights) => ReactNode;
}) {
  const t = useTranslations("Sales");
  const rights = useSalesRights();
  if (rights === null)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  return rights.size === 0 ? (
    <>
      <PageHeader compact title={t("title")} />
      <Notice
        tone="muted"
        title={t("noAccessTitle")}
        body={t("noAccessBody")}
        testId="sales-no-access"
      />
    </>
  ) : (
    children(rights)
  );
}

const HOUR_MS = 3_600_000;
/** How somebody is called on a button: the first name. */
export const firstName = (name: string) =>
  name.replace(/@.*$/u, "").trim().split(/\s+/u)[0] ?? name;

export interface Person {
  /** Their name when there is one, else the name of the role. */
  readonly name: string;
  /** Exactly one person has the step. */
  readonly one: boolean;
  /** Everybody who has it, when they are few: "Boss or Korn". */
  readonly any: string;
}
/** More names than this say less than the name of the role. */
const FEW = 3;
/** Who has each step, for "Send to Beam". */
export function usePeople(): (step: Step) => Person {
  const t = useTranslations("Sales.roles");
  const format = useFormatter();
  // The page's time, rounded, so everybody shares one answer.
  const [at] = useState(() => Math.ceil(Date.now() / HOUR_MS) * HOUR_MS);
  const answer = useQuery_experimental({
    query: salesRefs.people,
    args: { at },
  });
  const people =
    answer.status === "success" && answer.data.ok ? answer.data.value : [];
  return (step) => {
    const holders = people.find((one) => one.step === step);
    const names = (holders?.names ?? []).map(firstName);
    const [name] = names;
    const one = names.length === 1 && !holders!.more;
    if (one && name) return { name, one, any: name };
    const few = names.length > 0 && names.length <= FEW && !holders!.more;
    return {
      name: t(step),
      one: false,
      any: few ? format.list(names, { type: "disjunction" }) : t(step),
    };
  };
}
