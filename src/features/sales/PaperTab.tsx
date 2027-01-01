"use client";

import { Printer, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { useQuery_experimental } from "@/lib/convex/react";
import { satangText } from "./numbers";
import { DeskBar } from "./DeskBar";
import { BarFigure, Chip } from "./parts";
import { PaperPrint, PaperView } from "./paper/PaperView";
import { paperOf, paperOfDraft, type PaperData } from "./paper/paperData";
import { salesRefs } from "./salesApi";
import { ScanCorner } from "./paper/ScanCorner";
import { SendButton, useSendNote } from "./SendButton";
import type { Desk } from "./useQuotationDesk";
import type { Sending } from "./useSending";

/** The paper of what is on the page now, typed or saved, with the logo. */
export function usePaper(desk: Desk): {
  readonly paper: PaperData | null;
  readonly draft: boolean;
  readonly logo: string | null;
} {
  const { quotation, price, format, may } = desk;
  const answer = useQuery_experimental({
    query: salesRefs.logo,
    args: quotation.offer ? {} : "skip",
  });
  const found =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  const editing = may("savePrice");
  const said = quotation.answer;
  const saved = editing
    ? paperOfDraft(quotation, price.value, format.today)
    : paperOf(
        quotation,
        said?.kind === "YES" && said.versionNo === quotation.versionNo
          ? {
              name: said.name,
              poNumber: said.poNumber,
              on: format.dayOf(said.at),
            }
          : undefined,
      );
  // Not sent yet: printed now, it carries today's date.
  const paper = saved && {
    ...saved,
    names: { ...saved.names, date: saved.names.date ?? format.today },
  };
  return {
    paper,
    draft: quotation.offer?.readyAt === undefined,
    logo: found ? `data:${found.mimeType};base64,${found.base64}` : null,
  };
}

/** The paper on its desk, with what one does with it. */
export function PaperDesk({
  desk,
  onPrint,
  className,
}: {
  readonly desk: Desk;
  readonly onPrint: () => void;
  readonly className?: string;
}) {
  const t = useTranslations("Sales.paper");
  const [fullSize, setFullSize] = useState(false);
  const { paper, draft, logo } = usePaper(desk);
  const { quotation, who } = desk;
  if (paper === null || paper.lines.length === 0) {
    const { waitsFor } = quotation;
    return (
      <EmptyState
        title={paper === null ? t("notReady") : t("empty")}
        body={
          paper === null && (waitsFor === "COST" || waitsFor === "PRICE")
            ? t("with", { name: who(waitsFor).name })
            : t("emptyBody")
        }
      />
    );
  }
  return (
    <div className={className}>
      <div className="mb-2 flex flex-wrap gap-2">
        <Chip aria-pressed={fullSize} onClick={() => setFullSize((on) => !on)}>
          {fullSize ? (
            <ZoomOut aria-hidden="true" />
          ) : (
            <ZoomIn aria-hidden="true" />
          )}
          {t(fullSize ? "fit" : "fullSize")}
        </Chip>
        {draft ? null : (
          <Chip
            disabled={desk.command.busy}
            pending={desk.command.doing("link:print")}
            onClick={onPrint}
          >
            <Printer aria-hidden="true" />
            {t("print")}
          </Chip>
        )}
      </div>
      {/* It does not stop sending: it says who can set it right. */}
      {paper.names.company ? null : (
        <p className="mb-2 text-sm text-warning">{t("noCompany")}</p>
      )}
      <PaperView
        paper={paper}
        logo={logo}
        draft={draft}
        fullSize={fullSize}
        className="rounded-lg"
      />
    </div>
  );
}

/** Only while the print window is wanted. */
export function PrintPaper({
  desk,
  address = null,
  onDone,
}: {
  readonly desk: Desk;
  /** The customer's page, as a QR code beside the signatures. */
  readonly address?: string | null;
  readonly onDone: () => void;
}) {
  const { paper, logo } = usePaper(desk);
  const [drawn, setDrawn] = useState(false);
  return paper ? (
    <PaperPrint
      paper={paper}
      logo={logo}
      onDone={onDone}
      ready={address === null || drawn}
      corner={
        address === null ? undefined : (
          <ScanCorner address={address} onDrawn={() => setDrawn(true)} />
        )
      }
    />
  ) : null;
}

export function PaperTab({
  desk,
  sending,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
}) {
  const t = useTranslations("Sales");
  const note = useSendNote(desk, sending);
  const { quotation, may } = desk;
  const { offer } = quotation;
  return (
    <>
      <PaperDesk desk={desk} onPrint={sending.print} />
      <DeskBar
        desk={desk}
        note={note}
        figure={
          offer && offer.money.totalSatang > 0 ? (
            <BarFigure
              value={satangText(offer.money.totalSatang)}
              label={t("price.withTax")}
            />
          ) : undefined
        }
      >
        {may("send") ? <SendButton desk={desk} sending={sending} /> : null}
      </DeskBar>
    </>
  );
}
