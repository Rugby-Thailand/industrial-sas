"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { TextLink } from "@/components/ui/TextLink";
import {
  DayField,
  PAIR,
  TextLine,
  useStockCommand,
} from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { roadRefs, type SendingPage } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { businessClock } from "../../../convex/model/finishedGoods/dailyHistory";
import {
  CARRIER_LIMITS,
  expectedOf,
} from "../../../convex/model/stock/carriers";
import {
  EXPECTED_WITHIN_MS,
  instantOf,
} from "../../../convex/model/stock/road";
import { PackHeader } from "./PackHeader";

/** When somebody gives only the day. */
const END_OF_WORK = "17:00";

/** Who drives a sending, its number there, and when it should be there. */
export function DeliveryForm({
  warehouseId,
  sending: { id, leftAt, carrier, carriers, trackingNumber, expectedAt },
  name,
  onSaved,
}: {
  readonly warehouseId: string;
  readonly sending: SendingPage;
  readonly name: string;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("PalletsFloor.road.form");
  const { organization } = useWorkspace();
  const timezone = organization?.timezone ?? "UTC";
  const mayAdd = useCan("stock", "changePlaces");
  const change = useStockCommand(roadRefs.change);
  const ids = { form: useId(), time: useId() };
  const clockOf = (at: number | null | undefined) => {
    if (at === null || at === undefined) return { day: "", time: "" };
    const { today: day, time } = businessClock(timezone, at);
    return { day, time };
  };
  const [was] = useState(() => ({
    carrierId: carrier?.id ?? "",
    number: trackingNumber ?? "",
    ...clockOf(expectedAt),
  }));
  const [now, setNow] = useState(was);
  const [tried, setTried] = useState(false);
  const fill = (set: Partial<typeof was>) =>
    setNow((before) => ({ ...before, ...set }));
  const changed = {
    carrierId: now.carrierId !== was.carrierId,
    number: now.number.trim() !== was.number,
    time: now.day !== was.day || now.time !== was.time,
  };
  const dirty = Object.values(changed).some(Boolean);
  const draft = useNavigationDraft({
    dirty,
    pending: false,
    discard: () => setNow(was),
  });
  const at = now.day ? instantOf(timezone, now.day, now.time) : null;
  const last = leftAt + EXPECTED_WITHIN_MS;
  /** Of the day, but for a time that is missing. */
  const wrong = !now.day
    ? now.time
      ? "needsDay"
      : null
    : !now.time
      ? "needsTime"
      : !changed.time
        ? null
        : // A year with a digit too many is no day at all.
          at === null || at > last
          ? "tooFar"
          : at <= leftAt
            ? "tooEarly"
            : null;
  // One that left Settings is still the one that drives this.
  const options =
    carrier && !carriers.some((one) => one.id === carrier.id)
      ? [{ ...carrier, hours: null }, ...carriers]
      : carriers;
  return (
    <>
      <PackHeader title={t("title")} meta={name} />
      <form
        id={ids.form}
        noValidate
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (wrong || change.busy) return;
          if (!dirty) return onSaved();
          change.run(
            {
              warehouseId,
              dispatchId: id,
              set: {
                ...(changed.carrierId
                  ? { carrierId: now.carrierId || null }
                  : {}),
                ...(changed.number
                  ? { trackingNumber: now.number.trim() || null }
                  : {}),
                ...(changed.time ? { expectedAt: at } : {}),
              },
            },
            () => {
              // It is saved now, so nobody is asked whether to throw it away.
              draft.settle();
              change.complete(onSaved);
            },
          );
        }}
      >
        {options.length ? (
          <FormSelect
            label={t("carrier")}
            value={now.carrierId}
            placeholder={t("nobody")}
            emptyLabel={t("nobody")}
            options={[
              { value: "", label: t("nobody") },
              ...options.map((one) => ({ value: one.id, label: one.name })),
            ]}
            onValueChange={(carrierId) => {
              const hours = options.find((one) => one.id === carrierId)?.hours;
              // It is there when this company usually is.
              fill({
                carrierId,
                ...(hours ? clockOf(expectedOf({ hours }, leftAt)) : {}),
              });
            }}
          />
        ) : mayAdd ? (
          <TextLink href={ROUTES.palletTruckSettings}>{t("add")}</TextLink>
        ) : null}
        <TextLine
          code
          label={t("number")}
          value={now.number}
          maxLength={CARRIER_LIMITS.number}
          onValueChange={(number) => fill({ number })}
        />
        <div className={PAIR}>
          <DayField
            label={t("day")}
            value={now.day}
            min={clockOf(leftAt).day}
            max={clockOf(last).day}
            onValueChange={(day) =>
              fill({ day, time: day && !now.time ? END_OF_WORK : now.time })
            }
            error={
              tried && wrong && wrong !== "needsTime" ? t(wrong) : undefined
            }
          />
          <FormField
            id={ids.time}
            label={t("time")}
            error={tried && wrong === "needsTime" ? t(wrong) : undefined}
            className="min-w-0"
          >
            {(control) => (
              <Input
                {...control}
                type="time"
                value={now.time}
                className="min-h-9 py-1"
                onChange={(event) => fill({ time: event.target.value })}
              />
            )}
          </FormField>
        </div>
      </form>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={change.failure?.message ?? null} />
        <Button
          type="submit"
          form={ids.form}
          className="h-14 w-full text-lg"
          pending={change.busy}
        >
          {t("save")}
        </Button>
      </StickyActionBar>
    </>
  );
}
