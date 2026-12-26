"use client";

import { ChevronDown, CircleAlert, CircleCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { InlineAsk, keepWords, shortName } from "@/features/hr";
import { Button } from "@/components/ui/button";
import { useDisclosure } from "@/components/ui/Disclosure";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readDenialReason } from "@/lib/authorization/refusalMessage";
import { formatBusinessDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";

import {
  valueOf,
  type AreaHolders,
  type Leaver,
  type LeaversAnswer,
} from "./accessData";
import { AREA_ICONS } from "./AreaIcons";
import { roleLabel } from "./roleLabel";
import { useAccessWrite } from "./useAccessWrite";

type Holder = AreaHolders["holders"][number];

/**
 * The page's answer at a glance: who sees salaries, private details and
 * warnings, who gives access, and who left but still holds a role. A line
 * opens to the people and the roles behind it.
 */
export function AccessWhoTab({
  areas,
  leavers: answer,
  canManage,
  canOpen,
  onOpenPerson,
}: {
  readonly areas: readonly AreaHolders[];
  readonly leavers: LeaversAnswer;
  readonly canManage: boolean;
  /** Whether this page has read the person's roles. */
  readonly canOpen: (membershipId: string) => boolean;
  readonly onOpenPerson: (membershipId: string) => void;
}) {
  // Kept after the list drops them, so the answer stays where it was asked.
  const [removed, setRemoved] = useState<readonly Leaver[]>([]);
  const waiting = (valueOf(answer)?.leavers ?? []).filter(
    (one) =>
      !removed.some(({ membershipId }) => membershipId === one.membershipId),
  );
  const someone = waiting.length + removed.length > 0;
  return (
    <div className="max-w-2xl">
      <ul className="divide-y divide-border">
        {areas.map((area) => (
          <Area
            key={area.area}
            area={area}
            canOpen={canOpen}
            onOpenPerson={onOpenPerson}
          />
        ))}
      </ul>
      <div className="mt-3 border-t border-border" data-testid="access-leavers">
        {someone ? (
          <ul className="divide-y divide-border">
            {removed.map((leaver) => (
              <Removed key={leaver.membershipId} leaver={leaver} />
            ))}
            {waiting.map((leaver) => (
              <StillIn
                key={leaver.membershipId}
                leaver={leaver}
                canManage={canManage}
                onRemoved={() => setRemoved((all) => [...all, leaver])}
              />
            ))}
          </ul>
        ) : null}
        <LeaversState answer={answer} someone={someone} />
      </div>
    </div>
  );
}

/** Why no list of leavers is there, so that only a real nobody reads so. */
function LeaversState({
  answer,
  someone,
}: {
  readonly answer: LeaversAnswer;
  readonly someone: boolean;
}) {
  const t = useTranslations("Access.who");
  const formatRefusal = useRefusalFormatter();
  if (answer?.ok === false)
    return (
      <Notice
        layout="inline"
        tone="danger"
        role="alert"
        title={t("leaversRefused")}
        body={formatRefusal({
          reason: readDenialReason(answer.denial),
          requestId: answer.requestId,
        })}
      />
    );
  if (answer?.value.checked === false)
    return (
      <Notice layout="inline" tone="warning" title={t("leaversUnchecked")} />
    );
  if (someone) return null;
  return (
    <p role="status" className="px-1 py-2 text-sm leading-6 text-muted">
      {t(answer === undefined ? "leaversLoading" : "noLeavers")}
    </p>
  );
}

function Area({
  area: { area, holders, basicRolesOnly },
  canOpen,
  onOpenPerson,
}: {
  readonly area: AreaHolders;
  readonly canOpen: (membershipId: string) => boolean;
  readonly onOpenPerson: (membershipId: string) => void;
}) {
  const t = useTranslations("Access");
  const { open, panelId, toggle } = useDisclosure();
  const Icon = AREA_ICONS[area];
  const nameOf = ({ isSelf, displayName, partly }: Holder) => {
    const name = isSelf ? t("who.you") : shortName(displayName);
    return partly === null ? name : `${name} (${t(`who.partly.${partly}`)})`;
  };
  const people = [
    ...holders.map((one) => ({ ...one, only: null })),
    ...basicRolesOnly.map((one) => ({ ...one, only: t("who.basicOnly") })),
  ];
  return (
    <li data-testid={`access-area-${area}`}>
      <button
        {...toggle}
        disabled={people.length === 0}
        className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-1 py-2 text-left transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:hover:bg-transparent"
      >
        <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-6 font-semibold text-text">
            {t(`who.areas.${area}`)}
          </span>
          <span className="block text-sm leading-6 text-muted">
            {holders.length === 0
              ? t("who.nobody")
              : holders.map((one, index) => (
                  <span key={one.membershipId}>
                    {index === 0 ? null : " · "}
                    <span className="whitespace-nowrap">{nameOf(one)}</span>
                  </span>
                ))}
          </span>
        </span>
        <span className="shrink-0 text-sm font-semibold text-text tabular-nums">
          {t("who.count", { count: holders.length })}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-muted transition-transform motion-reduce:transition-none",
            open && "rotate-180",
            people.length === 0 && "invisible",
          )}
        />
      </button>
      <div id={panelId} hidden={!open}>
        {open ? (
          <RowList flush className="border-t border-border pl-8">
            {people.map((one) => (
              <ListRow
                key={one.membershipId}
                title={
                  one.isSelf
                    ? `${one.displayName} (${t("who.you")})`
                    : one.displayName
                }
                facts={[
                  one.partly === null ? null : t(`who.partly.${one.partly}`),
                  one.only,
                  ...one.roles.map((role) => roleLabel(role, t)),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {...(canOpen(one.membershipId)
                  ? { onOpen: () => onOpenPerson(one.membershipId) }
                  : {})}
              />
            ))}
          </RowList>
        ) : null}
      </div>
    </li>
  );
}

/** Somebody whose last day has passed and who still holds a role. */
function StillIn({
  leaver,
  canManage,
  onRemoved,
}: {
  readonly leaver: Leaver;
  readonly canManage: boolean;
  readonly onRemoved: () => void;
}) {
  const t = useTranslations("Access");
  const roles = useRoleNames(leaver);
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const remove = useAccessWrite(
    api.authorization.roles.assignMemberRoles,
    `leaver:${leaver.membershipId}`,
  );
  // The button that was pressed goes away, so its focus moves with the ask.
  useEffect(() => {
    if (!moved.current) return;
    (asking ? cancel : first).current?.focus();
  }, [asking]);
  const ask = (next: boolean) => {
    moved.current = true;
    remove.setError("");
    setAsking(next);
  };
  const name = shortName(leaver.displayName);
  return (
    <li
      className="px-1 py-2"
      data-testid={`access-leaver-${leaver.membershipId}`}
    >
      <LeaverLine
        leaver={leaver}
        icon={
          <CircleAlert
            aria-hidden="true"
            className="size-5 shrink-0 text-warning"
          />
        }
        fact={t(leaver.isSelf ? "who.byOther" : "who.byHand", { roles })}
      >
        {canManage && !leaver.isSelf && !asking ? (
          <Button
            ref={first}
            type="button"
            variant="ghost"
            aria-label={t("who.removeFrom", { name: leaver.displayName })}
            onClick={() => ask(true)}
          >
            {t("who.remove")}
          </Button>
        ) : null}
      </LeaverLine>
      {asking ? (
        <div className="space-y-2 pt-1 pl-8">
          <InlineAsk question={t("who.ask", { roles, name })}>
            <Button
              ref={cancel}
              type="button"
              variant="outline"
              disabled={remove.busy}
              onClick={() => ask(false)}
            >
              {t("roles.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              pending={remove.busy}
              pendingLabel={t("who.removing")}
              onClick={() =>
                void remove.send(
                  {
                    membershipId: leaver.membershipId,
                    roleIds: [...leaver.keptRoleIds],
                    fromRoleIds: [
                      ...leaver.roles.map(({ _id }) => _id),
                      ...leaver.keptRoleIds,
                    ],
                  },
                  onRemoved,
                )
              }
            >
              {t("who.remove")}
            </Button>
          </InlineAsk>
          <ErrorNotice message={remove.error || null} />
        </div>
      ) : null}
    </li>
  );
}

function Removed({ leaver }: { readonly leaver: Leaver }) {
  const t = useTranslations("Access.who");
  const line = useRef<HTMLLIElement>(null);
  // It takes the place of the button that was pressed.
  useEffect(() => {
    line.current?.focus({ preventScroll: true });
  }, []);
  return (
    <li ref={line} tabIndex={-1} className="px-1 py-2 outline-none">
      <LeaverLine
        leaver={leaver}
        icon={
          <CircleCheck
            aria-hidden="true"
            className="size-5 shrink-0 text-success"
          />
        }
        fact={<span role="status">{t("removed")}</span>}
      />
    </li>
  );
}

function LeaverLine({
  leaver,
  icon,
  fact,
  children,
}: {
  readonly leaver: Leaver;
  readonly icon: React.ReactNode;
  readonly fact: React.ReactNode;
  readonly children?: React.ReactNode;
}) {
  const t = useTranslations("Access.who");
  const locale = useLocale();
  return (
    <div className="flex min-h-10 items-center gap-3">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-6 font-semibold text-text">
          {leaver.isSelf ? t("you") : shortName(leaver.displayName)}{" "}
          <span className="font-normal whitespace-nowrap text-muted">
            {t("left", {
              date: formatBusinessDate(leaver.lastWorkingDate, locale, {
                short: true,
              }),
            })}
          </span>
        </p>
        <p className="text-sm leading-6 text-muted">
          {typeof fact === "string" ? keepWords(fact) : fact}
        </p>
      </div>
      {children}
    </div>
  );
}

/** The roles to take away, joined the way the language joins them. */
function useRoleNames({ roles }: Leaver) {
  const t = useTranslations("Access");
  const locale = useLocale();
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    roles.map((role) => roleLabel(role, t)),
  );
}
