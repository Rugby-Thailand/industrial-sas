"use client";

import { ArrowRight, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useId, useState } from "react";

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
import { ApproverFaces, useRouteWords, type Sent } from "./Approvers";
import {
  addressOf,
  carried,
  draftOf,
  EMPTY,
  FORM_KINDS,
  isMoney,
  kindOf,
  type Draft,
  type FormKind,
  type TimeKind,
} from "./draft";
import type { SelfLeave } from "./LeaveFields";
import { KIND_ICON, SENT_HREF, takesCorrection, type MyRequest } from "./look";
import {
  emptyMoney,
  moneyDraftOf,
  type AdvanceRules,
  type Category,
  type MoneyDraft,
} from "./money";
import { MoneyForm } from "./MoneyForm";
import { RequestForm, type Settings } from "./RequestForm";
import { SentRequests } from "./SentRequests";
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

interface Rules {
  readonly settings: Settings;
  readonly leave: SelfLeave;
  /** What an expense can be for; without one there is nothing to claim. */
  readonly categories: readonly Category[];
  readonly advance: AdvanceRules | null;
}

/** What every form needs first: the kinds in use and the person's leave. */
function WithRules({
  children,
}: {
  readonly children: (rules: Rules) => React.ReactNode;
}) {
  const settings = useQuery(hrRefs.requestSettings, {});
  const leave = useQuery(hrRefs.leaveSelf, {});
  const categories = useQuery(hrRefs.expenseCategories, {});
  const advance = useQuery(hrRefs.advanceSettings, {});
  return (
    <OutcomeGate
      outcome={
        leave?.ok === false ? leave : settings && categories && advance && leave
      }
    >
      {({ value }) =>
        !settings?.ok ? null : !value.ok ? (
          <HrInlineError code={value.code} />
        ) : (
          // Another person's form starts empty.
          <Fragment key={value.employeeId}>
            {children({
              settings: settings.value,
              leave: value,
              categories: categories?.ok
                ? categories.value.filter((category) => category.active)
                : [],
              advance: advance?.ok ? advance.value : null,
            })}
          </Fragment>
        )
      }
    </OutcomeGate>
  );
}

/** Kinds this organization uses. A time fix has no switch. */
const kindsIn = ({
  settings,
  leave,
  categories,
  advance,
}: Rules): readonly FormKind[] =>
  FORM_KINDS.map(([kind]) => kind).filter((kind) =>
    kind === "TIME_FIX"
      ? true
      : kind === "LEAVE"
        ? leave.gate !== "POLICY_NOT_ACTIVE" && leave.types.length > 0
        : settings.some(({ key, enabled }) => key === kind && enabled) &&
          (kind !== "EXPENSE" || categories.length > 0) &&
          (kind !== "ADVANCE" || advance?.enabled === true),
  );

