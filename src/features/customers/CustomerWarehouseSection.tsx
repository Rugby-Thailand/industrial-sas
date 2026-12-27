"use client";

import { TextLink } from "@/components/ui/TextLink";
import { SectionCard } from "@/components/ui/SectionCard";
import { useQuery } from "@/lib/convex/react";
import type { FunctionReturnType } from "convex/server";
import { MapPin, Package, TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ListRow, RowList } from "@/components/ui/ListRow";
import {
  jobScanRecordSearchPath,
  productPath,
  ROUTES,
  type CustomerWorkspaceJobFilter,
  type CustomerWorkspaceSection,
} from "@/lib/navigation";
import { mapPalletPath } from "@/lib/storageMapPaths";
import { useCursorStack } from "@/hooks/useCursorStack";
import { StockCard } from "./CustomerWorkCards";
import type { CustomerWork } from "./customerRecords";

type SuccessValue<T> = T extends { ok: true; value: infer Value }
  ? Value
  : never;
export type Workspace = NonNullable<
  SuccessValue<
    FunctionReturnType<typeof api.customers.workspace.getCustomerWorkspace>
  >
>;
type JobsResult = FunctionReturnType<
  typeof api.customers.workspace.listCustomerWorkspaceJobs
>;
type ProductsResult = FunctionReturnType<
  typeof api.customers.workspace.listCustomerWorkspaceProducts
>;
type Job = NonNullable<SuccessValue<JobsResult>>["items"][number];
type Product = NonNullable<SuccessValue<ProductsResult>>["items"][number];

type SectionProps = {
  readonly customerId: Id<"customers">;
  readonly shell: Workspace | null | undefined;
  readonly loading: boolean;
  readonly section: CustomerWorkspaceSection;
  readonly warehouse: string;
  readonly filter: CustomerWorkspaceJobFilter;
  readonly onSection: (
    section: CustomerWorkspaceSection,
    filter?: CustomerWorkspaceJobFilter,
  ) => void;
  readonly onFilter: (filter: CustomerWorkspaceJobFilter) => void;
  /** For the overview: ages of what is in stock, once read. */
  readonly stock?: CustomerWork["stock"] | undefined;
  /** For the overview: open complaints, first under Needs attention. */
  readonly complaints?: ReactNode;
};

export function CustomerWarehouseSection({
  shell,
  loading,
  section,
  warehouse,
  customerId,
  filter,
  onSection,
  onFilter,
  stock,
  complaints,
}: SectionProps) {
  const t = useTranslations("Customers.workspace");
  if (loading) return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!shell?.access.canViewWarehouseData || !shell.scopeAvailable)
    return section === "overview" ? (
      <AttentionCard complaints={complaints} />
    ) : null;
  const args = {
    customerId,
    ...(warehouse === "all"
      ? {}
      : { warehouseId: warehouse as Id<"warehouses"> }),
  };
  if (section === "overview") {
    const overview = { args, shell, onSection, stock, complaints };
    return shell.overviewCursor ? (
      <ContinuedWarehouseOverview {...overview} cursor={shell.overviewCursor} />
    ) : (
      <WarehouseOverview {...overview} />
    );
  }
  if (section === "jobs")
    return <WorkspaceJobs args={args} filter={filter} onFilter={onFilter} />;
  return (
    <SectionCard
      title={t(section === "stock" ? "stock" : "products")}
      actions={
        section === "products" ? (
          <Button
            variant="link"
            className="whitespace-normal"
            onClick={() => onSection("stock")}
          >
            {t("openStock")}
          </Button>
        ) : null
      }
    >
      <WorkspaceProducts
        args={args}
        mode={section === "stock" ? "stock" : "products"}
      />
    </SectionCard>
  );
}

type ScopeArgs = {
  readonly customerId: Id<"customers">;
  readonly warehouseId?: Id<"warehouses">;
};

type OverviewProps = {
  readonly shell: Workspace;
  readonly args: ScopeArgs;
  readonly onSection: SectionProps["onSection"];
  readonly stock: SectionProps["stock"];
  readonly complaints: ReactNode;
};

/** Keep each activity page subscribed so inserts and removals update its totals. */
function ContinuedWarehouseOverview({
  cursor,
  shell,
  args,
  ...overview
}: OverviewProps & { readonly cursor: string }) {
  const outcome = useQuery(api.customers.workspace.continueCustomerOverview, {
    customerId: args.customerId,
    cursor,
  });
  if (outcome === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  if (!outcome.value || !shell.rollup) return null;
  const { nextCursor, latestJobs, linkedProductCount } = outcome.value;
  const merged: Workspace = {
    ...shell,
    rollup: {
      ...shell.rollup,
      linkedProducts: {
        count: shell.rollup.linkedProducts.count + linkedProductCount,
        complete: !nextCursor,
      },
    },
    latestJobs: [...shell.latestJobs, ...latestJobs]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 3),
  };
  if (nextCursor)
    return (
      <ContinuedWarehouseOverview
        key={nextCursor}
        cursor={nextCursor}
        args={args}
        shell={merged}
        {...overview}
      />
    );
  return <WarehouseOverview args={args} shell={merged} {...overview} />;
}

