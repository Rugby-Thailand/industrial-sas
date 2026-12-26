"use client";

import { HandCoins, Plus, Receipt } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";

import { useHrError } from "../HrShared";
import { amountText, baht, satangOf } from "../parts/money";
import { Loaded } from "./Loaded";
import { RangeControl } from "./RangeControl";
import {
  RecordActions,
  RecordDialog,
  useRecordForm,
  type RecordSettle,
} from "./RecordEditor";
import { sameValue } from "./ruleVersions";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";
import { useVersionedDraft } from "./useVersionedDraft";

type Money = RefValue<typeof hrRefs.moneySettings>;
type Category = Money["categories"][number];

/** What staff may claim, and what they may get before the pay day. */
export function MoneySettings() {
  const { t } = useSettingsWords();
  const id = useId();
  const outcome = useQuery(hrRefs.moneySettings, {});
  return (
    <Loaded<Money> outcome={outcome}>
      {({ categories, advances }) => (
        <div className="max-w-3xl space-y-8">
          <section aria-labelledby={`${id}-expenses`}>
            <Heading id={`${id}-expenses`} icon={Receipt}>
              {t("money.expenses")}
            </Heading>
            <Expenses items={categories} />
          </section>
          <section aria-labelledby={`${id}-advances`}>
            <Heading id={`${id}-advances`} icon={HandCoins}>
              {t("money.advances")}
            </Heading>
            <AdvanceForm saved={advances} />
          </section>
        </div>
      )}
    </Loaded>
  );
}

function Heading({
  id,
  icon: Icon,
  children,
}: {
  readonly id: string;
  readonly icon: typeof Receipt;
  readonly children: ReactNode;
}) {
  return (
    <h2
      id={id}
      className="flex items-center gap-2 pb-1 text-sm leading-6 font-semibold text-text"
    >
      <Icon aria-hidden="true" className="size-4" />
      {children}
    </h2>
  );
}

function Expenses({ items }: { readonly items: readonly Category[] }) {
  const { t, locale } = useSettingsWords();
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  // Forward opens the type this history entry belonged to.
  const last = useRef<{ id: string | null }>({ id: null });
  const open = (id: string | null) => {
    last.current = { id };
    setEditing({ id });
  };
  const row = items.find((item) => item._id === editing?.id);
  return (
    <>
      {items.length === 0 ? (
        <p className="py-1 text-sm leading-6 text-muted">
          {t("money.noCategory")}
        </p>
      ) : (
        <RowList flush>
          {items.map((item) => (
            <ListRow
              key={item._id}
              title={
                <span className="font-normal">
                  {locale === "th" ? item.name : (item.nameEn ?? item.name)}
                </span>
              }
              facts={[
                ...(item.receiptRequired ? [t("money.receipt")] : []),
                ...(item.maxPerLineSatang === undefined
                  ? []
                  : [t("money.most", { amount: baht(item.maxPerLineSatang) })]),
                ...(item.taxable ? [t("money.taxed")] : []),
              ].join(" · ")}
              status={
                item.active ? null : (
                  <StatusBadge tone="muted" label={t("off")} />
                )
              }
              onOpen={() => open(item._id)}
            />
          ))}
        </RowList>
      )}
      <Button
        type="button"
        variant="ghost"
        className="-ml-2 px-2"
        onClick={() => open(null)}
      >
        <Plus aria-hidden="true" />
        {t("money.addCategory")}
      </Button>
      <RecordDialog
        open={editing !== null}
        onOpenChange={(next) => setEditing(next ? last.current : null)}
        title={t(
          row === undefined ? "money.addCategory" : "money.editCategory",
        )}
      >
        {(settle) => <CategoryForm {...settle} row={row} />}
      </RecordDialog>
    </>
  );
}

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-touch items-center justify-between gap-4 text-sm leading-6 text-text dense:min-h-control">
      {label}
      <AnimatedToggle
        checked={checked}
        disabled={disabled}
        label={label}
        onChange={onChange}
      />
    </div>
  );
}

