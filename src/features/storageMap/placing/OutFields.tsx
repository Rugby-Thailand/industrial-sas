"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  OUT_REASONS,
  TEAMS,
  type OutReason,
} from "../../../../convex/model/stock/reasons";
import { ReasonChoices } from "../parts/ReasonChoices";

const REASONS = Object.keys(OUT_REASONS) as OutReason[];

export interface OutInput {
  readonly reason: OutReason | null;
  /** Who used it, a team's code or typed; null until somebody says. */
  readonly team: string | null;
  readonly supplier: string;
  readonly note: string;
}
export const noOutInput = (
  reason: OutReason | null = null,
  supplier = "",
): OutInput => ({ reason, team: null, supplier, note: "" });

/** For a command: only what belongs to the reason. */
export function outContent({ reason, team, supplier, note }: OutInput) {
  const party =
    reason === "USED_INSIDE"
      ? team?.trim()
      : reason === "SENT_BACK"
        ? supplier.trim()
        : "";
  return {
    reason: reason ?? "",
    ...(party ? { party } : {}),
    ...(note.trim() ? { note: note.trim() } : {}),
  };
}
/** Why goods leave the stock without a shipment, and who gets them. */
export function OutFields({
  value,
  onChange,
  tried,
  errorOf,
}: {
  readonly value: OutInput;
  readonly onChange: (value: OutInput) => void;
  readonly tried: boolean;
  /** What the server refused, by the name of the field. */
  readonly errorOf: (field: string) => string | undefined;
}) {
  const t = useTranslations("StockPlacing.out");
  const id = useId();
  return (
    <>
      <ReasonChoices
        label={t("reason")}
        reasons={REASONS}
        value={value.reason}
        onValueChange={(reason) =>
          onChange({ ...value, reason: reason as OutReason })
        }
        error={
          tried && value.reason === null ? t("chooseReason") : errorOf("reason")
        }
      />
      {value.reason === "USED_INSIDE" ? (
        <ReasonChoices
          label={t("usedBy")}
          reasons={TEAMS}
          typed
          value={value.team}
          onValueChange={(team) => onChange({ ...value, team })}
          error={errorOf("party")}
        />
      ) : null}
      {value.reason === "SENT_BACK" ? (
        <FormField
          id={`${id}-supplier`}
          label={t("supplier")}
          error={errorOf("party")}
        >
          {(control) => (
            <Input
              {...control}
              value={value.supplier}
              maxLength={80}
              autoComplete="off"
              className="min-h-10"
              onChange={(event) =>
                onChange({ ...value, supplier: event.target.value })
              }
            />
          )}
        </FormField>
      ) : null}
      <FormField id={`${id}-note`} label={t("note")} error={errorOf("note")}>
        {(control) => (
          <Textarea
            {...control}
            value={value.note}
            maxLength={500}
            onChange={(event) =>
              onChange({ ...value, note: event.target.value })
            }
          />
        )}
      </FormField>
    </>
  );
}
