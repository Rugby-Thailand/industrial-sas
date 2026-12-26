"use client";

import { useMutation } from "convex/react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { Button } from "@/components/ui/button";
import { useSignedLinks } from "@/hooks/useSignedLinks";
import { hrRefs } from "@/lib/convex/hrApi";

import type { ItemOf } from "./items";

type WithFiles = ItemOf<"REQUEST"> | ItemOf<"LEAVE">;

/**
 * The files of an opened row. Each opens in a tab of its own through a link
 * that works for a while; the server checks who asks for it.
 */
export function ItemFiles({
  item,
}: {
  readonly item: Pick<WithFiles, "source" | "id" | "attachments">;
}) {
  const t = useTranslations("Hr.approvals");
  const request = useMutation(hrRefs.openRequestAttachment);
  const leave = useMutation(hrRefs.openLeaveAttachment);
  const ids = useMemo(
    () => item.attachments.map((file) => file.id),
    [item.attachments],
  );
  const { links } = useSignedLinks(ids, async (due) => {
    const signed = await Promise.all(
      due.map(async (id) => {
        const attachmentId = id as (typeof item.attachments)[number]["id"];
        const outcome =
          item.source === "LEAVE"
            ? await leave({
                leaveRequestId: item.id as ItemOf<"LEAVE">["id"],
                attachmentId,
              })
            : await request({
                id: item.id as ItemOf<"REQUEST">["id"],
                attachmentId,
              });
        return outcome.ok && outcome.value.written
          ? [{ documentId: id, url: outcome.value.url }]
          : [];
      }),
    );
    return { ok: true, value: signed.flat() };
  });
  if (item.attachments.length === 0) return null;
  return (
    <ul aria-label={t("files")} className="-mx-3 flex flex-wrap gap-x-1">
      {item.attachments.map((file) => {
        const url = links.get(file.id);
        const content = (
          <>
            <FileText aria-hidden="true" />
            <span className="max-w-56 truncate">{file.fileName}</span>
          </>
        );
        return (
          <li key={file.id}>
            {url === undefined ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled
                aria-label={t("openFile", { name: file.fileName })}
              >
                {content}
              </Button>
            ) : (
              <Button asChild variant="ghost" size="sm">
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t("openFile", { name: file.fileName })}
                  title={file.fileName}
                >
                  {content}
                </a>
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
