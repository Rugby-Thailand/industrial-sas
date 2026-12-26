"use client";

import { LocateFixed } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { useDialogCompletion, useRefusalFields } from "../HrOrgShared";
import { useHrError, WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { PlacePicture } from "./PlacePicture";
import {
  PLACE_TYPES,
  positionText,
  RADII,
  readPosition,
  USUAL_RADIUS,
  type PlaceRow,
} from "./places";
import { RangeControl } from "./RangeControl";
import { sameValue } from "./ruleVersions";
import type { usePosition } from "./usePosition";
import { useSettingsWords } from "./useSettingsWords";

/** A phone in the open is well inside this; a desktop often is not. */
const VAGUE_METERS = 100;

interface EditorProps {
  readonly siteId: string;
  readonly row: PlaceRow | undefined;
  readonly position: ReturnType<typeof usePosition>;
  readonly qrAvailable: boolean;
  /** Turning this place off would leave nowhere to clock in. */
  readonly last: boolean;
}

/** One Back-aware Dialog for a new place and for a saved one. */
export function PlaceEditor({
  open,
  onOpenChange,
  ...form
}: EditorProps & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useSettingsWords();
  const dialog = useRef<DialogCompletionHandle>(null);
  const [pending, setPending] = useState(false);
  const completed = useDialogCompletion(pending, dialog, () =>
    onOpenChange(false),
  );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      backPending={pending}
      completionRef={dialog}
    >
      <DialogContent closeLabel={t("close")} size="sm">
        <DialogHeader>
          <DialogTitle>
            {t(form.row === undefined ? "places.add" : "places.edit")}
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <PlaceForm {...form} onPending={setPending} onSaved={completed} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PlaceForm({
  siteId,
  row: opened,
  position: { fix, find },
  qrAvailable,
  last,
  onPending,
  onSaved,
}: EditorProps & {
  readonly onPending: (pending: boolean) => void;
  readonly onSaved: () => void;
}) {
  const { t, distance } = useSettingsWords();
  const form = useTranslations("Hr.form");
  const message = useHrError();
  const refusal = useRefusalFields();
  const id = useId();
  const save = useMutation(hrRefs.saveClockPlace);
  // The version this editor opened; a change made meanwhile is refused.
  const [row] = useState(opened);
  const target = `clock-place:${siteId}:${row?.id ?? "new"}`;
  const op = useAsyncOperation({
    scope: target,
    describeError: () => "",
    navigation: "owned",
  });
  const write = useHrWrite(target, undefined, row?.version ?? 0);
  useLayoutEffect(() => {
    onPending(write.pending);
    return () => onPending(false);
  }, [onPending, write.pending]);

  const [initial] = useState(() => ({
    name: row?.name ?? "",
    method: row?.method ?? ("GPS" as const),
    placeType: row?.placeType ?? PLACE_TYPES[0],
    on: (row?.status ?? "ACTIVE") === "ACTIVE",
    radius: row?.radiusMeters ?? USUAL_RADIUS,
    position: positionText(row),
  }));
  const [typed, setTyped] = useState(initial);
  // What the device found stands until somebody types over it.
  const [byHand, setByHand] = useState(false);
  const draft =
    fix.kind === "FOUND" && !byHand ? { ...typed, position: fix.text } : typed;
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" && !sameValue(draft, initial),
    () => {
      setTyped(initial);
      setByHand(true);
      setErrors({});
    },
    write.pending,
  );
  const change = (next: Partial<typeof initial>) => {
    if (write.state.kind !== "IDLE") write.reset();
    setTyped({ ...draft, ...next });
    // Nothing is lost while the device is still looking.
    if (next.position !== undefined || fix.kind === "FOUND") setByHand(true);
  };

  const gps = draft.method === "GPS";
  const finding = fix.kind === "FINDING";
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(result));
    if (result.kind === "SAVED") guard.settle(() => op.complete(onSaved));
  };
  const submit = () => {
    const point = readPosition(draft.position);
    const missing = {
      ...(draft.name.trim() === "" ? { name: t("places.nameMissing") } : {}),
      ...(gps && point === null
        ? { latitude: message("PLACE_LOCATION_INVALID") }
        : {}),
    };
    setErrors(missing);
    if (Object.keys(missing).length > 0) {
      document
        .getElementById(`${id}-${"name" in missing ? "name" : "position"}`)
        ?.focus();
      return;
    }
    void op.run(
      () =>
        write.submit((requestId) =>
          save({
            requestId,
            warehouseId: siteId,
            ...(row === undefined ? {} : { placeId: row.id }),
            expectedVersion: row?.version ?? 0,
            name: draft.name.trim(),
            method: draft.method,
            placeType: draft.placeType,
            status: draft.on ? "ACTIVE" : "INACTIVE",
            ...(gps && point !== null
              ? { ...point, radiusMeters: draft.radius }
              : {}),
          } as never),
        ),
      finish,
    );
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {row === undefined ? (
        <div className="space-y-1">
          <Segmented
            fill
            label={t("places.how")}
            value={draft.method}
            disabled={write.locked}
            options={(["GPS", "QR"] as const).map((value) => ({
              value,
              label: t(`places.${value}`),
              disabled: value === "QR" && !qrAvailable,
            }))}
            onValueChange={(method) => change({ method })}
          />
          {qrAvailable ? null : (
            <p className="text-xs leading-5 text-muted">
              {message("CLOCK_QR_UNAVAILABLE")}
            </p>
          )}
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <PlacePicture
          qr={!gps}
          off={!draft.on}
          radius={
            readPosition(draft.position) === null ? undefined : draft.radius
          }
          className="h-28 sm:h-full"
        />
        <div className="grid content-start gap-4">
          <FormField
            id={`${id}-name`}
            label={t("places.name")}
            required
            error={errors.name}
          >
            {(field) => (
              <Input
                {...field}
                value={draft.name}
                maxLength={120}
                placeholder={t("places.nameExample")}
                autoComplete="off"
                disabled={write.locked}
                onChange={(event) => change({ name: event.target.value })}
              />
            )}
          </FormField>
          {gps ? (
            <RangeControl<number>
              label={t("places.within")}
              steps={RADII}
              value={draft.radius}
              format={distance}
              disabled={write.locked}
              onChange={(radius) => change({ radius })}
            />
          ) : (
            <p className="text-xs leading-5 text-muted">{t("places.scan")}</p>
          )}
        </div>
      </div>
      {gps ? (
        <FormField
          id={`${id}-position`}
          label={t("places.position")}
          required
          hint={
            finding
              ? t("places.finding")
              : fix.kind === "FOUND" && !byHand
                ? t(
                    fix.accuracy > VAGUE_METERS
                      ? "places.vague"
                      : "places.accuracy",
                    { distance: distance(fix.accuracy) },
                  )
                : t("places.positionHint")
          }
          error={
            errors.latitude ??
            (fix.kind === "DENIED"
              ? t("places.denied")
              : fix.kind === "NOT_FOUND"
                ? t("places.notFound")
                : undefined)
          }
        >
          {(field) => (
            <div className="flex items-center gap-2">
              <Input
                {...field}
                value={draft.position}
                placeholder="13.7563, 100.5018"
                autoComplete="off"
                className="min-w-0 flex-1"
                disabled={write.locked || finding}
                onChange={(event) => change({ position: event.target.value })}
              />
              <IconButton
                label={t("places.here")}
                pending={finding}
                disabled={write.locked}
                onClick={() => {
                  setTyped(draft);
                  setByHand(false);
                  setErrors({});
                  find();
                }}
              >
                <LocateFixed aria-hidden="true" />
              </IconButton>
            </div>
          )}
        </FormField>
      ) : null}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-kind`} className="text-xs">
          {t("places.kind")}
        </Label>
        <SelectControl
          id={`${id}-kind`}
          value={draft.placeType}
          options={PLACE_TYPES.map((value) => ({
            value,
            label: t(`places.type.${value}`),
          }))}
          placeholder={t("places.kind")}
          emptyLabel={t("places.kind")}
          disabled={write.locked}
          onValueChange={(value) =>
            change({ placeType: value as (typeof PLACE_TYPES)[number] })
          }
        />
      </div>
      {row === undefined ? null : (
        <div className="space-y-1">
          <div className="flex min-h-touch items-center justify-between gap-4 text-sm text-text">
            {t("places.on")}
            <AnimatedToggle
              checked={draft.on}
              disabled={write.locked || (last && draft.on)}
              label={t("places.on")}
              onChange={(on) => change({ on })}
            />
          </div>
          {last && draft.on ? (
            <p className="text-xs leading-5 text-muted">
              {message("CLOCK_LAST_PLACE")}
            </p>
          ) : null}
        </div>
      )}
      <WriteFeedback
        state={write.state}
        onRetry={() => void op.run(() => write.retry(), finish)}
      />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={write.pending}>
            {form("cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={write.locked || finding}
          pending={write.pending}
        >
          {t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
