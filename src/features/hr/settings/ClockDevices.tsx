"use client";

import { FingerprintPattern, Plus, UsersRound } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";

import { businessDateIn } from "../format";
import { useHrError } from "../HrShared";
import { DeviceUsers } from "./DeviceUsers";
import { Loaded } from "./Loaded";
import {
  RecordActions,
  RecordDialog,
  useRecordForm,
  type RecordSettle,
} from "./RecordEditor";
import { sameValue } from "./ruleVersions";
import { useSettingsWords } from "./useSettingsWords";
import { Workplaces } from "./Workplaces";

interface DeviceRow {
  readonly id: string;
  readonly name: string;
  readonly serial: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly lastImportAt: number | null;
  readonly version: number;
}

/** The fingerprint terminals of each workplace, and whose number is whose. */
export function ClockDevices() {
  return (
    <Workplaces surface="clock-devices">
      {(siteId) => <SiteDevices siteId={siteId} />}
    </Workplaces>
  );
}

function SiteDevices({ siteId }: { readonly siteId: string }) {
  const { t, date } = useSettingsWords();
  const { timezone } = useHrAccess();
  const outcome = useQuery(hrRefs.clockDevices, { warehouseId: siteId });
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  // Forward opens the device this history entry belonged to.
  const last = useRef<{ id: string | null }>({ id: null });
  const [people, setPeople] = useState<DeviceRow | null>(null);
  const open = (id: string | null) => {
    last.current = { id };
    setEditing({ id });
  };
  return (
    <Loaded<{ readonly ok: true; readonly items: readonly DeviceRow[] }>
      outcome={outcome}
    >
      {({ items }) => {
        const row = items.find((item) => item.id === editing?.id);
        return (
          <section aria-label={t("row.devices")} className="space-y-2">
            {items.length === 0 ? (
              <EmptyState
                icon={<FingerprintPattern />}
                title={t("device.none")}
              />
            ) : (
              <RowList flush>
                {items.map((item) => (
                  <ListRow
                    key={item.id}
                    leading={
                      <FingerprintPattern
                        aria-hidden="true"
                        className="size-5 shrink-0 text-muted"
                      />
                    }
                    title={item.name}
                    facts={[
                      item.serial,
                      ...(item.lastImportAt === null || timezone === undefined
                        ? []
                        : [
                            t("device.lastRead", {
                              date: date(
                                businessDateIn(item.lastImportAt, timezone),
                              ),
                            }),
                          ]),
                    ].join(" · ")}
                    status={
                      item.status === "ACTIVE" ? null : (
                        <StatusBadge tone="muted" label={t("device.off")} />
                      )
                    }
                    arrow={false}
                    onOpen={() => open(item.id)}
                    actions={
                      <IconButton
                        label={t("device.people", { name: item.name })}
                        onClick={() => setPeople(item)}
                      >
                        <UsersRound aria-hidden="true" />
                      </IconButton>
                    }
                  />
                ))}
              </RowList>
            )}
            <Button
              type="button"
              variant="ghost"
              className="-ml-2 px-2"
              onClick={() => open(null)}
            >
              <Plus aria-hidden="true" />
              {t("device.add")}
            </Button>
            <RecordDialog
              open={editing !== null}
              onOpenChange={(next) => setEditing(next ? last.current : null)}
              title={t(row === undefined ? "device.add" : "device.edit")}
            >
              {(settle) => <DeviceForm {...settle} siteId={siteId} row={row} />}
            </RecordDialog>
            <DeviceUsers
              siteId={siteId}
              device={people}
              onClose={() => setPeople(null)}
            />
          </section>
        );
      }}
    </Loaded>
  );
}

function DeviceForm({
  siteId,
  row: opened,
  ...settle
}: RecordSettle & {
  readonly siteId: string;
  readonly row: DeviceRow | undefined;
}) {
  const { t } = useSettingsWords();
  const message = useHrError();
  const id = useId();
  const save = useMutation(hrRefs.saveClockDevice);
  // The version this editor opened; a change made meanwhile is refused.
  const [row] = useState(opened);
  const [initial] = useState(() => ({
    name: row?.name ?? "",
    serial: row?.serial ?? "",
    on: (row?.status ?? "ACTIVE") === "ACTIVE",
  }));
  const [draft, setDraft] = useState(initial);
  const form = useRecordForm({
    ...settle,
    target: `clock-device:${siteId}:${row?.id ?? "new"}`,
    version: row?.version ?? 0,
    dirty: !sameValue(draft, initial),
    discard: () => setDraft(initial),
  });
  const { write, errors, setErrors } = form;
  const change = (next: Partial<typeof initial>) => {
    form.touch();
    setDraft({ ...draft, ...next });
  };
  const submit = () => {
    const missing = {
      ...(draft.name.trim() === ""
        ? { name: message("DEVICE_NAME_INVALID") }
        : {}),
      ...(draft.serial.trim() === ""
        ? { serial: message("DEVICE_SERIAL_INVALID") }
        : {}),
    };
    setErrors(missing);
    if (Object.keys(missing).length > 0) {
      document
        .getElementById(`${id}-${"name" in missing ? "name" : "serial"}`)
        ?.focus();
      return;
    }
    form.send((requestId) =>
      save({
        requestId,
        warehouseId: siteId,
        ...(row === undefined ? {} : { deviceId: row.id }),
        expectedVersion: row?.version ?? 0,
        name: draft.name.trim(),
        serial: draft.serial.trim(),
        status: draft.on ? "ACTIVE" : "INACTIVE",
      } as never),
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
      <FormField
        id={`${id}-name`}
        label={t("device.name")}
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
      <FormField
        id={`${id}-serial`}
        label={t("device.serial")}
        required
        hint={t("device.serialHint")}
        error={errors.serial}
      >
        {(field) => (
          <Input
            {...field}
            value={draft.serial}
            maxLength={60}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={write.locked}
            onChange={(event) => change({ serial: event.target.value })}
          />
        )}
      </FormField>
      {row === undefined ? null : (
        <div className="flex min-h-touch items-center justify-between gap-4 text-sm text-text">
          {t("device.on")}
          <AnimatedToggle
            checked={draft.on}
            disabled={write.locked}
            label={t("device.on")}
            onChange={(on) => change({ on })}
          />
        </div>
      )}
      <RecordActions form={form} />
    </form>
  );
}
