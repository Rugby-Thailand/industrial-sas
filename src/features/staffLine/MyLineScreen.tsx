"use client";

import { useMutation } from "convex/react";
import { ExternalLink, Unlink } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useMyLineContext } from "@/hooks/useMyLine";
import {
  staffLineRefs,
  type StaffLineContext,
} from "@/lib/convex/staffLineApi";
import { ROUTES } from "@/lib/navigation";

import { BUTTON_LABELS } from "../../../convex/model/chat/messages";
import { addFriendUrl, valueOf } from "./staffLineShared";

/** My LINE (`/my-line`): link status, how to link, and Unlink. */
export function MyLineScreen() {
  const t = useTranslations("StaffLine.myLine");
  const context = useMyLineContext();
  const header = (
    <PageHeader
      title={t("title")}
      helpText={t("summary")}
      backFallbackHref={ROUTES.dashboard}
    />
  );
  return (
    <div className="space-y-6">
      {header}
      {context === undefined ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : context === null ? (
        // Without Staff LINE there is nothing to show.
        <Notice
          tone="neutral"
          title={t("unavailableTitle")}
          testId="my-line-hidden"
        />
      ) : context.topics.length === 0 ? (
        <Notice
          tone="neutral"
          title={t("noTopicsTitle")}
          body={t("noTopicsBody")}
          testId="my-line-no-topics"
        />
      ) : context.status === "linked" ? (
        <Linked context={context} />
      ) : context.available && context.basicId ? (
        <NotLinked context={context} basicId={context.basicId} />
      ) : (
        <Notice
          tone="neutral"
          title={t("unavailableTitle")}
          body={t("unavailableBody")}
          testId="my-line-unavailable"
        />
      )}
    </div>
  );
}

function Topics({ topics }: { readonly topics: StaffLineContext["topics"] }) {
  const t = useTranslations("StaffLine.topics");
  return (
    <ul className="flex flex-wrap gap-1.5">
      {topics.map((topic) => (
        <li key={topic}>
          <StatusBadge tone="neutral" label={t(topic)} />
        </li>
      ))}
    </ul>
  );
}

function NotLinked({
  context,
  basicId,
}: {
  readonly context: StaffLineContext;
  readonly basicId: string;
}) {
  const t = useTranslations("StaffLine.myLine");
  const language = useLocale() === "en" ? "en" : "th";
  const url = addFriendUrl(basicId);
  return (
    <Panel as="section" className="space-y-4" data-testid="my-line-not-linked">
      <SectionHeader title={t("notLinkedTitle")} />
      <ol className="list-decimal space-y-1 pl-5 text-sm text-text">
        <li>{t("step1")}</li>
        <li>{t("step2", { button: BUTTON_LABELS.linkToYongkit[language] })}</li>
      </ol>
      {/* On a phone Add friend comes first; the QR is for another device. */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="space-y-2">
          <p className="font-mono text-sm text-muted">{basicId}</p>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants()}
          >
            <ExternalLink aria-hidden="true" className="size-4" />
            {t("addFriend")}
          </a>
        </div>
        {/* QR contrast and its quiet zone stay fixed in either theme. */}
        <div className="rounded-lg bg-white p-3 sm:order-first">
          <QRCodeSVG
            value={url}
            size={168}
            level="M"
            role="img"
            aria-label={t("qrLabel", { basicId })}
            className="block"
          />
        </div>
      </div>
      {context.status === "linking" ? (
        <Notice tone="pending" layout="inline" title={t("linking")} />
      ) : context.status === "failed" ? (
        <Notice tone="warning" layout="inline" title={t("failed")} />
      ) : null}
      <div className="space-y-1.5 border-t border-border pt-4">
        <p className="text-xs font-medium text-muted">{t("topics")}</p>
        <Topics topics={context.topics} />
      </div>
    </Panel>
  );
}

function Linked({ context }: { readonly context: StaffLineContext }) {
  const t = useTranslations("StaffLine.myLine");
  const common = useTranslations("StaffLine");
  const format = useFormatter();
  const unlink = useMutation(staffLineRefs.unlink);
  const [open, setOpen] = useState(false);
  const operation = useAsyncOperation({
    scope: "staff-line-self-unlink",
    describeError: (code) =>
      common(code === "DENIED" ? "errors.DENIED" : "errors.UNKNOWN"),
    navigation: "write",
  });
  return (
    <Panel as="section" className="space-y-4" data-testid="my-line-linked">
      <SectionHeader
        title={t("linkedTitle")}
        actions={
          <Button type="button" variant="outline" onClick={() => setOpen(true)}>
            <Unlink aria-hidden="true" className="size-4" />
            {t("unlink")}
          </Button>
        }
      />
      {context.reachable === false ? (
        <Notice tone="warning" layout="inline" title={t("unreachable")} />
      ) : null}
      <DescriptionList
        items={[
          {
            id: "status",
            label: t("status"),
            value: <StatusBadge tone="success" label={t("linkedTitle")} />,
          },
          ...(context.linkedAt === undefined
            ? []
            : [
                {
                  id: "linkedAt",
                  label: t("linkedAt"),
                  value: format.dateTime(context.linkedAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                },
              ]),
          ...(context.basicId
            ? [{ id: "account", label: t("account"), value: context.basicId }]
            : []),
          {
            id: "topics",
            label: t("topics"),
            value: <Topics topics={context.topics} />,
          },
        ]}
      />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t("unlinkTitle")}
        description={t("unlinkBody")}
        error={operation.error || null}
        cancelLabel={common("cancel")}
        confirmLabel={t("unlink")}
        pendingLabel={t("unlinking")}
        tone="destructive"
        pending={operation.busy}
        onConfirm={() =>
          void operation.run(
            async () => valueOf(await unlink({})),
            () => operation.complete(() => setOpen(false)),
          )
        }
        testId="my-line-unlink-dialog"
      />
    </Panel>
  );
}
