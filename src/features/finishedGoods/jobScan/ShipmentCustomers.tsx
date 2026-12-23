"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { RequirementLines } from "@/components/customers/RequirementLines";
import { useSiteText } from "@/components/customers/useSiteText";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { useQuery } from "@/lib/convex/react";
import type { RefValue } from "@/lib/convex/clientRef";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { requirementLinesFor } from "../../../../convex/model/customers/requirements";
import { MAX_SHIPMENT_REF_LENGTH } from "../../../../convex/model/finishedGoods/jobShipments";

export type WorkGroup = RefValue<typeof fgRefs.jobRequirements>[number];
type Site = NonNullable<WorkGroup["customer"]>["sites"][number];

interface Entry {
  readonly ref: string;
  /** Absent until chosen: the customer's default site. Empty: not specified. */
  readonly siteId?: string;
}
const keyOf = ({ customer }: WorkGroup) => customer?.customerId ?? "";
const defaultSite = (group: WorkGroup) =>
  group.customer?.sites.find((site) => site.isDefault);
const chosenSite = (group: WorkGroup, entry: Entry | undefined) => {
  return entry?.siteId === undefined
    ? defaultSite(group)
    : group.customer?.sites.find((site) => site.siteId === entry.siteId);
};
/** A site was chosen and is gone: never ship to none without saying so. */
const siteGone = (group: WorkGroup, entry: Entry | undefined) =>
  Boolean(entry?.siteId) && !chosenSite(group, entry);

/**
 * The reviewed jobs by customer, with the delivery note and site typed for
 * each. `shipments` is what Ship out sends; it is undefined until the
 * customers are known, and `failed` when they could not be read, so the jobs
 * can still leave under one reference.
 */
export function useShipmentCustomers(
  warehouseId: string,
  jobScanIds: readonly string[] | undefined,
) {
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  const outcome = useQuery(
    fgRefs.jobRequirements,
    jobScanIds ? { warehouseId, jobScanIds: [...jobScanIds] } : "skip",
  );
  const groups = outcome?.ok ? outcome.value : undefined;
  return {
    groups,
    failed: outcome?.ok === false,
    entries,
    set: (group: WorkGroup, change: Partial<Entry>) =>
      setEntries((current) => ({
        ...current,
        [keyOf(group)]: { ref: "", ...current[keyOf(group)], ...change },
      })),
    reset: () => setEntries({}),
    /** Something was typed or chosen that closing would lose. */
    dirty: (groups ?? []).some((group) => {
      const entry = entries[keyOf(group)];
      return (
        Boolean(entry?.ref.trim()) ||
        (entry?.siteId !== undefined &&
          entry.siteId !== (defaultSite(group)?.siteId ?? ""))
      );
    }),
    /** A chosen site was removed meanwhile, so another has to be chosen. */
    siteGone: (groups ?? []).some((group) =>
      siteGone(group, entries[keyOf(group)]),
    ),
    shipments: groups?.map((group) => {
      const entry = entries[keyOf(group)];
      const ref = entry?.ref.trim();
      const site = chosenSite(group, entry);
      return {
        customerId: group.customer?.customerId ?? null,
        ...(ref ? { shipmentRef: ref } : {}),
        ...(site ? { siteId: site.siteId } : {}),
      };
    }),
  };
}

/** One block per customer: what they ask for, where it goes and its note. */
export function ShipmentCustomers({
  shipping: { groups = [], entries, set },
  disabled,
  jobNumber,
}: {
  readonly shipping: ReturnType<typeof useShipmentCustomers>;
  readonly disabled: boolean;
  /** A job's number by its record ID. */
  readonly jobNumber: (jobScanId: string) => string | undefined;
}) {
  const t = useTranslations("JobScan");
  const work = useTranslations("CustomerWork");
  const id = useId();
  const several = groups.length > 1;
  return (
    <div className="min-w-0 space-y-4">
      {groups.map((group, index) => {
        const { customer, jobScanIds } = group;
        const entry = entries[keyOf(group)];
        const lines = customer?.requirements
          ? requirementLinesFor(customer.requirements, "SHIPPING")
          : [];
        const headingId = `${id}-${index}`;
        const named = customer !== null || several;
        return (
          <div
            key={keyOf(group)}
            {...(named ? { role: "group", "aria-labelledby": headingId } : {})}
            className={
              several
                ? "min-w-0 space-y-3 rounded-lg border border-border p-3"
                : "min-w-0 space-y-3"
            }
          >
            {named ? (
              <div>
                <h3
                  id={headingId}
                  className="text-sm leading-5 font-semibold wrap-anywhere"
                >
                  {customer?.name ?? t("shipment.noCustomer")}
                </h3>
                {several ? (
                  <p className="text-xs leading-4 wrap-anywhere text-muted">
                    {t("shipment.jobs", { count: jobScanIds.length })}
                    {" · "}
                    <span className="font-mono">
                      {jobScanIds
                        .flatMap((jobId) => jobNumber(jobId) ?? [])
                        .join(", ")}
                    </span>
                  </p>
                ) : null}
              </div>
            ) : null}
            {lines.length ? (
              <div className="rounded-md bg-raised px-3 py-2">
                <p className="mb-1 text-xs font-medium text-muted">
                  {work("title")}
                </p>
                <RequirementLines lines={lines} />
              </div>
            ) : null}
            {customer && (customer.sites.length || siteGone(group, entry)) ? (
              <DeliverTo
                sites={customer.sites}
                site={chosenSite(group, entry)}
                goneId={siteGone(group, entry) ? entry?.siteId : undefined}
                disabled={disabled}
                onChange={(siteId) => set(group, { siteId })}
              />
            ) : null}
            <FormField
              id={`${headingId}-ref`}
              label={t("shipmentRef")}
              hint={several ? undefined : t("shipmentRefHint")}
            >
              {(props) => (
                <Input
                  {...props}
                  value={entry?.ref ?? ""}
                  maxLength={MAX_SHIPMENT_REF_LENGTH}
                  autoComplete="off"
                  disabled={disabled}
                  onChange={(event) => set(group, { ref: event.target.value })}
                />
              )}
            </FormField>
          </div>
        );
      })}
    </div>
  );
}

function DeliverTo({
  sites,
  site,
  goneId,
  disabled,
  onChange,
}: {
  readonly sites: readonly Site[];
  readonly site: Site | undefined;
  /** The chosen site, once it was removed. */
  readonly goneId: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (siteId: string) => void;
}) {
  const t = useTranslations("JobScan");
  const words = useSiteText();
  const facts = site ? words.facts(site) : [];
  return (
    <FormSelect
      label={t("shipment.deliverTo")}
      placeholder={t("shipment.noSite")}
      emptyLabel={t("shipment.noSite")}
      disabled={disabled}
      value={goneId ?? site?.siteId ?? ""}
      error={goneId ? t("shipment.siteGone") : undefined}
      onValueChange={onChange}
      hint={
        facts.length || site?.siteRules ? (
          <>
            {facts.join(" · ")}
            {site?.siteRules ? (
              <span className="block whitespace-pre-line">
                {site.siteRules}
              </span>
            ) : null}
          </>
        ) : undefined
      }
      options={[
        ...sites.map(({ siteId, name }) => ({
          value: siteId as string,
          label: name || t("shipment.unnamedSite"),
        })),
        ...(goneId
          ? [{ value: goneId, label: t("shipment.removedSite") }]
          : []),
        { value: "", label: t("shipment.noSite") },
      ]}
    />
  );
}