function CategoryForm({
  row: opened,
  ...settle
}: RecordSettle & { readonly row: Category | undefined }) {
  const { t } = useSettingsWords();
  const message = useHrError();
  const id = useId();
  const save = useMutation(hrRefs.saveExpenseCategory);
  // The version this editor opened; a change made meanwhile is refused.
  const [row] = useState(opened);
  const [initial] = useState(() => ({
    name: row?.name ?? "",
    nameEn: row?.nameEn ?? "",
    most:
      row?.maxPerLineSatang === undefined
        ? ""
        : amountText(row.maxPerLineSatang),
    receipt: row?.receiptRequired ?? true,
    taxed: row?.taxable ?? false,
    on: row?.active ?? true,
  }));
  const [draft, setDraft] = useState(initial);
  const form = useRecordForm({
    ...settle,
    target: `expense-category:${row?._id ?? "new"}`,
    version: row?.version ?? 0,
    dirty: !sameValue(draft, initial),
    discard: () => setDraft(initial),
  });
  const { write, errors, setErrors } = form;
  const change = (next: Partial<typeof initial>) => {
    form.touch();
    setDraft({ ...draft, ...next });
  };
  const submit = () => {
    const most = draft.most.trim() === "" ? undefined : satangOf(draft.most);
    const wrong = {
      ...(draft.name.trim() === "" ? { name: message("NAME_INVALID") } : {}),
      ...(most === null ? { maxPerLineSatang: message("AMOUNT_INVALID") } : {}),
    };
    setErrors(wrong);
    if (most === null || "name" in wrong) {
      document
        .getElementById(`${id}-${"name" in wrong ? "name" : "most"}`)
        ?.focus();
      return;
    }
    form.send((requestId) =>
      save({
        requestId,
        ...(row === undefined ? {} : { categoryId: row._id }),
        expectedVersion: row?.version ?? 0,
        name: draft.name.trim(),
        ...(draft.nameEn.trim() === "" ? {} : { nameEn: draft.nameEn.trim() }),
        ...(most === undefined ? {} : { maxPerLineSatang: most }),
        receiptRequired: draft.receipt,
        taxable: draft.taxed,
        active: draft.on,
      }),
    );
  };
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <FormField
        id={`${id}-name`}
        label={t("money.name")}
        required
        error={errors.name}
      >
        {(field) => (
          <Input
            {...field}
            value={draft.name}
            maxLength={80}
            placeholder={t("money.nameExample")}
            autoComplete="off"
            disabled={write.locked}
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id={`${id}-en`}
        label={t("money.nameEn")}
        error={errors.nameEn}
      >
        {(field) => (
          <Input
            {...field}
            value={draft.nameEn}
            maxLength={80}
            autoComplete="off"
            disabled={write.locked}
            onChange={(event) => change({ nameEn: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id={`${id}-most`}
        label={t("money.mostPerItem")}
        hint={t("money.emptyIsAny")}
        error={errors.maxPerLineSatang}
      >
        {(field) => (
          <Input
            {...field}
            inputMode="decimal"
            value={draft.most}
            maxLength={12}
            autoComplete="off"
            disabled={write.locked}
            onChange={(event) => change({ most: event.target.value })}
          />
        )}
      </FormField>
      <div>
        <Switch
          label={t("money.receipt")}
          checked={draft.receipt}
          disabled={write.locked}
          onChange={(receipt) => change({ receipt })}
        />
        <Switch
          label={t("money.taxed")}
          checked={draft.taxed}
          disabled={write.locked}
          onChange={(taxed) => change({ taxed })}
        />
        {row === undefined ? null : (
          <Switch
            label={t("money.inUse")}
            checked={draft.on}
            disabled={write.locked}
            onChange={(on) => change({ on })}
          />
        )}
      </div>
      <RecordActions form={form} />
    </form>
  );
}

/** A daily wage counts 30 days to the month, so one share fits both kinds. */
const WAGE_DAYS = 30;
const SHARES = [null, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;
const MONTHS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 18, 24] as const;
const WORKED = [0, 30, 60, 90, 120, 180, 240, 365] as const;

function AdvanceForm({ saved }: { readonly saved: Money["advances"] }) {
  const { t } = useSettingsWords();
  const id = useId();
  const save = useMutation(hrRefs.saveAdvanceSettings);
  const share = saved?.maxSalaryBasisPoints;
  const { draft, dirty, write, change, submit, retry } = useVersionedDraft({
    intent: "advance-settings",
    saved: {
      on: saved?.enabled ?? false,
      most:
        saved?.maxAmountSatang === undefined
          ? ""
          : amountText(saved.maxAmountSatang),
      share: share === undefined ? null : share / 100,
      months: saved?.maxInstallments ?? 3,
      worked: saved?.minWorkedDays ?? 90,
    },
    version: saved?.version ?? 0,
    stale: "VERSION_CONFLICT",
  });
  const most = draft.most.trim() === "" ? undefined : satangOf(draft.most);
  const problem = !dirty
    ? t("unchanged")
    : most === null
      ? t("money.amountWrong")
      : draft.on && most === undefined && draft.share === null
        ? t("money.limitMissing")
        : undefined;
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (problem !== undefined || most === null) return;
        submit((requestId, expectedVersion) =>
          save({
            requestId,
            expectedVersion,
            enabled: draft.on,
            ...(most === undefined ? {} : { maxAmountSatang: most }),
            ...(draft.share === null
              ? {}
              : {
                  maxSalaryBasisPoints: Math.round(draft.share * 100),
                  maxDailyWageDays: Math.max(
                    1,
                    Math.round((draft.share * WAGE_DAYS) / 100),
                  ),
                }),
            maxInstallments: draft.months,
            minWorkedDays: draft.worked,
            // Not asked here: the first deduction may wait one month.
            maxMonthsAhead: saved?.maxMonthsAhead ?? 1,
            approvalDocumentRequired: saved?.approvalDocumentRequired ?? false,
          }),
        );
      }}
    >
      <Switch
        label={t("money.advancesOn")}
        checked={draft.on}
        disabled={write.locked}
        onChange={(on) => change({ ...draft, on })}
      />
      {draft.on ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm leading-6">
            <label htmlFor={`${id}-most`} className="text-text">
              {t("money.mostOwed")}
            </label>
            <span className="flex items-center gap-1.5 text-text">
              <span aria-hidden="true">฿</span>
              <Input
                id={`${id}-most`}
                inputMode="decimal"
                autoComplete="off"
                placeholder={t("money.any")}
                value={draft.most}
                maxLength={12}
                aria-invalid={most === null || undefined}
                disabled={write.locked}
                className="w-32 text-right tabular-nums"
                onChange={(event) =>
                  change({ ...draft, most: event.target.value })
                }
              />
            </span>
          </div>
          <RangeControl<number | null>
            label={t("money.share")}
            steps={SHARES}
            value={draft.share}
            format={(value) =>
              value === null ? t("money.any") : t("money.percent", { value })
            }
            disabled={write.locked}
            onChange={(next) => change({ ...draft, share: next })}
          />
          <RangeControl<number>
            label={t("money.payBack")}
            steps={MONTHS}
            value={draft.months}
            format={(count) => t("money.months", { count })}
            disabled={write.locked}
            onChange={(months) => change({ ...draft, months })}
          />
          <RangeControl<number>
            label={t("money.worked")}
            steps={WORKED}
            value={draft.worked}
            format={(count) =>
              count === 0 ? t("money.atOnce") : t("money.days", { count })
            }
            disabled={write.locked}
            onChange={(worked) => change({ ...draft, worked })}
          />
        </div>
      ) : null}
      <SaveBar
        state={write.state}
        onRetry={retry}
        problem={problem}
        locked={write.locked}
      />
    </form>
  );
}
