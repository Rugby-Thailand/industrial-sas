"use client";

import { Copy, QrCode as QrIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CopyButton } from "@/components/ui/CopyButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { QrCode } from "@/components/ui/QrCode";
import { useFocusBack } from "@/hooks/useFocusBack";
import { LOW, LOW_FIELD } from "./parts";
import type { CustomerLink } from "./salesApi";
import type { Link } from "./useCustomerLink";
import type { Desk } from "./useQuotationDesk";

/**
 * Puts an address on the clipboard that is still being made. Safari only
 * copies inside the tap, so it gets the promise and not the words later.
 * `false`: nothing was copied, and the address is shown to copy by hand.
 */
async function copyWhenMade(made: Promise<string | null>): Promise<boolean> {
  try {
    const words = made.then((address) => {
      if (address === null) throw new Error("No address");
      return new Blob([address], { type: "text/plain" });
    });
    // The browser may refuse before it looks at the words.
    words.catch(() => {});
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": words }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/** The customer's own page: give it, see whether they looked, and close it. */
export function LinkCard({
  desk,
  link: { link, make, close },
}: {
  readonly desk: Desk;
  readonly link: Link;
}) {
  const t = useTranslations("Sales.link");
  const app = useTranslations("Sales");
  const { command, quotation } = desk;
  const [copied, setCopied] = useState<{
    readonly address: string;
    readonly done: boolean;
  }>();
  const [shown, setShown] = useState<string>();
  const [closes, setCloses] = useState(false);
  const question = useRef<DialogCompletionHandle>(null);
  const field = useRef<HTMLInputElement>(null);
  // Off while the code is made, so the dialog cannot know where it came from.
  const shows = useFocusBack();
  if (link === null) return null;

  async function copy() {
    setCopied(undefined);
    const made = make("copy");
    const done = await copyWhenMade(made);
    const address = await made;
    if (address !== null) setCopied({ address, done });
  }
  async function show() {
    setCopied(undefined);
    const address = await make("qr");
    // Opened while the write still holds the page, it would ask to discard.
    if (address !== null) command.complete(() => setShown(address));
  }
  return (
    <section
      aria-label={t("title")}
      data-testid="sales-link"
      className="grid gap-2 rounded-lg border border-border px-3 py-2.5"
    >
      <p className="text-sm">
        <LinkWords link={link} quotation={quotation} format={desk.format} />
      </p>
      {link.mayChange ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className={LOW}
            disabled={command.busy}
            pending={command.doing("link:copy")}
            onClick={() => void copy()}
          >
            <Copy aria-hidden="true" />
            {t("copy")}
          </Button>
          <Button
            ref={shows.ref}
            type="button"
            variant="outline"
            className={LOW}
            disabled={command.busy}
            pending={command.doing("link:qr")}
            onClick={() => void show()}
          >
            <QrIcon aria-hidden="true" />
            {t("showCode")}
          </Button>
          {link.open ? (
            <Button
              type="button"
              variant="ghost"
              className={LOW}
              disabled={command.busy}
              onClick={() => {
                command.clear();
                setCloses(true);
              }}
            >
              {t("close")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {copied ? (
        <div role="status" className="grid gap-1.5 text-sm">
          {copied.done ? (
            <p className="text-success">{t("copied")}</p>
          ) : (
            <>
              <p>{t("copyByHand")}</p>
              <span className="flex flex-wrap items-center gap-2">
                <Input
                  ref={field}
                  readOnly
                  aria-label={t("address")}
                  className={`${LOW_FIELD} min-w-0 flex-[1_1_12rem]`}
                  value={copied.address}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <CopyButton
                  text={copied.address}
                  label={t("copy")}
                  source={field}
                  className={LOW}
                />
              </span>
            </>
          )}
        </div>
      ) : null}
      <Dialog
        open={shown !== undefined}
        onOpenChange={(open) => {
          if (!open) setShown(undefined);
        }}
      >
        <DialogContent
          size="sm"
          closeLabel={t("done")}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            shows.back();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("scan")}</DialogTitle>
            <DialogDescription>{t("scanBody")}</DialogDescription>
          </DialogHeader>
          {shown ? (
            <QrCode
              value={shown}
              label={t("codeOf", { number: quotation.number })}
              size={264}
              padding={12}
              level="M"
              className="mx-auto max-w-full [&_svg]:h-auto [&_svg]:max-w-full"
            />
          ) : null}
          <p className="text-center text-sm font-medium">
            {quotation.customer.name}
            <span className="block text-muted tabular-nums">
              {quotation.number}
            </span>
          </p>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        completionRef={question}
        open={closes}
        onOpenChange={setCloses}
        title={t("closeTitle")}
        description={t("closeBody")}
        cancelLabel={t("keep")}
        confirmLabel={t("closeYes")}
        pendingLabel={app("saving")}
        tone="destructive"
        pending={command.busy}
        error={command.failure?.message}
        onConfirm={() =>
          void close(() =>
            command.complete(() =>
              question.current?.complete(() => {
                setCloses(false);
                setCopied(undefined);
              }),
            ),
          )
        }
      />
    </section>
  );
}

/**
 * What is known about it, and no more: an open link does not mean that the
 * customer has it, as a message that did not arrive opens one too.
 */
function LinkWords({
  link: { open, madeAt, opened, mayChange },
  quotation: { versions },
  format,
}: {
  readonly link: CustomerLink;
  readonly quotation: Desk["quotation"];
  readonly format: Desk["format"];
}) {
  const t = useTranslations("Sales.link");
  const newest = versions.find(({ sentAt }) => sentAt !== undefined)?.versionNo;
  if (!open)
    return madeAt === undefined
      ? t(mayChange ? "none" : "noneYet")
      : t(mayChange ? "closed" : "isClosed");
  if (opened === undefined) return t("notOpened");
  const when = format.when(opened.at);
  return newest !== undefined && opened.versionNo < newest
    ? t("openedOld", { versionNo: opened.versionNo, newest })
    : t("opened", { versionNo: opened.versionNo, when });
}
