"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { Tag } from "@/components/ui/Tag";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { Link } from "@/i18n/navigation";
import { useQuery_experimental } from "@/lib/convex/react";
import { quotationPath, ROUTES } from "@/lib/navigation";
import type { Rights } from "../../../convex/model/sales/quotations";
import { LimitSetting } from "./LimitSetting";
import {
  CameAvatar,
  Group,
  NotRead,
  Pages,
  Rooms,
  type ListPage,
} from "./listParts";
import { satangText } from "./numbers";
import { LOW } from "./parts";
import { ReminderSetting } from "./ReminderSetting";
import { SalesGate, usePeople } from "./salesAccess";
import { salesRefs, type QuotationRow } from "./salesApi";
import { quotationTag } from "./status";
import { useSalesFormat } from "./useSalesFormat";

export function QuotationList() {
  return <SalesGate>{(rights) => <Lists rights={rights} />}</SalesGate>;
}

const PAGE = 20;

function Lists({ rights }: { readonly rights: Rights }) {
  const t = useTranslations("Sales.list");
  const waiting = useQuery_experimental({ query: salesRefs.waiting, args: {} });
  const [text, setText] = useState("");
  const settled = useDebouncedSearch(text.trim());
  const finds = text.trim() !== "";
  const onlyCost = rights.size === 1 && rights.has("COST");
  const mine =
    waiting.status === "success" && waiting.data.ok ? waiting.data.value : null;
  // Somebody waits for a yes with a price that is ready: that goes first.
  const steps = [...(mine ?? [])].sort(
    (a, b) => Number(b.step === "APPROVE") - Number(a.step === "APPROVE"),
  );
  const rows = steps.flatMap(({ quotations }) => quotations);
  const more = mine?.some((step) => step.more) ?? false;
  const shown = more
    ? new Set<string>(rows.map(({ quotationId }) => quotationId))
    : null;
  return (
    <>
      <PageHeader
        compact
        title={t(onlyCost ? "costs" : "title")}
        {...(rows.length > 0
          ? {
              meta: t("waitForYou", {
                count: rows.length,
                shown: `${rows.length}${more ? "+" : ""}`,
              }),
            }
          : {})}
      >
        {rights.has("CONTACT") ? (
          <Button asChild className={LOW}>
            <Link href={ROUTES.quotationNew}>
              <Plus aria-hidden="true" />
              {t("new")}
            </Link>
          </Button>
        ) : null}
      </PageHeader>
      <SearchField
        label={t("find")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
      />
      {finds ? (
        <Found
          text={settled}
          settled={settled === text.trim()}
          rights={rights}
        />
      ) : (
        <>
          <Group title={t("waiting")}>
            {waiting.status === "pending" ? (
              <Rooms />
            ) : mine === null ? (
              <NotRead />
            ) : rows.length === 0 ? (
              <EmptyState
                compact
                title={t("nothingWaits")}
                body={t("nothingWaitsBody")}
              />
            ) : (
              <Rows rows={rows} rights={rights} mine />
            )}
          </Group>
          <Rest
            title={t(onlyCost ? "costSent" : "withOthers")}
            group="OPEN"
            rights={rights}
            shown={shown}
          />
          <Rest title={t("done")} group="DONE" rights={rights} shown={shown} />
          {rights.has("APPROVE") ? <LimitSetting /> : null}
          {rights.has("CONTACT") ? <ReminderSetting /> : null}
        </>
      )}
    </>
  );
}

function Found({
  text,
  settled,
  rights,
}: {
  readonly text: string;
  readonly settled: boolean;
  readonly rights: Rights;
}) {
  const t = useTranslations("Sales.list");
  const found = useQuery_experimental({
    query: salesRefs.find,
    args: text === "" ? "skip" : { text },
  });
  if (
    found.status === "error" ||
    (found.status === "success" && !found.data.ok)
  )
    return <NotRead />;
  if (!settled || found.status !== "success" || !found.data.ok)
    return <Rooms />;
  return found.data.value.length === 0 ? (
    <EmptyState title={t("nothingFound")} body={t("nothingFoundBody")} />
  ) : (
    <Rows rows={found.data.value} rights={rights} />
  );
}

interface RestProps {
  readonly title: string;
  readonly group: "OPEN" | "DONE";
  readonly rights: Rights;
  /**
   * More waits for me than the first list has room for, so the others are
   * here. These are in it already.
   */
  readonly shown: ReadonlySet<string> | null;
}
const Rest = ({ title, ...rest }: RestProps) => (
  <Pages>
    {({ first, ...page }) => (
      <RestPage title={first ? title : null} {...rest} {...page} />
    )}
  </Pages>
);

function RestPage({
  title,
  group,
  cursor,
  rights,
  shown,
  onMore,
}: Omit<RestProps, "title"> &
  Omit<ListPage, "first"> & { readonly title: string | null }) {
  const t = useTranslations("Sales.list");
  const page = useQuery_experimental({
    query: salesRefs.list,
    args: {
      group,
      pageSize: PAGE,
      ...(shown ? { withMine: true } : {}),
      ...(cursor === undefined ? {} : { cursor }),
    },
  });
  if (page.status === "pending") return title === null ? <Rooms /> : null;
  if (page.status === "error" || !page.data.ok)
    return <Notice tone="warning" title={t("notRead")} />;
  const { cursor: next } = page.data.value;
  const quotations = page.data.value.quotations.filter(
    ({ quotationId }) => !shown?.has(quotationId),
  );
  // A page of only what waits for me has nothing to add but may have more.
  if (quotations.length === 0 && !next) return null;
  const body = (
    <>
      {quotations.length > 0 ? (
        <Rows rows={quotations} rights={rights} />
      ) : null}
      {next && onMore ? (
        <Button
          type="button"
          variant="ghost"
          className={LOW}
          onClick={() => onMore(next)}
        >
          {t("more")}
        </Button>
      ) : null}
    </>
  );
  return title === null ? body : <Group title={title}>{body}</Group>;
}

function Rows({
  rows,
  rights,
  mine = false,
}: {
  readonly rows: readonly QuotationRow[];
  readonly rights: Rights;
  readonly mine?: boolean;
}) {
  const t = useTranslations("Sales");
  const who = usePeople();
  const { when, day } = useSalesFormat();
  return (
    <RowList flush>
      {rows.map((row) => {
        const tag = quotationTag(row, rights);
        const validUntil = row.offer?.validUntil;
        const what =
          row.status === "SENT" && validUntil
            ? t("list.noAnswer", { day: day(validUntil) })
            : row.request.what;
        return (
          <ListRow
            key={row.quotationId}
            href={quotationPath(row.quotationId)}
            leading={
              <CameAvatar customer={row.customer} cameBy={row.request.cameBy} />
            }
            title={row.customer.name}
            facts={
              <>
                <span className="tabular-nums">{row.number}</span>
                {" · "}
                {what}
              </>
            }
            status={
              <Tag tone={tag.tone}>
                {t(`status.${tag.key}`, {
                  name: tag.step ? who(tag.step).name : "",
                })}
              </Tag>
            }
            value={
              row.offer && row.offer.totalSatang > 0
                ? satangText(row.offer.totalSatang)
                : when(mine ? row.waitsSince : row.updatedAt)
            }
          />
        );
      })}
    </RowList>
  );
}
