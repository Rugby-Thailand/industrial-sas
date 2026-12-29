"use client";

import { Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { IconButton } from "@/components/ui/IconButton";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";
import { downloadCsv } from "@/lib/csv";
import { HR_CODES } from "@/lib/navigation";

import { classifyOutcome, type HrWriteState } from "../useHrWrite";
import { peopleListText } from "./peopleList";
import type { FileLocale } from "./peopleWords";

interface ListPart {
  readonly content: string;
  readonly nextCursor: string | null;
}

/**
 * Everybody the server lets this person see, as a file that "From a file"
 * takes back. Personal details are offered only to who may read them, and the
 * server asks again and writes down who took them.
 */
export function PeopleDownload({
  onFailure,
}: {
  readonly onFailure: (code: string | null) => void;
}) {
  const t = useTranslations("Hr.peopleFile");
  const locale = useLocale() as FileLocale;
  const { today } = useHrAccess();
  const personal = useHrCan(HR_CODES.privateRead);
  const send = useMutation(hrRefs.exportPeople);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function download(includePersonal: boolean) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    onFailure(null);
    try {
      const parts: string[] = [];
      let cursor: string | null = null;
      do {
        const answer: HrWriteState<ListPart> = classifyOutcome<ListPart>(
          await send({
            requestId: crypto.randomUUID(),
            includePersonal,
            ...(cursor === null ? {} : { cursor }),
          }),
        );
        if (answer.kind !== "SAVED")
          return onFailure(answer.kind === "REFUSED" ? answer.code : "UNKNOWN");
        parts.push(answer.value.content);
        cursor = answer.value.nextCursor;
      } while (cursor !== null);
      downloadCsv(
        `${t("fileName")}-${today ?? ""}.csv`,
        peopleListText(parts.join(""), locale),
      );
    } catch {
      onFailure("UNKNOWN");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const button = (
    <IconButton
      label={t("download")}
      pending={pending}
      keepFocusWhilePending
      {...(personal ? {} : { onClick: () => void download(false) })}
    >
      <Download aria-hidden="true" />
    </IconButton>
  );
  return personal ? (
    <ActionMenu
      actions={([false, true] as const).map((all) => ({
        id: String(all),
        label: t(all ? "withPersonal" : "jobOnly"),
        onSelect: () => void download(all),
      }))}
    >
      {button}
    </ActionMenu>
  ) : (
    button
  );
}
