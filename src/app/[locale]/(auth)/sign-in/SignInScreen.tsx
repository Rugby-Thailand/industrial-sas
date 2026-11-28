import { SignIn } from "@clerk/nextjs";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoNav } from "@/components/system/PublicInfoNav";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/PageHeader";
import { clerkIdentityConfigured } from "@/lib/auth/appAccess";
import { ROUTES } from "@/lib/navigation";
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
        <SignIn
          routing="path"
          path={`/${locale}/sign-in`}
          fallbackRedirectUrl={`/${locale}${ROUTES.dashboard}`}
          {...(returnTo ? { forceRedirectUrl: returnTo } : {})}
          appearance={{
            elements: {
              rootBox: { width: "100%" },
              cardBox: { width: "100%", boxShadow: "none" },
              card: {
                border: "1px solid var(--token-border)",
                borderRadius: "8px",
                boxShadow: "none",
              },
              headerTitle: "text-text",
              formFieldInput: {
                minHeight: "44px",
                fontSize: "16px",
                borderColor: "var(--token-border-strong)",
              },
              socialButtonsBlockButton: { minHeight: "44px" },
              formFieldInputShowPasswordButton: {
                minHeight: "44px",
                minWidth: "44px",
              },
              formButtonPrimary: {
                minHeight: "44px",
                backgroundColor: "var(--token-accent)",
                color: "var(--token-accent-contrast)",
              },
            },
          }}
        />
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
