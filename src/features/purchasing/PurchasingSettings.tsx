"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { PROCUREMENT_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  PROCUREMENT_CURRENCIES,
  formatMoney,
  isProcurementCurrency,
  parseDecimal,
  parseMoney,
  type ProcurementCurrency,
} from "../../../convex/model/procurement/money";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { DecisionLog } from "./ReleaseDecision";
import { PurchasingGate, usePurchasingAccess } from "./PurchasingGate";
import { moneyText, readCommand } from "./purchaseDraft";

type Suppliers = Extract<
  FunctionReturnType<typeof api.procurement.policy.overview>,
  { ok: true }
>["value"];
type Supplier = Suppliers["suppliers"][number];
type ApprovalRule = Suppliers["rules"][number];
type Approvers = Extract<
  FunctionReturnType<typeof api.procurement.policy.approverOptions>,
  { ok: true }
>["value"];
type Release = Extract<
  FunctionReturnType<typeof api.procurement.releaseRules.overview>,
  { ok: true }
>["value"];
type Rule = NonNullable<Release["organization"]["current"]>;
type Pause = Release["organization"]["pause"];
type Mode = Rule["mode"];
type PublishArgs = Omit<
  FunctionArgs<typeof api.procurement.releaseRules.publishRule>,
  "requestId"
>;

const MODES: readonly Mode[] = ["OFF", "DRY_RUN", "ENABLED"];
const CURRENCIES = Object.keys(PROCUREMENT_CURRENCIES) as ProcurementCurrency[];
const textArea =
  "w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring";

/**
 * Purchasing settings, each section by its own grant: suppliers, approval
 * rules and the policy owner for policy administrators, automatic release
 * (rules, limits, pauses and decisions) for release managers. Delegations
 * stay API-only.
 */
export function PurchasingSettings() {
  return (
    <PurchasingGate>
      <SettingsContent />
    </PurchasingGate>
  );
}

function SettingsContent() {
  const t = useTranslations("Purchasing.settings");
  const access = usePurchasingAccess(true);
  const granted = (code: string) =>
    access?.ok === true && access.value.permissions.includes(code);
  const canSuppliers = granted(PROCUREMENT_PERMISSION.policyManage);
  const canRelease = granted(PROCUREMENT_PERMISSION.releaseManage);
  const [supplierSearch, setSupplierSearch] = useState("");
  const supplierNamePrefix = supplierSearch.trim();
  const directory = { supplierNamePrefix };
  const id = useId();
  const suppliers = useQuery(
    api.procurement.policy.overview,
    canSuppliers ? directory : "skip",
  );
  const approvers = useQuery(
    api.procurement.policy.approverOptions,
    canSuppliers ? {} : "skip",
  );
  const release = useQuery(
    api.procurement.releaseRules.overview,
    canRelease ? directory : "skip",
  );
  const decisions = useQuery(
    api.procurement.releaseRules.decisions,
    canRelease ? {} : "skip",
  );
  const loading = (
    <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
  );
  if (access === undefined) return loading;
  const pending =
    (canSuppliers && suppliers === undefined) ||
    (canRelease && (release === undefined || decisions === undefined));
  const supplierView = suppliers?.ok ? suppliers.value : null;
  const releaseView = release?.ok ? release.value : null;
  if (!pending && supplierView === null && releaseView === null)
    return (
      <Notice
        tone="muted"
        title={t("noAccessTitle")}
        body={t("noAccessBody")}
        testId="purchasing-settings-no-access"
      />
    );
  return (
    <div className="max-w-4xl space-y-6">
      <div className="max-w-sm">
        <FormField id={`${id}-supplier-search`} label={t("supplierSearch")}>
          {(props) => (
            <Input
              {...props}
              type="search"
              maxLength={200}
              value={supplierSearch}
              onChange={(event) => setSupplierSearch(event.target.value)}
            />
          )}
        </FormField>
      </div>
      {pending ? loading : null}
      {supplierView ? <SupplierSection view={supplierView} /> : null}
      {supplierView ? (
        <ApprovalSection
          view={supplierView}
          approvers={approvers?.ok ? approvers.value : undefined}
        />
      ) : null}
      {releaseView ? (
        <ReleaseSection
          view={releaseView}
          canOpenOrders={
            granted(PROCUREMENT_PERMISSION.sourcingManage) ||
            granted(PROCUREMENT_PERMISSION.orderRelease)
          }
          decisions={decisions?.ok ? decisions.value : undefined}
        />
      ) : null}
    </div>
  );
}

/* Shared confirmation ---------------------------------------------------- */

/**
 * One confirmed settings write. The dialog owns its foreground entry: Back
 * or Cancel closes it, a dirty form asks first, a pending write cannot be
 * dismissed, and a recorded write consumes the entry once it settles.
 */
