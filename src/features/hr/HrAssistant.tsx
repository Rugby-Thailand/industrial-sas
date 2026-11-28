"use client";

import { useAction } from "convex/react";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Clock,
  Megaphone,
  Sparkles,
  Umbrella,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/Panel";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useDispatchOrigin } from "@/hooks/useDispatchOrigin";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { Link, useRouter } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { dispatchFromForeground } from "@/lib/foregroundDispatch";
import { guardedNavigate } from "@/lib/navigationGuard";
import { useHrQuery } from "@/hooks/useHrQuery";
import type { RefValue } from "@/lib/convex/clientRef";

import {
  ASSISTANT_ENABLED,
  TASK_OVERFLOW,
  assistantHref,
  assistantTaskHref,
  leavePrefill,
  type AssistantAction,
  type AssistantTask,
} from "./assistantRoutes";
import { useAssistantIdentity } from "./AssistantIdentityGuard";
import { issueLeaveGrant } from "./leavePrefill";
import { formatBusinessDate } from "./format";
import { HrGate } from "./HrShared";

const QUICK_ACTIONS = [
  { action: { target: "leave" }, label: "leave", icon: Umbrella },
  {
    action: { target: "leave", leaveType: "PERSONAL" },
    label: "personal",
    icon: CalendarDays,
  },
  { action: { target: "correction" }, label: "correction", icon: Clock },
  { action: { target: "requests" }, label: "requests", icon: ClipboardList },
] as const;
const MORE_ACTIONS = [
  "tasks",
  "announcements",
  "holidays",
  "payslips",
  "profile",
  "notifications",
  "line",
] as const;
const TASK_KINDS = ["leave", "correction", "acknowledgment"] as const;
type Tasks = RefValue<typeof hrRefs.tasks>;

export function HrAssistantEntry() {
  const t = useTranslations("Hr.assistant");
  const access = useHrAccess();
  const subject = useAssistantIdentity();
  const locale = useLocale();
  const router = useRouter();
  const wide = useMediaQuery("(min-width: 1024px)");
  // Preserve the owning surface if the viewport crosses the breakpoint open.
  const [surface, setSurface] = useState<"sheet" | "dialog" | null>(null);
  const completion = useRef<DialogCompletionHandle>(null);
  const input = useRef<HTMLInputElement>(null);
  const sheetTitle = useRef<HTMLHeadingElement>(null);
  const actor =
    subject && access.permissions.includes(HR_CODES.self)
      ? subject.identity
      : null;
  const tasks = useHrQuery(
    hrRefs.tasks,
    actor && subject ? { orgId: subject.orgId } : "skip",
  );
  const menu = useHrQuery(hrRefs.assistantMenu, actor ? {} : "skip");
  const capabilities = menu?.ok ? menu.value : null;
  const latestMenu = useRef(capabilities);
  useLayoutEffect(() => {
    latestMenu.current = capabilities;
  }, [capabilities]);
  const captureOrigin = useDispatchOrigin(actor);

  function dispatch(href: string, action?: AssistantAction) {
    if (!actor || !access.identityKey) return;
    const identity = access.identityKey;
    const stillHere = captureOrigin(false);
    const isValid = () =>
      stillHere() && (!action || canOpen(action.target, latestMenu.current));
    const values = action && leavePrefill(action);
    guardedNavigate(
      () => {
        dispatchFromForeground(
          completion.current,
          isValid,
          () => {
            const target = values
              ? `${href}&g=${issueLeaveGrant(identity, locale, values)}`
              : href;
            router.push(target);
          },
          { requireOwned: true },
        );
      },
      { isValid },
    );
  }

  const count = tasks?.ok ? tasks.value.count : 0;
  const trigger = (
    <Button
      variant="outline"
      className="h-auto min-h-14 w-full min-w-0 justify-start gap-3 rounded-xl border-border bg-surface p-3.5 text-start"
      data-testid="hr-assistant-entry"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent/10 text-link">
        <Sparkles aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-text">
          {t("title")}
        </span>
        <span className="block text-xs font-normal whitespace-normal text-muted">
          {t("entryHint")}
        </span>
      </span>
      {count > 0 ? (
        <StatusBadge
          tone="accent"
          label={t("taskCount", { count: count > 20 ? "20+" : count })}
        />
      ) : null}
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
    </Button>
  );
  const body = (
    <AssistantBody
      key={actor ?? "no-actor"}
      actor={actor}
      orgId={subject?.orgId}
      input={input}
      tasks={tasks}
      capabilities={capabilities}
      dispatch={dispatch}
    />
  );
  const selected = surface ?? (wide ? "dialog" : "sheet");

  if (selected === "dialog") {
    return (
      <Dialog
        open={surface === "dialog"}
        completionRef={completion}
        onOpenChange={(next) => setSurface(next ? "dialog" : null)}
      >
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        <DialogContent
          closeLabel={t("close")}
          className="max-h-[85dvh] overflow-y-auto sm:max-w-[560px]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
        >
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("description")}
          </DialogDescription>
          {body}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Sheet
      open={surface === "sheet"}
      completionRef={completion}
      onOpenChange={(next) => setSurface(next ? "sheet" : null)}
    >
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        side="bottom"
        closeLabel={t("close")}
        className="mx-auto max-h-[85dvh] w-full max-w-[560px] gap-4 overflow-y-auto rounded-t-2xl px-4 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          sheetTitle.current?.focus();
        }}
      >
        <SheetTitle ref={sheetTitle} tabIndex={-1} className="pr-10 text-lg">
          {t("title")}
        </SheetTitle>
        <SheetDescription className="sr-only">
          {t("description")}
        </SheetDescription>
        {body}
      </SheetContent>
    </Sheet>
  );
}

