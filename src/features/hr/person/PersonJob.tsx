"use client";

import {
  BadgeCheck,
  Building2,
  CalendarCheck,
  CalendarX2,
  CircleUserRound,
  Hourglass,
  IdCard,
  MapPin,
  MessageSquareText,
  Signature,
  UserCheck,
  UsersRound,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { TextLink } from "@/components/ui/TextLink";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { hrPersonPath } from "@/lib/navigation";

import { formatBusinessDate } from "../format";
import { HrInlineError, HrQueryState } from "../HrShared";
import { keepWords } from "../parts/keepWords";
import { FactRows, type Fact } from "./FactRows";
import { LeavingNotice } from "./LeavingNotice";
import { answer, type PersonRecord } from "./personData";
import {
  PersonLifecycle,
  useLifecycleDialog,
  type Lifecycle,
} from "./PersonLifecycle";
import { useSteady } from "./useSteady";

/** Where somebody works, for whom and since when, and what may change it. */
export function PersonJob({
  person,
  onAccess,
}: {
  readonly person: PersonRecord;
  readonly onAccess?: () => void;
}) {
  const outcome = useSteady(
    useQuery(hrRefs.employeeLifecycle, { employeeId: person.id }),
    person.id,
  );
  const lifecycle = answer<Lifecycle>(outcome);
  const { open, dialog } = useLifecycleDialog(person, lifecycle);
  return (
    <div className="space-y-4">
      <LeavingNotice
        person={person}
        onLastDay={() => open("OFFBOARD")}
        {...(onAccess === undefined ? {} : { onAccess })}
      />
      <FactRows items={useJobFacts(person, lifecycle)} testId="hr-person-job" />
      <HrQueryState outcome={outcome}>
        {() =>
          lifecycle === undefined ? (
            <HrInlineError code="NOT_FOUND" />
          ) : (
            <PersonLifecycle
              lifecycle={lifecycle}
              leaving={person.leaving !== undefined}
              onOpen={open}
            />
          )
        }
      </HrQueryState>
      {dialog}
    </div>
  );
}

function useJobFacts(
  person: PersonRecord,
  lifecycle: Lifecycle | undefined,
): readonly Fact[] {
  const t = useTranslations("Hr.person");
  const words = useTranslations("Hr.employees");
  const life = useTranslations("Hr.employeeProfile");
  const locale = useLocale();
  const unset = <span className="font-normal text-muted">{t("notSet")}</span>;
  const date = (value: string) => formatBusinessDate(value, locale);
  const { reports } = person;
  const facts: (Fact | false)[] = [
    {
      id: "department",
      icon: Building2,
      label: words("department"),
      value: person.departmentName ?? unset,
    },
    {
      id: "position",
      icon: IdCard,
      label: words("position"),
      value:
        [person.positionName, person.levelName].filter(Boolean).join(" · ") ||
        unset,
    },
    {
      id: "supervisor",
      icon: UserCheck,
      label: keepWords(words("supervisor")),
      value: <Supervisor person={person} unset={unset} />,
      note:
        person.supervisorReviewAccess === false ? (
          <Missing>{words("noReviewAccess")}</Missing>
        ) : undefined,
    },
    {
      id: "start",
      icon: CalendarCheck,
      label: t("started"),
      value: date(person.employmentStartDate),
    },
    person.branchName !== undefined && {
      id: "branch",
      icon: MapPin,
      label: words("branch"),
      value: person.branchName,
    },
    person.employmentType !== undefined && {
      id: "type",
      icon: Signature,
      label: words("employmentType"),
      value: words(`employmentTypeValue.${person.employmentType}`),
    },
    person.probationConfirmedDate === undefined &&
      person.probationEndDate !== undefined && {
        id: "probation",
        icon: Hourglass,
        label: life("probationEnd"),
        value: date(person.probationEndDate),
      },
    person.probationConfirmedDate !== undefined && {
      id: "confirmed",
      icon: BadgeCheck,
      label: life("confirmedOn"),
      value: date(person.probationConfirmedDate),
    },
    person.separation === undefined &&
      person.employmentEndDate !== undefined && {
        id: "end",
        icon: CalendarX2,
        label: words("employmentEnd"),
        value: date(person.employmentEndDate),
      },
    person.separation !== undefined && {
      id: "last",
      icon: CalendarX2,
      label: life("lastWorkingDay"),
      value: date(person.separation.lastWorkingDate),
    },
    // The reason arrives only for people who manage employees.
    lifecycle?.separation?.reason !== undefined && {
      id: "reason",
      icon: MessageSquareText,
      label: life("exitReason"),
      value: lifecycle.separation.reason,
    },
    reports !== undefined &&
      reports.count > 0 && {
        id: "team",
        icon: UsersRound,
        label: t("team"),
        value: t(reports.more ? "teamMore" : "teamCount", {
          count: reports.count,
        }),
      },
    {
      id: "account",
      icon: CircleUserRound,
      label: t("account"),
      value:
        person.linkedUserId === undefined ? (
          <span className="font-normal text-muted">{words("noAccount")}</span>
        ) : (
          (person.linkedName ?? words("unknownMember"))
        ),
      note:
        person.linkedSelfAccess === false ? (
          <Missing>{words("noSelfAccess")}</Missing>
        ) : undefined,
    },
  ];
  return facts.filter((fact) => fact !== false);
}

/** Their own page, when the reader may open it. */
function Supervisor({
  person,
  unset,
}: {
  readonly person: PersonRecord;
  readonly unset: ReactNode;
}) {
  if (!person.supervisorName) return unset;
  return person.supervisorEmployeeId === undefined ? (
    person.supervisorName
  ) : (
    <TextLink
      href={hrPersonPath(person.supervisorEmployeeId)}
      className="min-h-0 dense:min-h-0"
    >
      {person.supervisorName}
    </TextLink>
  );
}

function Missing({ children }: { readonly children: ReactNode }) {
  return (
    <span className="block text-xs leading-5 font-normal text-warning">
      {children}
    </span>
  );
}
