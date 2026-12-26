"use client";

import { ExternalLink, FileText } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { RowList } from "@/components/ui/ListRow";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useSignedLinks } from "@/hooks/useSignedLinks";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";
import { cn } from "@/lib/utils";

import { formatBusinessDate } from "../format";
import { HrInlineError } from "../HrShared";
import { RowIcon } from "../parts/RowIcon";

type Documents = Extract<
  RefValue<typeof hrRefs.myDocuments>,
  { readonly ok: true }
>["items"];

interface Row {
  readonly item: Documents[number];
  readonly file: Documents[number]["attachments"][number] | null;
}

/** The papers HR shares with me. One line opens one file. */
export function OwnDocuments() {
  const t = useTranslations("Hr.profile");
  const outcome = useHrQuery(hrRefs.myDocuments, {}, false);
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) =>
        !value.ok ? (
          <HrInlineError code={value.code} />
        ) : value.items.length === 0 ? (
          <p className="py-6 text-sm leading-6 text-muted">
            {t("noDocuments")}
          </p>
        ) : (
          <DocumentRows items={value.items} />
        )
      }
    </OutcomeGate>
  );
}

function DocumentRows({ items }: { readonly items: Documents }) {
  const t = useTranslations("Hr.profile");
  const locale = useLocale();
  const { today = "" } = useHrAccess();
  const open = useMutation(hrRefs.openMyDocument);
  // A document without a file still says when it ends.
  const rows = useMemo(
    () =>
      items.flatMap((item): readonly Row[] =>
        item.attachments.length === 0
          ? [{ item, file: null }]
          : item.attachments.map((file) => ({ item, file })),
      ),
    [items],
  );
  const ids = useMemo(
    () => rows.flatMap(({ file }) => (file === null ? [] : [file.id])),
    [rows],
  );
  const [failed, setFailed] = useState<readonly string[]>([]);
  // Signed ahead, so a tap opens the file itself and no pop-up is blocked.
  const { links } = useSignedLinks(ids, async (due) => {
    const signed = await Promise.all(
      rows.map(async ({ item, file }) => {
        if (file === null || !due.includes(file.id)) return [];
        // One file that does not open leaves the others alone.
        const outcome = await open({
          documentId: item.id,
          attachmentId: file.id,
        }).catch(() => null);
        return outcome?.ok && outcome.value.written
          ? [{ documentId: file.id as string, url: outcome.value.url }]
          : [];
      }),
    );
    const value = signed.flat();
    const opened = new Set(value.map(({ documentId }) => documentId));
    setFailed((before) => [
      ...before.filter((id) => !due.includes(id)),
      ...due.filter((id) => !opened.has(id)),
    ]);
    return { ok: true, value };
  });
  return (
    <RowList flush className="max-w-3xl">
      {rows.map(({ item, file }) => {
        const url = file === null ? undefined : links.get(file.id);
        const ended =
          item.expiresDate !== undefined && item.expiresDate < today;
        const facts = [
          t(`type.${item.type}`),
          ...(item.attachments.length > 1 && file !== null
            ? [file.fileName]
            : []),
        ].join(" · ");
        const body = (
          <>
            <RowIcon icon={FileText} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-6 font-semibold wrap-anywhere text-text">
                {item.title}
              </span>
              <span className="block text-xs leading-5 wrap-anywhere text-muted">
                {facts}
              </span>
              {item.expiresDate === undefined ? null : (
                <span
                  className={cn(
                    "block text-xs leading-5",
                    ended ? "font-semibold text-danger" : "text-muted",
                  )}
                >
                  {t(ended ? "ended" : "until", {
                    date: formatBusinessDate(item.expiresDate, locale, {
                      short: true,
                    }),
                  })}
                </span>
              )}
              {file !== null &&
              url === undefined &&
              failed.includes(file.id) ? (
                <span
                  role="status"
                  className="block text-xs leading-5 text-danger"
                >
                  {t("cannotOpen")}
                </span>
              ) : null}
            </span>
            {file === null ? null : (
              <ExternalLink
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 text-muted",
                  url === undefined && "opacity-40",
                )}
              />
            )}
          </>
        );
        const look = "flex min-h-14 items-center gap-3 px-1 py-2";
        return (
          <li key={file?.id ?? item.id}>
            {url === undefined ? (
              <div className={look}>{body}</div>
            ) : (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  look,
                  "transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                )}
              >
                {body}
                <span className="sr-only">{t("newTab")}</span>
              </a>
            )}
          </li>
        );
      })}
    </RowList>
  );
}
