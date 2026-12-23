"use client";

import { Pencil, Sparkles } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { Ref } from "react";
import { useRequirementText } from "@/components/customers/RequirementLines";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  alwaysLines,
  requirementLines,
} from "../../../convex/model/customers/requirements";
import { documentLabel, type SavedRequirements } from "./customerRecords";
import { useRequirementFacts } from "./useRequirementFacts";

const SHOWN = 2;

/** What nobody may miss for this customer, on every tab. */
export function RequirementsAlert({
  requirements,
  onSeeAll,
}: {
  readonly requirements: SavedRequirements;
  readonly onSeeAll: () => void;
}) {
  const t = useTranslations("CustomerProfile.requirements");
  const text = useRequirementText();
  const [first, second] = alwaysLines(requirements).slice(0, SHOWN);
  const total = requirementLines(requirements).length;
  if (!first) return null;
  return (
    <Notice
      tone="warning"
      title={text(first)}
      {...(second ? { body: text(second) } : {})}
      testId="customer-requirements-alert"
      {...(total > (second ? SHOWN : 1)
        ? {
            action: (
              <Button type="button" variant="link" size="sm" onClick={onSeeAll}>
                {t("seeAll", { count: total })}
              </Button>
            ),
          }
        : {})}
    />
  );
}

export function RequirementsCard({
  requirements,
  canEdit,
  onEdit,
  onAssist,
  onCompare,
  cardRef,
}: {
  readonly requirements: SavedRequirements | null;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
  readonly onAssist: () => void;
  /** Reads the newer revision of the document these came from. */
  readonly onCompare: (documentId: string) => void;
  readonly cardRef?: Ref<HTMLDivElement>;
}) {
  const t = useTranslations("CustomerProfile.requirements");
  const format = useFormatter();
  const facts = useRequirementFacts()(requirements);
  const source = requirements?.source;
  return (
    <SectionCard
      title={t("title")}
      {...(requirements
        ? {
            meta: t(requirements.updatedBy ? "changedBy" : "changedOn", {
              name: requirements.updatedBy ?? "",
              date: format.dateTime(requirements.updatedAt, {
                dateStyle: "medium",
              }),
            }),
          }
        : {})}
      actions={
        canEdit ? (
          <>
            <Button type="button" variant="ghost" size="sm" onClick={onAssist}>
              <Sparkles aria-hidden="true" />
              {t("assist")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
              <Pencil aria-hidden="true" />
              {t(facts.length ? "edit" : "add")}
            </Button>
          </>
        ) : null
      }
    >
      <div ref={cardRef} tabIndex={-1} className="space-y-3 outline-none">
        {facts.length ? (
          <DescriptionList
            items={facts.map((fact) => ({
              ...fact,
              value: <span className="whitespace-pre-line">{fact.value}</span>,
            }))}
          />
        ) : (
          <p className="text-sm text-muted">{t("empty")}</p>
        )}
        {source ? (
          source.replacement ? (
            <Notice
              tone="warning"
              title={t("sourceReplaced", {
                source: source.revision ?? source.title,
              })}
              body={t("newer", { document: documentLabel(source.replacement) })}
              {...(canEdit
                ? {
                    action: (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          onCompare(source.replacement!.documentId)
                        }
                      >
                        {t("compare")}
                      </Button>
                    ),
                  }
                : {})}
            />
          ) : (
            <p className="text-xs wrap-anywhere text-muted">
              {t("source", { document: documentLabel(source) })}
            </p>
          )
        ) : null}
      </div>
    </SectionCard>
  );
}
