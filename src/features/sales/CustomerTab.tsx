"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import { Disclosure } from "@/components/ui/Disclosure";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import { FieldProblem } from "./FieldProblem";
import { CustomerAnswer } from "./CustomerAnswer";
import { DeskBar, StepButton } from "./DeskBar";
import { LineState } from "./LineState";
import { LinkCard } from "./LinkCard";
import {
  mostPrice,
  mostQuantity,
  quantityText,
  readQuantity,
  readSatang,
  satangText,
  tooMany,
} from "./numbers";
import type { SaidDraft, Wish } from "./saidDraft";
import { Lead, LOW_FIELD, Named } from "./parts";
import { sameQuantity } from "./priceLine";
import { FilesForCustomer } from "./QuotationFiles";
import { QuotationHistory } from "./QuotationHistory";
import { SendButton } from "./SendButton";
import type { Desk } from "./useQuotationDesk";
import type { Sending } from "./useSending";

/** What the customer has and by which way, their link, and what they say. */
export function CustomerTab({
  desk,
  sending,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
}) {
  const t = useTranslations("Sales.customer");
  const { quotation, may, format } = desk;
  const { offer, versionNo } = quotation;
  const sent = offer?.sentAt;
  const { line, link } = sending;
  // The LINE messages say for themselves how far they are.
  const ways = (offer?.sentWays ?? []).filter(
    (way) => way !== "LINE" || !line?.messages.length,
  );
  const nowhere = offer?.sentWays.length === 0;
  const until = offer?.terms.validUntil;
  const ended = until !== undefined && until < format.today;
  return (
    <>
      <div className="grid max-w-2xl gap-5">
        {sent === undefined ? (
          <p className="text-sm text-muted">{t("notSent")}</p>
        ) : (
          <p className="text-sm">
            {nowhere
              ? t("notThere", { versionNo })
              : ways.length > 0
                ? t("got", {
                    versionNo,
                    ways: ways.map((way) => t(`ways.${way}`)).join(", "),
                    day: format.when(sent),
                  })
                : null}
            {until ? (
              <span
                className={cn("block", ended ? "text-warning" : "text-muted")}
              >
                {t(ended ? "ended" : "holds", { day: format.day(until) })}
              </span>
            ) : null}
          </p>
        )}
        {line && sent !== undefined ? (
          <LineState desk={desk} sending={sending} line={line} />
        ) : null}
        <CustomerAnswer desk={desk} />
        <LinkCard desk={desk} link={link} />
        {may("answer") ? (
          <Answer
            desk={desk}
            // With a change to work on, or nothing there yet, it is no hurry.
            // After the last day a yes is still taken: we may keep our word.
            main={quotation.status === "SENT" && !nowhere && !ended}
          />
        ) : null}
        {desk.rights.has("CONTACT") &&
        !["ACCEPTED", "ORDERED", "LOST", "DROPPED"].includes(
          quotation.status,
        ) ? (
          <FilesForCustomer quotation={quotation} />
        ) : null}
        <QuotationHistory quotationId={quotation.quotationId} />
      </div>
      <DeskBar desk={desk}>
        {may("send") && quotation.status === "SENT" ? (
          <SendButton desk={desk} sending={sending} />
        ) : null}
      </DeskBar>
    </>
  );
}

