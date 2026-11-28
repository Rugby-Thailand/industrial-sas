import { SignIn } from "@clerk/nextjs";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoNav } from "@/components/system/PublicInfoNav";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { clerkIdentityConfigured } from "@/lib/auth/appAccess";
import { isHrPath, ROUTES } from "@/lib/navigation";
import { plannerReturnPath } from "@/lib/auth/returnPath";

/** A sign-in reminder can name a module, but never a record or query value. */
function destinationLabel(returnTo: string | undefined, locale: string) {
  if (!returnTo) return null;
  const pathname = returnTo.split(/[?#]/, 1)[0]!.slice(locale.length + 1);
  if (isHrPath(pathname)) return "returnPeople";
  if (pathname === ROUTES.aiUsage) return "returnAiUsage";
  if (pathname === ROUTES.dashboard) return "returnHome";
  if (
    [ROUTES.finishedGoods, ROUTES.storageLayouts, ROUTES.customers].some(
      (root) => pathname === root || pathname.startsWith(`${root}/`),
    )
  )
    return "returnWarehouse";
  return null;
}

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
    const destination = destinationLabel(returnTo, locale);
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
      />
      <PublicInfoNav returnTo={returnTo ?? null} />
    </main>
  );
}
