"use client";

import { ArrowRight, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { HR_CODES } from "@/lib/navigation";

import { isIsoDate } from "../../../../convex/model/hr/calendar";
import { formatTime } from "../format";
import { HrGate, HrInlineError, useHrBack } from "../HrShared";
import { RowIcon } from "../parts/RowIcon";
import { ApproverFaces, useRouteWords, type Route } from "./Approvers";
import {
  addressOf,
  draftOf,
  EMPTY,
  FORM_KINDS,
  kindOf,
  type FormKind,
} from "./draft";
import type { SelfLeave } from "./LeaveFields";
import { KIND_ICON, SENT_HREF, takesCorrection, type MyRequest } from "./look";
import { RequestForm, type Settings } from "./RequestForm";
import { MOST, SentRequests } from "./SentRequests";
import { useRequestWords } from "./useRequestWords";

/** Ask for something, or look at what was asked (`/hr/requests`). */
export function HrRequestsScreen() {
  const t = useTranslations("Hr.requestForm");
  const back = useHrBack();
  const editing = useQueryParams().get("edit");
  return (
    <>
      <PageHeader
        compact
        title={t(editing === null ? "title" : "correctTitle")}
        {...back}
        {...(editing === null ? {} : { backFallbackHref: SENT_HREF })}
      />
      <HrGate code={HR_CODES.self}>
        {editing === null ? (
          <Tabs />
        ) : (
          <CorrectRequest key={editing} id={editing} />
        )}
      </HrGate>
    </>
  );
}

type View = "new" | "sent";
function Tabs() {
  const t = useTranslations("Hr.requestForm");
  const baseId = useId();
  const fromUrl: View =
    useQueryParams().get("view") === "sent" ? "sent" : "new";
  const [view, setView] = useUrlBackedState<View>(fromUrl, fromUrl);
  // The form stays once opened, so nothing typed is lost to a look at the list.
  const [opened, setOpened] = useState(view === "new");
  if (view === "new" && !opened) setOpened(true);
  const choose = (next: View) => {
    setView(next);
    updateBrowserQuery(
      (query) =>
        next === "sent" ? query.set("view", "sent") : query.delete("view"),
      { mode: "replace" },
    );
  };
  return (
    <div className="space-y-3">
      <TabList
        low
        id={baseId}
        label={t("title")}
        value={view}
        onValueChange={choose}
        tabs={[
          { value: "new", label: t("tabs.new") },
          { value: "sent", label: t("tabs.sent") },
        ]}
      />
      <div {...tabPanelProps(baseId, "new")} hidden={view !== "new"}>
        {opened ? <NewRequest onSeeSent={() => choose("sent")} /> : null}
      </div>
      <div {...tabPanelProps(baseId, "sent")} hidden={view !== "sent"}>
        {view === "sent" ? <SentRequests /> : null}
      </div>
    </div>
  );
}

/** What every form needs first: the kinds in use and the person's leave. */
function WithRules({
  children,
}: {
  readonly children: (rules: {
    readonly settings: Settings;
    readonly leave: SelfLeave;
  }) => React.ReactNode;
}) {
  const settings = useQuery(hrRefs.requestSettings, {});
  const leave = useQuery(hrRefs.leaveSelf, {});
  return (
    <OutcomeGate outcome={leave?.ok === false ? leave : settings && leave}>
      {({ value }) =>
        !settings?.ok ? null : !value.ok ? (
          <HrInlineError code={value.code} />
        ) : (
          children({ settings: settings.value, leave: value })
        )
      }
    </OutcomeGate>
  );
}

/** Kinds this organization uses. A time fix has no switch. */
const kindsIn = (settings: Settings, leave: SelfLeave): readonly FormKind[] =>
  FORM_KINDS.map(([kind]) => kind).filter((kind) =>
    kind === "TIME_FIX"
      ? true
      : kind === "LEAVE"
        ? leave.gate !== "POLICY_NOT_ACTIVE" && leave.types.length > 0
        : settings.some(({ key, enabled }) => key === kind && enabled),
  );

function NewRequest({ onSeeSent }: { readonly onSeeSent: () => void }) {
  const query = useQueryParams();
  const asked = query.get("kind");
  const date = query.get("date");
  const [chosen, setChosen] = useUrlBackedState(asked ?? "", kindOf(asked));
  const [sent, setSent] = useState<Route | null>(null);
  if (sent !== null)
    return (
      <SentNow
        route={sent}
        onAgain={() => setSent(null)}
        onSeeSent={() => {
          setSent(null);
          onSeeSent();
        }}
      />
    );
  return (
    <WithRules>
      {({ settings, leave }) => {
        const kinds = kindsIn(settings, leave);
        const kind =
          chosen !== undefined && kinds.includes(chosen) ? chosen : kinds[0]!;
        const day = date !== null && isIsoDate(date) ? date : "";
        return (
          <RequestForm
            kinds={kinds}
            kind={kind}
            initial={{
              ...EMPTY,
              leaveType: leave.types[0] ?? EMPTY.leaveType,
              from: day,
              to: day,
            }}
            settings={settings}
            leave={leave}
            onKind={(next) => {
              setChosen(next);
              updateBrowserQuery(
                (search) => {
                  search.set("kind", addressOf(next));
                  search.delete("date");
                },
                { mode: "replace" },
              );
            }}
            onSent={(_, route) => {
              // The next request starts empty, not with the day of this one.
              updateBrowserQuery((search) => search.delete("date"), {
                mode: "replace",
              });
              setSent(route);
            }}
          />
        );
      }}
    </WithRules>
  );
}

/** Correct a request that was sent back, and send it again. */
function CorrectRequest({ id }: { readonly id: string }) {
  const t = useTranslations("Hr.requestForm");
  const words = useRequestWords();
  const outcome = useHrQuery(hrRefs.myRequests, { limit: MOST }, false);
  const [opened, setOpened] = useState<MyRequest | null>(null);
  const [sent, setSent] = useState<Route | null>(null);
  const list = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  const found = list?.items.find((item) => item.id === id);
  // What is being corrected stays, whatever happens to the list meanwhile.
  if (opened === null && found !== undefined && takesCorrection(found))
    setOpened(found);
  if (sent !== null) return <SentNow route={sent} />;
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) =>
        !value.ok ? (
          <HrInlineError code={value.code} />
        ) : opened === null ? (
          <Notice
            tone="neutral"
            title={t("cannotCorrect")}
            action={
              <Button asChild variant="ghost">
                <Link href={SENT_HREF}>{t("tabs.sent")}</Link>
              </Button>
            }
          />
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-3 text-sm leading-6">
              <RowIcon icon={KIND_ICON[opened.kind]} />
              <div className="min-w-0">
                <p className="font-semibold text-text">{words.title(opened)}</p>
                {opened.note === undefined ? null : (
                  <p className="wrap-anywhere text-text">“{opened.note}”</p>
                )}
              </div>
            </div>
            <WithRules>
              {({ settings, leave }) => (
                <RequestForm
                  kinds={[]}
                  kind={opened.kind as FormKind}
                  initial={draftOf(opened, (at) =>
                    formatTime(at, "en", value.timezone),
                  )}
                  settings={settings}
                  leave={leave}
                  returned={opened}
                  onKind={() => undefined}
                  onSent={(_, route) => setSent(route)}
                />
              )}
            </WithRules>
          </div>
        )
      }
    </OutcomeGate>
  );
}

