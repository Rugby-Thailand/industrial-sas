"use client";

import { ExternalLink, MapPin, Pencil, Plus, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, type Ref } from "react";
import { useSiteText } from "@/components/customers/useSiteText";
import { Button } from "@/components/ui/button";
import { EmailLink, PhoneLink } from "@/components/ui/ContactLink";
import { CopyButton } from "@/components/ui/CopyButton";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { IconButton } from "@/components/ui/IconButton";
import { SectionCard } from "@/components/ui/SectionCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tag } from "@/components/ui/Tag";
import { useBusinessClock } from "@/hooks/useBusinessClock";
import type { Id } from "../../../convex/_generated/dataModel";
import { addressLines, siteName } from "../../../convex/model/customers/places";
import { ContactSheet } from "./ContactSheet";
import { useHeldRecordEditor } from "./CustomerRecordSheet";
import type { Contact, Places, Site } from "./customerRecords";
import { SiteSheet } from "./SiteSheet";

const contactTitle = (contact: Contact) =>
  contact.name ?? contact.position ?? contact.phone ?? contact.email ?? "";

/** Who takes deliveries at a site: the one named, else a receiving role there. */
function receiverOf(site: Site, contacts: readonly Contact[]) {
  return (
    contacts.find(
      (contact) =>
        contact.contactId && contact.contactId === site.receivingContactId,
    ) ??
    contacts.find(
      (contact) =>
        contact.role === "RECEIVING" &&
        (!contact.siteId || contact.siteId === site.siteId),
    )
  );
}

/** Whether a site takes goods now; it alone follows the clock. */
function ReceivingNow({
  site,
  timezone,
}: {
  readonly site: Site;
  readonly timezone: string | undefined;
}) {
  const now = useSiteText().now(site, useBusinessClock(timezone));
  return now ? (
    <StatusBadge tone={now.open ? "success" : "muted"} label={now.text} />
  ) : null;
}

