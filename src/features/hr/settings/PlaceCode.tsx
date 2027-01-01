"use client";

import { useEffect, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { QrCode } from "@/components/ui/QrCode";
import { Skeleton } from "@/components/ui/skeleton";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";

import { HrInlineError, HrQueryState } from "../HrShared";
import { useSettingsWords } from "./useSettingsWords";

/** Often enough that the code on screen always still works. */
const ASK_AGAIN_MS = 15_000;
/** A code works for its half minute and the next one. */
const TOO_OLD_MS = 45_000;

type Outcome =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | {
      readonly ok: true;
      readonly value:
        | { readonly ok: true; readonly code: string }
        | { readonly ok: false; readonly code: string };
    };

/** The code people scan at the gate, for a screen that stands there. */
export function PlaceCode({
  place,
  onClose,
}: {
  readonly place: { readonly id: string; readonly name: string } | null;
  readonly onClose: () => void;
}) {
  const { t } = useSettingsWords();
  return (
    <Dialog
      open={place !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={t("close")} size="sm">
        <DialogHeader>
          <DialogTitle>{place?.name ?? ""}</DialogTitle>
          <DialogDescription>{t("places.codeHint")}</DialogDescription>
        </DialogHeader>
        {place === null ? null : <LiveCode key={place.id} place={place} />}
      </DialogContent>
    </Dialog>
  );
}

function LiveCode({
  place,
}: {
  readonly place: { readonly id: string; readonly name: string };
}) {
  const { t } = useSettingsWords();
  const [asked, setAsked] = useState(() => Date.now());
  const [shown, setShown] = useState<{
    readonly code: string;
    readonly asked: number;
  } | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setAsked(Date.now()), ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, []);
  const outcome = useQuery(hrRefs.clockPlaceCode, {
    placeId: place.id,
    clockRefresh: asked,
  }) as Outcome;
  const answer =
    outcome?.ok === true && outcome.value.ok ? outcome.value.code : undefined;
  if (answer !== undefined && shown?.asked !== asked)
    setShown({ code: answer, asked });
  // The last code stays while the next one is on its way, but never after it
  // has stopped working.
  const code =
    outcome === undefined && shown !== null && asked - shown.asked < TOO_OLD_MS
      ? shown.code
      : answer;
  if (code !== undefined)
    return (
      <QrCode
        value={code}
        label={t("places.codeOf", { name: place.name })}
        size={320}
        className="justify-self-center [&_svg]:size-[min(70vw,55vh,20rem)]"
      />
    );
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok === true && !outcome.value.ok ? (
          <HrInlineError code={outcome.value.code} />
        ) : (
          <Skeleton className="size-[min(70vw,55vh,20rem)] justify-self-center" />
        )
      }
    </HrQueryState>
  );
}
