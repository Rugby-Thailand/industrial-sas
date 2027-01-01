"use client";

import { Download, Printer } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/CopyButton";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { insideApp, outsideHref } from "./kept";
import { LOW, LOW_FIELD, Wide } from "./parts";
import { fetchFile, type OpenedPage, type Refused } from "./server";

/** The paper as a PDF or on a printer. `PaperForPrinter` is what comes out. */
export function PrintButton({ onInside }: { readonly onInside: () => void }) {
  const t = useTranslations("QuotationPage");
  return (
    <Wide
      variant="outline"
      onClick={() => (insideApp() ? onInside() : window.print())}
    >
      <Printer aria-hidden="true" />
      {t("paper.print")}
    </Wide>
  );
}

/** The app they read this in cannot print or save: what does. */
export function Outside({ code }: { readonly code: string }) {
  const t = useTranslations("QuotationPage.outside");
  const locale = useLocale();
  const field = useRef<HTMLInputElement>(null);
  const app = insideApp() ?? "OTHER";
  const href = outsideHref(locale, code);
  if (app === "LINE")
    return (
      <Notice
        tone="warning"
        title={t("LINE")}
        action={
          <Button asChild size="sm" variant="outline" className={LOW}>
            <a href={href}>{t("open")}</a>
          </Button>
        }
      />
    );
  const address = new URL(href, window.location.origin).href;
  return (
    <Notice tone="warning" title={t("OTHER")} body={t("paste")}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={field}
          readOnly
          aria-label={t("address")}
          className={`${LOW_FIELD} min-w-0 flex-[1_1_12rem]`}
          value={address}
          onFocus={(event) => event.currentTarget.select()}
        />
        <CopyButton
          text={address}
          label={t("copy")}
          source={field}
          variant="outline"
          className={LOW}
        />
      </div>
    </Notice>
  );
}

const ENDINGS: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
/** A title may have no ending, and then a phone cannot open the file. */
function fileName(title: string, mimeType: string) {
  const ending = ENDINGS[mimeType];
  return !ending || /\.[a-z0-9]{2,5}$/iu.test(title)
    ? title
    : `${title}.${ending}`;
}

function save(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // A phone may still be asking whether to save it.
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

export function Files({
  code,
  paper: { files, versionNo, sentAt },
  onInside,
  onNewer,
}: {
  readonly code: string;
  readonly paper: OpenedPage["paper"];
  readonly onInside: () => void;
  readonly onNewer: () => void;
}) {
  const t = useTranslations("QuotationPage");
  const [getting, setGetting] = useState<number>();
  const [refused, setRefused] = useState<Refused["code"]>();
  if (!files.length) return null;
  async function get({ place, title, mimeType }: (typeof files)[number]) {
    if (insideApp()) return onInside();
    setGetting(place);
    setRefused(undefined);
    const file = await fetchFile(code, versionNo, sentAt, place);
    setGetting(undefined);
    if (file.ok) save(file.blob, fileName(title, mimeType));
    else if (file.code === "VERSION_CONFLICT") onNewer();
    else setRefused(file.code);
  }
  return (
    <section className="grid gap-3">
      <h2 className="sr-only">{t("files.title")}</h2>
      {files.map((file) => (
        <Wide
          key={file.place}
          variant="outline"
          aria-label={t("files.save", { file: file.title })}
          pending={getting === file.place}
          pendingLabel={t("files.saving")}
          disabled={getting !== undefined}
          onClick={() => void get(file)}
        >
          <Download aria-hidden="true" />
          <span className="min-w-0 truncate">{file.title}</span>
        </Wide>
      ))}
      <ErrorNotice
        message={
          refused === undefined
            ? null
            : refused === "TOO_OFTEN"
              ? t("tooOften")
              : refused === "FAILED"
                ? t("failed")
                : t("files.gone")
        }
      />
    </section>
  );
}
