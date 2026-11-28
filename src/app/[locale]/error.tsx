"use client";

import { useEffect } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { useObservability } from "@/components/providers/ObservabilityProvider";
import { FailureReference } from "@/components/shell/FailureReference";
import { PageFailure } from "@/components/shell/PageFailure";
import { START_HREF } from "@/components/shell/pageRecovery";
import { usePathname } from "@/i18n/navigation";
import {
  applicationRenderErrorEvent,
  renderFailureOccurrence,
} from "@/lib/observability/applicationError";
import { normalizeRoute } from "@/lib/observability/dimensions";

export default function LocaleError({
  error,
  retry,
}: {
  readonly error: Error & { readonly digest?: string };
  readonly retry: () => void;
}) {
  const t = useTranslations("Error");
  const format = useFormatter();
  const observability = useObservability();
  const pathname = usePathname();
  const startFailed = pathname === START_HREF;
  const occurrence = renderFailureOccurrence(error);
  const address = `/${(normalizeRoute(pathname) ?? "root").replaceAll(".", "/")}`;

  useEffect(() => {
    observability.record(
      applicationRenderErrorEvent("locale", occurrence.occurredAt, {
        reference: occurrence.reference,
        route: pathname,
      }),
    );
  }, [occurrence, observability, pathname]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center p-6">
      <PageFailure
        title={t("title")}
        cause={t("body")}
        hint={t("hint")}
        {...(startFailed
          ? {}
          : { recovery: { href: START_HREF, label: t("goToStart") } })}
        retryLabel={t("retry")}
        onRetry={retry}
        reference={
          <FailureReference
            reference={occurrence.reference}
            page={address}
            address={address}
            time={format.dateTime(occurrence.occurredAt, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          />
        }
      />
    </main>
  );
}
