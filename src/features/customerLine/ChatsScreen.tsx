"use client";

import { MessagesSquare, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/CountBadge";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { TextLink } from "@/components/ui/TextLink";
import { CustomerGate, CustomerWriteSession } from "@/features/customers";
import { useCursorStack } from "@/hooks/useCursorStack";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { Link } from "@/i18n/navigation";
import {
  getCommittedBrowserQuery,
  removeBrowserQueryKeys,
} from "@/lib/browser/history";
import { inPageAddress, updatePageAddress } from "@/lib/browser/pageAddress";
import { useQuery_experimental } from "@/lib/convex/react";
import { useQueryParams } from "@/lib/deepLink";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate, traverseBack } from "@/lib/navigationGuard";
import { cn } from "@/lib/utils";
import { ChatList } from "./ChatList";
import {
  hasFailed,
  lineRefs,
  valueOf,
  type ChatList as Which,
  type Viewer,
} from "./lineApi";
import { Thread } from "./Thread";

const LISTS = ["NEEDS_YOU", "FOLLOW_UP", "ALL"] as const;
const NONE = {};
/** The list that a chat was opened from, kept with the chat's own entry. */
const UNDER = "customerChatUnder";

/** Leaves a chat that is gone: the list is the entry below, or takes its place. */
function closeChat() {
  const { search, state } = getCommittedBrowserQuery();
  if (state?.[UNDER] === removeBrowserQueryKeys(search, ["chat"]))
    traverseBack();
  else updatePageAddress((query) => query.delete("chat"));
}

/** The chats customers have with the company's LINE account. */
export function ChatsScreen() {
  const t = useTranslations("CustomerLine");
  const header = (
    <PageHeader
      compact
      title={t("chatsTitle")}
      backFallbackHref={ROUTES.customers}
    />
  );
  return (
    <CustomerGate loadingLabel={t("loading")} frame={header}>
      <CustomerWriteSession>
        <WhoReads />
      </CustomerWriteSession>
    </CustomerGate>
  );
}

function WhoReads() {
  const t = useTranslations("CustomerLine");
  const answer = useQuery_experimental({ query: lineRefs.viewer, args: NONE });
  const viewer = valueOf(answer);
  if (viewer?.canRead) return <Chats viewer={viewer} />;
  return (
    <>
      <PageHeader
        compact
        title={t("chatsTitle")}
        backFallbackHref={ROUTES.customers}
      />
      {answer.status === "error" ? (
        <Notice tone="danger" title={t("failed")} body={t("failedHint")} />
      ) : hasFailed(answer) || viewer ? (
        <Notice title={t("denied")} />
      ) : (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      )}
    </>
  );
}

