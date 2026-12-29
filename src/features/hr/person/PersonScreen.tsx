"use client";

import { CircleCheck, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { usePageSearchContext } from "@/components/shell/search/pageContext";
import { IconButton } from "@/components/ui/IconButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { updateBrowserQuery } from "@/lib/browser/history";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { HR_CODES, PERSON_TABS, type PersonTab } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { EmployeeEditor } from "../EmployeeEditor";
import { EmploymentStateBadge, LastDayBadge } from "../EmploymentStateBadge";
import { HrGate, HrInlineError, HrQueryState, useHrBack } from "../HrShared";
import { PayTab } from "./PayTab";
import { answer, type PersonRecord } from "./personData";
import { PersonAccess } from "./PersonAccess";
import { PersonFiles } from "./PersonFiles";
import { PersonJob } from "./PersonJob";
import { PersonPrivate } from "./PersonPrivate";
import { PersonShift } from "./PersonShift";
import { PersonWarnings } from "./PersonWarnings";
import { useSteady } from "./useSteady";

/** What opens each part of the page. The same codes gate its functions. */
const OPENED_BY: Readonly<Record<PersonTab, string>> = {
  job: HR_CODES.peopleRead,
  shift: HR_CODES.peopleRead,
  private: HR_CODES.privateRead,
  files: HR_CODES.privateRead,
  warnings: HR_CODES.warnings,
  pay: PAYROLL_CODES.read,
  access: HR_CODES.basicRoles,
};

/**
 * One person. A part the reader may not open is not on the page at all: no
 * tab, no name and no question to the server, also when a link asks for it.
 */
export function HrPersonScreen({
  employeeId,
}: {
  readonly employeeId: string;
}) {
  const t = useTranslations("Hr.person");
  const back = useHrBack();
  const access = useHrAccess();
  const canRead = useHrCan(HR_CODES.peopleRead);
  const canManage = useHrCan(HR_CODES.peopleManage);
  const outcome = useSteady(
    useQuery(hrRefs.employee, canRead ? { employeeId } : "skip"),
    `${access.identityKey}:${employeeId}:${canRead}`,
  );
  const person = answer<{ employee: PersonRecord }>(outcome)?.employee ?? null;

  const id = useId();
  const tabs = PERSON_TABS.filter((one) =>
    access.permissions.includes(OPENED_BY[one]),
  );
  const asked = useQueryParams().get("tab") ?? "job";
  const [chosen, choose] = useUrlBackedState<string>(asked, asked);
  const tab = tabs.find((one) => one === chosen) ?? "job";

  const [editing, setEditing] = useState<"details" | "schedule" | null>(null);
  const [saved, setSaved] = useState(false);
  // Leaving the form by Cancel or a save takes it away first; the step then
  // uses up its own history entry, so the next Back leads to the list.
  const step = useWorkflowStep(
    "employeeEdit",
    `person:${employeeId}`,
    editing !== null,
    () => setEditing(null),
  );
  const edit = () => {
    setSaved(false);
    setEditing(tab === "shift" ? "schedule" : "details");
    step.enter();
  };
  // Written at once: a router move waits for the server, and a form opened
  // meanwhile would drop it, so a reload would show another part.
  const openTab = (next: PersonTab) =>
    guardedNavigate(() => {
      setSaved(false);
      choose(next);
      updateBrowserQuery((query) => {
        if (next === "job") query.delete("tab");
        else query.set("tab", next);
      });
    });

  usePageSearchContext(
    person === null
      ? null
      : {
          page: "hr.employees",
          employee: {
            id: person.id,
            code: person.code,
            name: person.displayName,
          },
        },
  );
  // With one workplace it would say the same about everybody.
  const site =
    access.sites.length > 1 || access.sitesComplete === false
      ? (person?.siteName ?? person?.siteCode)
      : undefined;
  return (
    // Positioned, so jumping to a part of the form scrolls the page and not
    // the frame around it, which hidden inputs would otherwise stretch.
    <div className="relative max-w-3xl">
      <PageHeader
        compact
        title={person?.displayName ?? t("title")}
        meta={
          person === null ? undefined : (
            <>
              <span className="min-w-0">
                {[person.code, site].filter(Boolean).join(" · ")}
              </span>
              <EmploymentStateBadge
                state={person.employmentState ?? person.status}
              />
              {person.leaving === undefined ? null : (
                <LastDayBadge leaving={person.leaving} />
              )}
            </>
          )
        }
        {...back}
      >
        {person !== null &&
        canManage &&
        editing === null &&
        (tab === "job" || tab === "shift") ? (
          <IconButton
            label={t(tab === "job" ? "editJob" : "editShift")}
            onClick={edit}
          >
            <Pencil aria-hidden="true" />
          </IconButton>
        ) : null}
      </PageHeader>
      <HrGate code={HR_CODES.peopleRead}>
        <HrQueryState outcome={outcome}>
          {() =>
            person === null ? (
              <HrInlineError code="NOT_FOUND" />
            ) : editing !== null ? (
              <EmployeeEditor
                employee={person}
                focus={editing === "schedule" ? "schedule" : null}
                onDone={(done) => {
                  setEditing(null);
                  setSaved(done !== undefined);
                }}
              />
            ) : (
              <>
                {saved ? (
                  <p
                    role="status"
                    className="flex items-center gap-1.5 pb-2 text-sm leading-6 font-medium text-success"
                  >
                    <CircleCheck aria-hidden="true" className="size-4" />
                    {t("saved")}
                  </p>
                ) : null}
                <TabList
                  low
                  id={id}
                  label={t("tabs")}
                  value={tab}
                  onValueChange={openTab}
                  tabs={tabs.map((value) => ({
                    value,
                    label: t(`tab.${value}`),
                  }))}
                />
                <div
                  // Private details never outlive the member who opened them.
                  key={`${access.identityKey}:${tab}`}
                  {...tabPanelProps(id, tab)}
                  className="pt-3"
                >
                  <Part
                    tab={tab}
                    person={person}
                    {...(tabs.includes("access")
                      ? { onAccess: () => openTab("access") }
                      : {})}
                  />
                </div>
              </>
            )
          }
        </HrQueryState>
      </HrGate>
    </div>
  );
}

function Part({
  tab,
  person,
  onAccess,
}: {
  readonly tab: PersonTab;
  readonly person: PersonRecord;
  readonly onAccess?: () => void;
}) {
  switch (tab) {
    case "job":
      return (
        <PersonJob
          person={person}
          {...(onAccess === undefined ? {} : { onAccess })}
        />
      );
    case "shift":
      return <PersonShift person={person} />;
    case "private":
      return <PersonPrivate employeeId={person.id} />;
    case "files":
      return <PersonFiles employeeId={person.id} />;
    case "warnings":
      return (
        <PersonWarnings employeeId={person.id} name={person.displayName} />
      );
    case "pay":
      return <PayTab employeeId={person.id} />;
    case "access":
      return <PersonAccess person={person} />;
  }
}
