import { getTranslations } from "next-intl/server";

import { LocaleSwitcher } from "@/components/shell/LocaleSwitcher";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { PageHeader } from "@/components/ui/PageHeader";
import { NotFoundRecovery } from "@/components/system/NotFoundRecovery";
import { PublicInfoNav } from "@/components/system/PublicInfoNav";

/**
 * An unknown address, rendered outside the signed-in shell: the product
 * wordmark keeps the app recognisable. A retired address with an audited
 * successor leads to that hub; otherwise the way out is the start route. Who
 * is signed in, and what they may open, is not known here, so the action
 * names the start page neutrally; Home shows each member their permitted
 * destinations. The footer's public links need no account. The header's language button (it
 * needs no shell) opens the same address in the other language, for a
 * reader who followed a link in a language they do not read.
 */
export default async function LocaleNotFound() {
  const t = await getTranslations("NotFound");
  const app = await getTranslations("App");

  return (
    <div className="min-h-dvh bg-canvas text-text">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2 sm:px-6">
        <p className="text-base font-semibold" data-testid="not-found-brand">
          {app("name")}
        </p>
        <div className="flex items-center gap-1 sm:gap-2">
          <LocaleSwitcher />
          <ThemeToggle />
        </div>
      </header>
      <main
        data-testid="not-found"
        className="mx-auto max-w-xl px-6 pt-16 pb-8 sm:pt-[16vh]"
      >
        <PageHeader
          backFallbackHref={null}
          title={t("title")}
          summary={t("body")}
        />
        <NotFoundRecovery />
      </main>
      <footer className="mx-auto max-w-xl px-6 pb-8">
        <PublicInfoNav returnTo={null} />
      </footer>
    </div>
  );
}
