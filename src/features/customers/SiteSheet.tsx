"use client";

import { useMutation } from "@/lib/convex/react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef } from "react";
import { useSiteText } from "@/components/customers/useSiteText";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  PLACE_LIMITS,
  UNLOADING,
  VEHICLES,
  siteName,
  type SiteInput,
  type Unloading,
  type Vehicle,
} from "../../../convex/model/customers/places";
import {
  CustomerRecordSheet,
  RecordForm,
  RemoveRecord,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import type { Contact, Site } from "./customerRecords";
import { FillWithAi, useFillWithAi } from "./FillWithAi";
import { isRemovedLink, LinkSelect } from "./LinkSelect";
import { useCustomerCommand } from "./useCustomerCommand";

const ADDRESS = [
  "line",
  "subdistrict",
  "district",
  "province",
  "postcode",
] as const;
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
type TextField = "label" | (typeof ADDRESS)[number] | "mapUrl" | "siteRules";

interface Hours {
  readonly key: string;
  readonly days: readonly number[];
  readonly from: string;
  readonly to: string;
}
type Form = Readonly<Record<TextField, string>> & {
  readonly hours: readonly Hours[];
  readonly maxVehicle: string;
  readonly bookAheadHours: string;
  readonly unloading: string;
  readonly receivingContactId: string;
  readonly isDefault: boolean;
};
type Row = Partial<Site> & { readonly version: number };

const hoursOf = (site: SiteInput, prefix: string): readonly Hours[] =>
  (site.receivingHours ?? []).map((range, index) => ({
    key: `${prefix}-${index}`,
    days: range.days,
    from: range.from,
    to: range.to,
  }));
const toForm = (site: Row): Form => ({
  label: site.label ?? "",
  line: site.line ?? "",
  subdistrict: site.subdistrict ?? "",
  district: site.district ?? "",
  province: site.province ?? "",
  postcode: site.postcode ?? "",
  mapUrl: site.mapUrl ?? "",
  siteRules: site.siteRules ?? "",
  hours: hoursOf(site, "saved"),
  maxVehicle: site.maxVehicle ?? "",
  bookAheadHours:
    site.bookAheadHours === undefined ? "" : String(site.bookAheadHours),
  unloading: site.unloading ?? "",
  receivingContactId: site.receivingContactId ?? "",
  isDefault: site.isDefault ?? false,
});
const fromForm = (form: Form) => {
  const text = (["label", ...ADDRESS, "mapUrl", "siteRules"] as const).flatMap(
    (field) => (form[field].trim() ? [[field, form[field]] as const] : []),
  );
  return {
    ...(Object.fromEntries(text) as Partial<Record<TextField, string>>),
    ...(form.hours.length
      ? {
          receivingHours: form.hours.map(({ days, from, to }) => ({
            days: [...days],
            from,
            to,
          })),
        }
      : {}),
    ...(form.maxVehicle ? { maxVehicle: form.maxVehicle as Vehicle } : {}),
    ...(form.bookAheadHours.trim()
      ? { bookAheadHours: Number(form.bookAheadHours) }
      : {}),
    ...(form.unloading ? { unloading: form.unloading as Unloading } : {}),
    ...(form.receivingContactId
      ? {
          receivingContactId: form.receivingContactId as Id<"customerContacts">,
        }
      : {}),
    isDefault: form.isDefault,
  };
};

export interface SiteFormProps {
  readonly customerId: Id<"customers">;
  /** Absent: a new site. Without a `siteId`: the address on the profile. */
  readonly site: Site | undefined;
  readonly contacts: readonly Contact[];
  /** The first site is always the default. */
  readonly first: boolean;
}

export function SiteSheet({
  control,
  ...form
}: RecordSheetProps<SiteFormProps>) {
  const t = useTranslations("CustomerProfile.places");
  return (
    <CustomerRecordSheet
      {...control}
      title={t(form.site ? "editSite" : "addSite")}
    >
      <SiteForm {...form} />
    </CustomerRecordSheet>
  );
}

function SiteForm({ customerId, site, contacts, first }: SiteFormProps) {
  const t = useTranslations("CustomerProfile.places");
  const words = useTranslations("CustomerWork.site");
  const siteText = useSiteText();
  const id = useId();
  const save = useMutation(api.customers.places.saveCustomerSite);
  const remove = useMutation(api.customers.places.removeCustomerSite);
  const command = useCustomerCommand(
    `site:${customerId}:${site?.siteId ?? "new"}`,
  );
  const draft = useRecordDraft<Row, Form>(site ?? { version: 0 }, toForm);
  const { form, set, dirty, version, reset } = draft;
  const added = useRef(0);
  const fill = useFillWithAi({
    customerId,
    target: "SITE",
    onFill: ({ site: proposed }) => {
      if (!proposed) return false;
      added.current += 1;
      const stated = {
        ...Object.fromEntries(
          (["label", ...ADDRESS, "siteRules"] as const).flatMap((field) =>
            proposed[field] ? [[field, proposed[field]]] : [],
          ),
        ),
        ...(proposed.receivingHours?.length
          ? { hours: hoursOf(proposed, `ai-${added.current}`) }
          : {}),
        ...(proposed.maxVehicle ? { maxVehicle: proposed.maxVehicle } : {}),
        ...(proposed.unloading ? { unloading: proposed.unloading } : {}),
        ...(proposed.bookAheadHours === undefined
          ? {}
          : { bookAheadHours: String(proposed.bookAheadHours) }),
      };
      set(stated);
      return Object.keys(stated).length > 0;
    },
  });
  const receivers = contacts.flatMap((contact) =>
    contact.contactId
      ? [
          {
            value: contact.contactId as string,
            label:
              [contact.name, contact.phone].filter(Boolean).join(" · ") ||
              (contact.email ?? ""),
          },
        ]
      : [],
  );
  const receiverRemoved = isRemovedLink(form.receivingContactId, receivers);
  const error = (field: string) =>
    command.failure?.code === "FIELD_INVALID" && command.failure.field === field
      ? t(`fieldErrors.${field as "label"}`)
      : undefined;
  const bookingInvalid =
    form.bookAheadHours.trim() !== "" &&
    !(
      Number.isInteger(Number(form.bookAheadHours)) &&
      Number(form.bookAheadHours) >= 1 &&
      Number(form.bookAheadHours) <= PLACE_LIMITS.bookAheadHours
    );
  const hoursInvalid = form.hours.some(
    ({ days, from, to }) => !days.length || !from || !to || from >= to,
  );
  const hoursError = hoursInvalid
    ? t("fieldErrors.receivingHours")
    : error("receivingHours");
  const setHours = (key: string, change: Partial<Hours>) =>
    set({
      hours: form.hours.map((range) =>
        range.key === key ? { ...range, ...change } : range,
      ),
    });
  const textField = (field: TextField) => (
    <FormField
      key={field}
      id={`${id}-${field}`}
      label={t(`fields.${field}`)}
      error={error(field)}
    >
      {(props) => (
        <Input
          {...props}
          autoComplete="off"
          maxLength={
            field === "postcode"
              ? PLACE_LIMITS.postcode
              : field === "mapUrl"
                ? PLACE_LIMITS.url
                : PLACE_LIMITS.text
          }
          {...(field === "postcode" ? { inputMode: "numeric" as const } : {})}
          {...(field === "mapUrl"
            ? { inputMode: "url" as const, placeholder: "https://" }
            : {})}
          value={form[field]}
          onChange={(event) => set({ [field]: event.target.value })}
        />
      )}
    </FormField>
  );
  return (
    <RecordForm
      dirty={dirty || fill.dirty}
      discard={() => {
        fill.discard();
        reset();
      }}
      command={command}
      latest={draft}
      locked={fill.asking}
      savable={
        dirty &&
        !bookingInvalid &&
        !hoursInvalid &&
        !receiverRemoved &&
        (form.label.trim() !== "" || form.line.trim() !== "")
      }
      secondary={
        site?.siteId ? (
          <RemoveRecord
            scope={`site:${site.siteId}`}
            label={t("removeSite")}
            title={t("removeSiteTitle", { name: siteName(site) })}
            body={t("removeSiteBody")}
            content={["remove-site", site.siteId, version]}
            remove={(requestId) =>
              remove({
                requestId,
                customerId,
                siteId: site.siteId!,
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
          ...(site?.siteId ? { siteId: site.siteId } : {}),
          ...(site && !site.siteId ? { fromProfile: true } : {}),
          ...fromForm(form),
        };
        command.run(args, (requestId) => save({ ...args, requestId }), done);
      }}
    >
      <FillWithAi fill={fill} />
      {textField("label")}
      {textField("line")}
      <div className="grid gap-4 sm:grid-cols-2">
        {ADDRESS.slice(1).map((field) => textField(field))}
      </div>
      {textField("mapUrl")}
      <div className="space-y-2">
        <p className="text-xs font-medium">{t("fields.hours")}</p>
        <ul className="space-y-3">
          {form.hours.map((range, index) => (
            <li
              key={range.key}
              className="space-y-2 rounded-lg border border-border p-3"
            >
              <div
                role="group"
                aria-label={t("hoursDays", { number: index + 1 })}
                className="flex flex-wrap gap-x-3"
              >
                {WEEKDAYS.map((day) => (
                  <CheckboxField
                    key={day}
                    label={siteText.day(day)}
                    checked={range.days.includes(day)}
                    onChange={(event) =>
                      setHours(range.key, {
                        days: event.target.checked
                          ? [...range.days, day].sort((a, b) => a - b)
                          : range.days.filter((entry) => entry !== day),
                      })
                    }
                  />
                ))}
              </div>
              <div className="flex items-end gap-2">
                {(["from", "to"] as const).map((edge) => (
                  <FormField
                    key={edge}
                    id={`${id}-${range.key}-${edge}`}
                    label={t(`fields.${edge}`)}
                    className="flex-1"
                  >
                    {(props) => (
                      <Input
                        {...props}
                        type="time"
                        value={range[edge]}
                        onChange={(event) =>
                          setHours(range.key, { [edge]: event.target.value })
                        }
                      />
                    )}
                  </FormField>
                ))}
                <IconButton
                  variant="ghost"
                  label={t("removeHours", { number: index + 1 })}
                  onClick={() =>
                    set({
                      hours: form.hours.filter(
                        (entry) => entry.key !== range.key,
                      ),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
        {hoursError ? (
          <p className="text-xs text-danger" role="alert">
            {hoursError}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={form.hours.length >= PLACE_LIMITS.hours}
          onClick={() => {
            added.current += 1;
            set({
              hours: [
                ...form.hours,
                {
                  key: `new-${added.current}`,
                  days: form.hours.at(-1)?.days ?? [1, 2, 3, 4, 5],
                  from: form.hours.length ? "13:00" : "08:00",
                  to: form.hours.length ? "16:00" : "11:00",
                },
              ],
            });
          }}
        >
          <Plus aria-hidden="true" />
          {t("addHours")}
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormSelect
          label={t("fields.maxVehicle")}
          placeholder={t("unset")}
          emptyLabel={t("unset")}
          value={form.maxVehicle}
          onValueChange={(maxVehicle) => set({ maxVehicle })}
          options={[
            { value: "", label: t("unset") },
            ...VEHICLES.map((value) => ({
              value,
              label: siteText.vehicle(value),
            })),
          ]}
        />
        <FormField
          id={`${id}-booking`}
          label={t("fields.bookAheadHours")}
          error={
            bookingInvalid
              ? t("fieldErrors.bookAheadHours")
              : error("bookAheadHours")
          }
        >
          {(props) => (
            <Input
              {...props}
              inputMode="numeric"
              autoComplete="off"
              value={form.bookAheadHours}
              onChange={(event) => set({ bookAheadHours: event.target.value })}
            />
          )}
        </FormField>
      </div>
      <FormSelect
        label={t("fields.unloading")}
        placeholder={t("unset")}
        emptyLabel={t("unset")}
        value={form.unloading}
        onValueChange={(unloading) => set({ unloading })}
        options={[
          { value: "", label: t("unset") },
          ...UNLOADING.map((value) => ({
            value,
            label: words(`unloading.${value}`),
          })),
        ]}
      />
      <FormField
        id={`${id}-rules`}
        label={t("fields.siteRules")}
        hint={t("siteRulesHint")}
        error={error("siteRules")}
      >
        {(props) => (
          <Textarea
            {...props}
            maxLength={PLACE_LIMITS.rules}
            value={form.siteRules}
            onChange={(event) => set({ siteRules: event.target.value })}
          />
        )}
      </FormField>
      <LinkSelect
        label={t("fields.receivingContact")}
        none={t("unset")}
        value={form.receivingContactId}
        onChange={(receivingContactId) => set({ receivingContactId })}
        error={
          receiverRemoved
            ? t("fieldErrors.receivingContactId")
            : error("receivingContactId")
        }
        current={t("removedContact")}
        options={receivers}
      />
      {first || site?.isDefault ? null : (
        <CheckboxField
          label={t("fields.isDefault")}
          description={t("defaultHint")}
          checked={form.isDefault}
          onChange={(event) => set({ isDefault: event.target.checked })}
        />
      )}
    </RecordForm>
  );
}
