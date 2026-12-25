"use client";

import { EllipsisVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/ListRow";
import { moveRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "../../data/useStockTexts";
import { useDesk } from "../../desk/DeskContext";
import { Group } from "../../parts/Group";
import { MOST_AT_ONCE } from "../../parts/inParts";
import { useStockTask } from "../../parts/useStockTask";
import { Person } from "../../parts/Person";
import { SpotLink } from "../../parts/SpotLink";
import { useGo } from "../../parts/useGo";
import type { Rights } from "../../parts/useRights";
import { useSay } from "../useSay";
import type { StepPallet, Steps } from "../useSteps";
import type { WaitingItem } from "../useWaiting";
import { groupBy } from "../../parts/groupBy";

type Move = WaitingItem<"moves">;

/** Pallets on the same way are one job. */
export const movesTogether = (moves: readonly Move[]) =>
  [
    ...groupBy(
      moves,
      ({ from, to, state }) => `${from?.id}|${to?.id}|${state}`,
    ),
  ].map(([key, items]) => ({ key, items }));
type Job = ReturnType<typeof movesTogether>[number];

const stepsOf = ({ items }: Job): StepPallet[] =>
  items.map(({ pallet, from, to }) => ({
    id: pallet.id,
    product: pallet.product,
    from: from?.code,
    to: to?.code,
    toId: to?.id,
  }));

export function Moves({
  jobs,
  rights,
  steps,
}: {
  readonly jobs: readonly Job[];
  readonly rights: Rights;
  readonly steps: Steps;
}) {
  const t = useTranslations("StockWork.moves");
  const say = useSay();
  const go = useGo();
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <Group quiet title={t("title")} items={jobs} keyOf={({ key }) => key}>
      {(job) => {
        const [first] = job.items;
        if (!first) return null;
        const moving = first.state === "moving";
        const pallets = stepsOf(job);
        const ids = pallets.map(({ id }) => id);
        const goods = say.names(
          [...groupBy(job.items, ({ pallet }) => pallet.product)].map(
            ([product, of]) => say.times(of.length, product),
          ),
        );
        const notes = job.items.flatMap(({ note }) => note ?? []);
        return (
          <ListRow
            title={
              <span className="inline-flex flex-wrap items-center gap-x-1.5">
                <SpotLink id={first.from?.id} code={first.from?.code ?? ""} />
                <span aria-label={t("to")} role="img">
                  →
                </span>
                <SpotLink id={first.to?.id} code={first.to?.code ?? ""} />
              </span>
            }
            facts={
              <span className="flex items-center gap-1.5">
                <Person
                  name={first.by.name}
                  said={t(moving ? "pickedUpBy" : "plannedBy", {
                    person: first.by.name,
                  })}
                />
                {goods}
              </span>
            }
            actions={
              rights.move ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={steps.busy}
                    onClick={() =>
                      moving ? steps.arrive(pallets) : steps.pickUp(pallets)
                    }
                  >
                    {moving ? t("placed") : t("pickedUp")}
                  </Button>
                  <ActionMenu
                    actions={[
                      {
                        id: "spot",
                        label: t("changeSpot"),
                        onSelect: () => go.withPallets({ at: "move" }, ids),
                      },
                      {
                        id: "stop",
                        label: moving ? t("putBack") : t("cancel"),
                        onSelect: () =>
                          moving
                            ? steps.putBack(pallets)
                            : steps.cancel(pallets),
                      },
                      {
                        id: "report",
                        label: t("report"),
                        onSelect: () => setAsking(job.key),
                      },
                    ]}
                  >
                    <IconButton
                      variant="ghost"
                      label={t("more")}
                      disabled={steps.busy}
                      className="-mr-1 text-muted"
                    >
                      <EllipsisVertical aria-hidden="true" />
                    </IconButton>
                  </ActionMenu>
                </>
              ) : null
            }
            footer={
              <div className="space-y-2 empty:hidden">
                {notes.length ? (
                  <p className="text-xs wrap-anywhere text-warning">
                    {t("problem", { text: [...new Set(notes)].join(", ") })}
                  </p>
                ) : null}
                {asking === job.key ? (
                  <MoveNote
                    pallets={pallets.slice(0, MOST_AT_ONCE)}
                    code={first.pallet.code}
                    onDone={() => setAsking(null)}
                  />
                ) : null}
              </div>
            }
          />
        );
      }}
    </Group>
  );
}

/** One line about what is wrong. It stays with the move until it is done. */
function MoveNote({
  pallets,
  code,
  onDone,
}: {
  readonly pallets: readonly StepPallet[];
  /** Of the first one, when there is only one to name. */
  readonly code: string;
  readonly onDone: () => void;
}) {
  const t = useTranslations("StockWork.moves");
  const id = useId();
  const { warehouseId } = useDesk();
  const { eventText } = useStockTexts();
  const [text, setText] = useState("");
  const [empty, setEmpty] = useState(false);
  const task = useStockTask(moveRefs.note, {
    dirty: text !== "",
    reset: () => setText(""),
  });
  const send = (event: FormEvent) => {
    event.preventDefault();
    const note = text.trim();
    if (!note) return setEmpty(true);
    task.send(
      { warehouseId, palletIds: pallets.map(({ id: one }) => one), text: note },
      eventText({
        key: "pallets.moveNote",
        values: { pallets: pallets.length, pallet: code, note },
      }),
      onDone,
    );
  };
  return (
    <form noValidate className="flex items-end gap-2" onSubmit={send}>
      <FormField
        id={id}
        label={t("whatIsWrong")}
        error={empty ? t("sayWhat") : task.failure?.message}
        className="min-w-0 flex-1"
      >
        {(control) => (
          <Input
            {...control}
            autoFocus
            value={text}
            maxLength={200}
            autoComplete="off"
            className="min-h-9 py-1"
            onChange={(event) => {
              setText(event.target.value);
              setEmpty(false);
            }}
          />
        )}
      </FormField>
      <Button type="submit" size="sm" disabled={task.busy}>
        {t("send")}
      </Button>
    </form>
  );
}