/** Sent: a small picture of who has it now, and where to go from here. */
function SentNow({
  route,
  onAgain,
  onSeeSent,
}: {
  readonly route: Route;
  readonly onAgain?: () => void;
  readonly onSeeSent?: () => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const words = useRouteWords();
  const [first] = route;
  return (
    <div className="flex max-w-3xl flex-col items-center gap-4 py-12 text-center">
      <span className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="grid size-9 place-items-center rounded-full bg-success-surface text-success"
        >
          <Send className="size-[18px]" />
        </span>
        <ArrowRight aria-hidden="true" className="size-4 text-muted" />
        <ApproverFaces route={route} />
      </span>
      <p role="status" className="text-lg leading-8 font-semibold text-text">
        {first === undefined
          ? t("sentApproved")
          : t("sent", { name: words(first) })}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {onSeeSent === undefined ? (
          <Button asChild variant="ghost" className="text-link">
            <Link href={SENT_HREF}>{t("tabs.sent")}</Link>
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="text-link"
            onClick={onSeeSent}
          >
            {t("tabs.sent")}
          </Button>
        )}
        {onAgain === undefined ? null : (
          <Button type="button" variant="ghost" onClick={onAgain}>
            {t("another")}
          </Button>
        )}
      </div>
    </div>
  );
}