type AttentionProps = {
  readonly complaints: ReactNode;
  readonly review?: ReactNode;
  readonly unmapped?: ReactNode;
};

function AttentionCard({ complaints, review, unmapped }: AttentionProps) {
  const t = useTranslations("Customers.workspace");
  if (!complaints && !review && !unmapped) return null;
  return (
    <SectionCard title={t("attention")}>
      <RowList plain>
        {complaints}
        {review}
        {unmapped}
      </RowList>
    </SectionCard>
  );
}

function WarehouseAttention({
  args,
  canReview,
  ...rows
}: Omit<AttentionProps, "review"> & {
  readonly args: ScopeArgs;
  readonly canReview: boolean;
}) {
  const t = useTranslations("Customers.workspace");
  const [retry, setRetry] = useState(0);
  if (!canReview) return <AttentionCard {...rows} />;
  return (
    <QueryErrorBoundary
      resetKey={JSON.stringify([args, retry])}
      fallback={() => (
        <AttentionCard
          {...rows}
          review={
            <ListRow
              title={t("reviewCountUnavailable")}
              actions={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRetry((attempt) => attempt + 1)}
                >
                  {t("retry")}
                </Button>
              }
            />
          }
        />
      )}
    >
      <CustomerPendingReview args={args} {...rows} />
    </QueryErrorBoundary>
  );
}

function CustomerPendingReview({
  args,
  ...rows
}: Omit<AttentionProps, "review"> & { readonly args: ScopeArgs }) {
  const t = useTranslations("Customers.workspace");
  const outcome = useQuery(
    api.customers.workspace.getCustomerPendingReview,
    args,
  );
  const pending = outcome?.ok ? outcome.value : null;
  if (!pending) {
    return (
      <AttentionCard
        {...rows}
        review={
          <ListRow
            title={
              <span role="status">
                {t(
                  outcome === undefined
                    ? "reviewCountLoading"
                    : "reviewCountUnavailable",
                )}
              </span>
            }
          />
        }
      />
    );
  }
  const showReview = pending.names > 0 || !pending.complete;
  return (
    <AttentionCard
      {...rows}
      review={
        showReview ? (
          <ListRow
            href={ROUTES.customerReview}
            leading={
              <TriangleAlert
                aria-hidden="true"
                className="size-4 shrink-0 text-warning"
              />
            }
            title={t("reviewNames")}
            facts={
              pending.names === 0
                ? t("reviewCountUnknown")
                : t(pending.complete ? "reviewCounts" : "reviewCountsPartial", {
                    names: pending.names,
                    scans: pending.scans,
                  })
            }
          />
        ) : null
      }
    />
  );
}

function WarehouseOverview({
  shell,
  args,
  onSection,
  stock,
  complaints,
}: OverviewProps) {
  const t = useTranslations("Customers.workspace");
  const profile = useTranslations("CustomerProfile.stock");
  const format = useFormatter();
  const rollup = shell.rollup;
  if (!rollup) return <AttentionCard complaints={complaints} />;
  const showUnmapped =
    rollup.unmappedJobs.count > 0 || !rollup.unmappedJobs.complete;
  const bounded = ({
    count,
    complete,
  }: {
    count: number;
    complete: boolean;
  }) => (complete ? format.number(count) : t("atLeast", { count }));
  // Jobs on pallets come with the ages. A server from before them has none.
  const onPallets = stock?.jobsOnPallets ?? 0;
  const jobs = {
    count: rollup.linkedJobs.count + onPallets,
    complete: rollup.linkedJobs.complete && stock !== null,
  };
  const anything =
    onPallets > 0 ||
    [rollup.linkedJobs, rollup.linkedProducts, rollup.storedPallets].some(
      ({ count, complete }) => count > 0 || !complete,
    );
  return (
    <>
      <WarehouseAttention
        args={args}
        canReview={shell.access.canReview}
        complaints={complaints}
        unmapped={
          showUnmapped ? (
            <ListRow
              leading={
                <MapPin
                  aria-hidden="true"
                  className="size-4 shrink-0 text-warning"
                />
              }
              title={
                rollup.unmappedJobs.count === 0
                  ? t("unmappedCountUnknown")
                  : t(
                      rollup.unmappedJobs.complete
                        ? "unmappedCount"
                        : "unmappedCountPartial",
                      { count: rollup.unmappedJobs.count },
                    )
              }
              onOpen={() => onSection("jobs", "unmapped")}
            />
          ) : null
        }
      />
      {anything ? (
        <StockCard
          stock={stock}
          figures={{
            jobs: bounded(jobs),
            products: bounded(rollup.linkedProducts),
            pallets:
              !rollup.storedPallets.complete &&
              rollup.storedPallets.count === 0 ? (
                <span className="text-sm font-medium text-muted">
                  {t("stockPending")}
                </span>
              ) : (
                bounded(rollup.storedPallets)
              ),
          }}
          hasTickets={rollup.linkedJobs.count > 0 || !onPallets}
          onOpen={onSection}
        >
          {shell.latestJobs.length ? (
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">{profile("latest")}</h3>
                <Button
                  variant="link"
                  size="sm"
                  className="shrink-0 px-0"
                  onClick={() => onSection("jobs")}
                >
                  {t("viewAll")}
                </Button>
              </div>
              <JobRows jobs={shell.latestJobs} />
            </div>
          ) : null}
        </StockCard>
      ) : null}
    </>
  );
}

