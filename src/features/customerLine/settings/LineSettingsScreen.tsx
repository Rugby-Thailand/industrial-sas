"use client";

import { useTranslations } from "next-intl";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { CustomerGate, CustomerWriteSession } from "@/features/customers";
import { useCan } from "@/hooks/useCan";
import { useQuery_experimental } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";
import { hasFailed, lineRefs, valueOf } from "../lineApi";
import { AccountSection } from "./AccountSection";
import { Failed } from "./Failed";
import { InLineSection } from "./InLineSection";
import { NoteSection } from "./NoteSection";
import { NotCustomersSection } from "./NotCustomersSection";

const NONE = {};

/** The company's LINE account for customers, and what it says and leaves out. */
export function LineSettingsScreen() {
  const t = useTranslations("CustomerLine");
  const reads = useCan("customerLine", "read");
  return (
    <PageContainer size="form">
      <PageHeader
        title={t("settingsTitle")}
        // Somebody may look after the account and not read its chats.
        backFallbackHref={reads ? ROUTES.customerLine : ROUTES.customers}
      />
      <CustomerGate loadingLabel={t("loading")}>
        <CustomerWriteSession>
          <Sections />
        </CustomerWriteSession>
      </CustomerGate>
    </PageContainer>
  );
}

function Sections() {
  const t = useTranslations("CustomerLine");
  const answer = useQuery_experimental({ query: lineRefs.viewer, args: NONE });
  const viewer = valueOf(answer);
  if (answer.status === "error") return <Failed />;
  if (viewer === undefined && !hasFailed(answer))
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  if (!viewer?.canManageConnection && !viewer?.canManageGroups)
    return <Notice title={t("settings.denied")} />;
  return (
    <>
      {viewer.canManageConnection ? (
        <Account mayReadChats={viewer.canRead} />
      ) : null}
      {viewer.canManageGroups ? (
        <NotCustomersSection alone={!viewer.canManageConnection} />
      ) : null}
    </>
  );
}

function Account({ mayReadChats }: { readonly mayReadChats: boolean }) {
  const t = useTranslations("CustomerLine");
  const answer = useQuery_experimental({ query: lineRefs.account, args: NONE });
  const account = valueOf(answer);
  if (hasFailed(answer)) return <Failed />;
  if (account === undefined)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  return (
    <>
      <AccountSection account={account} mayReadChats={mayReadChats} />
      <InLineSection />
      {account === null ? null : <NoteSection account={account} />}
    </>
  );
}
