import { useTranslations } from "next-intl";
import { PublicInfoLink, PublicLanguageLink } from "./PublicInfoLink";

export function PublicInfoNav({
  showSignIn = false,
  showLanguage = false,
  returnTo,
}: {
  readonly showSignIn?: boolean;
  readonly showLanguage?: boolean;
  readonly returnTo?: string | null | undefined;
}) {
  const t = useTranslations("PublicInfo");
  return (
    <nav
      aria-label={t("navigation")}
      className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted"
    >
      {showSignIn && (
        <PublicInfoLink
          returnTo={returnTo}
          href="/sign-in"
          className="inline-flex min-h-touch items-center font-medium text-text underline-offset-4 hover:underline"
        >
          {t("signIn")}
        </PublicInfoLink>
      )}
      <PublicInfoLink
        returnTo={returnTo}
        href="/about"
        className="inline-flex min-h-touch items-center underline-offset-4 hover:underline"
      >
        {t("about")}
      </PublicInfoLink>
      <PublicInfoLink
        returnTo={returnTo}
        href="/privacy"
        className="inline-flex min-h-touch items-center underline-offset-4 hover:underline"
      >
        {t("privacy")}
      </PublicInfoLink>
      <PublicInfoLink
        returnTo={returnTo}
        href="/terms"
        className="inline-flex min-h-touch items-center underline-offset-4 hover:underline"
      >
        {t("terms")}
      </PublicInfoLink>
      {showLanguage ? <PublicLanguageLink /> : null}
    </nav>
  );
}
