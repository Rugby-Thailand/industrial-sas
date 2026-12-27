"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { LoadPage, LoadPallet } from "@/lib/convex/stockApi";
import { CustomerSign } from "./CustomerSign";
import { KeptQuestion } from "./kept/KeptQuestion";
import { comingOf, countsOf } from "./LoadRows";
import { PackQuestion } from "./PackQuestion";
import { useDayWords } from "./useDayWords";
import type { Loading, Stage } from "./useLoading";

type Question = Exclude<Stage, { readonly ask: "stop" | "part" | "plan" }>;

/** One question at the foot of the page. Back is always "leave it as it is". */
export function LoadQuestion({
  stage,
  rows,
  pallets,
  scans,
  loading: { ready, ask, answer, kept },
}: {
  readonly stage: Question;
  readonly rows: LoadPage["rows"];
  readonly pallets: ReadonlyMap<string, LoadPallet>;
  /** Every sticker has to be read, so nothing goes on by a word. */
  readonly scans: boolean;
  readonly loading: Loading;
}) {
  const t = useTranslations("PalletsFloor.load");
  const tPlan = useTranslations("PalletsFloor.plan");
  const format = useFormatter();
  const { full } = useDayWords();
  const shared = { busy: !ready, onBack: () => answer() };
  if (stage.ask === "kept") {
    const scan = kept.byId(stage.id);
    return scan ? (
      <KeptQuestion
        {...shared}
        scan={scan}
        onAgain={() => {
          kept.outbox.again(scan);
          answer();
        }}
        onDrop={() => answer({ do: "drop", id: scan.id })}
      />
    ) : null;
  }
  if (stage.ask === "pallet") {
    const pallet = pallets.get(stage.palletId);
    if (!pallet) return null;
    const { id, code, no, onPallet, product, place, shares } = pallet;
    return (
      <PackQuestion
        {...shared}
        title={code}
        text={[
          ...(no === null ? [] : [t("no", { no })]),
          ...(shares.length
            ? [shares.map(({ number }) => number).join(" + ")]
            : []),
          `${format.number(onPallet)} ${product.unit}`,
          product.name,
          ...(place ? [place] : []),
        ].join(" · ")}
        answers={[
          {
            label: t("takeOff"),
            onChoose: () => answer({ do: "off", palletIds: [id] }),
          },
          {
            label: t("part"),
            onChoose: () => ask({ ask: "part", palletId: id }),
          },
        ]}
      />
    );
  }
  if (stage.ask === "anyway") {
    const { why, values, put } = stage;
    const signs = [values.customerId, values.otherId].flatMap(
      (id) => rows.find(({ customer }) => customer?.id === id)?.customer ?? [],
    );
    return (
      <PackQuestion
        {...shared}
        title={
          why === "ON_A_PLAN"
            ? tPlan("onOther", { no: Number(values.no) })
            : t(why === "SAME_COLOUR" ? "same.title" : "day.title")
        }
        text={
          why === "ON_A_PLAN"
            ? tPlan("onOtherAsk", {
                pallet: values.pallet ?? "",
                job: values.job ?? "",
                no: Number(values.no),
                day: full(String(values.day)),
              })
            : why === "SAME_COLOUR"
              ? t("same.ask", {
                  pallet: values.pallet ?? "",
                  customer: values.customer ?? "",
                  other: values.other ?? "",
                })
              : t("day.ask", {
                  pallet: values.pallet ?? "",
                  customer: values.customer ?? "",
                  day: full(String(values.day)),
                })
        }
        picture={
          signs.length > 1 ? (
            <p className="flex items-center gap-3 py-1" aria-hidden="true">
              <CustomerSign customer={signs[0]!} size={44} />
              <span className="text-2xl font-semibold text-muted">≠</span>
              <CustomerSign customer={signs[1]!} size={44} />
            </p>
          ) : null
        }
        answers={[
          {
            label: t("along"),
            onChoose: () =>
              answer({ ...put, anyway: [...(put.anyway ?? []), why] }),
          },
          {
            label: t("leaveHere"),
            onChoose: () =>
              answer(
                ...(put.kept ? [{ do: "drop", id: put.kept } as const] : []),
              ),
          },
        ]}
      />
    );
  }
  const [key, ...rest] = stage.rows;
  const row = rows.find((one) => one.key === key);
  const go = (also: readonly string[]) =>
    rest.length
      ? ask({ ask: "half", rows: rest, also })
      : answer(
          ...(also.length ? [{ do: "put", palletIds: also } as const] : []),
          { do: "leave" },
        );
  if (!row) return null;
  const { on, all: can, free } = countsOf(row);
  // Of a planned truck it is also asked about what is not here yet.
  const coming = comingOf(row);
  const all = can + coming;
  const wait = coming ? tPlan("wait", { count: coming }) : "";
  if (!free.length)
    return (
      <PackQuestion
        key={key}
        {...shared}
        title={t("half.title", {
          ...{ customer: row.customer?.name ?? t("noCustomer"), on, all },
        })}
        text={tPlan("comes", { count: coming })}
        answers={[
          {
            label: tPlan("without"),
            onChoose: () => go(stage.also),
          },
        ]}
      />
    );
  return (
    <PackQuestion
      // The next customer is a new question, and it is read out again.
      key={key}
      {...shared}
      title={t("half.title", {
        customer: row.customer?.name ?? t("noCustomer"),
        on,
        all,
      })}
      text={[t(scans ? "half.scan" : "half.ask", { count: free.length }), wait]
        .filter(Boolean)
        .join(" · ")}
      answers={[
        ...(scans
          ? []
          : [
              {
                label: t("half.all", { count: on + free.length }),
                onChoose: () => go([...stage.also, ...free]),
              },
            ]),
        {
          label: t("half.stay", { count: free.length }),
          onChoose: () => go(stage.also),
        },
      ]}
    />
  );
}
