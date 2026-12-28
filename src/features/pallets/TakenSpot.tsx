"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";

/** Something stands on the spot: a tap reports it, and another one is found. */
export function TakenSpot({
  header,
  spot,
  problem,
  busy,
  onReport,
}: {
  readonly header: ReactNode;
  readonly spot: string;
  readonly problem: string | null;
  readonly busy: boolean;
  readonly onReport: () => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  return (
    <>
      {header}
      <p className="text-center text-xl font-semibold">
        {t("takenAsk", { spot })}
      </p>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={problem} />
        <Button
          className="h-14 w-full text-lg"
          pending={busy}
          onClick={onReport}
        >
          {t("takenReport")}
        </Button>
      </StickyActionBar>
    </>
  );
}
