"use client";

import { useTranslations } from "next-intl";
import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { allowsMotion } from "@/components/ui/changeMotion";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Segmented } from "@/components/ui/Segmented";
import { PalletMini } from "@/features/pallets";
import { expectedIn } from "../../../../convex/model/stock/counting";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { useDesk, usePoint } from "../desk/DeskContext";
import { ScanField, type ScanAnswer } from "@/features/storageKit";
import { usePalletWords } from "../parts/usePalletWords";
import {
  compare,
  markHere,
  markMissing,
  unmark,
  type Marks,
  type Seen,
} from "./marks";

/** Where the system has a pallet that was found here; null: just here. */
export function useWhere(state: PlaceState) {
  const t = useTranslations("StockCounting.where");
  const { board } = useDesk();
  const { stock, unplaced } = board;
  return useCallback(
    ({ id, building }: Seen) => {
      if (building !== undefined) return t("building", { building });
      const placed = stock.pallets.get(id);
      if (placed?.seat.state === "stored")
        return placed.at.place.id === state.place.id
          ? null
          : t("spot", { spot: placed.at.place.code });
      return unplaced.missing.some((pallet) => pallet.id === id)
        ? t("missing")
        : t("nowhere");
    },
    [t, stock, unplaced, state],
  );
}

/** Which pallets stand here. While it is secret, only what was scanned. */
export function MarkPallets({
  state,
  marks,
  onChange,
  secret,
  scan,
  late,
}: {
  readonly state: PlaceState;
  readonly marks: Marks;
  readonly onChange: (marks: Marks) => void;
  readonly secret: boolean;
  readonly scan: (text: string) => ScanAnswer | void;
  /** What came of a pallet that had to be looked up. */
  readonly late: ScanAnswer | null;
}) {
  const t = useTranslations("StockCounting.count");
  const { factsOf } = usePalletWords();
  const { board } = useDesk();
  const point = usePoint();
  const where = useWhere(state);
  const now = compare(state, marks);
  const knownFacts = (id: string) => {
    const pallet = board.stock.pallets.get(id)?.pallet;
    return pallet ? factsOf(pallet, { product: true }) : null;
  };
  const seenRow = (pallet: Seen) => (
    <ListRow
      key={pallet.id}
      title={pallet.code}
      facts={where(pallet) ?? knownFacts(pallet.id)}
      actions={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t("removeOne", { pallet: pallet.code })}
          onClick={() => onChange(unmark(marks, pallet.id))}
        >
          {t("remove")}
        </Button>
      }
    />
  );
  return (
    <>
      <div className="space-y-1">
        <ScanField
          label={t(secret ? "scanSeen" : "scanFound")}
          placeholder="P-000000"
          hint={t("scanHint")}
          onCode={scan}
          keepOpen
        />
        {late ? (
          <p
            role={late.refused ? "alert" : "status"}
            className={
              late.refused ? "text-xs text-danger" : "text-xs text-success"
            }
          >
            {late.text}
          </p>
        ) : null}
      </div>
      {secret ? (
        <Section title={t("seen")} count={marks.seen.length}>
          {marks.seen.length ? (
            <RowList>{[...marks.seen].reverse().map(seenRow)}</RowList>
          ) : (
            <p className="text-sm text-muted">{t("seenNone")}</p>
          )}
        </Section>
      ) : (
        <>
          <Section
            title={t("should")}
            count={now.expected.length}
            actions={
              now.open.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    onChange(
                      now.open.reduce(
                        (all, { id, code }) => markHere(all, { id, code }),
                        marks,
                      ),
                    )
                  }
                >
                  {t("restHere")}
                </Button>
              ) : null
            }
          >
            {now.expected.length ? (
              <>
                {now.expected.length <= 12 ? (
                  <CountStacks
                    state={state}
                    marks={marks}
                    onChange={onChange}
                  />
                ) : null}
                <RowList>
                  {expectedIn(state).map((pallet) => (
                    <ListRow
                      key={pallet.id}
                      title={
                        <span
                          onPointerEnter={() => point(pallet.id)}
                          onPointerLeave={() => point(null)}
                        >
                          {pallet.code}
                        </span>
                      }
                      facts={factsOf(pallet, { product: true })}
                      actions={
                        <Segmented
                          label={pallet.code}
                          value={
                            marks.missing.includes(pallet.id)
                              ? "missing"
                              : marks.seen.some(({ id }) => id === pallet.id)
                                ? "here"
                                : "open"
                          }
                          options={[
                            { value: "here", label: t("here") },
                            { value: "missing", label: t("missing") },
                          ]}
                          onValueChange={(value) =>
                            onChange(
                              value === "here"
                                ? markHere(marks, {
                                    id: pallet.id,
                                    code: pallet.code,
                                  })
                                : markMissing(marks, pallet.id),
                            )
                          }
                        />
                      }
                    />
                  ))}
                </RowList>
              </>
            ) : (
              <p className="text-sm text-muted">{t("shouldNone")}</p>
            )}
          </Section>
          {now.found.length ? (
            <Section title={t("found")} count={now.found.length}>
              <RowList>{now.found.map(seenRow)}</RowList>
            </Section>
          ) : null}
        </>
      )}
    </>
  );
}