function NewRequest({ onSeeSent }: { readonly onSeeSent: () => void }) {
  const t = useTranslations("Hr.requestForm");
  const names = useTranslations("Hr.myRequests");
  const query = useQueryParams();
  const asked = query.get("kind");
  const date = query.get("date");
  const [chosen, setChosen] = useUrlBackedState(asked ?? "", kindOf(asked));
  const [sent, setSent] = useState<Sent | null>(null);
  // Forgetting the clock happens on several days, for the same reason.
  const [fixReason, setFixReason] = useState("");
  // Days and money have forms of their own; each keeps what was typed.
  const [typed, setTyped] = useState<{
    readonly time?: { readonly kind: TimeKind; readonly draft: Draft };
    readonly money?: MoneyDraft;
  }>({});
  if (sent !== null)
    return (
      <SentNow
        sent={sent}
        onAgain={() => setSent(null)}
        onSeeSent={() => {
          setSent(null);
          onSeeSent();
        }}
      />
    );
  return (
    <WithRules>
      {(rules) => {
        const { settings, leave, categories, advance } = rules;
        const kinds = kindsIn(rules);
        const inUse = chosen !== undefined && kinds.includes(chosen);
        const kind = inUse ? chosen : kinds[0]!;
        const day = date !== null && isIsoDate(date) ? date : "";
        const initial: Draft = {
          ...EMPTY,
          leaveType: leave.types[0] ?? EMPTY.leaveType,
          from: day,
          to: day,
          reason: kind === "TIME_FIX" ? fixReason : "",
        };
        const noMoney = emptyMoney(leave.today, categories, advance);
        const show = (next: FormKind) => {
          setChosen(next);
          updateBrowserQuery(
            (search) => {
              search.set("kind", addressOf(next));
              search.delete("date");
            },
            { mode: "replace" },
          );
        };
        const onSent = (answer: Sent, reason = "") => {
          setFixReason(reason);
          // The next request starts empty, not with the day of this one.
          updateBrowserQuery((search) => search.delete("date"), {
            mode: "replace",
          });
          setTyped({});
          setSent(answer);
        };
        return (
          <>
            {/* A link or a menu may ask for what this company does not use. */}
            {chosen === undefined || inUse ? null : (
              <p className="pb-3 text-sm leading-6 text-text">
                {t("notInUse", { kind: names(`kinds.${chosen}`) })}
              </p>
            )}
            {leave.gate === "POLICY_NOT_ACTIVE" ? (
              <p className="pb-3 text-sm leading-6 text-muted">
                {t("leaveOff")}
              </p>
            ) : null}
            {isMoney(kind) ? (
              <MoneyForm
                kinds={kinds}
                kind={kind}
                initial={noMoney}
                typed={typed.money}
                categories={categories}
                rules={advance}
                settings={settings}
                today={leave.today}
                employeeId={leave.employeeId}
                onKind={(next, money) => {
                  if (!isMoney(next)) {
                    const { kind: before, draft } = typed.time ?? {
                      kind: next,
                      draft: initial,
                    };
                    setTyped({
                      money,
                      time: {
                        kind: next,
                        draft: {
                          ...carried(draft, before, next),
                          reason: money.reason,
                        },
                      },
                    });
                  }
                  show(next);
                }}
                onSent={onSent}
              />
            ) : (
              <RequestForm
                kinds={kinds}
                kind={kind}
                initial={initial}
                typed={typed.time?.draft}
                settings={settings}
                leave={leave}
                onKind={(next, draft) => {
                  if (isMoney(next))
                    setTyped({
                      time: { kind, draft },
                      money: {
                        ...(typed.money ?? noMoney),
                        reason: draft.reason,
                      },
                    });
                  show(next);
                }}
                onSent={(answer, reason) =>
                  onSent(answer, kind === "TIME_FIX" ? reason : "")
                }
              />
            )}
          </>
        );
      }}
    </WithRules>
  );
}

/** Correct a request that was sent back, and send it again. */
function CorrectRequest({ id }: { readonly id: string }) {
  const t = useTranslations("Hr.requestForm");
  const words = useRequestWords();
  const outcome = useHrQuery(hrRefs.myRequest, { id }, false);
  const [opened, setOpened] = useState<MyRequest | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const found =
    outcome?.ok && outcome.value.ok ? outcome.value.item : undefined;
  // What is being corrected stays, whatever happens to the request meanwhile.
  if (opened === null && found !== undefined && takesCorrection(found))
    setOpened(found);
  if (sent !== null) return <SentNow sent={sent} />;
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
              {({ settings, leave, categories, advance }) =>
                isMoney(opened.kind) ? (
                  <MoneyForm
                    kinds={[]}
                    kind={opened.kind}
                    initial={moneyDraftOf(opened, leave.today, advance)}
                    categories={categories}
                    rules={advance}
                    settings={settings}
                    today={leave.today}
                    employeeId={leave.employeeId}
                    returned={opened}
                    onKind={() => undefined}
                    onSent={(answer) => setSent(answer)}
                  />
                ) : (
                  <RequestForm
                    kinds={[]}
                    kind={opened.kind}
                    initial={draftOf(opened, (at) =>
                      formatTime(at, "en", value.timezone),
                    )}
                    settings={settings}
                    leave={leave}
                    returned={opened}
                    onKind={() => undefined}
                    onSent={(answer) => setSent(answer)}
                  />
                )
              }
            </WithRules>
          </div>
        )
      }
    </OutcomeGate>
  );
}

/** Sent: a small picture of who has it now, and where to go from here. */
function SentNow({
  sent: { approved, route },
  onAgain,
  onSeeSent,
}: {
  readonly sent: Sent;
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
        {first === undefined ? null : (
          <ArrowRight aria-hidden="true" className="size-4 text-muted" />
        )}
        <ApproverFaces route={route} />
      </span>
      <p role="status" className="text-lg leading-8 font-semibold text-text">
        {approved
          ? t("sentApproved")
          : first === undefined
            ? t("sentWaiting")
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
