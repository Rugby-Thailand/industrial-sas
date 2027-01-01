"use client";

import {
  Calculator,
  Check,
  FileText,
  History,
  Inbox,
  Tag as PriceTag,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { Tag } from "@/components/ui/Tag";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { useQuery_experimental } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import {
  DEFAULT_LOW_PRICE_BPS,
  type QuotationStatus,
  type Rights,
} from "../../../convex/model/sales/quotations";
import { Band } from "./Band";
import { CostTab } from "./CostTab";
import { CustomerTab } from "./CustomerTab";
import { LineSheet } from "./LineSheet";
import { PaperDesk, PaperTab, PrintPaper } from "./PaperTab";
import { LOW } from "./parts";
import { withWishes } from "./priceDraft";
import { PriceTab } from "./PriceTab";
import { queryValue } from "./queryAnswer";
import { RequestTab } from "./RequestTab";
import { SalesGate, useRoundedNow } from "./salesAccess";
import { salesRefs, type QuotationDetail } from "./salesApi";
import { quotationTag } from "./status";
import {
  tabsOf,
  useQuotationDesk,
  versionScope,
  type Tab,
} from "./useQuotationDesk";
import { useSending } from "./useSending";
import { useVersionStep } from "./useVersionStep";

/** Room for the numbers and a paper one can read, beside the app's menu. */
const WIDE = "(min-width: 75rem)";

export function QuotationScreen({
  quotationId,
}: {
  readonly quotationId: string;
}) {
  return (
    <SalesGate>
      {(rights) => <OneQuotation quotationId={quotationId} rights={rights} />}
    </SalesGate>
  );
}

function OneQuotation({
  quotationId,
  rights,
}: {
  readonly quotationId: string;
  readonly rights: Rights;
}) {
  const t = useTranslations("Sales");
  const formatRefusal = useRefusalFormatter();
  const [versionNo, showVersion] = useVersionStep(versionScope(quotationId));
  const answer = useQuery_experimental({
    query: salesRefs.get,
    args: { quotationId },
  });
  const older = useQuery_experimental({
    query: salesRefs.get,
    args: versionNo === undefined ? "skip" : { quotationId, versionNo },
  });
  const seesPrice = rights.has("PRICE") || rights.has("APPROVE");
  const at = useRoundedNow();
  const setting = useQuery_experimental({
    query: salesRefs.limit,
    args: seesPrice ? { at } : "skip",
  });
  const header = (
    <PageHeader title={t("title")} backFallbackHref={ROUTES.quotations} />
  );
  if (
    answer.status === "pending" ||
    (seesPrice && setting.status === "pending")
  )
    return (
      <>
        {header}
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  if (answer.status === "error")
    return (
      <>
        {header}
        <LedgerPanelStatus state={{ kind: "ERROR", code: "UNKNOWN" }} />
      </>
    );
  if (!answer.data.ok)
    return (
      <>
        {header}
        <Notice
          tone="danger"
          role="alert"
          title={formatRefusal({
            ...readAuthorizationRefusal(answer.data)!,
            actionLabel: t("open"),
            featureLabel: t("title"),
          })}
        />
      </>
    );
  const quotation = answer.data.value;
  if (quotation === null)
    return (
      <>
        {header}
        <Notice
          tone="muted"
          title={t("desk.notFound")}
          body={t("desk.notFoundBody")}
        />
      </>
    );
  const limitBps =
    queryValue(setting)?.mineBps ??
    quotation.profit?.limitBps ??
    DEFAULT_LOW_PRICE_BPS;
  const old =
    versionNo !== undefined && versionNo !== quotation.versionNo
      ? (queryValue(older) ?? null)
      : null;
  return (
    <>
      {old ? (
        <OldVersion
          key={old.versionNo}
          quotation={old}
          newest={quotation}
          rights={rights}
          limitBps={limitBps}
          onVersion={showVersion}
        />
      ) : null}
      {/* Stays, so typed work is there when somebody only looked back. */}
      <div hidden={old !== null}>
        <DeskView
          key={quotation.quotationId}
          quotation={quotation}
          rights={rights}
          limitBps={limitBps}
          onVersion={showVersion}
        />
      </div>
    </>
  );
}

const ICONS: Readonly<Record<Tab, LucideIcon>> = {
  request: Inbox,
  cost: Calculator,
  price: PriceTag,
  paper: FileText,
  customer: UserRound,
};

/** The steps behind this one, for the check on their tab. */
function isDone(tab: Tab, { status, costs, offer }: QuotationDetail) {
  const written: readonly QuotationStatus[] = [
    "REQUEST",
    "QUESTION",
    "DROPPED",
  ];
  switch (tab) {
    case "request":
      return !written.includes(status);
    case "cost":
      return Boolean(costs?.length) && status !== "COSTING";
    case "price":
    case "paper":
      return offer?.readyAt !== undefined;
    case "customer":
      return status === "ACCEPTED" || status === "ORDERED";
  }
}

function DeskView({
  quotation,
  rights,
  limitBps,
  onVersion,
}: {
  readonly quotation: QuotationDetail;
  readonly rights: Rights;
  readonly limitBps: number;
  readonly onVersion: (versionNo: number | undefined) => void;
}) {
  const t = useTranslations("Sales");
  const id = useId();
  const desk = useQuotationDesk(quotation, rights, limitBps);
  const wide = useMediaQuery(WIDE);
  const sending = useSending(desk);
  // The version whose price should start with what the customer asked for.
  const [tries, setTries] = useState<number>();
  const { tab, command, price } = desk;
  const wishes = quotation.answer?.wishes;
  if (tries === quotation.versionNo && desk.may("savePrice")) {
    setTries(undefined);
    if (wishes) {
      const tried = withWishes(price.value, wishes, rights.has("COST"));
      price.set(tried.draft);
      if (tried.unknown) command.fail("WISH_NEEDS_COST");
    }
  }
  const seesPrice = rights.has("PRICE") || rights.has("APPROVE");
  // Next to the price there is no need for a tab of the paper.
  const beside = wide && seesPrice;
  const tabs = tabsOf(rights).filter((one) => !(beside && one === "paper"));
  const shown: Tab = beside && tab === "paper" ? "price" : tab;
  const split = beside && (shown === "price" || shown === "customer");
  const tag = quotationTag(quotation, rights);
  // Another tab, or the next step after mine, starts at its top.
  const top = useRef<HTMLDivElement>(null);
  const first = useRef(shown);
  useEffect(() => {
    if (first.current === shown) return;
    first.current = shown;
    top.current?.scrollIntoView({ block: "nearest" });
  }, [shown]);

  return (
    <>
      <div ref={top}>
        <PageHeader
          compact
          title={quotation.customer.name}
          meta={
            <>
              <span className="tabular-nums">
                {t("desk.number", {
                  number: quotation.number,
                  versionNo: quotation.versionNo,
                })}
              </span>
              <Tag tone={tag.tone}>
                {t(`status.${tag.key}`, {
                  name: tag.step ? desk.who(tag.step).name : "",
                })}
              </Tag>
            </>
          }
          backFallbackHref={ROUTES.quotations}
          leading={
            <span className="mr-1 hidden sm:inline-flex">
              <EntityAvatar
                name={quotation.customer.name}
                seed={quotation.customer.customerId}
                shape="company"
              />
            </span>
          }
        >
          {desk.dirty ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={LOW}
              disabled={
                command.busy ||
                desk.typing.problem !== null ||
                desk.conflict !== null
              }
              pending={command.doing("save")}
              pendingLabel={t("saving")}
              onClick={() => void desk.save()}
            >
              {t("save")}
            </Button>
          ) : null}
          <Versions quotation={quotation} onVersion={onVersion} />
        </PageHeader>
      </div>
      <TabList
        id={id}
        low
        onePanel
        label={t("desk.tabs")}
        className="[&>button]:max-sm:flex-1 [&>button]:max-sm:justify-center [&>button]:max-sm:px-1"
        tabs={tabs.map((value) => {
          const done = value !== shown && isDone(value, quotation);
          const Icon = done ? Check : ICONS[value];
          return {
            value,
            label: (
              <>
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 max-sm:hidden"
                />
                {t(`tabs.${value}`)}
                {done ? (
                  <span className="sr-only">{t("desk.done")}</span>
                ) : null}
              </>
            ),
          };
        })}
        value={shown}
        onValueChange={(next) => void desk.go(next)}
      />
      <div className="mt-3 grid gap-3">
        <Band desk={desk} onTry={() => setTries(quotation.versionNo + 1)} />
        {desk.costNotSaved ? (
          <Notice tone="warning" title={t("cost.notSavedYet")} />
        ) : null}
        {sending.withoutCode ? (
          <Notice tone="warning" title={t("paper.withoutCode")} />
        ) : null}
        <div
          {...tabPanelProps(id, shown, { shared: true })}
          className={cn(
            "min-w-0",
            split &&
              "grid grid-cols-[minmax(24rem,27rem)_minmax(0,1fr)] items-start gap-5",
          )}
        >
          <div className="min-w-0">
            {shown === "request" ? <RequestTab desk={desk} /> : null}
            {shown === "cost" ? <CostTab desk={desk} /> : null}
            {shown === "price" ? (
              <PriceTab desk={desk} sending={sending} />
            ) : null}
            {shown === "paper" ? (
              <PaperTab desk={desk} sending={sending} />
            ) : null}
            {shown === "customer" ? (
              <CustomerTab desk={desk} sending={sending} />
            ) : null}
          </div>
          {split ? (
            <PaperDesk
              desk={desk}
              onPrint={sending.print}
              className="sticky top-0"
            />
          ) : null}
        </div>
      </div>
      <LineSheet desk={desk} sending={sending} />
      {sending.paper ? (
        <PrintPaper
          desk={desk}
          address={sending.paper.address}
          onDone={sending.donePrinting}
        />
      ) : null}
    </>
  );
}

function Versions({
  quotation,
  onVersion,
  shown = quotation.versionNo,
}: {
  readonly quotation: QuotationDetail;
  readonly onVersion: (versionNo: number | undefined) => void;
  readonly shown?: number;
}) {
  const t = useTranslations("Sales.desk");
  const { versions } = quotation;
  if (versions.length < 2) return null;
  const newest = versions[0]!.versionNo;
  return (
    <ActionMenu
      actions={versions.map(({ versionNo }) => ({
        id: String(versionNo),
        label: t("version", { versionNo }),
        current: versionNo === shown,
        onSelect: () => onVersion(versionNo === newest ? undefined : versionNo),
      }))}
    >
      <Button type="button" variant="ghost" size="sm" className={LOW}>
        <History aria-hidden="true" />
        <span className="max-sm:sr-only">{t("versions")}</span>
      </Button>
    </ActionMenu>
  );
}

/** What the customer had before. Only to look at and to print. */
function OldVersion({
  quotation,
  newest,
  rights,
  limitBps,
  onVersion,
}: {
  readonly quotation: QuotationDetail;
  readonly newest: QuotationDetail;
  readonly rights: Rights;
  readonly limitBps: number;
  readonly onVersion: (versionNo: number | undefined) => void;
}) {
  const t = useTranslations("Sales.desk");
  const desk = useQuotationDesk(quotation, rights, limitBps);
  const [prints, setPrints] = useState(false);
  return (
    <>
      <PageHeader
        compact
        title={quotation.customer.name}
        meta={
          <span className="tabular-nums">
            {t("number", {
              number: quotation.number,
              versionNo: quotation.versionNo,
            })}
          </span>
        }
        backFallbackHref={ROUTES.quotations}
      >
        <Versions
          quotation={newest}
          shown={quotation.versionNo}
          onVersion={onVersion}
        />
      </PageHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Notice
          tone="accent"
          title={t("oldVersion", { versionNo: quotation.versionNo })}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={LOW}
              onClick={() => onVersion(undefined)}
            >
              {t("toNewest")}
            </Button>
          }
        />
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(24rem,27rem)_minmax(0,1fr)]">
          {rights.has("PRICE") || rights.has("APPROVE") ? (
            <PriceTab desk={desk} />
          ) : rights.has("CONTACT") ? null : (
            <CostTab desk={desk} />
          )}
          {quotation.offer ? (
            <PaperDesk desk={desk} onPrint={() => setPrints(true)} />
          ) : null}
        </div>
      </div>
      {prints ? (
        <PrintPaper desk={desk} onDone={() => setPrints(false)} />
      ) : null}
    </>
  );
}
