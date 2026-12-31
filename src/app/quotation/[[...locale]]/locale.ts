import { DEFAULT_LOCALE, LOCALES, type AppLocale } from "@/i18n/routing";

export interface QuotationParams {
  readonly params: Promise<{ locale?: string[] }>;
}

/** `/quotation` is Thai: the link in a message or a QR code names no language. */
export const quotationPages = () =>
  LOCALES.map((locale) => ({
    locale: locale === DEFAULT_LOCALE ? [] : [locale],
  }));

export const localeOf = async ({
  params,
}: QuotationParams): Promise<AppLocale> => {
  const { locale: [asked] = [] } = await params;
  return LOCALES.find((locale) => locale === asked) ?? DEFAULT_LOCALE;
};
