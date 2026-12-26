"use client";

import {
  ArrowRight,
  Camera,
  MapPin,
  QrCode,
  TriangleAlert,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { lazy, Suspense, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { TextLink } from "@/components/ui/TextLink";
import { cn } from "@/lib/utils";

import { useHrError } from "../HrShared";
import { fixHref } from "../requests/look";
import type { Clock, LiveToday } from "./useClock";
import type { Proof } from "./useProof";

const SelfieCamera = lazy(() =>
  import("./SelfieCamera").then((m) => ({ default: m.SelfieCamera })),
);
const Scanner = lazy(() =>
  import("@/features/finishedGoods").then((m) => ({
    default: m.CodeCameraDialog,
  })),
);

/** Refusals about the place, the code, the photo or the phone itself. */
const REFUSALS = new Set([
  "CLOCK_MOBILE_ONLY",
  "CLOCK_REPEATED",
  "CLOCK_QR_INVALID",
  "CLOCK_QR_UNAVAILABLE",
  "CLOCK_LOCATION_INVALID",
  "CLOCK_LOCATION_INACCURATE",
  "CLOCK_OUTSIDE_PLACE",
  "CLOCK_PLACE_REQUIRED",
  "CLOCK_SELFIE_REQUIRED",
]);

/** What keeps the clock from working here and now, or null. */
export const refusalOf = (clock: Clock, proof: Proof): string | null =>
  proof.blocked ??
  proof.trouble ??
  (clock.state.kind === "REFUSED" && REFUSALS.has(clock.state.code)
    ? clock.state.code
    : null);

/** Two names are read at once; more are counted. */
function usePlaces(proof: Proof, method: "GPS" | "QR"): string | null {
  const t = useTranslations("Hr.today.proof");
  const names = proof.rules.places
    .filter((place) => place.method === method)
    .map((place) => place.name);
  return names.length === 0
    ? null
    : names.length > 2
      ? t("places", { count: names.length })
      : names.join(" · ");
}

/** What this workplace asks for at a tap, as pictures with a word each. */
export function ProofLine({
  clock,
  proof,
  centred,
  onScan,
}: {
  readonly clock: Clock;
  readonly proof: Proof;
  readonly centred: boolean;
  /** A tap on the clock that shows the code instead of the position. */
  readonly onScan: () => void;
}) {
  const t = useTranslations("Hr.today.proof");
  const gps = usePlaces(proof, "GPS");
  const { rules, step, photo } = proof;
  const busy = step !== null || clock.locked;
  if (proof.lost && clock.saved !== null)
    return (
      <p
        role="status"
        className={cn("text-sm leading-6 text-muted", centred && "text-center")}
      >
        {t("photoLost")}
      </p>
    );
  if (clock.action === undefined || proof.blocked !== null) return null;
  const byCode =
    rules.placeRequired && rules.places.some((place) => place.method === "QR");
  if (!rules.placeRequired && rules.selfie === "OFF") return null;
  return (
    <div
      className={cn(
        "flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1 text-sm leading-6 text-muted [&_svg]:size-[18px] [&_svg]:shrink-0",
        centred && "justify-center",
      )}
      data-testid="hr-clock-proof"
    >
      {rules.placeRequired && gps !== null ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <MapPin aria-hidden="true" />
          {gps}
        </span>
      ) : null}
      {byCode ? (
        gps === null ? (
          <span className="flex items-center gap-1.5">
            <QrCode aria-hidden="true" />
            {t("scan")}
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={onScan}
          >
            <QrCode aria-hidden="true" />
            {t("scan")}
          </Button>
        )
      ) : null}
      {rules.selfie === "OFF" ? null : photo !== null ? (
        <span className="flex items-center gap-1">
          {/* oxlint-disable-next-line nextjs/no-img-element -- a photo on this phone */}
          <img
            src={photo.url}
            alt={t("photo")}
            className="size-8 -scale-x-100 rounded-full object-cover"
          />
          <IconButton
            label={t("dropPhoto")}
            disabled={busy}
            onClick={proof.dropPhoto}
          >
            <X aria-hidden="true" />
          </IconButton>
        </span>
      ) : rules.selfie === "REQUIRED" ? (
        <span className="flex items-center gap-1.5">
          <Camera aria-hidden="true" />
          {t("photo")}
        </span>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void proof.addPhoto()}
        >
          <Camera aria-hidden="true" />
          {t("addPhoto")}
        </Button>
      )}
    </div>
  );
}

/** Why it did not work, what to do about it, and the way round it. */
export function ProofTrouble({
  today,
  clock,
  proof,
  centred,
}: {
  readonly today: LiveToday;
  readonly clock: Clock;
  readonly proof: Proof;
  readonly centred: boolean;
}) {
  const code = refusalOf(clock, proof);
  if (
    code === null ||
    proof.step !== null ||
    clock.pending ||
    clock.action === undefined
  )
    return null;
  const place =
    code === "CLOCK_OUTSIDE_PLACE" && clock.state.kind === "REFUSED"
      ? clock.state.reason
      : undefined;
  return (
    <Trouble
      code={code}
      place={place}
      fix={code === "CLOCK_REPEATED" ? null : fixHref(today.businessDate)}
      answers={proof.blocked === null}
      centred={centred}
    />
  );
}

function Trouble({
  code,
  place,
  fix,
  answers,
  centred,
}: {
  readonly code: string;
  readonly place: string | undefined;
  readonly fix: string | null;
  /** It answers a tap, so it must be seen also where the page is low. */
  readonly answers: boolean;
  readonly centred: boolean;
}) {
  const t = useTranslations("Hr.today");
  const message = useHrError();
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (answers) line.current?.scrollIntoView?.({ block: "nearest" });
  }, [answers]);
  return (
    <div
      ref={line}
      role="alert"
      className={cn(
        "flex scroll-mb-24 flex-wrap items-center gap-x-4 gap-y-0.5 text-sm leading-6",
        centred && "justify-center",
      )}
      data-testid="hr-clock-trouble"
    >
      <span className="flex min-w-0 items-start gap-2">
        <TriangleAlert
          aria-hidden="true"
          className="mt-[3px] size-[18px] shrink-0 text-warning"
        />
        {place === undefined ? message(code) : t("proof.outside", { place })}
      </span>
      {fix === null ? null : (
        <TextLink href={fix}>
          {t("requestCorrection")}
          <ArrowRight aria-hidden="true" className="size-4" />
        </TextLink>
      )}
    </div>
  );
}

/**
 * The cameras. They stand ready where the workplace can ask for them, so a
 * tap does not wait for their code, and close through their own Back entry.
 */
export function ProofCameras({ proof }: { readonly proof: Proof }) {
  const t = useTranslations("Hr.today.proof");
  const { ask, rules } = proof;
  const where = usePlaces(proof, "QR");
  return (
    <Suspense fallback={null}>
      {rules.selfie === "OFF" ? null : (
        <SelfieCamera
          open={ask?.kind === "PHOTO"}
          onOpenChange={(open) => {
            if (!open) ask?.answer(null);
          }}
          onPhoto={(photo) => {
            if (ask?.kind === "PHOTO") ask.answer(photo);
          }}
        />
      )}
      {rules.placeRequired && where !== null ? (
        <Scanner
          open={ask?.kind === "SCAN"}
          onOpenChange={(open) => {
            if (!open) ask?.answer(null);
          }}
          label={t("scan")}
          hint={t("scanAt", { places: where })}
          onCode={(code) => {
            if (ask?.kind === "SCAN") ask.answer(code);
          }}
        />
      ) : null}
    </Suspense>
  );
}