type Capabilities = RefValue<typeof hrRefs.assistantMenu> | null;
function canOpen(
  target: AssistantAction["target"],
  capabilities: Capabilities,
) {
  if (target === "leave") return capabilities?.leave === true;
  if (target === "payslips") return capabilities?.payslips === true;
  return true;
}

type Resolution =
  | { readonly kind: "result"; readonly action: AssistantAction }
  | { readonly kind: "clarify"; readonly actions: readonly AssistantAction[] }
  | { readonly kind: "needs_form" | "unsupported" | "ai_down" }
  | { readonly kind: "rate_limited"; readonly retryAfterMs: number };

function AssistantBody({
  actor,
  orgId,
  capabilities,
  input,
  tasks,
  dispatch,
}: {
  readonly actor: string | null;
  readonly orgId?: string | undefined;
  readonly capabilities: Capabilities;
  readonly input: React.RefObject<HTMLInputElement | null>;
  readonly tasks:
    | { readonly ok: true; readonly value: Tasks }
    | { readonly ok: false }
    | undefined;
  readonly dispatch: (href: string, action?: AssistantAction) => void;
}) {
  const t = useTranslations("Hr.assistant");
  const leave = useTranslations("Hr.leave.types");
  const locale = useLocale();
  const resolve = useAction(hrRefs.resolveAssistant);
  const [text, setText] = useState("");
  const [result, setResult] = useState<Resolution>();
  const [resolving, setResolving] = useState(false);
  const sequence = useRef(0);
  const composing = useRef(false);
  const retryAfterMs =
    result?.kind === "rate_limited" ? result.retryAfterMs : 0;
  useEffect(() => {
    if (retryAfterMs <= 0) return;
    const timer = window.setTimeout(() => {
      setResult((current) =>
        current?.kind === "rate_limited" ? undefined : current,
      );
    }, retryAfterMs);
    return () => window.clearTimeout(timer);
  }, [retryAfterMs]);
  useEffect(
    () => () => {
      sequence.current += 1;
    },
    [],
  );
  const openAction = (action: AssistantAction) =>
    dispatch(assistantHref(action), action);
  function label(action: AssistantAction) {
    const prefill = leavePrefill(action);
    const type = prefill?.type;
    const date = prefill?.from ?? action.date;
    const direction = t(`actions.${action.target}`);
    const dates = date
      ? formatBusinessDate(date, locale, { short: true })
      : null;
    const through =
      prefill?.to && prefill.to !== date
        ? formatBusinessDate(prefill.to, locale, { short: true })
        : null;
    return [
      direction,
      type ? leave(type) : null,
      through ? `${dates} – ${through}` : dates,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function permitted(value: Resolution): Resolution {
    if (value.kind === "result" && !canOpen(value.action.target, capabilities))
      return { kind: "unsupported" };
    if (value.kind === "clarify") {
      const actions = value.actions.filter((action) =>
        canOpen(action.target, capabilities),
      );
      return actions.length
        ? { kind: "clarify", actions }
        : { kind: "unsupported" };
    }
    return value;
  }
  async function interpret() {
    if (
      !actor ||
      !text.trim() ||
      resolving ||
      composing.current ||
      retryAfterMs > 0
    )
      return;
    const request = ++sequence.current;
    setResult(undefined);
    setResolving(true);
    try {
      const response = await resolve({
        text: text.trim(),
        ...(orgId ? { orgId } : {}),
      });
      if (request === sequence.current) {
        setResult(
          response.ok ? permitted(response.value) : { kind: "ai_down" },
        );
      }
    } catch {
      if (request === sequence.current) setResult({ kind: "ai_down" });
    } finally {
      if (request === sequence.current) setResolving(false);
    }
  }
  return (
    <div className="space-y-5">
      <form
        className="space-y-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void interpret();
        }}
      >
        <label htmlFor="hr-assistant-input" className="text-sm font-medium">
          {t("inputLabel")}
        </label>
        <div className="flex items-stretch gap-2">
          <Input
            ref={input}
            id="hr-assistant-input"
            className="min-w-0 flex-1"
            value={text}
            placeholder={t("placeholder")}
            maxLength={240}
            autoComplete="off"
            disabled={!actor || retryAfterMs > 0}
            aria-describedby="hr-assistant-input-hint"
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.nativeEvent.isComposing || composing.current)
              ) {
                event.preventDefault();
              }
            }}
            onChange={(event) => {
              sequence.current += 1;
              setResult(undefined);
              setResolving(false);
              setText(event.target.value);
            }}
          />
          <Button
            type="submit"
            className="h-auto shrink-0"
            disabled={!actor || !text.trim() || resolving || retryAfterMs > 0}
          >
            {t("continue")}
          </Button>
        </div>
        <p id="hr-assistant-input-hint" className="text-xs text-muted">
          {t("inputHint")}
        </p>
      </form>
      <div role="status" aria-live="polite" className="text-sm empty:hidden">
        {resolving
          ? t("resolving")
          : result
            ? t(`result.${result.kind}`, {
                m: Math.max(1, Math.ceil(retryAfterMs / 60_000)),
              })
            : null}
      </div>
      {result?.kind === "ai_down" ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => void interpret()}
        >
          {t("retry")}
        </Button>
      ) : null}
      {result?.kind === "result" ? (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 w-full justify-between whitespace-normal"
          onClick={() => openAction(result.action)}
        >
          {label(result.action)}
          <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
        </Button>
      ) : null}
      {result?.kind === "clarify" ? (
        <div className="flex flex-wrap gap-2">
          {result.actions.map((action) => (
            <Button
              key={JSON.stringify(action)}
              type="button"
              variant="outline"
              onClick={() => openAction(action)}
            >
              {label(action)}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 min-[450px]:grid-cols-4">
        {QUICK_ACTIONS.filter(({ action }) =>
          canOpen(action.target, capabilities),
        ).map(({ action, label: key, icon: Icon }) => (
          <Button
            key={key}
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5 px-2"
            onClick={() => openAction(action)}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0 text-link" />
            {t(`actions.${key}`)}
          </Button>
        ))}
      </div>
      <section aria-labelledby="hr-assistant-tasks">
        <h3 id="hr-assistant-tasks" className="mb-2 text-sm font-semibold">
          {t("actions.tasks")}
        </h3>
        <TaskList tasks={tasks} dispatch={dispatch} />
      </section>
      <details className="border-t border-border pt-2">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-md text-sm font-semibold [&::-webkit-details-marker]:hidden">
          {t("allMenus")}
          <ChevronRight aria-hidden="true" className="size-4" />
        </summary>
        <div className="grid grid-cols-2 gap-2">
          {MORE_ACTIONS.filter((target) => canOpen(target, capabilities)).map(
            (target) => (
              <Button
                key={target}
                variant="outline"
                className="min-h-11 whitespace-normal"
                onClick={() => openAction({ target })}
              >
                {t(`actions.${target}`)}
              </Button>
            ),
          )}
        </div>
      </details>
    </div>
  );
}

function TaskList({
  tasks,
  dispatch,
}: {
  readonly tasks:
    | { readonly ok: true; readonly value: Tasks }
    | { readonly ok: false }
    | undefined;
  readonly dispatch?: (href: string) => void;
}) {
  const t = useTranslations("Hr.assistant");
  const locale = useLocale();
  if (tasks === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        {t("tasksLoading")}
      </p>
    );
  if (!tasks.ok)
    return (
      <p role="status" className="text-sm text-muted">
        {t("tasksUnavailable")}
      </p>
    );
  const { scanLimited, hidden } = tasks.value;
  const hasOverflow = TASK_KINDS.some((kind) => hidden[kind]);
  const links = TASK_KINDS.filter(
    (kind) => hidden[kind] || (kind !== "leave" && scanLimited?.[kind]),
  );
  if (!tasks.value.items.length && !links.length)
    return <p className="text-sm text-muted">{t("tasksEmpty")}</p>;

  const items: readonly AssistantTask[] = tasks.value.items;
  return (
    <>
      <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
        {items.map((task) => {
          const href = assistantTaskHref(task);
          const Icon =
            task.kind === "acknowledgment"
              ? Megaphone
              : task.kind === "correction"
                ? Clock
                : Umbrella;
          const content = (
            <>
              <Icon aria-hidden="true" className="size-4 shrink-0 text-link" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {t(`taskKind.${task.kind}`)}
                </span>
                <span className="block text-xs wrap-anywhere text-muted">
                  {task.title ??
                    formatBusinessDate(task.date, locale, { short: true })}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
              />
            </>
          );
          const style =
            "flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-start text-sm hover:bg-raised focus-visible:outline-2 focus-visible:outline-ring";
          return (
            <li key={`${task.kind}:${task.id}`}>
              {dispatch ? (
                <button
                  type="button"
                  className={style}
                  onClick={() => dispatch(href)}
                >
                  {content}
                </button>
              ) : (
                <Link href={href} className={style}>
                  {content}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {links.length ? (
        <div className="mt-3 space-y-2 text-sm">
          <p className="text-muted">
            {t(hasOverflow ? "tasksOverflow" : "tasksLimited")}
          </p>
          {links.map((kind) => (
            <Button
              key={kind}
              variant="link"
              asChild={!dispatch}
              onClick={
                dispatch ? () => dispatch(TASK_OVERFLOW[kind]) : undefined
              }
            >
              {dispatch ? (
                t(`overflow.${kind}`)
              ) : (
                <Link href={TASK_OVERFLOW[kind]}>{t(`overflow.${kind}`)}</Link>
              )}
            </Button>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function HrTasksScreen() {
  const t = useTranslations("Hr.assistant");
  return (
    <>
      <PageHeader
        title={t("actions.tasks")}
        backFallbackHref={ROUTES.hrToday}
      />
      <HrGate code={HR_CODES.self}>
        {ASSISTANT_ENABLED ? <TasksPanel /> : <p>{t("unavailable")}</p>}
      </HrGate>
    </>
  );
}

function TasksPanel() {
  const actor = useAssistantIdentity();
  const outcome = useHrQuery(
    hrRefs.tasks,
    actor ? { orgId: actor.orgId } : "skip",
  );
  return (
    <Panel className="max-w-3xl">
      <TaskList tasks={outcome} />
    </Panel>
  );
}
