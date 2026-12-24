"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorNotice } from "@/components/ui/Notice";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { layoutPlanRefs, type LayoutPlan } from "@/lib/convex/stockApi";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { useWords } from "../parts/useWords";
import { PlanBlocks } from "./PlanBlocks";
import { useApplyLayout, type ApplyLayout } from "./useApplyLayout";

/** The team draws the layouts; here somebody puts a new one into use. */
export function LayoutsPage() {
  const t = useTranslations("StockOffice.layouts");
  const { warehouseId } = useDesk();
  const mayChange = useCan("buildingLayouts", "update");
  const outcome = useQuery(
    layoutPlanRefs.list,
    mayChange ? { warehouseId } : "skip",
  );
  const apply = useApplyLayout();
  return (
    <PanelPage title={t("title")} parent={{ at: "settings" }}>
      {mayChange ? (
        <DataGate outcome={outcome}>
          {(plans) =>
            plans.length ? (
              <>
                <p className="text-sm text-muted">{t("what")}</p>
                {plans.map((plan) => (
                  <Plan key={plan.key} plan={plan} apply={apply} />
                ))}
              </>
            ) : (
              <EmptyState compact title={t("nothing")} />
            )
          }
        </DataGate>
      ) : (
        <EmptyState compact title={t("notAllowed")} />
      )}
    </PanelPage>
  );
}

function Plan({
  plan,
  apply,
}: {
  readonly plan: LayoutPlan;
  readonly apply: ApplyLayout;
}) {
  const t = useTranslations("StockOffice.layouts");
  const locale = useLocale();
  const id = useId();
  const words = useWords();
  const { open, tell } = useDesk();
  const [renameOld, setRenameOld] = useState(false);
  const { key, blocks, blockCount, upToDate, inApp, measures } = plan;
  const name = labelIn(plan.name, locale);
  const mine = apply.key === key;
  const running = mine && apply.busy;
  const used = blocks.filter((block) => block.kind === "CODE_USED");
  /** The rest of the blocks is not listed, so nobody can say what they are. */
  const onlyNames = used.length === blockCount && blockCount > 0;
  const free = blockCount === 0 || (onlyNames && renameOld);
  const left = measures.filter(({ measured }) => measured === undefined).length;
  const changes = words.line(
    plan.added > 0 && t("added", { count: plan.added }),
    plan.changed > 0 && t("changed", { count: plan.changed }),
    plan.details > 0 && t("details", { count: plan.details }),
    plan.removed > 0 && t("removed", { count: plan.removed }),
  );
  return (
    <section
      aria-labelledby={id}
      className="space-y-2 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0"
    >
      <SectionHeader
        id={id}
        level={3}
        title={name}
        actions={
          <StatusBadge
            tone={upToDate ? "success" : "pending"}
            label={t(upToDate ? "inUse" : inApp ? "newer" : "notInApp")}
          />
        }
      />
      <p className="text-sm text-muted">
        {upToDate
          ? words.line(
              words.spots(plan.places),
              plan.appliedAt !== undefined &&
                t("since", { when: words.moment(plan.appliedAt) }),
            )
          : inApp
            ? changes || t("onlyDrawing")
            : t("makes", { count: plan.places })}
      </p>
      {measures.length && plan.buildingId ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => open({ at: "measures", id: key })}
        >
          {left ? t("toMeasure", { count: left }) : t("measured")}
        </Button>
      ) : null}
      {upToDate ? null : (
        <>
          <PlanBlocks
            title={t("inTheWay")}
            blocks={blocks}
            count={blockCount}
          />
          {onlyNames ? (
            <CheckboxField
              label={t("rename")}
              description={t("renameHelp")}
              checked={renameOld}
              disabled={apply.busy}
              onChange={(event) => setRenameOld(event.target.checked)}
            />
          ) : null}
          {free ? (
            <p className="text-xs leading-4 text-muted">{t("noUndo")}</p>
          ) : null}
          <ErrorNotice message={mine ? (apply.message ?? null) : null} />
          {running ? (
            <p role="status" className="text-sm text-muted">
              {apply.left === undefined
                ? t("starting")
                : t("left", { count: apply.left })}
            </p>
          ) : null}
          {free || running ? (
            <Button
              type="button"
              disabled={apply.busy}
              {...(running ? { "data-pending": "" } : {})}
              onClick={() =>
                apply.start({ key, revision: plan.revision, renameOld }, () =>
                  tell({ text: t("done", { name }) }),
                )
              }
            >
              {running ? <Spinner aria-hidden="true" /> : null}
              {t(mine && !running ? "continue" : "use")}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