export function SettingsCommand({
  scopeKey,
  trigger,
  title,
  description,
  confirmLabel,
  tone = "default",
  testId,
  send,
  reset,
  draft,
  onDisclosureChange,
  children,
}: {
  readonly scopeKey: string;
  readonly trigger: {
    readonly label: string;
    readonly outline?: boolean;
    readonly ariaLabel?: string;
  } | null;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly tone?: "default" | "destructive";
  readonly testId: string;
  readonly send: (
    requestId: (args: object) => string,
  ) => Promise<unknown> | { readonly code: string; readonly field?: string };
  readonly reset?: () => void;
  readonly onDisclosureChange?: ((open: boolean) => void) | undefined;
  readonly draft?: { readonly dirty: boolean; readonly discard: () => void };
  readonly children?: (
    failedField: string | undefined,
    pending: boolean,
  ) => ReactNode;
}) {
  const t = useTranslations("Purchasing");
  const dialog = useRef<DialogCompletionHandle>(null);
  const [opened, setOpened] = useState(false);
  const live = useRef(false);
  const [epoch, setEpoch] = useState(0);
  const [failure, setFailure] = useState<{ code: string; field?: string }>();
  const operation = useAsyncOperation({
    scope: `${testId}:${scopeKey}`,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const confirm = () => {
    if (!opened || operation.busy) return;
    void operation.run(
      async () => {
        const sent = send((args) =>
          operation.request(JSON.stringify(args), "ephemeral"),
        );
        return sent instanceof Promise
          ? readCommand(await sent)
          : { ok: false as const, ...sent };
      },
      (result) => {
        operation.clearRequests();
        if (!result.ok) {
          setFailure(result);
          return;
        }
        live.current = false;
        // The write is recorded: nothing is left to discard.
        reset?.();
        operation.complete(() =>
          dialog.current?.complete(() => {
            setOpened(false);
            onDisclosureChange?.(false);
            setEpoch((value) => value + 1);
          }),
        );
      },
    );
  };
  return (
    <>
      {trigger === null ? null : (
        <Button
          type="button"
          aria-label={trigger.ariaLabel}
          variant={
            trigger.outline
              ? "outline"
              : tone === "destructive"
                ? "destructive"
                : "default"
          }
          onClick={() => {
            setFailure(undefined);
            reset?.();
            live.current = true;
            onDisclosureChange?.(true);
            setOpened(true);
          }}
        >
          {trigger.label}
        </Button>
      )}
      <ConfirmDialog
        open={opened}
        completionRef={dialog}
        backRevocationEpoch={epoch}
        onOpenChange={(next) => {
          if (!next || live.current) {
            onDisclosureChange?.(next);
            setOpened(next);
          } else setEpoch((value) => value + 1);
        }}
        size={children ? "md" : "sm"}
        title={title}
        description={description}
        cancelLabel={t("cancel")}
        confirmLabel={confirmLabel}
        pendingLabel={t("recording")}
        tone={tone}
        pending={operation.busy}
        error={
          failure
            ? t(`errors.${failure.code}`)
            : operation.error
              ? t("errors.UNKNOWN")
              : null
        }
        onConfirm={confirm}
        testId={testId}
      >
        {draft ? <CommandDraft {...draft} /> : null}
        {children?.(failure?.field, operation.busy)}
      </ConfirmDialog>
    </>
  );
}

/** Register the dialog's own entries against its foreground scope. */
function CommandDraft({
  dirty,
  discard,
}: {
  readonly dirty: boolean;
  readonly discard: () => void;
}) {
  useNavigationDraft({ dirty, pending: false, discard });
  return null;
}

/* Suppliers -------------------------------------------------------------- */

interface SupplierDraft {
  readonly name: string;
  readonly currency: ProcurementCurrency;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly contactName: string;
  readonly contactEmail: string;
  readonly contactPhone: string;
  readonly verified: boolean;
  readonly optIn: boolean;
}

const supplierDraft = (row: Supplier | undefined): SupplierDraft => ({
  name: row?.name ?? "",
  currency: row && isProcurementCurrency(row.currency) ? row.currency : "THB",
  status: row?.status ?? "ACTIVE",
  contactName: row?.contactName ?? "",
  contactEmail: row?.contactEmail ?? "",
  contactPhone: row?.contactPhone ?? "",
  verified: row?.contactEmailVerified === true,
  optIn: row?.dispatchOptIn === true,
});

/** Keep the owning dialog mounted if a reactive update removes its supplier from the results. */
function includeOpenSupplier<Row extends { supplierId: string }>(
  rows: readonly Row[],
  open: Row | null,
) {
  if (open === null || rows.some((row) => row.supplierId === open.supplierId))
    return rows;
  return [...rows, open];
}

function SupplierSection({ view }: { readonly view: Suppliers }) {
  const t = useTranslations("Purchasing.settings");
  const id = useId();
  const [openSupplier, setOpenSupplier] = useState<Supplier | null>(null);
  const suppliers = includeOpenSupplier(view.suppliers, openSupplier);
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-lg border border-border bg-surface p-4"
      data-testid="purchasing-settings-suppliers"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="text-base font-semibold text-text">
          {t("suppliersTitle")}
        </h2>
        <SupplierEditor />
      </div>
      {suppliers.length === 0 ? (
        <p className="text-sm text-muted">{t("noSuppliers")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {suppliers.map((row) => (
            <li
              key={row.supplierId}
              className="flex flex-wrap items-center gap-2 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block font-medium wrap-anywhere text-text">
                  {row.name}
                </span>
                <span className="block text-xs wrap-anywhere text-muted">
                  {row.contactEmail ?? t("noEmail")}
                </span>
              </span>
              <SupplierBadges
                status={row.status}
                verified={row.contactEmailVerified === true}
                optIn={row.dispatchOptIn === true}
              />
              <SupplierEditor
                row={row}
                onDisclosureChange={(open) =>
                  setOpenSupplier(open ? row : null)
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SupplierBadges({
  status,
  verified,
  optIn,
}: {
  readonly status: "ACTIVE" | "INACTIVE";
  readonly verified: boolean;
  readonly optIn: boolean;
}) {
  const t = useTranslations("Purchasing.settings");
  return (
    <span className="flex flex-wrap gap-1">
      <StatusBadge
        tone={status === "ACTIVE" ? "success" : "muted"}
        label={t(`status.${status}`)}
      />
      <StatusBadge
        tone={verified ? "success" : "warning"}
        label={verified ? t("verified") : t("unverified")}
      />
      <StatusBadge
        tone={optIn ? "success" : "muted"}
        label={optIn ? t("optedIn") : t("notOptedIn")}
      />
    </span>
  );
}

function SupplierEditor({
  row,
  onDisclosureChange,
}: {
  readonly row?: Supplier;
  readonly onDisclosureChange?: (open: boolean) => void;
}) {
  const t = useTranslations("Purchasing.settings");
  const common = useTranslations("Purchasing");
  const id = useId();
  const save = useMutation(api.procurement.policy.saveSupplier);
  const [initial, setInitial] = useState(() => supplierDraft(row));
  const [form, setForm] = useState(initial);
  const expectedVersion = useRef(row?.version);
  const reset = () => {
    const next = supplierDraft(row);
    expectedVersion.current = row?.version;
    setInitial(next);
    setForm(next);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const error = (failed: string | undefined, field: string) =>
    failed === field ? common("fieldError") : undefined;
  return (
    <SettingsCommand
      scopeKey={row?.supplierId ?? "new"}
      trigger={
        row
          ? {
              label: t("editSupplier"),
              outline: true,
              ariaLabel: t("editSupplierNamed", { name: row.name }),
            }
          : { label: t("addSupplier") }
      }
      title={
        row ? t("editSupplierNamed", { name: row.name }) : t("addSupplier")
      }
      description={t("supplierBody")}
      confirmLabel={t("saveSupplier")}
      testId="purchasing-supplier-dialog"
      onDisclosureChange={onDisclosureChange}
      reset={reset}
      draft={{ dirty, discard: reset }}
      send={(requestId) => {
        const args = {
          ...(row
            ? {
                supplierId: row.supplierId,
                expectedVersion: expectedVersion.current!,
              }
            : {}),
          name: form.name,
          currency: form.currency,
          status: form.status,
          contactName: form.contactName,
          contactEmail: form.contactEmail,
          contactPhone: form.contactPhone,
          contactEmailVerified: form.verified,
          dispatchOptIn: form.optIn,
        };
        return save({ requestId: requestId(args), ...args });
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
          <FormField
            id={`${id}-name`}
            label={t("supplierName")}
            required
            error={error(failed, "name")}
          >
            {(props) => (
              <Input
                {...props}
                value={form.name}
                maxLength={200}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
            )}
          </FormField>
          <FormSelect
            label={t("currency")}
            required
            value={form.currency}
            placeholder={t("currency")}
            emptyLabel={t("currency")}
            options={CURRENCIES.map((value) => ({ value, label: value }))}
            onValueChange={(value) =>
              setForm({ ...form, currency: value as ProcurementCurrency })
            }
          />
          <FormSelect
            label={t("supplierStatus")}
            required
            value={form.status}
            placeholder={t("supplierStatus")}
            emptyLabel={t("supplierStatus")}
            options={(["ACTIVE", "INACTIVE"] as const).map((value) => ({
              value,
              label: t(`status.${value}`),
            }))}
            onValueChange={(value) =>
              setForm({ ...form, status: value as SupplierDraft["status"] })
            }
          />
          <FormField id={`${id}-contact`} label={t("contactName")}>
            {(props) => (
              <Input
                {...props}
                value={form.contactName}
                maxLength={200}
                onChange={(event) =>
                  setForm({ ...form, contactName: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-email`}
            label={t("contactEmail")}
            error={error(failed, "contactEmail")}
          >
            {(props) => (
              <Input
                {...props}
                type="email"
                value={form.contactEmail}
                maxLength={254}
                onChange={(event) => {
                  const contactEmail = event.target.value;
                  // A changed address is never sent to until it is confirmed again.
                  setForm({
                    ...form,
                    contactEmail,
                    verified:
                      contactEmail.trim() === initial.contactEmail &&
                      form.verified,
                  });
                }}
              />
            )}
          </FormField>
          <FormField id={`${id}-phone`} label={t("contactPhone")}>
            {(props) => (
              <Input
                {...props}
                value={form.contactPhone}
                maxLength={32}
                onChange={(event) =>
                  setForm({ ...form, contactPhone: event.target.value })
                }
              />
            )}
          </FormField>
          <CheckboxField
            className="sm:col-span-2"
            label={t("verifyEmail")}
            description={t("verifyEmailHint")}
            checked={form.verified}
            onChange={(event) =>
              setForm({ ...form, verified: event.target.checked })
            }
          />
          <CheckboxField
            className="sm:col-span-2"
            label={t("dispatchOptIn")}
            description={t("dispatchOptInHint")}
            checked={form.optIn}
            onChange={(event) =>
              setForm({ ...form, optIn: event.target.checked })
            }
          />
        </fieldset>
      )}
    </SettingsCommand>
  );
}

/* Approval rules --------------------------------------------------------- */

interface ApprovalRuleDraft {
  readonly name: string;
  readonly priority: string;
  readonly department: string;
  readonly category: string;
  readonly currency: ProcurementCurrency;
  readonly minTotal: string;
  readonly maxTotal: string;
  readonly approverUserIds: readonly string[];
  readonly status: "ACTIVE" | "INACTIVE";
}

const approvalRuleDraft = (
  row: ApprovalRule | undefined,
): ApprovalRuleDraft => {
  const currency =
    row && isProcurementCurrency(row.currency) ? row.currency : "THB";
  return {
    name: row?.name ?? "",
    priority: String(row?.priority ?? 1),
    department: row?.department ?? "",
    category: row?.category ?? "",
    currency,
    minTotal: formatMoney(row?.minTotalMinor ?? 0, currency),
    maxTotal:
      row?.maxTotalMinor === undefined
        ? ""
        : formatMoney(row.maxTotalMinor, currency),
    approverUserIds: row?.approverUserIds ?? [],
    status: row?.status ?? "ACTIVE",
  };
};

/** A member's name among the eligible approvers. */
function useApproverName(approvers: Approvers | undefined) {
  const t = useTranslations("Purchasing.settings");
  return (userId: string) =>
    approvers?.items.find((row) => row.userId === userId)?.name ??
    t("unavailableApprover");
}

/**
 * An editor's approver choices: every eligible approver while one answer
 * holds them all, otherwise those a name search finds. A member chosen
 * from a search keeps their name; the server re-validates choices on save.
 */
function useApproverChoices(approvers: Approvers | undefined) {
  const t = useTranslations("Purchasing.settings");
  const id = useId();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const term = search.trim();
  const found = useQuery(
    api.procurement.policy.approverOptions,
    term === "" ? "skip" : { search: term },
  );
  const items =
    term === "" ? approvers?.items : found?.ok ? found.value.items : undefined;
  const listed = useApproverName(approvers);
  const shownName = (userId: string) =>
    items?.find((row) => row.userId === userId)?.name;
  const nameOf = (userId: string) =>
    shownName(userId) ?? chosen[userId] ?? listed(userId);
  const remember = (userId: string) => {
    const name = shownName(userId);
    if (name !== undefined)
      setChosen((names) => ({ ...names, [userId]: name }));
  };
  const field =
    approvers?.isDone === false || term !== "" ? (
      <FormField
        id={`${id}-approver-search`}
        label={t("approverSearch")}
        hint={t("approverSearchHint")}
      >
        {(props) => (
          <Input
            {...props}
            type="search"
            maxLength={200}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
      </FormField>
    ) : null;
  return {
    items,
    chosen: Object.keys(chosen),
    nameOf,
    remember,
    field,
    clear: () => setSearch(""),
  };
}

/**
 * The approval rules a submitted request is routed by, first match by
 * priority, and the policy owner who receives unmatched requests and spend
 * beyond an approval. Each change publishes a new policy version.
 */
function ApprovalSection({
  view,
  approvers,
}: {
  readonly view: Suppliers;
  readonly approvers: Approvers | undefined;
}) {
  const t = useTranslations("Purchasing.settings");
  const locale = useLocale();
  const id = useId();
  const nameOf = useApproverName(approvers);
  const range = (rule: ApprovalRule) =>
    rule.maxTotalMinor === undefined
      ? t("rangeFrom", {
          min: moneyText(locale, rule.minTotalMinor, rule.currency),
        })
      : t("rangeBetween", {
          min: moneyText(locale, rule.minTotalMinor, rule.currency),
          max: moneyText(locale, rule.maxTotalMinor, rule.currency),
        });
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 rounded-lg border border-border bg-surface p-4"
      data-testid="purchasing-settings-approvals"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <h2 id={`${id}-title`} className="text-base font-semibold text-text">
            {t("approvalsTitle")}
          </h2>
          <p className="text-sm text-muted">{t("approvalsBody")}</p>
        </div>
        <ApprovalRuleEditor approvers={approvers} />
      </div>
      <ApprovalRecovery approvers={approvers} />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm">
        <p className="min-w-0 flex-1 wrap-anywhere text-text">
          {t("policyOwnerLine", {
            name:
              view.policyOwnerUserId === undefined
                ? t("noPolicyOwner")
                : nameOf(view.policyOwnerUserId),
          })}
        </p>
        <PolicyOwnerEditor view={view} approvers={approvers} />
      </div>
      {view.rules.length === 0 ? (
        <p className="text-sm text-muted">{t("noApprovalRules")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {view.rules.map((rule) => (
            <li
              key={rule.ruleId}
              className="flex flex-wrap items-center gap-2 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 basis-56 space-y-1">
                <span className="block font-medium wrap-anywhere text-text">
                  {rule.name}
                </span>
                <span className="block text-xs wrap-anywhere text-muted">
                  {t("ruleScope", {
                    priority: rule.priority,
                    department: rule.department ?? t("anyDepartment"),
                    category: rule.category ?? t("anyCategory"),
                    range: range(rule),
                  })}
                </span>
                <span className="block text-xs wrap-anywhere text-muted">
                  {t("ruleApprovers", {
                    names: rule.approverUserIds.map(nameOf).join(", "),
                  })}
                </span>
              </span>
              <StatusBadge
                tone={rule.status === "ACTIVE" ? "success" : "muted"}
                label={t(`status.${rule.status}`)}
              />
              <ApprovalRuleEditor row={rule} approvers={approvers} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ApprovalRuleEditor({
  row,
  approvers,
}: {
  readonly row?: ApprovalRule;
  readonly approvers: Approvers | undefined;
}) {
  const t = useTranslations("Purchasing.settings");
  const common = useTranslations("Purchasing");
  const id = useId();
  const choicesOf = useApproverChoices(approvers);
  const nameOf = choicesOf.nameOf;
  const save = useMutation(api.procurement.policy.saveRule);
  const [initial, setInitial] = useState(() => approvalRuleDraft(row));
  const [form, setForm] = useState(initial);
  const expectedVersion = useRef(row?.version);
  const reset = () => {
    const next = approvalRuleDraft(row);
    choicesOf.clear();
    expectedVersion.current = row?.version;
    setInitial(next);
    setForm(next);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const error = (failed: string | undefined, field: string) =>
    failed === field ? common("fieldError") : undefined;
  // The approvers shown, plus any the rule names or a search chose.
  const shown = (choicesOf.items ?? []).map((option) => option.userId);
  const choices = [
    ...shown,
    ...[...new Set([...(row?.approverUserIds ?? []), ...choicesOf.chosen])],
  ].filter((userId, index, all) => all.indexOf(userId) === index);
  const toggle = (userId: string, checked: boolean) => {
    if (checked) choicesOf.remember(userId);
    setForm({
      ...form,
      approverUserIds: checked
        ? [...form.approverUserIds, userId]
        : form.approverUserIds.filter((value) => value !== userId),
    });
  };
  return (
    <SettingsCommand
      scopeKey={row?.ruleId ?? "new"}
      trigger={
        row
          ? {
              label: t("editRule"),
              outline: true,
              ariaLabel: t("editRuleNamed", { name: row.name }),
            }
          : { label: t("addRule") }
      }
      title={row ? t("editRuleNamed", { name: row.name }) : t("addRule")}
      description={t("ruleBody")}
      confirmLabel={t("saveRule")}
      testId="purchasing-approval-rule-dialog"
      reset={reset}
      draft={{ dirty, discard: reset }}
      send={(requestId) => {
        const priority = Number(form.priority.trim());
        if (form.priority.trim() === "" || !Number.isSafeInteger(priority))
          return { code: "FIELD_INVALID", field: "priority" };
        const minTotalMinor = parseMoney(form.minTotal, form.currency);
        if (minTotalMinor === null)
          return { code: "FIELD_INVALID", field: "minTotalMinor" };
        const maxTotalMinor =
          form.maxTotal.trim() === ""
            ? undefined
            : parseMoney(form.maxTotal, form.currency);
        if (maxTotalMinor === null)
          return { code: "FIELD_INVALID", field: "maxTotalMinor" };
        const args = {
          ...(row
            ? { ruleId: row.ruleId, expectedVersion: expectedVersion.current! }
            : {}),
          name: form.name,
          priority,
          department: form.department,
          category: form.category,
          currency: form.currency,
          minTotalMinor,
          ...(maxTotalMinor === undefined ? {} : { maxTotalMinor }),
          approverUserIds: form.approverUserIds as Id<"users">[],
          status: form.status,
        };
        return save({ requestId: requestId(args), ...args });
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
          <FormField
            id={`${id}-name`}
            label={t("ruleName")}
            required
            className="sm:col-span-2"
            error={error(failed, "name")}
          >
            {(props) => (
              <Input
                {...props}
                value={form.name}
                maxLength={200}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-priority`}
            label={t("rulePriority")}
            hint={t("rulePriorityHint")}
            required
            error={error(failed, "priority")}
          >
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                value={form.priority}
                onChange={(event) =>
                  setForm({ ...form, priority: event.target.value })
                }
              />
            )}
          </FormField>
          <FormSelect
            label={t("supplierStatus")}
            required
            value={form.status}
            placeholder={t("supplierStatus")}
            emptyLabel={t("supplierStatus")}
            options={(["ACTIVE", "INACTIVE"] as const).map((value) => ({
              value,
              label: t(`status.${value}`),
            }))}
            onValueChange={(value) =>
              setForm({
                ...form,
                status: value as ApprovalRuleDraft["status"],
              })
            }
          />
          <FormField
            id={`${id}-department`}
            label={common("fields.department")}
            hint={t("ruleAnyHint")}
            error={error(failed, "department")}
          >
            {(props) => (
              <Input
                {...props}
                value={form.department}
                maxLength={64}
                onChange={(event) =>
                  setForm({ ...form, department: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-category`}
            label={common("fields.category")}
            hint={t("ruleAnyHint")}
            error={error(failed, "category")}
          >
            {(props) => (
              <Input
                {...props}
                value={form.category}
                maxLength={64}
                onChange={(event) =>
                  setForm({ ...form, category: event.target.value })
                }
              />
            )}
          </FormField>
          <FormSelect
            label={t("currency")}
            required
            value={form.currency}
            placeholder={t("currency")}
            emptyLabel={t("currency")}
            options={CURRENCIES.map((value) => ({ value, label: value }))}
            onValueChange={(value) =>
              setForm({ ...form, currency: value as ProcurementCurrency })
            }
          />
          <FormField
            id={`${id}-min`}
            label={t("ruleMinimum", { currency: form.currency })}
            required
            error={error(failed, "minTotalMinor")}
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={form.minTotal}
                onChange={(event) =>
                  setForm({ ...form, minTotal: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            id={`${id}-max`}
            label={t("ruleMaximum", { currency: form.currency })}
            hint={t("ruleMaximumHint")}
            error={error(failed, "maxTotalMinor")}
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={form.maxTotal}
                onChange={(event) =>
                  setForm({ ...form, maxTotal: event.target.value })
                }
              />
            )}
          </FormField>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-medium text-text">
              {t("ruleApproversLabel")}
            </legend>
            <p
              className={
                failed === "approverUserIds"
                  ? "text-xs text-danger"
                  : "text-xs text-muted"
              }
            >
              {failed === "approverUserIds"
                ? t("ruleApproversError")
                : t("ruleApproversHint")}
            </p>
            {choicesOf.field}
            {choices.length === 0 ? (
              <p className="text-sm text-muted">
                {choicesOf.items === undefined
                  ? t("loadingApprovers")
                  : t("noApprovers")}
              </p>
            ) : (
              choices.map((userId) => (
                <CheckboxField
                  key={userId}
                  label={nameOf(userId)}
                  checked={form.approverUserIds.includes(userId)}
                  onChange={(event) => toggle(userId, event.target.checked)}
                />
              ))
            )}
          </fieldset>
        </fieldset>
      )}
    </SettingsCommand>
  );
}

function ApprovalRecovery({
  approvers,
}: {
  readonly approvers: Approvers | undefined;
}) {
  const t = useTranslations("Purchasing.settings");
  const choices = useApproverChoices(approvers);
  const [number, setNumber] = useState("");
  const result = useQuery(
    api.procurement.approvals.listOrphaned,
    number.trim() ? { number: number.trim() } : {},
  );
  const items = result?.ok ? result.value.items : [];
  const [request, setRequest] = useState<(typeof items)[number]>();
  const [owner, setOwner] = useState("");
  const [reason, setReason] = useState("");
  const id = useId();
  const reassign = useMutation(api.procurement.approvals.reassignOrphaned);
  const reset = () => {
    setRequest(undefined);
    setNumber("");
    setOwner("");
    setReason("");
    choices.clear();
  };
  return (
    <SettingsCommand
      scopeKey="recover-approval"
      trigger={{ label: t("reassign"), outline: true }}
      title={t("reassign")}
      description={t("reassignBody")}
      confirmLabel={t("saveReassignment")}
      testId="purchasing-reassign-approval"
      reset={reset}
      draft={{ dirty: Boolean(owner || reason || request), discard: reset }}
      send={(requestId) => {
        if (!request || !owner || !reason.trim())
          return { code: "FIELD_INVALID" };
        const args = {
          purchaseRequestId: request.purchaseRequestId,
          expectedVersion: request.version,
          expectedRevision: request.revision,
          replacementApproverUserId: owner as Id<"users">,
          reason: reason.trim(),
        };
        return reassign({ requestId: requestId(args), ...args });
      }}
    >
      {(_field, pending) => (
        <div className="space-y-3">
          <FormField id={id + "-number"} label={t("findRequest")}>
            {(props) => (
              <Input
                {...props}
                value={number}
                disabled={pending}
                onChange={(e) => {
                  setNumber(e.target.value);
                  setRequest(undefined);
                }}
              />
            )}
          </FormField>
          <FormSelect
            label={t("submittedRequest")}
            value={request?.purchaseRequestId ?? ""}
            disabled={pending}
            placeholder={t("submittedRequest")}
            emptyLabel={t("noOrphans")}
            options={items.map((row) => ({
              value: row.purchaseRequestId,
              label: row.number + " · " + row.title,
            }))}
            onValueChange={(value) =>
              setRequest(items.find((row) => row.purchaseRequestId === value))
            }
          />
          {choices.field}
          <FormSelect
            label={t("replacementApprover")}
            value={owner}
            disabled={pending}
            placeholder={t("replacementApprover")}
            emptyLabel={t("noApprovers")}
            options={[
              ...new Set([
                ...(choices.items ?? []).map((row) => row.userId),
                ...choices.chosen,
              ]),
            ].map((value) => ({ value, label: choices.nameOf(value) }))}
            onValueChange={(value) => {
              choices.remember(value);
              setOwner(value);
            }}
          />
          <FormField id={id + "-reason"} label={t("reassignReason")}>
            {(props) => (
              <Input
                {...props}
                disabled={pending}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
        </div>
      )}
    </SettingsCommand>
  );
}

function PolicyOwnerEditor({
  view,
  approvers,
}: {
  readonly view: Suppliers;
  readonly approvers: Approvers | undefined;
}) {
  const t = useTranslations("Purchasing.settings");
  const choicesOf = useApproverChoices(approvers);
  const setOwner = useMutation(api.procurement.policy.setPolicyOwner);
  const [initial, setInitial] = useState(view.policyOwnerUserId ?? "");
  const [owner, setOwnerChoice] = useState(initial);
  const expectedVersion = useRef(view.policyVersion);
  const reset = () => {
    const next = view.policyOwnerUserId ?? "";
    choicesOf.clear();
    expectedVersion.current = view.policyVersion;
    setInitial(next);
    setOwnerChoice(next);
  };
  return (
    <SettingsCommand
      scopeKey="policy-owner"
      trigger={{ label: t("changePolicyOwner"), outline: true }}
      title={t("policyOwnerTitle")}
      description={t("policyOwnerBody")}
      confirmLabel={t("savePolicyOwner")}
      testId="purchasing-policy-owner-dialog"
      reset={reset}
      draft={{ dirty: owner !== initial, discard: reset }}
      send={(requestId) => {
        if (owner === "")
          return { code: "FIELD_INVALID", field: "policyOwnerUserId" };
        const args = {
          policyOwnerUserId: owner as Id<"users">,
          expectedPolicyVersion: expectedVersion.current,
        };
        return setOwner({ requestId: requestId(args), ...args });
      }}
    >
      {(_failed, pending) => (
        <div className="space-y-3">
          {choicesOf.field}
          <FormSelect
            label={t("policyOwner")}
            required
            disabled={pending}
            value={owner}
            placeholder={t("choosePolicyOwner")}
            emptyLabel={
              choicesOf.items === undefined
                ? t("loadingApprovers")
                : t("noApprovers")
            }
            options={[
              ...(owner === "" ||
              choicesOf.items?.some((option) => option.userId === owner)
                ? []
                : [{ value: owner, label: choicesOf.nameOf(owner) }]),
              ...(choicesOf.items ?? []).map((option) => ({
                value: option.userId,
                label: option.name,
              })),
            ]}
            onValueChange={(next) => {
              choicesOf.remember(next);
              setOwnerChoice(next);
            }}
          />
        </div>
      )}
    </SettingsCommand>
  );
}

/* Automatic release ------------------------------------------------------ */

function ReleaseSection({
  view,
  decisions,
  canOpenOrders,
}: {
  readonly view: Release;
  readonly canOpenOrders: boolean;
  readonly decisions:
    | Extract<
        FunctionReturnType<typeof api.procurement.releaseRules.decisions>,
        { ok: true }
      >["value"]
    | undefined;
}) {
  const t = useTranslations("Purchasing.settings");
  const automatic = useTranslations("Purchasing.automatic");
  const locale = useLocale();
  const id = useId();
  const { organization } = view;
  const current = organization.current;
  const [openSupplier, setOpenSupplier] = useState<
    Release["suppliers"][number] | null
  >(null);
  const suppliers = includeOpenSupplier(view.suppliers, openSupplier);
  const money = (minor: number, currency: string) =>
    moneyText(locale, minor, currency);
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-4 rounded-lg border border-border bg-surface p-4"
      data-testid="purchasing-settings-release"
    >
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-base font-semibold text-text">
          {t("releaseTitle")}
        </h2>
        <p className="text-sm text-muted">{t("releaseBody")}</p>
      </div>
      <div className="space-y-2 rounded-md border border-border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium text-text">{t("organizationRule")}</h3>
          <RuleEditor current={current} canEnable={view.canEnable} />
        </div>
        {current ? (
          <RuleFacts rule={current} />
        ) : (
          <p className="text-muted">{t("noRule")}</p>
        )}
        {organization.usage ? (
          <p className="text-muted" data-testid="purchasing-release-usage">
            {t("usage", {
              day: organization.usage.day,
              reserved: money(
                organization.usage.reservedMinor,
                organization.usage.currency,
              ),
              limit: money(
                organization.usage.dailyLimitMinor,
                organization.usage.currency,
              ),
              simulated: money(
                organization.usage.simulatedMinor,
                organization.usage.currency,
              ),
            })}
          </p>
        ) : null}
        {organization.history.length > 1 ? (
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">{t("history")}</summary>
            <ol className="mt-2 space-y-1">
              {organization.history.map((rule) => (
                <li key={rule.ruleId}>
                  {t("historyLine", {
                    version: rule.version,
                    mode: automatic(`mode.${rule.mode}`),
                    name: rule.createdBy.name,
                  })}
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </div>
      <PauseControl pause={organization.pause} canResume={view.canEnable} />
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-text">{t("supplierRules")}</h3>
        {suppliers.length === 0 ? (
          <p className="text-sm text-muted">{t("noSuppliers")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {suppliers.map((row) => (
              <li key={row.supplierId} className="space-y-2 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium wrap-anywhere text-text">
                    {row.name}
                  </span>
                  <SupplierBadges
                    status={row.status}
                    verified={row.contactEmailVerified}
                    optIn={row.dispatchOptIn}
                  />
                </p>
                {row.rule ? (
                  <RuleFacts rule={row.rule} />
                ) : (
                  <p className="text-muted">{t("noSupplierRule")}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {current ? (
                    <RuleEditor
                      current={row.rule}
                      canEnable={view.canEnable}
                      supplier={row}
                      organization={current}
                      onDisclosureChange={(open) =>
                        setOpenSupplier(open ? row : null)
                      }
                    />
                  ) : null}
                  <PauseControl
                    pause={row.pause}
                    canResume={view.canEnable}
                    supplier={row}
                    onDisclosureChange={(open) =>
                      setOpenSupplier(open ? row : null)
                    }
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-text">{t("decisionsTitle")}</h3>
        {decisions ? (
          <DecisionLog
            items={decisions.items}
            isDone={decisions.isDone}
            canOpenOrders={canOpenOrders}
          />
        ) : null}
      </div>
    </section>
  );
}

function RuleFacts({ rule }: { readonly rule: Rule }) {
  const t = useTranslations("Purchasing.settings");
  const automatic = useTranslations("Purchasing.automatic");
  const locale = useLocale();
  const format = useFormatter();
  const money = (minor: number) => moneyText(locale, minor, rule.currency);
  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-center gap-2">
        <StatusBadge
          tone={
            rule.mode === "ENABLED"
              ? "success"
              : rule.mode === "DRY_RUN"
                ? "pending"
                : "muted"
          }
          label={automatic(`mode.${rule.mode}`)}
        />
        <span className="text-text">
          {t("version", { version: rule.version })}
        </span>
        <span className="text-xs text-muted">
          {t("publishedBy", {
            name: rule.createdBy.name,
            at: format.dateTime(rule.createdAt, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })}
        </span>
      </p>
      <p className="text-muted">
        {[
          t("perOrderLimit", { amount: money(rule.perOrderLimitMinor) }),
          ...(rule.dailyLimitMinor === undefined
            ? []
            : [t("dailyLimit", { amount: money(rule.dailyLimitMinor) })]),
          ...(rule.windowDays === undefined
            ? []
            : [t("window", { days: rule.windowDays })]),
          ...(rule.priceVarianceBasisPoints === undefined
            ? []
            : [
                t("variance", {
                  percent: rule.priceVarianceBasisPoints / 100,
                }),
              ]),
          ...(rule.timeZone === undefined
            ? []
            : [t("timeZone", { zone: rule.timeZone })]),
        ].join(" · ")}
      </p>
      {rule.note ? <p className="text-xs text-muted">{rule.note}</p> : null}
    </div>
  );
}

interface RuleDraft {
  readonly mode: Mode;
  readonly currency: ProcurementCurrency;
  readonly perOrderLimit: string;
  readonly dailyLimit: string;
  readonly windowDays: string;
  readonly variance: string;
  readonly note: string;
}

function ruleDraft(
  current: Rule | undefined,
  currency: ProcurementCurrency,
): RuleDraft {
  const sameCurrency = current?.currency === currency;
  const amount = (minor: number | undefined) =>
    minor === undefined || !sameCurrency ? "" : formatMoney(minor, currency);
  return {
    mode: current?.mode ?? "DRY_RUN",
    currency,
    perOrderLimit: amount(current?.perOrderLimitMinor),
    dailyLimit: amount(current?.dailyLimitMinor),
    windowDays: String(current?.windowDays ?? 90),
    variance: String((current?.priceVarianceBasisPoints ?? 500) / 100),
    note: "",
  };
}

/** Whole basis points from a typed percent ("5" or "2.5"). */
function percentBasisPoints(text: string): number | null {
  const parsed = parseDecimal(text.trim(), 2);
  return parsed === null ? null : parsed.units * 10 ** (2 - parsed.scale);
}

/**
 * Publish the next version of the organization rule, or of one supplier's
 * rule. An enabled version is offered only to the policy owner or a policy
 * administrator, and the server refuses it before a dry run.
 */
function RuleEditor({
  current,
  canEnable,
  supplier,
  organization,
  onDisclosureChange,
}: {
  readonly current: Rule | undefined;
  readonly canEnable: boolean;
  readonly supplier?: Release["suppliers"][number];
  readonly organization?: Rule;
  readonly onDisclosureChange?: (open: boolean) => void;
}) {
  const t = useTranslations("Purchasing.settings");
  const automatic = useTranslations("Purchasing.automatic");
  const common = useTranslations("Purchasing");
  const id = useId();
  const publish = useMutation(api.procurement.releaseRules.publishRule);
  const base = organization?.currency ?? current?.currency ?? "THB";
  const currencyOf: ProcurementCurrency = isProcurementCurrency(base)
    ? base
    : "THB";
  const [initial, setInitial] = useState(() => ruleDraft(current, currencyOf));
  const [form, setForm] = useState(initial);
  const expectedVersion = useRef(current?.version ?? 0);
  const reset = () => {
    const next = ruleDraft(current, currencyOf);
    expectedVersion.current = current?.version ?? 0;
    setInitial(next);
    setForm(next);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const error = (failed: string | undefined, field: string) =>
    failed === field ? common("fieldError") : undefined;
  const title = supplier
    ? t("supplierRuleTitle", { name: supplier.name })
    : t("organizationRuleTitle");
  return (
    <SettingsCommand
      scopeKey={supplier?.supplierId ?? "organization"}
      trigger={{
        label: t("publishVersion"),
        outline: true,
        ariaLabel: supplier
          ? t("publishVersionFor", { name: supplier.name })
          : t("publishVersionOrganization"),
      }}
      title={title}
      description={t("publishBody", {
        version: (current?.version ?? 0) + 1,
      })}
      confirmLabel={t("publish")}
      testId="purchasing-rule-dialog"
      onDisclosureChange={onDisclosureChange}
      reset={reset}
      draft={{ dirty, discard: reset }}
      send={(requestId) => {
        const perOrderLimitMinor = parseMoney(
          form.perOrderLimit,
          form.currency,
        );
        if (perOrderLimitMinor === null)
          return { code: "FIELD_INVALID", field: "perOrderLimitMinor" };
        const shared = {
          expectedVersion: expectedVersion.current,
          mode: form.mode,
          perOrderLimitMinor,
          ...(form.note.trim() === "" ? {} : { note: form.note }),
        };
        let args: PublishArgs;
        if (supplier)
          args = {
            ...shared,
            supplierId: supplier.supplierId,
            currency: form.currency,
          };
        else {
          const dailyLimitMinor = parseMoney(form.dailyLimit, form.currency);
          if (dailyLimitMinor === null)
            return { code: "FIELD_INVALID", field: "dailyLimitMinor" };
          const windowDays = Number(form.windowDays);
          if (!Number.isSafeInteger(windowDays))
            return { code: "FIELD_INVALID", field: "windowDays" };
          const priceVarianceBasisPoints = percentBasisPoints(form.variance);
          if (priceVarianceBasisPoints === null)
            return { code: "FIELD_INVALID", field: "priceVarianceBasisPoints" };
          args = {
            ...shared,
            currency: form.currency,
            dailyLimitMinor,
            windowDays,
            priceVarianceBasisPoints,
          };
        }
        return publish({ requestId: requestId(args), ...args });
      }}
    >
      {(failed, pending) => (
        <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
          <FormSelect
            label={t("mode")}
            required
            hint={canEnable ? t("modeHint") : t("modeHintRestricted")}
            value={form.mode}
            placeholder={t("mode")}
            emptyLabel={t("mode")}
            options={MODES.map((value) => ({
              value,
              label: automatic(`mode.${value}`),
              disabled: value === "ENABLED" && !canEnable,
            }))}
            onValueChange={(value) => setForm({ ...form, mode: value as Mode })}
          />
          {supplier ? null : (
            <FormSelect
              label={t("currency")}
              required
              value={form.currency}
              placeholder={t("currency")}
              emptyLabel={t("currency")}
              options={CURRENCIES.map((value) => ({ value, label: value }))}
              onValueChange={(value) =>
                setForm({ ...form, currency: value as ProcurementCurrency })
              }
            />
          )}
          <FormField
            id={`${id}-order`}
            label={t("perOrderLimitLabel", { currency: form.currency })}
            required
            error={error(failed, "perOrderLimitMinor")}
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={form.perOrderLimit}
                onChange={(event) =>
                  setForm({ ...form, perOrderLimit: event.target.value })
                }
              />
            )}
          </FormField>
          {supplier ? null : (
            <>
              <FormField
                id={`${id}-daily`}
                label={t("dailyLimitLabel", { currency: form.currency })}
                hint={t("dailyLimitHint")}
                required
                error={error(failed, "dailyLimitMinor")}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={form.dailyLimit}
                    onChange={(event) =>
                      setForm({ ...form, dailyLimit: event.target.value })
                    }
                  />
                )}
              </FormField>
              <FormField
                id={`${id}-window`}
                label={t("windowLabel")}
                hint={t("windowHint")}
                required
                error={error(failed, "windowDays")}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="numeric"
                    value={form.windowDays}
                    onChange={(event) =>
                      setForm({ ...form, windowDays: event.target.value })
                    }
                  />
                )}
              </FormField>
              <FormField
                id={`${id}-variance`}
                label={t("varianceLabel")}
                hint={t("varianceHint")}
                required
                error={error(failed, "priceVarianceBasisPoints")}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={form.variance}
                    onChange={(event) =>
                      setForm({ ...form, variance: event.target.value })
                    }
                  />
                )}
              </FormField>
            </>
          )}
          <FormField
            id={`${id}-note`}
            label={t("note")}
            className="sm:col-span-2"
            error={error(failed, "note")}
          >
            {(props) => (
              <textarea
                {...props}
                value={form.note}
                rows={2}
                maxLength={500}
                onChange={(event) =>
                  setForm({ ...form, note: event.target.value })
                }
                className={textArea}
              />
            )}
          </FormField>
        </fieldset>
      )}
    </SettingsCommand>
  );
}

/**
 * Pause or resume supplier dispatch. Pausing is open to every release
 * manager; resuming needs the policy owner or a policy administrator.
 */
function PauseControl({
  pause,
  canResume,
  supplier,
  onDisclosureChange,
}: {
  readonly pause: Pause;
  readonly canResume: boolean;
  readonly supplier?: Release["suppliers"][number];
  readonly onDisclosureChange?: (open: boolean) => void;
}) {
  const t = useTranslations("Purchasing.settings");
  const format = useFormatter();
  const setPause = useMutation(api.procurement.releaseRules.setPause);
  const [note, setNote] = useState("");
  const [pauseVersion, setPauseVersion] = useState(pause.version);
  const [resumeVersion, setResumeVersion] = useState(pause.version);
  const id = useId();
  const name = supplier?.name;
  const status = pause.paused
    ? t("pausedBy", {
        name: pause.changedBy?.name ?? "—",
        at: format.dateTime(pause.changedAt ?? 0, {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      })
    : t(supplier ? "supplierSending" : "sending");
  const send = (paused: boolean) => (requestId: (args: object) => string) => {
    const args = {
      ...(supplier ? { supplierId: supplier.supplierId } : {}),
      paused,
      expectedVersion: paused ? pauseVersion : resumeVersion,
      ...(paused && note.trim() !== "" ? { note } : {}),
    };
    return setPause({ requestId: requestId(args), ...args });
  };
  return (
    <div
      className={
        supplier
          ? "flex flex-wrap items-center gap-2"
          : "flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm"
      }
    >
      {supplier ? null : (
        <p className="flex flex-wrap items-center gap-2">
          <StatusBadge
            tone={pause.paused ? "danger" : "success"}
            label={pause.paused ? t("paused") : t("active")}
          />
          <span className="text-muted">{status}</span>
        </p>
      )}
      <SettingsCommand
        scopeKey={`resume:${supplier?.supplierId ?? "organization"}`}
        trigger={
          pause.paused && canResume
            ? {
                label: t("resume"),
                outline: true,
                ariaLabel: name ? t("resumeNamed", { name }) : t("resume"),
              }
            : null
        }
        title={name ? t("resumeNamed", { name }) : t("resumeTitle")}
        description={t("resumeBody")}
        confirmLabel={t("resume")}
        testId="purchasing-resume-dialog"
        onDisclosureChange={onDisclosureChange}
        reset={() => {
          setResumeVersion(pause.version);
        }}
        send={send(false)}
      />
      {pause.paused && !canResume ? (
        <span className="text-xs text-muted">{t("resumeRestricted")}</span>
      ) : null}
      <SettingsCommand
        scopeKey={`pause:${supplier?.supplierId ?? "organization"}`}
        trigger={
          pause.paused
            ? null
            : {
                label: t("pause"),
                outline: true,
                ariaLabel: name ? t("pauseNamed", { name }) : t("pause"),
              }
        }
        title={name ? t("pauseNamed", { name }) : t("pauseTitle")}
        description={t("pauseBody")}
        confirmLabel={t("pause")}
        tone="destructive"
        testId="purchasing-pause-dialog"
        onDisclosureChange={onDisclosureChange}
        reset={() => {
          setPauseVersion(pause.version);
          setNote("");
        }}
        draft={{ dirty: note !== "", discard: () => setNote("") }}
        send={send(true)}
      >
        {(failed, pending) => (
          <fieldset disabled={pending}>
            <FormField
              id={`${id}-note`}
              label={t("pauseNote")}
              error={failed === "note" ? t("noteError") : undefined}
            >
              {(props) => (
                <textarea
                  {...props}
                  value={note}
                  rows={2}
                  maxLength={500}
                  onChange={(event) => setNote(event.target.value)}
                  className={textArea}
                />
              )}
            </FormField>
          </fieldset>
        )}
      </SettingsCommand>
      {supplier && pause.paused ? (
        <span className="text-xs text-muted">{status}</span>
      ) : null}
    </div>
  );
}
