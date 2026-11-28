import { getTranslations, setRequestLocale } from "next-intl/server";

import { PlannerSignIn } from "./PlannerSignIn";

import { PublicInfoNav } from "@/components/system/PublicInfoNav";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/PageHeader";
import { clerkIdentityConfigured } from "@/lib/auth/appAccess";
import {
  plannerReturnPath,
  returnDestinationLabel,
} from "@/lib/auth/returnPath";

export default async function SignInScreen({
  params,
  searchParams,
}: {
  readonly params: Promise<{ locale: string }>;
  readonly searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { locale } = await params;
  const returnTo = plannerReturnPath((await searchParams).returnTo, locale);
  setRequestLocale(locale);
  const t = await getTranslations("SignIn");
  if (clerkIdentityConfigured()) {
    const destination = returnDestinationLabel(returnTo, locale);
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-4 py-8">
        {destination ? (
          <p className="w-full text-sm font-medium text-muted">
            {t(destination)}
          </p>
        ) : null}
        <PlannerSignIn locale={locale} returnTo={returnTo} />
        <PublicInfoNav returnTo={returnTo ?? null} />
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-8">
      <PageHeader title={t("title")} showBack={false} />
      <Notice
        tone="accent"
        title={t("unavailableTitle")}
        body={t("unavailableBody")}
        action={
          <Button asChild variant="outline">
            <a
              href={`/${locale}/sign-in${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`}
            >
              {t("retry")}
            </a>
          </Button>
        }
      />
      <PublicInfoNav returnTo={returnTo ?? null} />
    </main>
  );
}
