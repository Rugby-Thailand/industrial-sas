"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ListRow } from "@/components/ui/ListRow";
import type { LayoutPlan } from "@/lib/convex/stockApi";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { useGo } from "../parts/useGo";

export type PlanBlock = LayoutPlan["blocks"][number];
export type PlanProblem = Extract<
  PlanBlock,
  { readonly kind: "LAYOUT_PROBLEM" }
>["problem"];

/** What stands in the way of a layout, a row each, with the way to the spot. */
export function PlanBlocks({
  title,
  blocks,
  count,
}: {
  readonly title: string;
  readonly blocks: readonly PlanBlock[];
  /** All of them; the server lists the first hundred. */
  readonly count: number;
}) {
  const { board } = useDesk();
  const go = useGo();
  const textOf = useBlockText();
  return (
    <Group
      title={title}
      meta={count}
      items={blocks.map((block, i) => ({ block, i }))}
      keyOf={({ i }) => i}
      first={5}
    >
      {({ block }) => {
        // A code of another building is not the spot of the same name here.
        const here =
          "code" in block && block.kind !== "CODE_USED"
            ? board.stock.byCode.get(block.code)?.place.id
            : undefined;
        return (
          <ListRow
            title={<span className="font-normal">{textOf(block)}</span>}
            {...(here === undefined ? {} : { onOpen: () => go.spot(here) })}
          />
        );
      }}
    </Group>
  );
}

function useBlockText() {
  const t = useTranslations("StockOffice.layouts.blocks");
  const fits = useTranslations("StockOffice.layouts.fits");
  const problems = useProblemText();
  const format = useFormatter();
  return (block: PlanBlock): string => {
    switch (block.kind) {
      case "HOLDS_PALLETS":
        return t(block.kind, { spot: block.code, count: block.pallets });
      case "HOLDS_TICKETS":
        return t(block.kind, { spot: block.code, count: block.tickets });
      case "PALLETS_DO_NOT_FIT": {
        const { reason } = block;
        const why =
          reason.code === "STACKS_TOO_HIGH"
            ? fits(reason.code, { count: reason.high })
            : reason.code === "TOO_MANY_STACKS"
              ? fits(reason.code, { stacks: reason.stacks, fits: reason.fits })
              : fits(reason.code, {
                  pallet: reason.pallet,
                  height: format.number(reason.height / 1000),
                  level: format.number(reason.level / 1000),
                });
        return t(block.kind, { spot: block.code, why });
      }
      case "CODE_USED":
        return t(block.building === null ? "CODE_USED_HERE" : block.kind, {
          spot: block.code,
          building: block.building ?? "",
          name: block.newCode,
        });
      case "CODE_ON_OLD_SPOT":
        return t(block.kind, { spot: block.code });
      case "FLOOR_REMOVED":
        return t(block.kind, { floor: block.floor });
      case "LAYOUT_PROBLEM":
        return problems(block.problem);
      case "CANNOT_DRAW":
        return t(block.kind);
    }
  };
}

/** Where the layout itself does not add up, such as an aisle too narrow. */
export function useProblemText() {
  const t = useTranslations("StockOffice.layouts.problems");
  const areas = useTranslations("StockOffice.layouts.areas");
  const locale = useLocale();
  const format = useFormatter();
  return (problem: PlanProblem): string => {
    switch (problem.kind) {
      case "LIMIT":
        return t(problem.kind, {
          what: labelIn(problem.label, locale),
          need: format.number(problem.need / 1000),
          have: format.number(problem.have / 1000),
        });
      case "OVERLAP":
        return t(problem.kind, { spot: problem.code, other: problem.other });
      case "ON_AREA":
        return t(problem.kind, {
          spot: problem.code,
          area: areas(problem.area),
        });
      case "AREA_PAST_EDGE":
        return t(problem.kind, { area: areas(problem.area) });
      default:
        return t(problem.kind, { spot: problem.code });
    }
  };
}
