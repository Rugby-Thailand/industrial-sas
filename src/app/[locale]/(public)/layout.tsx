import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { PublicInfoNav } from "@/components/system/PublicInfoNav";
import { PublicInfoLink } from "@/components/system/PublicInfoLink";

export default function PublicInfoLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  const locale = useLocale();
  const t = useTranslations("PublicInfo");
  return (
    <div className="mx-auto min-h-dvh max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <PublicInfoLink href="/about" className="text-lg font-semibold">
          Yongkit
        </PublicInfoLink>
        <PublicInfoNav showSignIn showLanguage />
      </header>
      {locale === "th" ? (
        <p className="mb-3 text-sm text-muted">{t("englishDocument")}</p>
      ) : null}
      <main
        lang="en"
        className="space-y-4 text-sm leading-7 wrap-anywhere [&_a]:text-link [&_a]:underline [&_a]:underline-offset-4 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6"
      >
        {children}
      </main>
    </div>
  );
}
