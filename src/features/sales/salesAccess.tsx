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
  type Rights,
  type Step,
} from "../../../convex/model/sales/quotations";
import { salesRefs } from "./salesApi";

/** The steps of a kind this person has; `null` until that is known. */
export function useStepRights<Name extends string>(
  permission: Readonly<Record<Name, string>>,
): ReadonlySet<Name> | null {
  const grants = useEffectiveGrants();
  return useMemo(
    () =>
      grants?.ready
        ? new Set(
            (Object.keys(permission) as Name[]).filter((step) =>
              grants.grantedCodes.includes(permission[step]),
            ),
          )
        : null,
    [grants, permission],
  );
}
export const useSalesRights = (): Rights | null =>
  useStepRights(STEP_PERMISSION);

/** A page only for people with one of its steps. */
export function StepGate<Name extends string>({
  rights,
  title,
  loading,
  noAccess,
  children,
}: {
  readonly rights: ReadonlySet<Name> | null;
  readonly title: string;
  readonly loading: string;
  readonly noAccess: { readonly title: string; readonly body: string };
  readonly children: (rights: ReadonlySet<Name>) => ReactNode;
}) {
  if (rights === null)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} label={loading} />;
  return rights.size === 0 ? (
    <>
      <PageHeader compact title={title} />
      <Notice tone="muted" {...noAccess} testId="sales-no-access" />
    </>
  ) : (
    children(rights)
  );
}

/** Everything about quotations is only for people with one of its steps. */
export function SalesGate({
  children,
}: {
  readonly children: (rights: Rights) => ReactNode;
}) {
  const t = useTranslations("Sales");
  return (
    <StepGate
      rights={useSalesRights()}
      title={t("title")}
      loading={t("loading")}
      noAccess={{ title: t("noAccessTitle"), body: t("noAccessBody") }}
    >
      {children}
    </StepGate>
  );
}

const HOUR_MS = 3_600_000;
/** How somebody is called on a button: the first name. */
export const firstName = (name: string) =>
  /^(?:(?:khun|คุณ|mrs?\.?|ms\.?)\s+)?\S+/iu.exec(
    name.replace(/@.*$/u, "").trim(),
  )?.[0] ?? name;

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
/** The page's time, rounded, so everybody shares one answer. */
export function useRoundedNow() {
  const [at] = useState(() => Math.ceil(Date.now() / HOUR_MS) * HOUR_MS);
  return at;
}
/** Who has each step, for "Send to Beam". */
export function usePeople(): (step: Step) => Person {
  const t = useTranslations("Sales.roles");
  const at = useRoundedNow();
  const answer = useQuery_experimental({
    query: salesRefs.people,
    args: { at },
  });
  return usePersonOf(
    answer.status === "success" && answer.data.ok ? answer.data.value : [],
    t,
  );
}
/** One name for each step, or the name of its role. */
export function usePersonOf<Name extends string>(
  people: readonly {
    readonly step: Name;
    readonly names: readonly string[];
    readonly more: boolean;
  }[],
  t: (step: Name) => string,
): (step: Name) => Person {
  const format = useFormatter();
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
