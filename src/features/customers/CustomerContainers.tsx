"use client";

import { useMutation } from "@/lib/convex/react";
import { ArrowDownToLine, ArrowUpFromLine, Pencil, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { SectionCard } from "@/components/ui/SectionCard";
import { Timeline } from "@/components/ui/Timeline";
import {
  CONTAINER_OWNERS,
  RECORD_LIMITS,
  type ContainerOwner,
} from "../../../convex/model/customers/records";
import {
  CustomerRecordSheet,
  RecordForm,
  RemoveRecord,
  useHeldRecordEditor,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import type { Container } from "./customerRecords";
import { useCustomerCommand } from "./useCustomerCommand";

type Direction = "IN" | "OUT";

/**
 * Racks, boxes and pallets one side lends the other: how many are held, and
 * the last movements. A movement is always recorded, never typed over.
 */
export function ContainersCard({
  customerId,
  containers,
  canEdit,
  hideEmpty = false,
}: {
  readonly customerId: Id<"customers">;
  readonly containers: readonly Container[];
  readonly canEdit: boolean;
  /** Show nothing without containers, once no panel is open. */
  readonly hideEmpty?: boolean;
}) {
  const t = useTranslations("CustomerProfile.containers");
  const format = useFormatter();
  const find = (containerId: string) =>
    containers.find((container) => container.containerId === containerId);
  const editor = useHeldRecordEditor(find);
  const mover = useHeldRecordEditor(
    ({ containerId }: { containerId: string; direction: Direction }) =>
      find(containerId),
  );
  const moved = mover.row;
  if (
    hideEmpty &&
    !containers.length &&
    !editor.control.open &&
    !mover.control.open
  )
    return null;
  return (
    <SectionCard
      title={t("title")}
      actions={
        canEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => editor.edit(null)}
          >
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        ) : null
      }
    >
      {containers.length ? (
        <ul
          className="divide-y divide-border"
          data-testid="customer-containers"
        >
          {containers.map((container) => (
            <li
              key={container.containerId}
              className="space-y-2 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm leading-5 font-medium wrap-anywhere">
                    {container.name}
                  </h3>
                  <p className="text-xs text-muted">
                    {t(`owner.${container.owner}`)}
                  </p>
                </div>
                <p className="text-lg leading-6 font-semibold tabular-nums">
                  {format.number(container.balance)}
                </p>
                {canEdit ? (
                  <IconButton
                    variant="ghost"
                    label={t("editNamed", { name: container.name })}
                    onClick={() => editor.edit(container.containerId)}
                  >
                    <Pencil aria-hidden="true" />
                  </IconButton>
                ) : null}
              </div>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  {(["IN", "OUT"] as const).map((direction) => (
                    <Button
                      key={direction}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        mover.edit({
                          containerId: container.containerId,
                          direction,
                        })
                      }
                    >
                      {direction === "IN" ? (
                        <ArrowDownToLine aria-hidden="true" />
                      ) : (
                        <ArrowUpFromLine aria-hidden="true" />
                      )}
                      {t(`move.${container.owner}.${direction}`)}
                    </Button>
                  ))}
                </div>
              ) : null}
              {container.moves.length ? (
                <Disclosure plain label={t("moves")}>
                  <Timeline
                    items={container.moves.map((move) => ({
                      id: move.moveId,
                      at: move.createdAt,
                      time: format.dateTime(move.createdAt, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }),
                      title: `${t(`move.${container.owner}.${move.direction}`)} ${format.number(move.quantity)}`,
                      detail: [
                        t("balanceAfter", { count: move.balanceAfter }),
                        move.reference,
                        move.createdBy,
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    }))}
                  />
                </Disclosure>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("empty")}</p>
      )}
      {canEdit ? (
        <>
          <ContainerSheet
            control={editor.control}
            customerId={customerId}
            container={editor.row}
          />
          {moved && mover.key ? (
            <CustomerRecordSheet
              {...mover.control}
              title={`${t(`move.${moved.owner}.${mover.key.direction}`)} · ${moved.name}`}
              description={t("balanceNow", { count: moved.balance })}
            >
              <MoveForm
                customerId={customerId}
                container={moved}
                direction={mover.key.direction}
              />
            </CustomerRecordSheet>
          ) : null}
        </>
      ) : null}
    </SectionCard>
  );
}

export function ContainerSheet({
  control,
  customerId,
  container,
}: RecordSheetProps<{
  readonly customerId: Id<"customers">;
  /** Absent: a new container type. */
  readonly container: Container | undefined;
}>) {
  const t = useTranslations("CustomerProfile.containers");
  return (
    <CustomerRecordSheet
      {...control}
      title={t(container ? "edit" : "add")}
      {...(container ? {} : { description: t("hint") })}
    >
      <ContainerForm customerId={customerId} container={container} />
    </CustomerRecordSheet>
  );
}

function ContainerForm({
  customerId,
  container,
}: {
  readonly customerId: Id<"customers">;
  readonly container: Container | undefined;
}) {
  const t = useTranslations("CustomerProfile.containers");
  const common = useTranslations("CustomerProfile");
  const id = useId();
  const save = useMutation(api.customers.records.saveCustomerContainer);
  const remove = useMutation(api.customers.records.removeCustomerContainer);
  const command = useCustomerCommand(
    `container:${customerId}:${container?.containerId ?? "new"}`,
  );
  const draft = useRecordDraft<
    Partial<Container> & { readonly version: number },
    { readonly name: string; readonly owner: ContainerOwner }
  >(container ?? { version: 0 }, (row) => ({
    name: row.name ?? "",
    owner: row.owner ?? "CUSTOMER",
  }));
  const { form, set, dirty, version, reset } = draft;
  return (
    <RecordForm
      dirty={dirty}
      discard={reset}
      command={command}
      latest={draft}
      savable={dirty && form.name.trim() !== ""}
      secondary={
        container ? (
          <RemoveRecord
            scope={`container:${container.containerId}`}
            label={t("remove")}
            title={t("removeTitle", { name: container.name })}
            // What is still out has to come back first.
            blocked={
              container.balance === 0
                ? undefined
                : common("errors.CONTAINER_NOT_EMPTY")
            }
            content={["remove-container", container.containerId, version]}
            remove={(requestId) =>
              remove({
                requestId,
                customerId,
                containerId: container.containerId,
                expectedVersion: version,
              })
            }
          />
        ) : undefined
      }
      onSubmit={(done) => {
        const args = {
          customerId,
          expectedVersion: version,
          ...(container ? { containerId: container.containerId } : {}),
          ...form,
        };
        command.run(args, (requestId) => save({ ...args, requestId }), done);
      }}
    >
      <FormField
        id={`${id}-name`}
        label={t("name")}
        required
        hint={t("nameHint")}
        error={
          command.failure?.field === "name" &&
          command.failure.code === "FIELD_INVALID"
            ? t("nameError")
            : undefined
        }
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            maxLength={RECORD_LIMITS.containerName}
            value={form.name}
            onChange={(event) => set({ name: event.target.value })}
          />
        )}
      </FormField>
      <FormSelect
        label={t("ownerLabel")}
        placeholder={t("ownerLabel")}
        emptyLabel=""
        // The balance means the opposite for the other owner.
        disabled={container !== undefined}
        value={form.owner}
        onValueChange={(owner) => set({ owner: owner as ContainerOwner })}
        options={CONTAINER_OWNERS.map((owner) => ({
          value: owner,
          label: t(`owner.${owner}`),
        }))}
      />
    </RecordForm>
  );
}

