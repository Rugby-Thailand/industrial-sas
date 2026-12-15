"use client";

import { useLocale, useTranslations } from "next-intl";

import { SectionHeader } from "@/components/ui/SectionHeader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";

import {
  ALT_TEXT,
  BUTTON_LABELS,
  MESSAGE_CATALOGUE,
  MESSAGE_GROUPS,
  MESSAGE_TYPES,
  NO_ACCESS_REASONS,
  type CatalogueButton,
  type MessageLanguage,
} from "../../../convex/model/chat/messages";

/**
 * Staff LINE → Messages (7.5): every message type the chat sends and its
 * wording, read-only. The wording comes from the same catalogue the backend
 * sends, shown in the page's language.
 */
export function MessagesTab() {
  const t = useTranslations("StaffLine.messages");
  const language: MessageLanguage = useLocale() === "en" ? "en" : "th";
  const buttonLabel = (key: CatalogueButton) =>
    key === "choices" || key === "topics"
      ? t(`buttons.${key}`)
      : BUTTON_LABELS[key][language];

  return (
    <section className="space-y-6" aria-label={t("title")}>
      <SectionHeader
        title={t("title")}
        description={t("summary", {
          preview: ALT_TEXT[language],
          example: "{name}",
        })}
      />
      {MESSAGE_GROUPS.map((group) => (
        <section key={group} className="space-y-2">
          <SectionHeader level={3} title={t(`groups.${group}`)} />
          <TableScroller label={t(`groups.${group}`)}>
            <Table
              scroll={false}
              className="min-w-[44rem]"
              data-testid={`staff-line-messages-${group}`}
            >
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.message")}</TableHead>
                  <TableHead>{t("columns.when")}</TableHead>
                  <TableHead>{t("columns.wording")}</TableHead>
                  <TableHead>{t("columns.buttons")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {MESSAGE_TYPES.filter(
                  (type) => MESSAGE_CATALOGUE[type].group === group,
                ).map((type) => {
                  const { wording, buttons } = MESSAGE_CATALOGUE[type];
                  const { title, lines } = wording[language];
                  return (
                    <TableRow
                      key={type}
                      data-testid={`staff-line-message-${type}`}
                    >
                      <TableCell wrap className="align-top font-medium">
                        {t(`types.${type}.name`)}
                      </TableCell>
                      <TableCell wrap className="align-top text-muted">
                        {t(`types.${type}.when`)}
                      </TableCell>
                      <TableCell wrap className="align-top">
                        <p className="font-medium">{title}</p>
                        {lines.map((line) => (
                          <p key={line} className="text-muted">
                            {line === "{lines}" ? "…" : line}
                          </p>
                        ))}
                        {type === "noAccess" ? (
                          <ul className="mt-1 list-disc ps-5 text-muted">
                            {Object.values(NO_ACCESS_REASONS).map((reason) => (
                              <li key={reason.en}>{reason[language]}</li>
                            ))}
                          </ul>
                        ) : null}
                      </TableCell>
                      <TableCell wrap className="align-top">
                        {buttons.length
                          ? buttons.map(buttonLabel).join(" · ")
                          : t("noButtons")}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableScroller>
        </section>
      ))}
    </section>
  );
}