function Chats({ viewer }: { readonly viewer: Viewer }) {
  const t = useTranslations("CustomerLine");
  const params = useQueryParams();
  const openId = params.get("chat");
  const customerId = params.get("customerId");
  // Whoever cannot answer is not asked to: they start with all chats.
  const first: Which = viewer.canSend ? "NEEDS_YOU" : "ALL";
  const asked = params.get("list");
  const which: Which =
    customerId !== null
      ? "ALL"
      : (LISTS.find((list) => list === asked) ?? first);
  const beside = useMediaQuery("(min-width: 48rem)");
  const roomy = useMediaQuery("(min-width: 80rem)");
  const tabs = useId();

  const pages = useCursorStack(`${which}:${customerId ?? ""}`);
  const answer = useQuery_experimental({
    query: lineRefs.chats,
    args: {
      view: which,
      ...(customerId === null ? {} : { customerId }),
      ...(pages.cursor === undefined ? {} : { cursor: pages.cursor }),
    },
  });
  const list = valueOf(answer);

  const takeFocusRef = useRef(false);
  /** The row that was opened, for the way back to it on a phone. */
  const opener = useRef<Element | null>(null);
  const listing = useRef<HTMLDivElement>(null);
  const goTo = useCallback((chatId: string) => {
    updatePageAddress((query) => query.set("chat", chatId));
  }, []);
  const open = useCallback(
    (chatId: string) => {
      opener.current = document.activeElement;
      if (inPageAddress("chat") === chatId) return;
      guardedNavigate(() => {
        takeFocusRef.current = true;
        // Another chat beside the list is no step of its own.
        if (inPageAddress("chat") !== null) goTo(chatId);
        else
          updatePageAddress((query) => query.set("chat", chatId), "push", {
            [UNDER]: window.location.search,
          });
      });
    },
    [goTo],
  );

  // A computer has room for a chat: the one that waits longest is there
  // already. So is the only chat of a customer, on a phone too.
  const started = useRef(false);
  const firstId = list?.page[0]?._id;
  const onlyOne =
    customerId !== null &&
    list?.page.length === 1 &&
    list.continueCursor === null;
  useEffect(() => {
    if (started.current || list === undefined) return;
    started.current = true;
    if (
      firstId !== undefined &&
      inPageAddress("chat") === null &&
      (beside || onlyOne)
    )
      goTo(firstId);
  }, [list, firstId, beside, onlyOne, goTo]);

  const was = useRef(openId);
  useEffect(() => {
    const before = was.current;
    was.current = openId;
    if (before === null || openId !== null) return;
    const row = opener.current;
    // An answered chat is no longer in the list.
    (row instanceof HTMLElement && listing.current?.contains(row)
      ? row
      : listing.current
    )?.focus();
  }, [openId]);

  const covered = openId !== null && !beside;
  const parent = new URLSearchParams(params.toString());
  parent.delete("chat");
  const listHref = `${ROUTES.customerLine}${parent.size ? `?${parent}` : ""}`;
  const mayOpenSettings = viewer.canManageConnection || viewer.canManageGroups;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn("shrink-0", covered && "hidden")}>
        <PageHeader
          compact
          title={t("chatsTitle")}
          backFallbackHref={ROUTES.customers}
        >
          {mayOpenSettings ? (
            <IconButton asChild label={t("openSettings")}>
              <Link href={ROUTES.customerLineSettings}>
                <Settings aria-hidden="true" />
              </Link>
            </IconButton>
          ) : null}
        </PageHeader>
        <Connection mayConnect={viewer.canManageConnection} />
      </div>
      <div
        className={cn(
          "flex min-h-0 flex-1 overflow-hidden",
          !covered && "rounded-lg border border-border bg-surface",
        )}
      >
        <div
          ref={listing}
          tabIndex={-1}
          className={cn(
            "flex min-h-0 w-full shrink-0 flex-col outline-none md:w-80 md:border-r md:border-border",
            covered && "hidden",
          )}
        >
          {customerId === null ? (
            <Lists
              id={tabs}
              value={which}
              maySend={viewer.canSend}
              onChange={(next) =>
                updatePageAddress((query) => {
                  if (next === first) query.delete("list");
                  else query.set("list", next);
                })
              }
            />
          ) : (
            <div className="flex min-h-9 items-center justify-between gap-3 border-b border-border px-3 py-1.5 text-sm">
              <h2 className="min-w-0 truncate font-semibold">
                {list?.page[0]?.customer
                  ? t("ofCustomer", { name: list.page[0].customer.name })
                  : t("ofThisCustomer")}
              </h2>
              <TextLink href={ROUTES.customerLine} className="shrink-0">
                {t("allChats")}
              </TextLink>
            </div>
          )}
          <div
            {...(customerId === null
              ? tabPanelProps(tabs, which, { shared: true })
              : {})}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <ChatList
              which={which}
              ofCustomer={customerId !== null}
              chats={list?.page}
              failed={hasFailed(answer)}
              openId={openId}
              onOpen={open}
              pages={pages.controls(
                list?.continueCursor,
                answer.status === "pending",
              )}
            />
          </div>
        </div>
        {openId !== null ? (
          <Thread
            key={openId}
            chatId={openId}
            viewer={viewer}
            back={beside ? null : listHref}
            customerBeside={roomy}
            takeFocusRef={takeFocusRef}
            onClosed={closeChat}
          />
        ) : beside ? (
          <div className="grid min-w-0 flex-1 place-content-center justify-items-center gap-2 bg-canvas text-sm text-muted">
            <MessagesSquare aria-hidden="true" className="size-6" />
            {t("choose")}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Lists({
  id,
  value,
  maySend,
  onChange,
}: {
  readonly id: string;
  readonly value: Which;
  readonly maySend: boolean;
  readonly onChange: (next: Which) => void;
}) {
  const t = useTranslations("CustomerLine.tabs");
  const answer = useQuery_experimental({ query: lineRefs.counts, args: NONE });
  const counts = valueOf(answer);
  const numbers = {
    NEEDS_YOU: counts?.needsYou,
    FOLLOW_UP: counts?.followUp,
    ALL: undefined,
  };
  return (
    <TabList
      id={id}
      label={t("label")}
      low
      onePanel
      value={value}
      onValueChange={onChange}
      className="px-1"
      tabs={LISTS.map((list) => {
        const number = numbers[list];
        return {
          value: list,
          label: t(list === "NEEDS_YOU" && !maySend ? "WAITING" : list),
          badge:
            number && number.count > 0 ? (
              <CountBadge
                {...number}
                tone={list === "NEEDS_YOU" && maySend ? "accent" : "neutral"}
                label={t("counted", {
                  count: number.count,
                  total: `${number.count}${number.more ? "+" : ""}`,
                })}
              />
            ) : undefined,
        };
      })}
    />
  );
}

/** Nothing comes in and nothing goes out while the account is not connected. */
function Connection({ mayConnect }: { readonly mayConnect: boolean }) {
  const t = useTranslations("CustomerLine");
  const answer = useQuery_experimental({
    query: lineRefs.summary,
    args: NONE,
  });
  const summary = valueOf(answer);
  if (summary === undefined || summary?.state === "active") return null;
  return (
    <Notice
      tone="warning"
      title={t("notConnected")}
      {...(mayConnect ? {} : { body: t("notConnectedHint") })}
      className="mb-2"
      action={
        mayConnect ? (
          <Button asChild variant="outline" size="sm">
            <Link href={ROUTES.customerLineSettings}>{t("connect")}</Link>
          </Button>
        ) : undefined
      }
    />
  );
}