function MoveForm({
  customerId,
  container,
  direction,
}: {
  readonly customerId: Id<"customers">;
  readonly container: Container;
  readonly direction: Direction;
}) {
  const t = useTranslations("CustomerProfile.containers");
  const id = useId();
  const move = useMutation(api.customers.records.moveCustomerContainer);
  const command = useCustomerCommand(
    `container-move:${container.containerId}:${direction}`,
  );
  const [quantity, setQuantity] = useState("");
  const [reference, setReference] = useState("");
  // An unanswered movement is sent again exactly as it was, so it can't count
  // twice; after any answer the next one starts from the latest balance.
  const sent = useRef<{ key: string; expectedVersion: number } | null>(null);
  const count = Number(quantity);
  const lowers = (container.owner === "CUSTOMER") === (direction === "OUT");
  const error = !quantity.trim()
    ? undefined
    : !Number.isSafeInteger(count) || count < 1
      ? t("quantityError")
      : lowers && count > container.balance
        ? t("tooMany", { count: container.balance })
        : undefined;
  return (
    <RecordForm
      dirty={quantity.trim() !== "" || reference.trim() !== ""}
      discard={() => {
        setQuantity("");
        setReference("");
      }}
      command={command}
      savable={quantity.trim() !== "" && error === undefined}
      submitLabel={t("record")}
      onSubmit={(done) => {
        const content = {
          customerId,
          containerId: container.containerId,
          direction,
          quantity: count,
          ...(reference.trim() ? { reference } : {}),
        };
        const key = JSON.stringify(content);
        if (sent.current?.key !== key)
          sent.current = { key, expectedVersion: container.version };
        const { expectedVersion } = sent.current;
        command.run(
          content,
          async (requestId) => {
            const outcome = await move({
              ...content,
              requestId,
              expectedVersion,
            });
            sent.current = null;
            return outcome;
          },
          done,
        );
      }}
    >
      <FormField
        id={`${id}-quantity`}
        label={t("quantity")}
        required
        error={
          error ??
          (command.failure?.field === "quantity"
            ? t("quantityError")
            : undefined)
        }
      >
        {(field) => (
          <Input
            {...field}
            inputMode="numeric"
            autoComplete="off"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        )}
      </FormField>
      <FormField
        id={`${id}-reference`}
        label={t("reference")}
        error={
          command.failure?.field === "reference"
            ? t("referenceError")
            : undefined
        }
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            maxLength={RECORD_LIMITS.title}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        )}
      </FormField>
    </RecordForm>
  );
}
