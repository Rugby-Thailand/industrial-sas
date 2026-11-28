"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { guardedNavigate } from "@/lib/navigationGuard";

import { HrInlineError } from "./HrShared";

/**
 * A list refused because its URL names a workplace the actor may not use
 * (revoked, closed or edited). A single-site actor has no site picker to
 * change it, so this offers the way out: show all workplaces, as a new
 * guarded history entry that keeps every other filter, the query and the
 * hash; native Back still returns to the link as it was. Other refusals
 * show as before.
 */
export function HrSiteRefusal({
  code,
  site,
  onClearSite,
}: {
  readonly code: string;
  /** The site filter currently in the URL ("" when none). */
  readonly site: string;
  readonly onClearSite: () => void;
}) {
  const t = useTranslations("Hr.sitePicker");
  if (code !== "SITE_UNAVAILABLE" || site === "")
    return <HrInlineError code={code} />;
  return (
    <Notice
      tone="warning"
      role="alert"
      title={t("unavailableFilter")}
      body={t("unavailableFilterHint")}
      testId="hr-site-refusal"
      action={
        <Button
          type="button"
          variant="outline"
          onClick={() => guardedNavigate(onClearSite)}
        >
          {t("showAllSites")}
        </Button>
      }
    />
  );
}