/** By phone or on the paper: one tap, with who said it when that is known. */
function Answer({
  desk,
  main,
}: {
  readonly desk: Desk;
  readonly main: boolean;
}) {
  const t = useTranslations("Sales.customer");
  const id = useId();
  const { quotation, typing } = desk;
  const { versionNo, lines, offer } = quotation;
  const { name, poNumber, message, wishes, changes } = desk.said;
  const put = (change: Partial<SaidDraft>) => desk.say(() => change);
  const wish = (position: number, next: Wish) =>
    desk.say((now) => ({
      wishes: {
        ...now.wishes,
        [position]: { ...now.wishes[position], ...next },
      },
    }));

  function say(kind: "YES" | "NO" | "CHANGE") {
    const asked = lines.flatMap((line, position) => {
      const { quantity, eachSatang } = wishes[position] ?? {};
      const now = line.quantities[offer?.lines[position]?.chosen ?? 0];
      // The quantity they have already is no wish.
      const other =
        quantity && !(now && sameQuantity(quantity, now))
          ? quantity
          : undefined;
      return other || eachSatang !== undefined
        ? [
            {
              position,
              ...(other ? { quantity: other } : {}),
              ...(eachSatang === undefined ? {} : { eachSatang }),
            },
          ]
        : [];
    });
    const args = {
      versionNo,
      kind,
      ...(name.trim() ? { name } : {}),
      ...(kind === "YES" && poNumber.trim() ? { poNumber } : {}),
      ...(kind !== "YES" && message.trim() ? { message } : {}),
      ...(kind === "CHANGE" && asked.length > 0 ? { wishes: asked } : {}),
    };
    if (kind === "CHANGE" && !args.wishes && !args.message) {
      desk.command.fail("CHANGE_MISSING", "message");
      return;
    }
    void desk.run(
      `answer:${kind}`,
      args,
      quotation.revision,
      (ids) => desk.writes.answer({ ...ids, ...args }),
      (saved) => {
        desk.saidSent();
        desk.follow(saved);
      },
    );
  }

  return (
    <section className="grid gap-2.5">
      <Lead>{t("question")}</Lead>
      <div className="grid grid-cols-2 gap-2.5">
        <Named id={`${id}-name`} label={t("name")}>
          <Input
            id={`${id}-name`}
            autoComplete="off"
            maxLength={LIMITS.short}
            className={LOW_FIELD}
            value={name}
            onChange={(event) => put({ name: event.target.value })}
          />
        </Named>
        <Named id={`${id}-po`} label={t("poNumber")}>
          <Input
            id={`${id}-po`}
            autoComplete="off"
            maxLength={LIMITS.short}
            className={LOW_FIELD}
            value={poNumber}
            onChange={(event) => put({ poNumber: event.target.value })}
          />
        </Named>
      </div>
      <div className="flex flex-wrap gap-2">
        <StepButton
          desk={desk}
          name="answer:YES"
          main={main && !changes}
          onClick={() => say("YES")}
        >
          {t("saidYes")}
        </StepButton>
        <StepButton desk={desk} name="answer:NO" onClick={() => say("NO")}>
          {t("saidNo")}
        </StepButton>
      </div>
      <Disclosure
        label={t("change")}
        open={changes}
        onToggle={(open) => {
          typing.forget();
          put({ changes: open });
        }}
      >
        <div data-fields="" className="grid gap-3">
          {lines.map((line, position) => {
            const { quantity, eachSatang } = wishes[position] ?? {};
            const priced = offer?.lines[position];
            const chosen = priced?.chosen ?? 0;
            const now = line.quantities[chosen];
            const price = priced?.eachSatang[chosen];
            return (
              <div key={line.lineId} className="grid gap-1">
                <p className="truncate text-sm font-medium">
                  {line.text.split("\n")[0]}
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <Named id={`${id}-q-${position}`} label={t("wantQuantity")}>
                    <Input
                      className={LOW_FIELD}
                      placeholder={now ? quantityText(now) : ""}
                      {...typing.field(
                        `${id}-q-${position}`,
                        quantity ? quantityText(quantity) : "",
                        (text) => {
                          if (text.trim() === "") {
                            wish(position, { quantity: undefined });
                            return null;
                          }
                          const read = readQuantity(text);
                          if (read === null)
                            return tooMany(text)
                              ? { code: "TOO_MUCH", most: mostQuantity }
                              : "NOT_A_NUMBER";
                          wish(position, { quantity: read });
                          return null;
                        },
                      )}
                    />
                  </Named>
                  <Named id={`${id}-p-${position}`} label={t("wantPrice")}>
                    <Input
                      className={LOW_FIELD}
                      placeholder={price == null ? "" : satangText(price)}
                      {...typing.field(
                        `${id}-p-${position}`,
                        eachSatang === undefined ? "" : satangText(eachSatang),
                        (text) => {
                          if (text.trim() === "") {
                            wish(position, { eachSatang: undefined });
                            return null;
                          }
                          const read = readSatang(text);
                          if (read === null) return "NOT_A_NUMBER";
                          if (read === 0) return "ABOVE_ZERO";
                          if (read > LIMITS.eachSatang)
                            return { code: "TOO_MUCH", most: mostPrice };
                          wish(position, { eachSatang: read });
                          return null;
                        },
                      )}
                    />
                  </Named>
                </div>
                <FieldProblem desk={desk} idBase={`${id}-q-${position}`} />
                <FieldProblem desk={desk} idBase={`${id}-p-${position}`} />
              </div>
            );
          })}
          <Named id={`${id}-message`} label={t("message")}>
            <Textarea
              id={`${id}-message`}
              rows={2}
              maxLength={LIMITS.text}
              className={LOW_FIELD}
              value={message}
              onChange={(event) => put({ message: event.target.value })}
            />
          </Named>
          <div>
            <StepButton
              desk={desk}
              name="answer:CHANGE"
              main
              onClick={() => say("CHANGE")}
            >
              {t("passOn")}
            </StepButton>
          </div>
        </div>
      </Disclosure>
    </section>
  );
}
