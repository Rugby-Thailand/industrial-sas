"use client";

import { SignIn } from "@clerk/nextjs";
import { useContinuationFragment } from "@/components/auth/useContinuationFragment";
import { ROUTES } from "@/lib/navigation";

export function PlannerSignIn({
  locale,
  returnTo,
}: {
  readonly locale: string;
  readonly returnTo: string | undefined;
}) {
  const continuation = useContinuationFragment(returnTo, locale, "sign-in");
  return (
    <SignIn
      routing="path"
      path={`/${locale}/sign-in`}
      fallbackRedirectUrl={`/${locale}${ROUTES.dashboard}`}
      {...(continuation ? { forceRedirectUrl: continuation } : {})}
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
  );
}
