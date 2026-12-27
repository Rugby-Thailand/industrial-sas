"use client";

import { Ban, Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";
import { api } from "../../../convex/_generated/api";
import { Sign } from "@/components/signs/Sign";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";
import { CustomerGate } from "./customerAccess";
import { useHeldRecordEditor } from "./CustomerRecordSheet";
import { CompanySheet } from "./SignCompanySheet";
import { SignSheet } from "./SignSheet";
import type { SignBoard, SignCompany } from "./signRecords";

/** The customers of each company in the colours of the factory's wall. */
export function SignsScreen() {
  const t = useTranslations("Signs.page");
  const header = (
    <PageHeader
      title={t("title")}
      helpText={t("help")}
      backFallbackHref={ROUTES.customers}
    />
  );
  return (
    <CustomerGate loadingLabel={t("title")} frame={header}>
      {header}
      <SignsBoard />
    </CustomerGate>
  );
}

function SignsBoard() {
  const t = useTranslations("Signs.page");
  const outcome = useQuery(api.customers.signs.companies, {});
  if (outcome === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("title")} />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  return <Companies board={outcome.value} />;
}

function Companies({ board }: { readonly board: SignBoard }) {
  const t = useTranslations("Signs.page");
  const canChange = useCan("customers", "update");
  const [chosen, setChosen] = useState<string>();
  const company =
    board.companies.find((item) => item.companyId === chosen) ??
    board.companies[0];
  const companyEditor = useHeldRecordEditor((key: string) =>
    board.companies.find((item) => item.companyId === key),
  );
  return (
    <div className="space-y-3">
      {board.moreCustomers ? (
        <Notice tone="warning" title={t("moreCustomers")} />
      ) : null}
      {company ? (
        <>
          <div className="flex items-center gap-1">
            <TabList
              id="signs"
              label={t("companies")}
              className="flex-1"
              onePanel
              activation="automatic"
              value={company.companyId}
              onValueChange={setChosen}
              tabs={board.companies.map((item) => ({
                value: item.companyId,
                label: (
                  <>
                    <Sign kind="goods" company={item} size={32} decorative />
                    <span className="sr-only">{item.name}</span>
                  </>
                ),
              }))}
            />
            {canChange ? (
              <>
                <IconButton
                  label={t("editCompany", { company: company.name })}
                  onClick={() => companyEditor.edit(company.companyId)}
                >
                  <Pencil aria-hidden="true" />
                </IconButton>
                <IconButton
                  label={t("addCompany")}
                  onClick={() => companyEditor.edit(null)}
                >
                  <Plus aria-hidden="true" />
                </IconButton>
              </>
            ) : null}
          </div>
          <div {...tabPanelProps("signs", company.companyId, { shared: true })}>
            <Tiles
              key={company.companyId}
              board={board}
              company={company}
              canChange={canChange}
            />
          </div>
        </>
      ) : (
        <EmptyState
          title={t("noCompanies")}
          body={canChange ? t("noCompaniesBody") : undefined}
          action={
            canChange ? (
              <Button type="button" onClick={() => companyEditor.edit(null)}>
                <Plus aria-hidden="true" />
                {t("addCompany")}
              </Button>
            ) : undefined
          }
        />
      )}
      {canChange ? (
        <CompanySheet
          control={companyEditor.control}
          company={companyEditor.row}
          onAdded={setChosen}
        />
      ) : null}
    </div>
  );
}

const TILE =
  "flex min-h-touch w-full min-w-0 flex-col items-center gap-1 rounded-md px-1 py-2 text-center text-xs leading-4";
const PRESSABLE = `${TILE} cursor-pointer focus-ring hover:bg-raised`;

function Tiles({
  board,
  company,
  canChange,
}: {
  readonly board: SignBoard;
  readonly company: SignCompany;
  readonly canChange: boolean;
}) {
  const t = useTranslations("Signs");
  // The customer a tile opens; null adds one to this company. It is held, so
  // the sheet can finish closing after the customer is taken out.
  const editor = useHeldRecordEditor((customerId: string) =>
    company.customers.find((item) => item.customerId === customerId),
  );
  const sorted = [...company.customers].sort(
    (a, b) => (a.colour ?? 99) - (b.colour ?? 99),
  );
  return (
    <>
      <ul className="grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-8">
        {sorted.map((customer) => {
          const label =
            customer.colour === undefined
              ? t("page.tileNone", { name: customer.name })
              : t("page.tile", {
                  name: customer.name,
                  colour: t(`colours.${customer.colour}` as never),
                });
          const content = (
            <>
              {customer.colour === undefined ? (
                <span
                  aria-hidden="true"
                  className="size-10 rounded-full border-2 border-dashed border-border-strong"
                />
              ) : (
                <Sign
                  kind="customer"
                  colour={customer.colour}
                  company={company}
                  size={40}
                  decorative
                />
              )}
              {/* A part between spaces stays whole unless it is wider than the tile:
                  the browser's Thai dictionary cuts words it does not know. */}
              <span className="line-clamp-2 w-full wrap-break-word">
                {customer.name.split(" ").map((part, index) => (
                  <Fragment key={index}>
                    {index ? " " : null}
                    <span className="inline-block max-w-full">{part}</span>
                  </Fragment>
                ))}
              </span>
            </>
          );
          return (
            <li key={customer.customerId} className="min-w-0">
              {canChange ? (
                <button
                  type="button"
                  className={PRESSABLE}
                  aria-label={label}
                  onClick={() => editor.edit(customer.customerId)}
                >
                  {content}
                </button>
              ) : (
                <div className={TILE} role="group" aria-label={label}>
                  {content}
                </div>
              )}
            </li>
          );
        })}
        <li className="min-w-0">
          <div className={TILE}>
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center rounded-full bg-sign-16 text-sign-16-contrast"
            >
              <Ban className="size-5" />
            </span>
            <span className="text-muted">{t("page.cancelled")}</span>
          </div>
        </li>
        {canChange ? (
          <li className="min-w-0">
            <button
              type="button"
              className={PRESSABLE}
              onClick={() => editor.edit(null)}
            >
              <span
                aria-hidden="true"
                className="grid size-10 place-items-center text-link"
              >
                <Plus className="size-6" />
              </span>
              <span>{t("page.addCustomer")}</span>
            </button>
          </li>
        ) : null}
      </ul>
      {canChange ? (
        <SignSheet
          control={editor.control}
          board={board}
          company={company}
          adding={editor.key === null}
          customer={editor.row}
        />
      ) : null}
    </>
  );
}