/** The address and what a driver needs to know, under a site's name. */
function SiteDetails({
  site,
  timezone,
}: {
  readonly site: Site;
  readonly timezone: string | undefined;
}) {
  const t = useTranslations("CustomerProfile.places");
  const words = useSiteText();
  const lines = addressLines(site);
  const addressText = useRef<HTMLSpanElement>(null);
  const hours = words.hours(site);
  const facts = [
    { id: "hours", label: t("fields.hours"), value: hours },
    {
      id: "vehicle",
      label: t("fields.maxVehicle"),
      value: site.maxVehicle && words.vehicle(site.maxVehicle),
    },
    { id: "booking", label: t("booking"), value: words.booking(site) },
    {
      id: "unloading",
      label: t("fields.unloading"),
      value: words.unloading(site),
    },
    {
      id: "rules",
      label: t("fields.siteRules"),
      value: site.siteRules && (
        <span className="whitespace-pre-line">{site.siteRules}</span>
      ),
    },
  ].flatMap(({ id, label, value }) => (value ? [{ id, label, value }] : []));
  return (
    <div className="space-y-3">
      <ReceivingNow site={site} timezone={timezone} />
      {lines.length ? (
        <p className="flex gap-2 text-sm text-text">
          <MapPin
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted"
          />
          <span ref={addressText} className="min-w-0 wrap-anywhere">
            {lines.map((line, index) => (
              <span key={index} className="block">
                {line}
              </span>
            ))}
          </span>
        </p>
      ) : null}
      {facts.length ? <DescriptionList items={facts} /> : null}
      {lines.length || site.mapUrl ? (
        <div className="-ml-2.5 flex flex-wrap items-center gap-1">
          {lines.length ? (
            <CopyButton
              text={lines.join("\n")}
              label={t("copyAddress")}
              source={addressText}
            />
          ) : null}
          {site.mapUrl ? (
            <Button asChild variant="ghost" size="sm">
              <a href={site.mapUrl} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden="true" />
                {t("openMap")}
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Where the next delivery goes and who to call: the default site, its hours
 * today and the person who receives there. Hidden for a customer without any.
 */
export function DefaultSiteCard({
  places,
  timezone,
  instructions,
  onSeeAll,
  contactRef,
}: {
  readonly places: Places;
  readonly timezone: string | undefined;
  /** The profile's notes, shown as delivery instructions. */
  readonly instructions: string | undefined;
  readonly onSeeAll: () => void;
  readonly contactRef: Ref<HTMLDivElement>;
}) {
  const t = useTranslations("CustomerProfile.places");
  const site = places.sites[0];
  const receiver = site && receiverOf(site, places.contacts);
  const primary = places.contacts.find((contact) => contact.isPrimary);
  const people = [...new Set([receiver, primary])].filter(
    (contact) => contact !== undefined,
  );
  if (!site && !people.length && !instructions) return null;
  const more =
    places.sites.length > (site ? 1 : 0) ||
    places.contacts.length > people.length;
  return (
    <SectionCard
      title={site ? siteName(site) || t("deliveryTitle") : t("deliveryTitle")}
      {...(site ? { meta: t("defaultSite") } : {})}
      actions={
        more ? (
          <Button variant="link" onClick={onSeeAll}>
            {t("seeAll")}
          </Button>
        ) : null
      }
    >
      {site ? <SiteDetails site={site} timezone={timezone} /> : null}
      {people.length ? (
        <div
          ref={contactRef}
          tabIndex={-1}
          className={
            site
              ? "space-y-3 border-t border-border pt-3 outline-none"
              : "space-y-3 outline-none"
          }
        >
          {people.map((contact) => (
            <ContactLines
              key={contact.contactId ?? "profile"}
              contact={contact}
              role={t(
                contact === receiver ? "callReceiving" : `role.${contact.role}`,
              )}
            />
          ))}
        </div>
      ) : null}
      {instructions ? (
        <div className="border-t border-border pt-3">
          <h3 className="mb-1 text-sm font-medium">{t("instructions")}</h3>
          <p className="text-sm wrap-anywhere whitespace-pre-line">
            {instructions}
          </p>
        </div>
      ) : null}
    </SectionCard>
  );
}

function ContactLines({
  contact,
  role,
}: {
  readonly contact: Contact;
  readonly role: string;
}) {
  // Whatever is known comes first; the phone and email have their own lines.
  const [title, ...rest] = [contact.name, contact.position, role].filter(
    Boolean,
  );
  return (
    <div className="flex flex-col items-start gap-1 text-sm">
      <p className="min-w-0 wrap-anywhere">
        <span className="font-medium">{title}</span>
        {rest.length ? (
          <span className="text-muted">{` · ${rest.join(" · ")}`}</span>
        ) : null}
      </p>
      {contact.phone ? <PhoneLink value={contact.phone} /> : null}
      {contact.email ? <EmailLink value={contact.email} /> : null}
    </div>
  );
}

/** Every site and contact, for the Details tab. */
export function PlacesCards({
  customerId,
  places,
  timezone,
  canEdit,
  contactRef,
}: {
  readonly customerId: Id<"customers">;
  readonly places: Places;
  readonly timezone: string | undefined;
  readonly canEdit: boolean;
  readonly contactRef: Ref<HTMLDivElement>;
}) {
  const t = useTranslations("CustomerProfile.places");
  const { sites, contacts } = places;
  // The profile's own address and contact have no ID until they are edited.
  const siteKey = (entry: Site) => entry.siteId ?? "profile";
  const contactKey = (entry: Contact) => entry.contactId ?? "profile";
  const site = useHeldRecordEditor((key: string) =>
    sites.find((entry) => siteKey(entry) === key),
  );
  const contact = useHeldRecordEditor((key: string) =>
    contacts.find((entry) => contactKey(entry) === key),
  );
  const siteNames = new Map(
    sites.map((entry) => [entry.siteId, siteName(entry)]),
  );
  return (
    <>
      <SectionCard
        title={t("sites")}
        meta={sites.length > 1 ? String(sites.length) : undefined}
        actions={
          canEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => site.edit(null)}
            >
              <Plus aria-hidden="true" />
              {t("addSite")}
            </Button>
          ) : null
        }
      >
        {sites.length ? (
          <ul className="divide-y divide-border" data-testid="customer-sites">
            {sites.map((entry) => (
              <li
                key={siteKey(entry)}
                className="space-y-2 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex items-start gap-2">
                  <h3 className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm leading-6 font-medium wrap-anywhere">
                    {siteName(entry) || t("deliveryTitle")}
                    {entry.isDefault && sites.length > 1 ? (
                      <Tag tone="neutral">{t("defaultSite")}</Tag>
                    ) : null}
                  </h3>
                  {canEdit ? (
                    <IconButton
                      variant="ghost"
                      label={t("editNamed", {
                        name: siteName(entry) || t("deliveryTitle"),
                      })}
                      onClick={() => site.edit(siteKey(entry))}
                    >
                      <Pencil aria-hidden="true" />
                    </IconButton>
                  ) : null}
                </div>
                <SiteDetails site={entry} timezone={timezone} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("noSites")}</p>
        )}
      </SectionCard>
      <SectionCard
        title={t("contacts")}
        meta={contacts.length > 1 ? String(contacts.length) : undefined}
        actions={
          canEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => contact.edit(null)}
            >
              <Plus aria-hidden="true" />
              {t("addContact")}
            </Button>
          ) : null
        }
      >
        <div ref={contactRef} tabIndex={-1} className="outline-none">
          {contacts.length ? (
            <ul
              className="divide-y divide-border"
              data-testid="customer-contacts"
            >
              {contacts.map((entry) => (
                <li
                  key={contactKey(entry)}
                  className="flex items-start gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <ContactLines
                      contact={entry}
                      role={[
                        t(`role.${entry.role}`),
                        entry.siteId && siteNames.get(entry.siteId),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    />
                  </div>
                  {entry.isPrimary && contacts.length > 1 ? (
                    <Tag tone="neutral">
                      <Star aria-hidden="true" className="mr-1 inline size-3" />
                      {t("primary")}
                    </Tag>
                  ) : null}
                  {canEdit ? (
                    <IconButton
                      variant="ghost"
                      label={t("editNamed", { name: contactTitle(entry) })}
                      onClick={() => contact.edit(contactKey(entry))}
                    >
                      <Pencil aria-hidden="true" />
                    </IconButton>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{t("noContacts")}</p>
          )}
        </div>
      </SectionCard>
      {canEdit ? (
        <>
          <SiteSheet
            control={site.control}
            customerId={customerId}
            site={site.row}
            contacts={contacts}
            first={sites.length === 0}
          />
          <ContactSheet
            control={contact.control}
            customerId={customerId}
            contact={contact.row}
            sites={sites}
            first={contacts.length === 0}
          />
        </>
      ) : null}
    </>
  );
}
