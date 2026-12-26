"use client";

import { Eye, LockKeyhole } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";

import { formatTime } from "../format";
import { useHrError } from "../HrShared";
import type { FreshAccess } from "../useFreshAccess";
import { keepWords } from "./keepWords";

/** In place of amounts: a recent sign-in opens them. */
export function PayLock<Value>({
  access,
  onOpen,
}: {
  readonly access: Pick<
    FreshAccess<Value>,
    "pending" | "error" | "ready" | "hiddenAgain"
  >;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("Hr.pay.lock");
  const { pending, error, ready, hiddenAgain } = access;
  return (
    <div className="space-y-2 border-y border-border py-2">
      <div className="flex min-h-11 flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <p className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 text-sm leading-6 text-text">
          <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
          {keepWords(t(hiddenAgain ? "hidden" : "ask"))}
        </p>
        <Button
          type="button"
          pending={pending}
          disabled={!ready}
          onClick={onOpen}
          data-testid="hr-pay-open"
        >
          {t(hiddenAgain ? "show" : "signIn")}
        </Button>
      </div>
      <PayLockError error={error} />
    </div>
  );
}

/** Why amounts, or a file with them, did not open. */
export function PayLockError({
  error,
}: {
  readonly error: string | undefined;
}) {
  const t = useTranslations("Hr.pay.lock");
  const message = useHrError();
  if (error === undefined) return null;
  return (
    <p role="alert" className="text-sm leading-6 text-text">
      {error === "EXPIRED"
        ? t("expired")
        : error === "FAILED"
          ? t("failed")
          : message(error)}
    </p>
  );
}

/** Until when amounts stay on the screen. */
export function ShownUntil({ until }: { readonly until: number }) {
  const t = useTranslations("Hr.pay.lock");
  const locale = useLocale();
  const { timezone } = useHrAccess();
  return (
    <span className="inline-flex items-center gap-1 text-xs leading-5 font-normal text-muted">
      <Eye aria-hidden="true" className="size-3.5 shrink-0" />
      {t("until", {
        time: formatTime(until, locale, timezone ?? "Asia/Bangkok"),
      })}
    </span>
  );
}
