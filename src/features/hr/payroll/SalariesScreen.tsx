"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { Segmented } from "@/components/ui/Segmented";
import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { HrGate, useHrBack } from "../HrShared";
import { PayLock, ShownUntil } from "../parts/PayLock";
import {
  useFreshAccess,
  type FreshClient,
  type Shown,
} from "../useFreshAccess";
import { formatBaht } from "./money";
import { NotSet, PersonPay, personPay, type PersonPayValue } from "./PersonPay";

type Person = Extract<
  RefValue<typeof payrollRefs.salaries>,
  { written: true }
>["items"][number];
interface Everybody {
  readonly people: readonly Person[];
  /** More people exist than were read. */
  readonly more: boolean;
}
/** Pages of 50 people read in one look. */
const MAX_PAGES = 20;

const everybody =
  (date: string) =>
  async ({ ask }: FreshClient): Promise<Shown<Everybody>> => {
    const people: Person[] = [];
    let until = Infinity;
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer: Extract<
        RefValue<typeof payrollRefs.salaries>,
        { written: true }
      > = await ask(payrollRefs.salaries, {
        date,
        ...(cursor === null ? {} : { cursor }),
      });
      people.push(...answer.items);
      until = Math.min(until, answer.expiresAt);
      cursor = answer.nextCursor;
      if (cursor === null) break;
    }
    return { value: { people, more: cursor !== null }, until };
  };

/** Everybody's salary on one page, and who has none yet. */
export function HrSalariesScreen() {
  const t = useTranslations("Hr.pay");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} compact {...back} />
      <HrGate code={PAYROLL_CODES.read}>
        <Salaries />
      </HrGate>
    </>
  );
}

function Salaries() {
  const t = useTranslations("Hr.pay");
  const { today = "" } = useHrAccess();
  const list = useFreshAccess<Everybody>("salaries");
  const person = useFreshAccess<PersonPayValue>("salaries:person");
  const [openId, setOpenId] = useState<string | null>(null);
  const load = (keep = false) => void list.open(everybody(today), { keep });
  if (list.shown === null)
    return <PayLock access={list} onOpen={() => load()} />;
  const { value, until } = list.shown;
  return (
    <People
      {...value}
      until={until}
      openId={openId}
      onOpen={(id) => {
        setOpenId(id);
        if (id === null) person.hide();
        else void person.open(personPay(id), { replace: true });
      }}
      detail={(employeeId) => (
        <PersonPay
          employeeId={employeeId}
          access={person}
          onSaved={() => load(true)}
        />
      )}
      label={t("title")}
    />
  );
}

function People({
  people,
  more,
  until,
  openId,
  onOpen,
  detail,
  label,
}: Everybody & {
  readonly until: number;
  readonly openId: string | null;
  readonly onOpen: (employeeId: string | null) => void;
  readonly detail: (employeeId: string) => React.ReactNode;
  readonly label: string;
}) {
  const t = useTranslations("Hr.pay");
  const [text, setText] = useState("");
  const [show, setShow] = useState<"ALL" | "NOT_SET">("ALL");
  const [withLeft, setWithLeft] = useState(false);
  const active = people.filter((person) => person.status === "ACTIVE");
  const left = people.filter((person) => person.status !== "ACTIVE");
  const notSet = active.filter((person) => person.salary === null).length;
  const wanted = text.trim().toLocaleLowerCase();
  const found = [
    ...(show === "NOT_SET"
      ? active.filter(
          (person) => person.salary === null || person.employeeId === openId,
        )
      : active),
    ...(withLeft && show === "ALL" ? left : []),
  ].filter(
    (person) =>
      wanted === "" ||
      `${person.name} ${person.code}`.toLocaleLowerCase().includes(wanted),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchField
          label={t("search")}
          clearLabel={t("clearSearch")}
          value={text}
          onValueChange={setText}
          className="min-w-0 flex-[1_1_12rem] sm:max-w-xs"
        />
        {notSet === 0 ? null : (
          <Segmented
            label={t("show")}
            value={show}
            onValueChange={setShow}
            options={[
              { value: "ALL", label: t("everyone") },
              { value: "NOT_SET", label: t("notSetCount", { count: notSet }) },
            ]}
          />
        )}
        <span className="ml-auto">
          <ShownUntil until={until} />
        </span>
      </div>
      {found.length === 0 ? (
        <EmptyState title={t("none")} />
      ) : (
        <RowList flush aria-label={label}>
          {found.map((person) => (
            <PersonRow
              key={person.employeeId}
              person={person}
              open={person.employeeId === openId}
              onOpen={() =>
                onOpen(person.employeeId === openId ? null : person.employeeId)
              }
            >
              {detail}
            </PersonRow>
          ))}
        </RowList>
      )}
      {more ? (
        <p role="alert" className="text-sm leading-6 text-muted">
          {t("more", { count: people.length })}
        </p>
      ) : null}
      {left.length > 0 && show === "ALL" ? (
        <Button
          type="button"
          variant="ghost"
          className="-ml-2"
          aria-expanded={withLeft}
          onClick={() => setWithLeft(!withLeft)}
        >
          {withLeft ? t("hideLeft") : t("showLeft", { count: left.length })}
        </Button>
      ) : null}
    </div>
  );
}

function PersonRow({
  person,
  open,
  onOpen,
  children,
}: {
  readonly person: Person;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly children: (employeeId: string) => React.ReactNode;
}) {
  const t = useTranslations("Hr.pay");
  const locale = useLocale();
  const { salary } = person;
  return (
    <ListRow
      title={person.name}
      facts={[
        person.code,
        ...(salary ? [t(`type.${salary.payType}`)] : []),
        ...(person.status === "ACTIVE" ? [] : [t("left")]),
      ].join(" · ")}
      value={
        salary ? (
          formatBaht(salary.amountSatang, locale)
        ) : (
          <NotSet label={t("notSet")} />
        )
      }
      onOpen={onOpen}
      selected={open}
      expanded={open}
      testId="hr-salary-row"
      footer={open ? children(person.employeeId) : null}
    />
  );
}
