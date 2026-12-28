"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { Button } from "@/components/ui/button";
import { Aim } from "./Aim";
import { InFront } from "./SpotToGo";

/** Somebody scanned the label of another spot than the one on the screen. */
export function OtherLabel({
  header,
  shown,
  scanned,
  blocks,
  mustScan,
  onUse,
  onKeep,
}: {
  readonly header: ReactNode;
  /** The spot on the screen, and the one that was scanned. */
  readonly shown: string;
  readonly scanned: string;
  /** So many that leave sooner stand behind that one. Undefined: not known. */
  readonly blocks: number | undefined;
  /** Its label has to be scanned, so nobody can only say that it is there. */
  readonly mustScan: boolean;
  readonly onUse: () => void;
  readonly onKeep: () => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  return (
    <>
      {header}
      <div className="grid justify-items-center gap-4 text-center">
        <p className="text-lg font-semibold">{t("wrong.title")}</p>
        <p className="text-sm text-success">{t("wrong.here")}</p>
        <Aim code={shown} />
        <p className="text-sm text-warning">{t("wrong.scanned")}</p>
        <Aim code={scanned} />
        <InFront count={blocks ?? 0} />
      </div>
      <StickyActionBar placement="responsive">
        <div className="grid gap-2">
          <Button
            className="h-14 w-full text-lg"
            pending={blocks === undefined}
            onClick={onUse}
          >
            {blocks ? t("anyway") : t("wrong.useScanned", { spot: scanned })}
          </Button>
          <Button variant="ghost" onClick={onKeep}>
            {t(mustScan ? "wrong.again" : "wrong.keep", { spot: shown })}
          </Button>
        </div>
      </StickyActionBar>
    </>
  );
}