function JobRows({ jobs }: { readonly jobs: readonly Job[] }) {
  const t = useTranslations("Customers");
  const format = useFormatter();
  if (jobs.length === 0)
    return <p className="text-sm text-muted">{t("noLinkedJobs")}</p>;
  return (
    <RowList plain data-testid="customer-recent-jobs">
      {jobs.map((job) => (
        <ListRow
          key={job.jobScanId}
          href={jobScanRecordSearchPath(job.warehouseId, job.factoryOrder)}
          prefetch={false}
          title={<span className="font-mono">{job.factoryOrder}</span>}
          facts={[
            job.partName ?? job.productCode,
            job.partName ? job.productCode : undefined,
            job.quantity === undefined
              ? undefined
              : t("workspace.quantity", { count: job.quantity }),
          ]
            .filter(Boolean)
            .join(" · ")}
          status={
            <StatusBadge
              tone={job.mapped ? "success" : "warning"}
              label={t(job.mapped ? "workspace.mapped" : "workspace.unmapped")}
            />
          }
        >
          <span className="line-clamp-2 text-xs leading-4 text-muted">
            {[
              job.locationCode ?? job.locationName ?? job.locationText,
              job.warehouseName,
              format.dateTime(job.createdAt, {
                dateStyle: "short",
                timeStyle: "short",
              }),
              t(`workspace.source.${job.source}`),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </ListRow>
      ))}
    </RowList>
  );
}

function WorkspaceJobs({
  args,
  filter,
  onFilter,
}: {
  readonly args: ScopeArgs;
  readonly filter: CustomerWorkspaceJobFilter;
  readonly onFilter: SectionProps["onFilter"];
}) {
  const t = useTranslations("Customers.workspace");
  const pages = useCursorStack();
  const outcome = useQuery(api.customers.workspace.listCustomerWorkspaceJobs, {
    ...args,
    filter,
    ...(pages.cursor ? { cursor: pages.cursor } : {}),
  });
  return (
    <SectionCard
      title={t("jobs")}
      actions={
        <SelectControl
          label={t("jobFilter")}
          placeholder={t("jobFilter")}
          emptyLabel={t("allJobs")}
          value={filter}
          onValueChange={(value) =>
            onFilter(value as CustomerWorkspaceJobFilter)
          }
          options={[
            { value: "all", label: t("allJobs") },
            { value: "mapped", label: t("mapped") },
            { value: "unmapped", label: t("unmapped") },
          ]}
        />
      }
    >
      <PageResults outcome={outcome} paging={{ pages, label: t("jobs") }}>
        {(jobs) => <JobRows jobs={jobs} />}
      </PageResults>
    </SectionCard>
  );
}

function WorkspaceProducts({
  args,
  mode,
}: {
  readonly args: ScopeArgs;
  readonly mode: "products" | "stock";
}) {
  const t = useTranslations("Customers.workspace");
  const pages = useCursorStack();
  const outcome = useQuery(
    api.customers.workspace.listCustomerWorkspaceProducts,
    {
      ...args,
      ...(pages.cursor ? { cursor: pages.cursor } : {}),
    },
  );
  return (
    <PageResults outcome={outcome} paging={{ pages, label: t(mode) }}>
      {(products) =>
        mode === "stock" ? (
          <StockRows products={products} />
        ) : (
          <ProductRows products={products} />
        )
      }
    </PageResults>
  );
}

function PageResults<Item>({
  outcome,
  paging,
  children,
}: {
  readonly outcome:
    | {
        ok: true;
        value: {
          canViewWarehouseData: boolean;
          items: readonly Item[];
          isDone: boolean;
          continueCursor: string;
        } | null;
      }
    | { ok: false; denial: { requestId: string } }
    | undefined;
  readonly paging: {
    readonly pages: ReturnType<typeof useCursorStack>;
    readonly label: string;
  };
  readonly children: (items: readonly Item[]) => ReactNode;
}) {
  const page = outcome?.ok ? outcome.value : undefined;
  return (
    <>
      {outcome === undefined ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      ) : !outcome.ok ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
        />
      ) : page?.canViewWarehouseData ? (
        children(page.items)
      ) : null}
      <CursorPagination
        {...paging.pages.controls(
          page?.canViewWarehouseData && !page.isDone
            ? page.continueCursor
            : undefined,
          outcome === undefined,
        )}
        label={paging.label}
      />
    </>
  );
}

