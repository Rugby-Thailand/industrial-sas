"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState, type FormEvent } from "react";

import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { parseDecimal } from "../../../convex/model/procurement/money";
import type { Typed } from "./kept";
import { chosenOf, paysEachSatang, quantityText, satangText } from "./paper";
import { LOW_FIELD, Step, Wide } from "./parts";
import type { Answer, OpenedPage, Refused } from "./server";

type Said = Omit<Answer, "versionNo" | "sentAt">;
type Problems = Readonly<Record<string, string>>;
export interface FormProps {
  readonly page: OpenedPage;
  readonly typed: Typed;
  readonly onType: (change: Partial<Typed>) => void;
  readonly sending: boolean;
  /** What the server said no to. */
  readonly refused: Refused | undefined;
  readonly onSend: (said: Said) => void;
  readonly onBack: () => void;
}

/** What went wrong with the whole answer, right above the button. */
function Failure({ refused }: Pick<FormProps, "refused">) {
  const t = useTranslations("QuotationPage");
  if (!refused || refused.code === "FIELD_INVALID") return null;
  return (
    <ErrorNotice
      message={
        refused.code === "TOO_OFTEN"
          ? t("tooOften")
          : `${t("failed")} ${t("kept")}`
      }
    />
  );
}

const refusedField = (refused: Refused | undefined, field: string) =>
  refused?.code === "FIELD_INVALID" && refused.field === field;

/** The first field that is wrong gets the cursor, once it says so. */
const focusSoon = (id: string) =>
  requestAnimationFrame(() => document.getElementById(id)?.focus());

export function AcceptForm({
  page: { paper },
  typed,
  onType,
  sending,
  refused,
  onSend,
  onBack,
}: FormProps) {
  const t = useTranslations("QuotationPage");
  const id = useId();
  const [missing, setMissing] = useState(false);
  const total = satangText(paper.money.totalSatang);
  function send(event: FormEvent) {
    event.preventDefault();
    const name = typed.name.trim();
    setMissing(name === "");
    if (name === "") {
      focusSoon(`${id}-name`);
      return;
    }
    const poNumber = typed.poNumber.trim();
    onSend({ kind: "YES", name, ...(poNumber ? { poNumber } : {}) });
  }
  return (
    <Step title={t("accept.title")} onBack={onBack}>
      <form noValidate onSubmit={send} className="grid gap-4">
        <p className="text-sm">
          {t("accept.what", {
            number: paper.number,
            versionNo: paper.versionNo,
            total,
          })}
        </p>
        <FormField
          id={`${id}-name`}
          label={t("accept.name")}
          error={
            missing && !typed.name.trim()
              ? t("fields.name")
              : refusedField(refused, "name")
                ? t("fields.tooLong")
                : undefined
          }
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="name"
              className={LOW_FIELD}
              aria-required="true"
              value={typed.name}
              onChange={(event) => onType({ name: event.target.value })}
            />
          )}
        </FormField>
        <FormField
          id={`${id}-po`}
          label={t("accept.poNumber")}
          error={
            refusedField(refused, "poNumber") ? t("fields.tooLong") : undefined
          }
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="off"
              className={LOW_FIELD}
              value={typed.poNumber}
              onChange={(event) => onType({ poNumber: event.target.value })}
            />
          )}
        </FormField>
        <Failure refused={refused} />
        <Wide type="submit" pending={sending} pendingLabel={t("sending")}>
          {t("accept.send", { total })}
        </Wide>
      </form>
    </Step>
  );
}

/** Words that go with a no or a change. */
function Message({
  id,
  label,
  error,
  typed,
  onType,
}: Pick<FormProps, "typed" | "onType"> & {
  readonly id: string;
  readonly label: string;
  readonly error: string | undefined;
}) {
  return (
    <FormField id={id} label={label} error={error}>
      {(field) => (
        <Textarea
          {...field}
          rows={2}
          className={LOW_FIELD}
          value={typed.message}
          onChange={(event) => onType({ message: event.target.value })}
        />
      )}
    </FormField>
  );
}

export function NoForm(props: FormProps) {
  const t = useTranslations("QuotationPage");
  const id = useId();
  const { typed, refused, sending, onSend, onBack } = props;
  function send(event: FormEvent) {
    event.preventDefault();
    const message = typed.message.trim();
    onSend({ kind: "NO", ...(message ? { message } : {}) });
  }
  return (
    <Step title={t("no.title")} onBack={onBack}>
      <form noValidate onSubmit={send} className="grid gap-4">
        <Message
          id={`${id}-message`}
          label={t("no.message")}
          error={
            refusedField(refused, "message") ? t("fields.tooLong") : undefined
          }
          typed={typed}
          onType={props.onType}
        />
        <Failure refused={refused} />
        <Wide type="submit" pending={sending} pendingLabel={t("sending")}>
          {t("no.send")}
        </Wide>
      </form>
    </Step>
  );
}

const QUANTITY_DECIMALS = 3;
const readNumber = (text: string, decimals: number) => {
  const read = parseDecimal(text, decimals);
  return read && read.units > 0 ? read : null;
};
type Quantity = { readonly units: number; readonly scale: number };
const sameQuantity = (a: Quantity, b: Quantity) =>
  a.units * 10 ** b.scale === b.units * 10 ** a.scale;

type Asked = {
  readonly position: number;
  readonly quantity: boolean;
  readonly each: boolean;
};

/**
 * The numbers of the paper stand in the fields. Only those that were changed
 * are sent.
 */
