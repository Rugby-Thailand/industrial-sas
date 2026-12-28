"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** Nothing about it leaves this phone. The tab still has the code. */
export default function DriverError() {
  const t = useTranslations("PalletsFloor.driver");
  return (
    <main
      role="alert"
      className="grid min-h-dvh content-center justify-items-center gap-6 px-6 text-center"
    >
      <p className="text-2xl font-bold">{t("failed")}</p>
      <Button
        className="h-16 px-8 text-xl"
        onClick={() => window.location.reload()}
      >
        {t("again")}
      </Button>
    </main>
  );
}
