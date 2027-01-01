"use client";

import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import { mostPrice, readSatang, satangText } from "./numbers";
import { LOW_FIELD } from "./parts";
import type { Problem } from "./priceLine";
import { CAME_BY, type CameBy, type RequestDraft } from "./requestDraft";
import type { Typing } from "./useTyping";

/** Everything of a request somebody writes down, on one page. */
export function RequestForm({
  draft,
  set,
  typing,
  failedField,
  autoFocus = false,
  children,
}: {
  readonly draft: RequestDraft;
  readonly set: (change: Partial<RequestDraft>) => void;
  readonly typing: Typing<Problem>;
  /** The field the server refused, such as `request.what`. */
  readonly failedField?: string | undefined;
  readonly autoFocus?: boolean;
  /** The files, and what else belongs under the fields. */
  readonly children?: ReactNode;
}) {
  const t = useTranslations("Sales.request");
  const problems = useTranslations("Sales.problems");
  const id = useId();
  const hoped = `${id}-hoped`;
  const refused = (field: string) =>
    failedField === `request.${field}` ? t("checkThis") : undefined;
  return (
    <div data-fields="" className="grid gap-3">
      <FormField
        id={`${id}-what`}
        label={t("what")}
        error={failedField === "request.what" ? t("whatNeeded") : undefined}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={2}
            autoFocus={autoFocus}
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            value={draft.what}
            onChange={(event) => set({ what: event.target.value })}
          />
        )}
      </FormField>
      <div className="grid grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] gap-2.5">
        <FormField
          id={`${id}-quantities`}
          label={t("quantities")}
          error={refused("quantities")}
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="off"
              maxLength={LIMITS.short}
              className={LOW_FIELD}
              value={draft.quantities}
              onChange={(event) => set({ quantities: event.target.value })}
            />
          )}
        </FormField>
        <FormField
          id={hoped}
          label={t("hoped")}
          error={
            typing.problem?.id === hoped
              ? problems(typing.problem.code, { most: typing.problem.most })
              : refused("hopedSatang")
          }
        >
          {(field) => (
            <Input
              {...field}
              className={cn(LOW_FIELD, "tabular-nums")}
              {...typing.field(
                hoped,
                draft.hopedSatang === null ? "" : satangText(draft.hopedSatang),
                (text) => {
                  if (text.trim() === "") {
                    set({ hopedSatang: null });
                    return null;
                  }
                  const satang = readSatang(text);
                  if (satang === null) return "NOT_A_NUMBER";
                  if (satang === 0) return "ABOVE_ZERO";
                  if (satang > LIMITS.eachSatang)
                    return { code: "TOO_MUCH", most: mostPrice };
                  set({ hopedSatang: satang });
                  return null;
                },
                () => {
                  const { hopedSatang } = draft;
                  return () => set({ hopedSatang });
                },
              )}
            />
          )}
        </FormField>
      </div>
      <FormField
        id={`${id}-conditions`}
        label={t("conditions")}
        error={refused("conditions")}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={1}
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            value={draft.conditions}
            onChange={(event) => set({ conditions: event.target.value })}
          />
        )}
      </FormField>
      <div className="grid grid-cols-2 gap-2.5">
        <FormField
          id={`${id}-needed`}
          label={t("neededOn")}
          error={refused("neededOn")}
        >
          {(field) => (
            <Input
              {...field}
              type="date"
              className={LOW_FIELD}
              value={draft.neededOn}
              onChange={(event) => set({ neededOn: event.target.value })}
            />
          )}
        </FormField>
        <FormSelect
          label={t("cameBy")}
          placeholder={t("cameByNone")}
          emptyLabel={t("cameByNone")}
          className="min-h-9 py-1.5"
          value={draft.cameBy}
          onValueChange={(cameBy) => set({ cameBy: cameBy as CameBy })}
          options={CAME_BY.map((value) => ({
            value,
            label: t(`ways.${value}`),
          }))}
        />
      </div>
      {children}
    </div>
  );
}
