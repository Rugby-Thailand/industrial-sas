"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** Nothing about it leaves this phone. The tab still has the code. */
export default function QuotationError() {
  const t = useTranslations("QuotationPage");
  return (
    <main
      role="alert"
      className="grid min-h-dvh content-center justify-items-center gap-4 px-6 text-center"
    >
      <p className="text-lg font-semibold">{t("broken")}</p>
      <Button className="min-h-9" onClick={() => window.location.reload()}>
        {t("again")}
      </Button>
    </main>
  );
}
