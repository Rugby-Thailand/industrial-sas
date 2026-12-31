"use client";

import { useTranslations } from "next-intl";
import { useCallback, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Segmented } from "@/components/ui/Segmented";
import { expectedIn } from "../../../../convex/model/stock/counting";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { useDesk, usePoint } from "../desk/DeskContext";
import { ScanField, type ScanAnswer } from "@/features/storageKit";
import { usePalletWords } from "../parts/usePalletWords";
import { CountStacks } from "./CountStacks";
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