/** Keep the real columns and levels. Missing pallets move to the top of
 * their column as outlines so the other pallets settle and every tap is reversible. */
function CountStacks({
  state,
  marks,
  onChange,
}: {
  readonly state: PlaceState;
  readonly marks: Marks;
  readonly onChange: (marks: Marks) => void;
}) {
  const t = useTranslations("StockCounting.count");
  const host = useRef<HTMLDivElement>(null);
  const previousTops = useRef<Map<string, number> | null>(null);
  const seats = new Map(state.seats.map((seat) => [seat.pallet.id, seat]));
  const columns = new Map<number, ReturnType<typeof expectedIn>>();
  for (const pallet of expectedIn(state)) {
    const column = seats.get(pallet.id)!.c;
    const list = columns.get(column) ?? [];
    list.push(pallet);
    columns.set(column, list);
  }
  const gone = (id: string) => marks.missing.includes(id);
  const missingKey = marks.missing.join(",");

  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const nextTops = new Map<string, number>();
    const running: Animation[] = [];
    const nodes = root.querySelectorAll<HTMLElement>("[data-stack-pallet]");
    // From the top of the stacks, or a scroll between two taps moves them all.
    const base = root.getBoundingClientRect().top;
    for (const node of nodes) {
      const id = node.dataset.stackPallet!;
      const top = node.getBoundingClientRect().top - base;
      nextTops.set(id, top);
      const oldTop = previousTops.current?.get(id);
      if (
        previousTops.current === null ||
        oldTop === undefined ||
        node.dataset.absent === "true" ||
        !allowsMotion()
      )
        continue;
      const delta = oldTop - top;
      if (delta < -2) {
        const animation = node.animate?.(
          [
            { transform: `translateY(${delta}px)` },
            { transform: "translateY(2px)", offset: 0.75 },
            { transform: "none" },
          ],
          { duration: 270, easing: "ease-out" },
        );
        if (animation) running.push(animation);
      } else if (delta > 2) {
        const animation = node.animate?.(
          [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
          { duration: 220, easing: "ease-out" },
        );
        if (animation) running.push(animation);
      }
    }
    previousTops.current = nextTops;
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [missingKey]);

  return (
    <div ref={host} className="flex flex-wrap items-end gap-3 py-1">
      {[...columns]
        .sort(([a], [b]) => a - b)
        .map(([c, items]) => (
          <div key={c} className="flex flex-col">
            {[...items]
              .sort((a, b) => Number(gone(b.id)) - Number(gone(a.id)))
              .map(({ id, code }) => {
                const absent = gone(id);
                return (
                  <button
                    key={id}
                    data-stack-pallet={id}
                    data-absent={absent ? "true" : "false"}
                    className="flex min-h-11 cursor-pointer items-center gap-1 rounded-sm px-1 text-xs tabular-nums focus-ring"
                    type="button"
                    aria-label={code + " · " + t("missing")}
                    aria-pressed={absent}
                    onClick={() =>
                      onChange(
                        absent ? unmark(marks, id) : markMissing(marks, id),
                      )
                    }
                  >
                    <span>
                      <PalletMini
                        pale={absent}
                        part={absent ? 0 : 1}
                        mark={
                          marks.seen.some((p) => p.id === id)
                            ? "scanned"
                            : undefined
                        }
                      />
                    </span>
                    <span
                      className={
                        absent ? "text-danger line-through" : undefined
                      }
                    >
                      {code}
                    </span>
                  </button>
                );
              })}
          </div>
        ))}
    </div>
  );
}

function Section({
  title,
  count,
  actions,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-1.5">
      <SectionHeader level={3} title={title} meta={count} actions={actions} />
      {children}
    </section>
  );
}
