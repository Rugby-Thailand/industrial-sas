"use client";

import {
  ClipboardList,
  Factory,
  Pencil,
  ScanLine,
  type LucideIcon,
} from "lucide-react";
import type { FunctionReturnType } from "convex/server";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../../../convex/_generated/api";
import {
  FLOOR_SWITCHES,
  type FloorSwitch,
} from "../../../../convex/model/customers/floor";
import { Sign } from "@/components/signs/Sign";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { SIGN_TILE, SignFace } from "@/features/customers";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { SettingRow } from "./SettingRow";
import { useQueuedChoices } from "./useQueuedChoices";

type Board = Extract<
  FunctionReturnType<typeof api.customers.signs.companies>,
  { ok: true }
>["value"];
type Customer = Board["others"][number];
type Rules = RefValue<typeof stockSettingsRefs.get>["rules"];

const ICONS: Record<FloorSwitch, LucideIcon> = {
  scan: ScanLine,
  arrive: Factory,
  sheet: ClipboardList,
};

/** The tab of the customers that belong to no company of the wall. */
const OTHERS = "others";
/** So many customers are found at a glance; more need the search. */
const AT_A_GLANCE = 24;

/** Something is done for this customer only. */
const isOwn = ({ floor }: Customer) => FLOOR_SWITCHES.some((id) => floor?.[id]);

/** How many customers have something of their own, for the page above. */
export const ownSteps = ({ companies, others }: Board) =>
  [...companies.flatMap(({ customers }) => customers), ...others].filter(isOwn)
    .length;

