"use client";

import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/buttonVariants";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";

/**
 * Shown instead of sign-in inside LINE's in-app browser, where Google sign-in
 * fails. LINE opens `externalHref` in the phone's browser; the account link
 * still returns to LINE afterwards.
 */
export function OpenInBrowser({
  externalHref,
  signInHref,
}: {
  readonly externalHref: string;
  readonly signInHref: string;
}) {
  const t = useTranslations("StaffLine.link");
  return (
    <div className="space-y-5" data-testid="line-open-in-browser">
      <PageHeader title={t("title")} showBack={false} />
      <Notice tone="accent" title={t("inAppTitle")} body={t("inAppBody")} />
      <div className="flex flex-col gap-2">
        <a href={externalHref} className={buttonVariants({ size: "lg" })}>
          <ExternalLink aria-hidden="true" className="size-4" />
          {t("openInBrowser")}
        </a>
        <a
          href={signInHref}
          className={buttonVariants({ size: "lg", variant: "outline" })}
        >
          {t("signInHere")}
        </a>
      </div>
    </div>
  );
}
