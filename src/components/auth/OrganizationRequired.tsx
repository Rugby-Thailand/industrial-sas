import { OrganizationList } from "@clerk/nextjs";
import { getLocale, getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import {
  plannerReturnPath,
  returnDestinationLabel,
} from "@/lib/auth/returnPath";
import { ROUTES } from "@/lib/navigation";

export async function OrganizationRequired({
  returnTo,
}: {
  readonly returnTo: string;
}) {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations("Access"),
  ]);
  const destination =
    plannerReturnPath(returnTo, locale) ?? `/${locale}${ROUTES.dashboard}`;
  const label = returnDestinationLabel(destination, locale);

  return (
    <main
      data-testid="organization-required"
      className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 px-4 py-6"
    >
      <PageHeader
        showBack={false}
        title={t("organizationChoose")}
        {...(label ? { summary: t(label) } : {})}
      />
      <OrganizationList
        hidePersonal
        afterSelectOrganizationUrl={destination}
        afterCreateOrganizationUrl={destination}
        appearance={{
          elements: {
            rootBox: { width: "100%" },
            cardBox: { width: "100%", boxShadow: "none" },
            card: { width: "100%", boxShadow: "none" },
            header: "hidden",
          },
        }}
      />
      <details className="text-sm text-muted">
        <summary className="min-h-touch cursor-pointer py-2 font-medium text-link">
          {t("organizationInvitation")}
        </summary>
        <p className="pb-3 leading-relaxed">
          {t("organizationInvitationHelp")}
        </p>
      </details>
    </main>
  );
}