export function AskForm({
  page,
  typed,
  onType,
  sending,
  refused,
  onSend,
  onBack,
}: FormProps) {
  const t = useTranslations("QuotationPage");
  const id = useId();
  const [problems, setProblems] = useState<Problems>({});
  /** The lines that were sent last: the server counts in these. */
  const [asked, setAsked] = useState<readonly Asked[]>([]);
  const refusedWish = asked.find((_, index) =>
    refusedField(refused, `wishes.${index}`),
  );
  useEffect(() => {
    if (refused?.code !== "FIELD_INVALID" || !refused.field) return;
    if (refused.field === "message") {
      document.getElementById(`${id}-message`)?.focus();
      return;
    }
    if (!refusedWish) return;
    const name = refusedWish.quantity ? "quantity" : "each";
    document.getElementById(`${id}-${name}-${refusedWish.position}`)?.focus();
  }, [id, refused, refusedWish]);
  const {
    paper: { lines },
    state: { ended },
  } = page;
  const fields = lines.map((line, position) => ({
    position,
    item: line.text.split("\n")[0]!,
    now: chosenOf(line),
    pays: paysEachSatang(line),
    quantity: typed.wishes[position]?.quantity ?? quantityText(chosenOf(line)),
    each: typed.wishes[position]?.each ?? satangText(paysEachSatang(line)),
  }));
  const wish = (
    position: number,
    change: { quantity?: string; each?: string },
  ) => {
    setProblems({});
    onType({
      wishes: {
        ...typed.wishes,
        [position]: { ...typed.wishes[position], ...change },
      },
    });
  };
  function send(event: FormEvent) {
    event.preventDefault();
    const wrong: Record<string, string> = {};
    const wishes = fields.flatMap(({ position, now, pays, quantity, each }) => {
      const many = readNumber(quantity, QUANTITY_DECIMALS);
      if (!many) wrong[`quantity-${position}`] = t("fields.quantity");
      const price = parseDecimal(each, 2);
      const eachSatang = price ? price.units * 10 ** (2 - price.scale) : null;
      const otherPrice = eachSatang !== null && eachSatang !== pays;
      if (eachSatang === null || (otherPrice && eachSatang <= 0))
        wrong[`each-${position}`] = t("fields.each");
      if (!many || eachSatang === null || (otherPrice && eachSatang <= 0))
        return [];
      const other = !sameQuantity(many, now);
      return other || otherPrice
        ? [
            {
              position,
              ...(other ? { quantity: many } : {}),
              ...(otherPrice ? { eachSatang } : {}),
            },
          ]
        : [];
    });
    const message = typed.message.trim();
    if (!Object.keys(wrong).length && !wishes.length && !message && !ended)
      wrong["message"] = t("fields.nothing");
    setProblems(wrong);
    const [first] = Object.keys(wrong);
    if (first) {
      focusSoon(`${id}-${first}`);
      return;
    }
    setAsked(
      wishes.map(({ position, quantity, eachSatang }) => ({
        position,
        quantity: quantity !== undefined,
        each: eachSatang !== undefined,
      })),
    );
    onSend({
      kind: "CHANGE",
      ...(message ? { message } : {}),
      ...(wishes.length ? { wishes } : {}),
    });
  }
  return (
    <Step title={t(ended ? "ask.titleNew" : "ask.title")} onBack={onBack}>
      <form noValidate onSubmit={send} className="grid gap-4">
        {fields.map(({ position, item, quantity, each }) => {
          const lineRefused =
            refusedWish?.position === position ? refusedWish : undefined;
          const bothRefused = Boolean(
            lineRefused?.quantity && lineRefused.each,
          );
          const lineErrorId = `${id}-wishes-${position}-error`;
          return (
            <fieldset key={position} className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium wrap-anywhere">
                {item}
              </legend>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    ["quantity", quantity, "ask.quantity"],
                    ["each", each, "ask.each"],
                  ] as const
                ).map(([name, value, label]) => {
                  const singleRefused = Boolean(
                    lineRefused && !bothRefused && lineRefused[name],
                  );
                  return (
                    <FormField
                      key={name}
                      id={`${id}-${name}-${position}`}
                      label={t(label)}
                      error={
                        problems[`${name}-${position}`] ??
                        (singleRefused ? t("fields.numbers") : undefined)
                      }
                    >
                      {(field) => (
                        <Input
                          {...field}
                          aria-invalid={
                            field["aria-invalid"] ??
                            (bothRefused ? true : undefined)
                          }
                          aria-describedby={
                            [
                              field["aria-describedby"],
                              bothRefused ? lineErrorId : undefined,
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                          inputMode="decimal"
                          autoComplete="off"
                          className={LOW_FIELD}
                          value={value}
                          onChange={(event) =>
                            wish(position, { [name]: event.target.value })
                          }
                        />
                      )}
                    </FormField>
                  );
                })}
              </div>
              {bothRefused ? (
                <p
                  id={lineErrorId}
                  role="alert"
                  className="text-xs leading-relaxed text-danger"
                >
                  {t("fields.numbers")}
                </p>
              ) : null}
            </fieldset>
          );
        })}
        <Message
          id={`${id}-message`}
          label={t("ask.message")}
          error={
            problems["message"] && !typed.message.trim()
              ? problems["message"]
              : refusedField(refused, "message")
                ? t("fields.tooLong")
                : undefined
          }
          typed={typed}
          onType={onType}
        />
        <Failure refused={refused} />
        <Wide type="submit" pending={sending} pendingLabel={t("sending")}>
          {t("ask.send")}
        </Wide>
      </form>
    </Step>
  );
}