/** What the floor does for one customer although it is no must for everybody. */
export function CustomerSettingsScreen() {
  const t = useTranslations("PalletsOffice.customers");
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        meta={t("meta")}
        backFallbackHref={ROUTES.palletSettings}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Customers key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Customers({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.customers");
  const board = useQuery(api.customers.signs.companies, {});
  const settings = useQuery(stockSettingsRefs.get, { warehouseId });
  if (!board?.ok || !settings?.ok)
    return (
      <LedgerPanelStatus
        state={
          board && !board.ok
            ? { kind: "DENIED", requestId: board.denial.requestId }
            : settings && !settings.ok
              ? { kind: "DENIED", requestId: settings.requestId }
              : { kind: "LOADING" }
        }
        label={t("loading")}
      />
    );
  return (
    <Wall
      warehouseId={warehouseId}
      board={board.value}
      rules={settings.value.rules}
    />
  );
}

function Wall({
  warehouseId,
  board: { companies, others, moreCustomers },
  rules,
}: {
  readonly warehouseId: string;
  readonly board: Board;
  readonly rules: Rules;
}) {
  const t = useTranslations("PalletsOffice.customers");
  const mayChange = useCan("stock", "changePlaces");
  const [tab, setTab] = useState<string>();
  const [search, setSearch] = useState("");
  /** Everybody who was opened here, the last one at the end. */
  const [opened, setOpened] = useState<readonly string[]>([]);
  const groups = [
    ...companies.map((company) => ({
      id: company.companyId as string,
      company,
      customers: [...company.customers].sort(
        (a, b) => (a.colour ?? 99) - (b.colour ?? 99),
      ),
    })),
    ...(others.length
      ? [{ id: OTHERS, company: undefined, customers: others }]
      : []),
  ];
  const group = groups.find(({ id }) => id === tab) ?? groups[0];
  if (!group) return <EmptyState title={t("none")} />;
  const chosen = opened.at(-1);
  const wanted = search.trim().toLocaleLowerCase();
  const many = group.customers.length > AT_A_GLANCE;
  const shown =
    many && wanted
      ? group.customers.filter(({ name }) =>
          name.toLocaleLowerCase().includes(wanted),
        )
      : group.customers;
  return (
    <div className="space-y-3">
      {mayChange ? null : <Notice title={t("readOnly")} />}
      {moreCustomers ? <Notice tone="warning" title={t("more")} /> : null}
      <TabList
        id="customers"
        label={t("companies")}
        onePanel
        activation="automatic"
        value={group.id}
        onValueChange={(id) => {
          setTab(id);
          setSearch("");
        }}
        tabs={groups.map(({ id, company }) => ({
          value: id,
          label: company ? (
            <>
              <Sign kind="goods" company={company} size={32} decorative />
              <span className="sr-only">{company.name}</span>
            </>
          ) : (
            t("others")
          ),
        }))}
      />
      <div
        {...tabPanelProps("customers", group.id, { shared: true })}
        className="space-y-2"
      >
        {many ? (
          <SearchField
            label={t("find")}
            clearLabel={t("clear")}
            value={search}
            onValueChange={setSearch}
          />
        ) : null}
        {shown.length ? (
          <ul className="grid grid-cols-4 gap-1 sm:grid-cols-6">
            {shown.map((customer) => (
              <li key={customer.customerId} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={customer.customerId === chosen}
                  onClick={() =>
                    setOpened((before) => [
                      ...before.filter((id) => id !== customer.customerId),
                      customer.customerId,
                    ])
                  }
                  className={cn(
                    SIGN_TILE,
                    "relative cursor-pointer focus-ring hover:bg-raised aria-pressed:bg-selected aria-pressed:font-semibold",
                  )}
                >
                  <SignFace customer={customer} company={group.company} />
                  {isOwn(customer) ? (
                    <span className="absolute top-1.5 right-[calc(50%-1.5rem)] size-2.5 rounded-full bg-link ring-2 ring-surface">
                      <span className="sr-only">{t("own")}</span>
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t("noMatch")} />
        )}
      </div>
      {/* Whoever was opened stays, so that the next customer does not cut off
          what is still being saved for the one before. */}
      {groups.flatMap(({ company, customers }) =>
        customers.map((customer) =>
          opened.includes(customer.customerId) ? (
            <Own
              key={customer.customerId}
              warehouseId={warehouseId}
              customer={customer}
              company={company}
              rules={rules}
              mayChange={mayChange}
              hidden={customer.customerId !== chosen}
            />
          ) : null,
        ),
      )}
    </div>
  );
}

/** The customer somebody tapped, with its three switches. */
function Own({
  warehouseId,
  customer: { customerId, name, colour, floor },
  company,
  rules,
  mayChange,
  hidden,
}: {
  readonly warehouseId: string;
  readonly customer: Customer;
  readonly company: Board["companies"][number] | undefined;
  readonly rules: Rules;
  readonly mayChange: boolean;
  readonly hidden: boolean;
}) {
  const t = useTranslations("PalletsOffice.customers");
  const tSigns = useTranslations("Signs");
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const save = useStockCommand(stockSettingsRefs.saveCustomer);
  const choices = useQueuedChoices<Partial<Record<FloorSwitch, boolean>>>(
    (set, _, done, refused) =>
      save.run({ warehouseId, customerId, set }, done, refused),
  );
  useEffect(() => {
    // It opens below the wall, which can be longer than the screen.
    if (!hidden) section.current?.scrollIntoView?.({ block: "nearest" });
  }, [hidden]);
  const on = { ...floor, ...choices.unsaved };
  const locked = (what: FloorSwitch) =>
    what !== "sheet" && rules.flow[what] === "must";
  return (
    <section
      ref={section}
      aria-labelledby={id}
      hidden={hidden}
      className="scroll-mb-4 border-t border-border pt-2"
    >
      <div className="flex min-h-11 items-center gap-2">
        {colour !== undefined && company ? (
          <Sign
            kind="customer"
            colour={colour}
            company={company}
            size={26}
            decorative
          />
        ) : null}
        {company ? (
          <Sign kind="goods" company={company} size={28} decorative />
        ) : null}
        <h2 id={id} className="min-w-0 flex-1 font-semibold wrap-anywhere">
          {name}
        </h2>
        <Link
          href={`${ROUTES.customers}/signs`}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md text-sm text-link focus-ring"
        >
          <span className="sr-only">{t("colour")}</span>
          {colour === undefined
            ? t("noColour")
            : tSigns(`colours.${colour}` as never)}
          <Pencil aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <ul className="divide-y divide-border">
        {FLOOR_SWITCHES.map((what) => {
          const Icon = ICONS[what];
          return (
            <SettingRow
              key={what}
              mark={
                <Icon
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted"
                />
              }
              title={t(what)}
              why={locked(what) ? t("locked") : undefined}
            >
              <AnimatedToggle
                label={t(what)}
                checked={locked(what) || Boolean(on[what])}
                disabled={!mayChange || locked(what)}
                onChange={(next) =>
                  choices.choose({ [what]: next }, { chosen: { ...floor } })
                }
              />
            </SettingRow>
          );
        })}
      </ul>
      <ErrorNotice message={save.failure?.message ?? null} />
    </section>
  );
}
