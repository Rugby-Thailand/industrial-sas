"use client";

import { Plus, Trash2, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import { NumberBox, TextLine } from "@/features/storageKit";
import {
  CARRIER_LIMITS,
  isCarrierHours,
  isCarrierPage,
  NUMBER_HERE,
  sameCarriers,
  type Carrier,
} from "../../../../convex/model/stock/carriers";

/** In place of an id: the company that is being added. */
const NEW = "new";

/** Who drives the trucks: a name, its page, and how long it usually takes. */
export function Carriers({
  carriers,
  onChange,
}: {
  readonly carriers: readonly Carrier[];
  /** Left out for somebody who may not change them. */
  readonly onChange?: ((carriers: readonly Carrier[]) => void) | undefined;
}) {
  const t = useTranslations("PalletsOffice.trucks");
  const id = useId();
  const [open, setOpen] = useState<string>();
  /** In its place, or at the end. Only one is the usual one. */
  const keep = (carrier: Carrier) => {
    setOpen(undefined);
    const others = carriers.map((one) => {
      if (one.id === carrier.id) return carrier;
      if (!carrier.usual) return one;
      const { usual: _, ...rest } = one;
      return rest;
    });
    const next = carriers.some((one) => one.id === carrier.id)
      ? others
      : [...others, carrier];
    if (!sameCarriers(next, carriers)) onChange?.(next);
  };
  const form = (carrier: Carrier | undefined) => (
    <CarrierForm
      key={carrier?.id ?? NEW}
      carrier={carrier}
      // The first one is most likely the one they always use.
      first={carriers.length === 0}
      others={carriers
        .filter((one) => one !== carrier)
        .map((one) => one.name.trim().toLowerCase())}
      onSave={keep}
      onRemove={
        carrier
          ? () => {
              setOpen(undefined);
              onChange?.(carriers.filter((one) => one !== carrier));
            }
          : undefined
      }
    />
  );
  if (!carriers.length && !onChange) return null;
  return (
    <section aria-labelledby={id} className="pt-2">
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("carriers")}
      </h2>
      {carriers.length ? (
        <RowList flush>
          {carriers.map((carrier) => (
            <ListRow
              key={carrier.id}
              leading={
                <Truck
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted"
                />
              }
              title={carrier.name}
              facts={[
                carrier.hours === undefined
                  ? null
                  : t("takes", { hours: carrier.hours }),
                carrier.page === undefined ? null : t("hasPage"),
              ]
                .filter(Boolean)
                .join(" · ")}
              status={carrier.usual ? <Tag>{t("usual")}</Tag> : null}
              {...(onChange
                ? {
                    expanded: open === carrier.id,
                    onOpen: () =>
                      setOpen(open === carrier.id ? undefined : carrier.id),
                  }
                : {})}
              footer={open === carrier.id ? form(carrier) : null}
            />
          ))}
        </RowList>
      ) : open === NEW ? null : (
        <p className="text-sm text-muted">{t("noCarriers")}</p>
      )}
      {!onChange ? null : carriers.length >= CARRIER_LIMITS.carriers ? (
        <p className="text-sm text-muted">
          {t("mostCarriers", { most: CARRIER_LIMITS.carriers })}
        </p>
      ) : open === NEW ? (
        <div className="border-t border-border py-2">{form(undefined)}</div>
      ) : (
        <Button variant="ghost" onClick={() => setOpen(NEW)}>
          <Plus aria-hidden="true" />
          {t("addCarrier")}
        </Button>
      )}
    </section>
  );
}

function CarrierForm({
  carrier,
  first,
  others,
  onSave,
  onRemove,
}: {
  readonly carrier: Carrier | undefined;
  readonly first: boolean;
  /** The names that are taken. */
  readonly others: readonly string[];
  readonly onSave: (carrier: Carrier) => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsOffice.trucks");
  const was = {
    name: carrier?.name ?? "",
    page: carrier?.page ?? "",
    hours: carrier?.hours ?? null,
    usual: carrier ? carrier.usual === true : first,
  };
  const [draft, setDraft] = useState(was);
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fill = (set: Partial<typeof was>) =>
    setDraft((now) => ({ ...now, ...set }));
  useNavigationDraft({
    dirty: (Object.keys(was) as (keyof typeof was)[]).some(
      (key) => draft[key] !== was[key],
    ),
    pending: false,
    discard: () => setDraft(was),
  });
  const name = draft.name.trim();
  const page = draft.page.trim();
  const { hours, usual } = draft;
  const wrong = {
    name: !name || others.includes(name.toLowerCase()),
    page: page !== "" && !isCarrierPage(page),
    hours: hours !== null && !isCarrierHours(hours),
  };
  return (
    <form
      ref={form}
      noValidate
      aria-label={
        carrier ? t("changeCarrier", { company: was.name }) : t("newCarrier")
      }
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (
          Object.values(wrong).some(Boolean) ||
          // A number that nobody can read stays there with its own message.
          form.current?.querySelector("[data-unclear]")
        )
          return;
        onSave({
          id: carrier?.id ?? crypto.randomUUID(),
          name,
          ...(page ? { page } : {}),
          ...(hours === null ? {} : { hours }),
          ...(usual ? { usual } : {}),
        });
      }}
    >
      <TextLine
        label={t("carrierName")}
        value={draft.name}
        maxLength={CARRIER_LIMITS.name}
        onValueChange={(next) => fill({ name: next })}
        error={
          tried && wrong.name ? t(name ? "nameTaken" : "needsName") : undefined
        }
      />
      <NumberBox
        label={t("carrierHours")}
        value={hours}
        onChange={(next) => fill({ hours: next })}
        error={
          tried && wrong.hours
            ? t("needsHours", { most: CARRIER_LIMITS.hours })
            : undefined
        }
      />
      <TextLine
        label={t("carrierPage")}
        value={draft.page}
        maxLength={CARRIER_LIMITS.page}
        onValueChange={(next) => fill({ page: next })}
        hint={t("carrierPageHint", { here: NUMBER_HERE })}
        error={tried && wrong.page ? t("needsPage") : undefined}
      />
      <CheckboxField
        checked={usual}
        onChange={(event) => fill({ usual: event.target.checked })}
        label={t("carrierUsual")}
      />
      <div className="flex items-center gap-2 [--button-height:2.25rem]">
        <Button type="submit">{t("saveCarrier")}</Button>
        {onRemove ? (
          <IconButton
            label={t("removeCarrier", { company: was.name })}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </form>
  );
}