function ProductRows({ products }: { readonly products: readonly Product[] }) {
  const t = useTranslations("Customers.workspace");
  const work = useTranslations("CustomerWork.packing");
  if (products.length === 0)
    return <p className="text-sm text-muted">{t("noProducts")}</p>;
  return (
    <RowList plain data-testid="customer-linked-products">
      {products.map((product) => (
        <ListRow
          key={product.productId}
          href={productPath(product.productId, product.warehouseId)}
          prefetch={false}
          title={
            <>
              <span className="font-mono">{product.sku}</span>
              {` · ${product.name}`}
            </>
          }
          facts={[
            product.customerPartNo &&
              `${work("partNo")}: ${product.customerPartNo}`,
            product.customerPartName,
            product.standardPackQty &&
              work("perBox", {
                quantity: product.standardPackQty,
                unit: product.unit,
              }),
            product.customerReference &&
              t("oldReference", { reference: product.customerReference }),
            product.warehouseName,
            ...product.zones,
          ]
            .filter(Boolean)
            .join(" · ")}
          value={
            product.storedCount === undefined
              ? t("stockPending")
              : t("palletCount", { count: product.storedCount })
          }
          status={
            <span className="text-xs text-muted">
              {t(`productStatus.${product.status}`)}
            </span>
          }
        />
      ))}
    </RowList>
  );
}

function StockRows({ products }: { readonly products: readonly Product[] }) {
  const t = useTranslations("Customers.workspace");
  const format = useFormatter();
  if (products.length === 0)
    return <p className="text-sm text-muted">{t("noProducts")}</p>;
  return (
    <ul className="divide-y divide-border">
      {products.map((product) => (
        <li key={product.productId} className="py-3">
          <h3 className="font-medium wrap-anywhere">
            {product.name}{" "}
            <span className="font-mono text-sm text-muted">{product.sku}</span>
          </h3>
          <p className="text-sm wrap-anywhere text-muted">
            {product.warehouseName}
          </p>
          {product.pallets.length > 0 ? (
            <RowList plain className="mt-2">
              {product.pallets.map((pallet) => (
                <ListRow
                  key={pallet.palletId}
                  href={mapPalletPath(pallet.palletId, product.warehouseId)}
                  prefetch={false}
                  leading={
                    <Package
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted"
                    />
                  }
                  title={<span className="font-mono">{pallet.code}</span>}
                  facts={
                    [pallet.positionCode, pallet.zoneLabel]
                      .filter(Boolean)
                      .join(" · ") || t("noPosition")
                  }
                  value={`${format.number(pallet.quantity)} ${product.unit}`}
                />
              ))}
            </RowList>
          ) : (
            <p className="mt-2 text-sm text-muted">{t("noPallets")}</p>
          )}
          {product.movingPallets && product.movingPallets.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs font-medium text-muted">
                {t("movingPalletsHeading")}
              </p>
              <RowList plain className="mt-1">
                {product.movingPallets.map((pallet) => (
                  <ListRow
                    key={pallet.palletId}
                    href={mapPalletPath(pallet.palletId, product.warehouseId)}
                    prefetch={false}
                    leading={
                      <Package
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted"
                      />
                    }
                    title={<span className="font-mono">{pallet.code}</span>}
                    status={
                      <StatusBadge tone="warning" label={t("inTransit")} />
                    }
                    value={`${format.number(pallet.quantity)} ${product.unit}`}
                  />
                ))}
              </RowList>
            </div>
          ) : null}
          {product.hasMorePallets ? (
            <TextLink
              href={productPath(product.productId, product.warehouseId)}
            >
              {t("allPallets")}
            </TextLink>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
