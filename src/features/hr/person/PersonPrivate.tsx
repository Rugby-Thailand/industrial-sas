"use client";

import {
  Building2,
  Cake,
  CreditCard,
  Eye,
  EyeOff,
  Flag,
  HandHeart,
  Heart,
  History,
  IdCard,
  Landmark,
  Languages,
  Mail,
  Mailbox,
  Map,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  PhoneCall,
  Smile,
  UserRound,
  UsersRound,
  VenusAndMars,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import { formatBusinessDate, formatTime } from "../format";
import { HrInlineError, HrQueryState, useHrError } from "../HrShared";
import { FactRows, type Fact } from "./FactRows";
import { PaymentForm } from "./PaymentForm";
import { answer } from "./personData";
import { PersonDialog } from "./PersonDialog";
import {
  CONTACT,
  type PaymentAnswer,
  type ProfileAnswer,
  type ProfileKey,
} from "./privateFields";
import { ProfileForm } from "./ProfileForm";
import { useReveal, type MaskedField } from "./useReveal";
import { useSteady } from "./useSteady";

type Section = "personal" | "contact" | "payment";
type Row = readonly [key: string, icon: LucideIcon];

const PERSONAL_ROWS: readonly Row[] = [
  ["nickname", Smile],
  ["gender", VenusAndMars],
  ["birthDate", Cake],
  ["nationalId", IdCard],
  ["nationality", Flag],
  ["religion", HandHeart],
  ["maritalStatus", Heart],
];
const CONTACT_ICONS: Readonly<Record<(typeof CONTACT)[number], LucideIcon>> = {
  phone: Phone,
  email: Mail,
  lineId: MessageCircle,
  address: MapPin,
  province: Map,
  postalCode: Mailbox,
};
const EMERGENCY_ROWS: readonly Row[] = [
  ["emergencyName", UserRound],
  ["emergencyRelationship", UsersRound],
  ["emergencyPhone", PhoneCall],
];
const PAYMENT_ROWS: readonly Row[] = [
  ["method", Wallet],
  ["bankName", Landmark],
  ["accountNumber", CreditCard],
  ["accountName", UserRound],
  ["bankBranchCode", Building2],
];

/**
 * Private details: who the person is, how to reach them and how they are
 * paid. The server sends what identifies or reaches them as dots; one value
 * at a time is shown, and the look is recorded.
 */
export function PersonPrivate({ employeeId }: { readonly employeeId: string }) {
  const profileOutcome = useSteady(
    useQuery(hrRefs.employeeProfile, { employeeId }),
    employeeId,
  );
  const paymentOutcome = useSteady(
    useQuery(hrRefs.employeePayment, { employeeId }),
    employeeId,
  );
  const profile = answer<ProfileAnswer>(profileOutcome);
  const payment = answer<PaymentAnswer>(paymentOutcome);
  return (
    <HrQueryState outcome={profileOutcome}>
      {() => (
        <HrQueryState outcome={paymentOutcome}>
          {() =>
            profile === undefined || payment === undefined ? (
              <HrInlineError code="NOT_FOUND" />
            ) : (
              <PrivateDetails
                employeeId={employeeId}
                profile={profile}
                payment={payment}
              />
            )
          }
        </HrQueryState>
      )}
    </HrQueryState>
  );
}

function PrivateDetails({
  employeeId,
  profile,
  payment,
}: {
  readonly employeeId: string;
  readonly profile: ProfileAnswer;
  readonly payment: PaymentAnswer;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const rows = usePrivateRows(employeeId, profile, payment);
  // A form keeps the exact details and version it opened with. A change by
  // somebody else is announced inside it and never replaces what is typed.
  const [target, setTarget] = useState<{
    readonly section: Section;
    readonly profile: ProfileAnswer;
    readonly payment: PaymentAnswer;
  } | null>(null);
  // Forward reopens the form this entry belonged to.
  const last = useRef<Section>("personal");
  const open = (section: Section) => {
    last.current = section;
    setTarget({ section, profile, payment });
  };
  const stale =
    target !== null &&
    (target.section === "payment"
      ? target.payment.version !== payment.version
      : target.profile.version !== profile.version);
  return (
    <div
      className="grid gap-x-12 gap-y-6 lg:grid-cols-2"
      data-testid="hr-employee-profile"
    >
      <DetailGroup
        title={t("personal")}
        editLabel={t("editPersonal")}
        onEdit={() => open("personal")}
        testId="hr-employee-personal"
      >
        <Rows items={rows.personal} empty={t("noPersonal")} />
      </DetailGroup>
      <div className="grid content-start gap-y-6">
        <DetailGroup
          title={t("contact")}
          editLabel={t("editContact")}
          onEdit={() => open("contact")}
          testId="hr-employee-contact"
        >
          <Rows items={rows.contact} empty={t("noContact")} />
          <h3 className="pt-3 text-xs leading-5 font-medium text-muted">
            {t("emergency")}
          </h3>
          <Rows items={rows.emergency} empty={t("noEmergency")} />
        </DetailGroup>
        <DetailGroup
          title={t("payment")}
          editLabel={t("editPayment")}
          onEdit={() => open("payment")}
          testId="hr-employee-payment"
        >
          <Rows items={rows.payment} empty={t("noPayment")} />
        </DetailGroup>
      </div>
      <PersonDialog
        open={target !== null}
        title={target === null ? "" : t(`editTitle.${target.section}`)}
        description={target === null ? "" : t(`dialogHint.${target.section}`)}
        onOpenChange={(next) => (next ? open(last.current) : setTarget(null))}
      >
        {(form) => (
          <>
            {stale ? <Notice tone="warning" title={t("sessionStale")} /> : null}
            {target === null ? null : target.section === "payment" ? (
              <PaymentForm
                employeeId={employeeId}
                opened={target.payment}
                {...form}
              />
            ) : (
              <ProfileForm
                section={target.section}
                employeeId={employeeId}
                opened={target.profile}
                {...form}
              />
            )}
          </>
        )}
      </PersonDialog>
    </div>
  );
}

/** Every stored detail as a row; one that came as dots gets an eye button. */
function usePrivateRows(
  employeeId: string,
  { profile, masked: hidden, version }: ProfileAnswer,
  { payment, masked: hiddenPay, version: payVersion }: PaymentAnswer,
) {
  const t = useTranslations("Hr.employeeProfile");
  const locale = useLocale();
  const reveal = useReveal(employeeId, `${version}:${payVersion}`);
  const words = (key: string, value: string) =>
    key === "birthDate"
      ? formatBusinessDate(value, locale)
      : key === "gender" || key === "maritalStatus"
        ? t(`${key}Value.${value}`)
        : key === "method"
          ? t(`method.${value}`)
          : value;
  const rows = (
    list: readonly Row[],
    values: Readonly<Record<string, string | undefined>>,
    dots: readonly MaskedField[],
  ): Fact[] =>
    list.flatMap(([key, icon]) => {
      const value = values[key];
      if (value === undefined) return [];
      const label = t(`field.${key}`);
      const field = dots.find((one) => one === key);
      if (field === undefined)
        return [{ id: key, icon, label, value: words(key, value) }];
      const shown = reveal.shown[field];
      return [
        {
          id: key,
          icon,
          label,
          value: shown === undefined ? value : words(key, shown.value),
          note: <RevealNote reveal={reveal} field={field} />,
          action: (
            <IconButton
              label={t(shown === undefined ? "show" : "hide", {
                field: label,
              })}
              pending={reveal.pending === field}
              keepFocusWhilePending
              disabled={reveal.pending !== null && reveal.pending !== field}
              onClick={() =>
                shown === undefined
                  ? void reveal.show(field)
                  : reveal.hide(field)
              }
            >
              {shown === undefined ? (
                <Eye aria-hidden="true" />
              ) : (
                <EyeOff aria-hidden="true" />
              )}
            </IconButton>
          ),
        },
      ];
    });
  const name = (keys: readonly ProfileKey[]) =>
    keys.flatMap((key) => profile[key] ?? []).join(" ");
  const names = [
    {
      id: "fullName",
      icon: UserRound,
      label: t("fullName"),
      value: name(["title", "firstName", "lastName"]),
    },
    {
      id: "fullNameEn",
      icon: Languages,
      label: t("fullNameEn"),
      value: name(["firstNameEn", "lastNameEn"]),
    },
  ].filter(({ value }) => value !== "");
  return {
    personal: [...names, ...rows(PERSONAL_ROWS, profile, hidden)],
    contact: rows(
      CONTACT.map((key) => [key, CONTACT_ICONS[key]]),
      profile,
      hidden,
    ),
    emergency: rows(EMERGENCY_ROWS, profile, hidden),
    payment: rows(PAYMENT_ROWS, payment ?? {}, hiddenPay),
  };
}

/** Under a shown value: that the look was recorded. Or why it stays hidden. */
function RevealNote({
  reveal,
  field,
}: {
  readonly reveal: ReturnType<typeof useReveal>;
  readonly field: MaskedField;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  const message = useHrError();
  const shown = reveal.shown[field];
  if (shown !== undefined)
    return (
      <span
        role="status"
        className="flex items-center justify-end gap-1 text-xs leading-5 font-normal text-muted"
      >
        <History aria-hidden="true" className="size-3.5 shrink-0" />
        {t("lookRecorded", { time: formatTime(shown.at, locale, timezone) })}
      </span>
    );
  if (reveal.failed?.field !== field) return null;
  return (
    <span
      role="alert"
      className="block text-xs leading-5 font-normal text-danger"
    >
      {reveal.failed.code === undefined
        ? t("showFailed")
        : message(reveal.failed.code)}
    </span>
  );
}

function Rows({
  items,
  empty,
}: {
  readonly items: readonly Fact[];
  readonly empty: string;
}) {
  return items.length === 0 ? (
    <p className="py-2 text-sm leading-6 text-muted">{empty}</p>
  ) : (
    <FactRows items={items} />
  );
}

function DetailGroup({
  title,
  editLabel,
  onEdit,
  testId,
  children,
}: {
  readonly title: string;
  readonly editLabel: string;
  readonly onEdit: () => void;
  readonly testId: string;
  readonly children: ReactNode;
}) {
  const canEdit = useHrCan(HR_CODES.privateManage);
  return (
    <section data-testid={testId}>
      <SectionHeader
        title={title}
        actions={
          canEdit ? (
            <IconButton label={editLabel} onClick={onEdit}>
              <Pencil aria-hidden="true" />
            </IconButton>
          ) : undefined
        }
      />
      {children}
    </section>
  );
}
