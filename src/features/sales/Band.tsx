"use client";

import { useLocale, useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";
import { quantityText, satangText } from "./numbers";
import { StepButton } from "./DeskBar";
import { hasOrderStep, MakeOrder } from "./orders/MakeOrder";
import { useOrderRights } from "./orders/orderAccess";
import { useLastWords } from "./QuotationHistory";
import { firstName } from "./salesAccess";
import type { QuotationDetail } from "./salesApi";
import type { Desk } from "./useQuotationDesk";

type Tone = "accent" | "warning" | "success" | "muted";
interface Words {
  readonly tone: Tone;
  readonly title: string;
  readonly body?: string | undefined;
}

/** Between two sentences. Thai has no full stop. */
const useSentenceGap = () => (useLocale() === "th" ? " " : ". ");

/** "3.95 each for 12,000. We also need it sooner." */
export function useWishText() {
  const t = useTranslations("Sales.band");
  const gap = useSentenceGap();
  return ({ lines, answer }: QuotationDetail) =>
    [
      ...(answer?.wishes ?? []).map(({ position, quantity, eachSatang }) => {
        const name = lines[position]?.text.split("\n")[0] ?? "";
        const words =
          quantity && eachSatang !== undefined
            ? t("wishBoth", {
                price: satangText(eachSatang),
                quantity: quantityText(quantity),
              })
            : quantity
              ? t("wishQuantity", { quantity: quantityText(quantity) })
              : t("wishPrice", { price: satangText(eachSatang ?? 0) });
        return lines.length > 1 && name ? `${name}: ${words}` : words;
      }),
      ...(answer?.message ? [answer.message] : []),
    ].join(gap);
}

/** Where the quotation is, and what somebody said to me about it. */
export function Band({
  desk,
  onTry,
}: {
  readonly desk: Desk;
  readonly onTry: () => void;
}) {
  const t = useTranslations("Sales.band");
  const { quotation, may, who, rights } = desk;
  const { status, question, answer, waitsFor, offer } = quotation;
  // Not low when the yes is only for a line that was replaced.
  const low = quotation.profit?.under !== false;
  const wishText = useWishText();
  const gap = useSentenceGap();
  const orderRights = useOrderRights();
  const mine = (rights as ReadonlySet<string>).has(waitsFor);
  const answered = useLastWords(
    quotation.quotationId,
    "COST_ASKED",
    status === "COSTING" && mine && !question,
  );
  const onlyCost = rights.size === 1 && rights.has("COST");
  const said = answer?.name ? firstName(answer.name) : t("theCustomer");
  // The Customer tab has the whole answer, so it is not said twice there.
  const inFull = desk.tab === "customer";
  const wish = inFull ? "" : wishText(quotation);

  function words(): Words | null {
    switch (status) {
      case "REQUEST":
        return mine
          ? null
          : {
              tone: "accent",
              title: t("forRequest", { name: who("CONTACT").name }),
            };
      case "QUESTION":
        return mine && question
          ? {
              tone: "warning",
              title: t("asks", { name: firstName(question.by) }),
              body: question.text,
            }
          : {
              tone: "accent",
              title: t("forAnswer", { name: who("CONTACT").name }),
              body: question?.text,
            };
      case "COSTING":
        if (mine)
          return question
            ? {
                tone: "warning",
                title: t("asks", { name: firstName(question.by) }),
                body: question.text,
              }
            : answered && {
                tone: "accent",
                title: t("answered", { name: firstName(answered.by) }),
                body: answered.text,
              };
        return {
          tone: "accent",
          title: t("forCost", { name: who("COST").name }),
          body: question?.text,
        };
      case "PRICING":
        if (onlyCost) return { tone: "success", title: t("costSent") };
        if (mine && quotation.lowPrice?.answer?.yes === false)
          return {
            tone: "warning",
            title: t("lowRefused", {
              name: firstName(quotation.lowPrice.answer.by),
            }),
            body: quotation.lowPrice.answer.words,
          };
        if (mine)
          return answer?.kind === "CHANGE"
            ? {
                tone: "accent",
                title: t(wish ? "wants" : "wantsChange", { name: said }),
                body: wish,
              }
            : null;
        return {
          tone: "accent",
          title: t("forPrice", { name: who("PRICE").name }),
        };
      case "TO_APPROVE":
        return {
          tone: "warning",
          title: may("answerLowPrice")
            ? t(low ? "lowForYou" : "priceForYou", {
                name: firstName(quotation.lowPrice?.by ?? ""),
              })
            : t(low ? "lowWaits" : "priceWaits", {
                name: rights.has("APPROVE")
                  ? t("otherApprover")
                  : who("APPROVE").any,
              }),
          body: quotation.lowPrice?.reason,
        };
      case "READY":
        if (onlyCost) return { tone: "success", title: t("costSent") };
        return mine
          ? {
              tone: "success",
              title:
                quotation.people.price && !rights.has("PRICE")
                  ? t("priceSet", { name: firstName(quotation.people.price) })
                  : t("paperReady"),
              body: t("checkAndSend"),
            }
          : {
              tone: "accent",
              title: t("forSend", { name: who("CONTACT").name }),
            };
      case "SENT":
        return onlyCost ? { tone: "success", title: t("costSent") } : null;
      case "CHANGE_ASKED":
        if (onlyCost) return { tone: "success", title: t("costSent") };
        return {
          tone: "warning",
          title: t(wish ? "wants" : "wantsChange", { name: said }),
          body: [
            wish,
            ...(mine ? [] : [t("isWith", { name: who("PRICE").name })]),
          ]
            .filter(Boolean)
            .join(gap),
        };
      case "ACCEPTED":
      case "ORDERED":
        if (onlyCost) return { tone: "success", title: t("costSent") };
        return {
          tone: "success",
          title:
            status === "ORDERED" ? t("ordered") : t("saidYes", { name: said }),
          body: [
            ...(offer
              ? [t("baht", { baht: satangText(offer.money.totalSatang) })]
              : []),
            ...(answer?.poNumber ? [t("po", { number: answer.poNumber })] : []),
          ].join(", "),
        };
      case "LOST":
        return {
          tone: "muted",
          title: t("saidNo", { name: said }),
          body:
            (inFull ? undefined : answer?.message) ??
            (may("newVersion") ? t("newPrice") : undefined),
        };
      case "DROPPED":
        return { tone: "muted", title: t("dropped") };
    }
  }

  const shown = words();
  if (!shown) return null;
  const step = (
    name: "takeCostBack" | "takePriceBack" | "bringBack" | "newVersion",
    label: string,
    then?: () => void,
  ) => (
    <StepButton
      desk={desk}
      name={name}
      onClick={() =>
        void desk.run(
          name,
          "band",
          quotation.revision,
          (ids) => desk.writes[name](ids),
          (saved) => {
            desk.follow(saved);
            then?.();
          },
        )
      }
    >
      {label}
    </StepButton>
  );
  const action =
    status === "CHANGE_ASKED" && may("newVersion") ? (
      step(
        "newVersion",
        answer?.wishes
          ? t("tryIt", { versionNo: quotation.versionNo + 1 })
          : t("changePrice"),
        onTry,
      )
    ) : status === "LOST" && may("newVersion") ? (
      step("newVersion", t("changePrice"))
    ) : (status === "READY" || status === "TO_APPROVE") &&
      may("takePriceBack") ? (
      step("takePriceBack", t("changePrice"))
    ) : status === "PRICING" && onlyCost && may("takeCostBack") ? (
      step("takeCostBack", t("changeCost"))
    ) : status === "DROPPED" && may("bringBack") ? (
      step("bringBack", t("bringBack"))
    ) : hasOrderStep(quotation, orderRights) ? (
      <MakeOrder quotation={quotation} />
    ) : null;
  return (
    <Notice
      tone={shown.tone}
      title={shown.title}
      {...(shown.body ? { body: shown.body } : {})}
      action={action}
      // On a phone the button goes under the words, not beside a narrow column.
      className="max-sm:[&>div>div:first-child]:basis-full"
      testId="sales-band"
    />
  );
}
