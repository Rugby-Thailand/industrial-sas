"use client";

import { useAuth, useOrganizationList } from "@clerk/nextjs";
import { useMutation, useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { SelectControl } from "@/components/ui/SelectControl";
import { roleLabel } from "@/features/access";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { staffLineRefs } from "@/lib/convex/staffLineApi";

import {
  lineBrowser,
  linkErrorKey,
  oaChatUrl,
  valueOf,
} from "./staffLineShared";

type Organization = { readonly id: string; readonly name: string };

/**
 * `/line/link?ref=…`: the signed-in person confirms which organization
 * account their LINE links to, then returns to LINE's account-link page.
 */
export function LinkLineScreen({ linkRef }: { readonly linkRef: string }) {
  const t = useTranslations("StaffLine.link");
  const { orgId } = useAuth();
  const { userMemberships, setActive } = useOrganizationList({
    userMemberships: true,
  });
  const [switching, setSwitching] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const organizations: Organization[] = (userMemberships.data ?? []).map(
    (membership) => ({
      id: membership.organization.id,
      name: membership.organization.name,
    }),
  );

  const choose = async (id: string) => {
    if (!setActive || id === orgId) return;
    setSwitching(true);
    try {
      await setActive({ organization: id });
    } finally {
      setSwitching(false);
    }
  };
  const picker =
    organizations.length > 1 || !orgId ? (
      <SelectControl
        label={t("switchOrganization")}
        value={orgId ?? ""}
        options={organizations.map(({ id, name }) => ({
          value: id,
          label: name,
        }))}
        onValueChange={(id) => void choose(id)}
        placeholder={t("chooseOrganization")}
        emptyLabel={t("noOrganization")}
        pending={switching}
        disabled={switching}
        testId="line-link-organization"
      />
    ) : null;
  const cancel = () => {
    lineBrowser.close();
    // A page LINE did not open as a popup stays open: say so.
    setCancelled(true);
  };

  return (
    <div className="space-y-5">
      <PageHeader title={t("title")} showBack={false} />
      {cancelled ? (
        <Notice tone="neutral" role="status" title={t("cancelled")} />
      ) : !orgId ? (
        <Panel className="space-y-4">
          <p className="text-sm text-text">{t("chooseOrganization")}</p>
          {picker}
        </Panel>
      ) : (
        <LinkPreview
          key={orgId}
          linkRef={linkRef}
          picker={picker}
          multipleOrganizations={organizations.length > 1}
          currentName={
            organizations.find((organization) => organization.id === orgId)
              ?.name ?? ""
          }
          onCancel={cancel}
        />
      )}
    </div>
  );
}

function LinkPreview({
  linkRef,
  picker,
  multipleOrganizations,
  currentName,
  onCancel,
}: {
  readonly linkRef: string;
  readonly picker: ReactNode;
  readonly multipleOrganizations: boolean;
  readonly currentName: string;
  readonly onCancel: () => void;
}) {
  const t = useTranslations("StaffLine.link");
  const common = useTranslations("StaffLine");
  const access = useTranslations("Access");
  const outcome = useQuery(staffLineRefs.context, { link: linkRef });
  const confirmLink = useMutation(staffLineRefs.confirmLink);
  const [leaving, setLeaving] = useState(false);
  const operation = useAsyncOperation({
    scope: "staff-line-confirm-link",
    describeError: (code) => t(`errors.${linkErrorKey(code)}`),
    // No pending-write history entry: success replaces this page with LINE's,
    // and Back from there must not land on a guard entry over a used link.
  });

  if (leaving)
    return <Notice tone="accent" role="status" title={t("redirecting")} />;
  if (outcome === undefined)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );

  const context = outcome.ok ? outcome.value : null;
  const organization = context?.link?.ok
    ? context.link.organizationName
    : currentName;
  // A refused read or no chat topic: this organization has nothing to link.
  if (context === null || context.topics.length === 0)
    return (
      <Panel className="space-y-4">
        <Notice
          tone="warning"
          title={t("noTopicsTitle", { organization })}
          body={t("noTopicsBody")}
          testId="line-link-no-topics"
        />
        {picker}
      </Panel>
    );

  const link = context.link;
  const expired = operation.errorCode === "LINK_UNAVAILABLE";
  if (expired || !link?.ok)
    return multipleOrganizations && !expired ? (
      <Panel className="space-y-4">
        <Notice
          tone="warning"
          title={t("wrongOrganizationTitle", { organization })}
          body={t("wrongOrganizationBody")}
          testId="line-link-wrong-organization"
        />
        {picker}
      </Panel>
    ) : (
      <Notice
        tone="warning"
        role="alert"
        title={t("expiredTitle")}
        body={t("expiredBody")}
        testId="line-link-expired"
        action={
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              context.basicId
                ? lineBrowser.replace(oaChatUrl(context.basicId))
                : onCancel()
            }
          >
            {t("backToLine")}
          </Button>
        }
      />
    );

  const submit = () =>
    void operation.run(
      async () => {
        const result = valueOf(
          await confirmLink({
            link: linkRef,
            ...(link.replacesOther && link.replacementRef
              ? { replace: true, replacementRef: link.replacementRef }
              : {}),
          }),
        );
        if (!result.ok) throw new Error(result.code);
        return result.redirectUrl;
      },
      (redirectUrl) => {
        setLeaving(true);
        lineBrowser.replace(redirectUrl);
      },
    );
  return (
    <Panel className="space-y-4" data-testid="line-link-preview">
      <DescriptionList
        items={[
          { id: "person", label: t("person"), value: context.memberName },
          ...(context.roles.length
            ? [
                {
                  id: "role",
                  label: t("role"),
                  value: context.roles
                    .map((role) => roleLabel(role, access))
                    .join(", "),
                },
              ]
            : []),
          ...(picker
            ? []
            : [
                {
                  id: "organization",
                  label: t("organization"),
                  value: organization,
                },
              ]),
        ]}
      />
      {picker}
      <p className="text-sm text-muted">{t("privacy")}</p>
      {link.replacesOther ? (
        <Notice
          tone="warning"
          title={t("replaceTitle")}
          body={t("replaceBody")}
          testId="line-link-replace"
        />
      ) : null}
      <ErrorNotice message={operation.error || null} />
      <div className="flex flex-col gap-2 sm:flex-row-reverse sm:justify-start">
        <Button
          type="button"
          pending={operation.busy}
          pendingLabel={t("linking")}
          onClick={submit}
        >
          {link.replacesOther ? t("useThisLine") : t("link")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={operation.busy}
          onClick={onCancel}
        >
          {common("cancel")}
        </Button>
      </div>
    </Panel>
  );
}
