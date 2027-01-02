"use client";

import { useMutation } from "@/lib/convex/react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { SectionCard } from "@/components/ui/SectionCard";
import { Tag } from "@/components/ui/Tag";
import { Textarea } from "@/components/ui/textarea";
import { TextLink } from "@/components/ui/TextLink";
import { Timeline } from "@/components/ui/Timeline";
import { ROUTES } from "@/lib/navigation";
import { RECORD_LIMITS } from "../../../convex/model/customers/records";
import {
  ConfirmRecordRemoval,
  CustomerRecordSheet,
  RecordForm,
  useRecordEditor,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import type { ActivityEvent } from "./customerRecords";
import { useCustomerCommand } from "./useCustomerCommand";

const eventKey = (event: ActivityEvent) =>
  event.kind === "NOTE"
    ? event.noteId
    : JSON.stringify([
        event.kind,
        event.at,
        "warehouseName" in event ? event.warehouseName : "",
        "factoryOrders" in event ? event.factoryOrders : "",
        "action" in event ? event.action : "",
      ]);

/** A key per event; two alike at the same moment are told apart by order. */
function eventKeys(events: readonly ActivityEvent[]) {
  const seen = new Map<string, number>();
  return events.map((event) => {
    const key = eventKey(event);
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count ? `${key}#${count}` : key;
  });
}

/** What happened for this customer lately, newest first. */
export function ActivityCard({
  events,
  customerId,
  canEdit,
}: {
  readonly events: readonly ActivityEvent[];
  readonly customerId: Id<"customers">;
  readonly canEdit: boolean;
}) {
  const t = useTranslations("CustomerProfile.activity");
  const format = useFormatter();
  const removeNote = useMutation(api.customers.records.removeCustomerNote);
  const removal = useRecordEditor<Id<"customerNotes">>();
  // Removing the last note must not take its question away mid-answer.
  if (events.length === 0 && !removal.control.open) return null;
  const keys = eventKeys(events);

  function describe(event: ActivityEvent) {
    switch (event.kind) {
      case "SCANNED":
      case "SHIPPED": {
        const rest = event.jobs - event.factoryOrders.length;
        const jobs = event.factoryOrders.join(", ");
        const place = "siteName" in event ? event.siteName : undefined;
        const reference =
          "shipmentRef" in event ? event.shipmentRef : undefined;
        return {
          title: t(
            `${event.kind === "SCANNED" ? "scanned" : "shipped"}${event.more ? "More" : ""}`,
            { count: event.jobs },
          ),
          detail: [
            rest > 0 ? t("jobsAndMore", { jobs, count: rest }) : jobs,
            place && t("to", { site: place }),
            reference && t("reference", { reference }),
            event.warehouseName,
          ]
            .filter(Boolean)
            .join(" · "),
        };
      }
      case "LINE_MESSAGE":
        return {
          title: (
            <span className="flex flex-wrap items-center gap-2">
              <TextLink
                href={`${ROUTES.customerLine}?${new URLSearchParams({ customerId, chat: event.chatId })}`}
              >
                {t("wrote", {
                  hasName: event.sender ? "yes" : "no",
                  name: event.sender ?? "",
                  what: event.messageKind,
                })}
              </TextLink>
              {event.waiting ? <Tag tone="warning">{t("waiting")}</Tag> : null}
            </span>
          ),
          detail: event.text ? (
            <span className="line-clamp-3">{event.text}</span>
          ) : null,
        };
      case "CHANGED": {
        const key = `changed.${event.action}` as "changed.customer.update";
        return {
          title: t.has(key) ? t(key) : t("changed.customer.update"),
          detail: [
            event.fields
              .map((field) => t(`field.${field as "name"}`))
              .join(", "),
            event.by,
          ]
            .filter(Boolean)
            .join(" · "),
        };
      }
      case "NOTE":
        return {
          title: t("note", {
            hasName: event.by ? "yes" : "no",
            name: event.by ?? "",
          }),
          detail: (
            <>
              <span className="text-sm text-text">{event.text}</span>
              {canEdit ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ml-2.5 block text-danger"
                  onClick={() => removal.edit(event.noteId)}
                >
                  {t("removeNote")}
                </Button>
              ) : null}
            </>
          ),
        };
    }
  }

  return (
    <SectionCard title={t("title")}>
      <Timeline
        testId="customer-activity"
        items={events.map((event, index) => ({
          id: keys[index]!,
          at: event.at,
          time: format.dateTime(event.at, {
            dateStyle: "medium",
            timeStyle: "short",
          }),
          ...describe(event),
        }))}
      />
      {removal.key ? (
        <ConfirmRecordRemoval
          scope={`note:${removal.key}`}
          control={removal.control}
          label={t("removeNote")}
          title={t("removeNoteTitle")}
          content={["remove-note", removal.key]}
          remove={(requestId) =>
            removeNote({ requestId, customerId, noteId: removal.key! })
          }
        />
      ) : null}
    </SectionCard>
  );
}

export function NoteSheet({
  control,
  customerId,
}: RecordSheetProps<{ readonly customerId: Id<"customers"> }>) {
  const t = useTranslations("CustomerProfile.activity");
  return (
    <CustomerRecordSheet
      {...control}
      title={t("addNote")}
      description={t("noteHint")}
    >
      <NoteForm customerId={customerId} />
    </CustomerRecordSheet>
  );
}

function NoteForm({ customerId }: { readonly customerId: Id<"customers"> }) {
  const t = useTranslations("CustomerProfile.activity");
  const id = useId();
  const add = useMutation(api.customers.records.addCustomerNote);
  const command = useCustomerCommand(`note:${customerId}`);
  const [text, setText] = useState("");
  return (
    <RecordForm
      dirty={text.trim() !== ""}
      discard={() => setText("")}
      command={command}
      onSubmit={(done) =>
        command.run(
          ["note", text],
          (requestId) => add({ customerId, requestId, text }),
          done,
        )
      }
    >
      <FormField id={id} label={t("noteText")}>
        {(field) => (
          <Textarea
            {...field}
            rows={5}
            maxLength={RECORD_LIMITS.note}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </FormField>
    </RecordForm>
  );
}
