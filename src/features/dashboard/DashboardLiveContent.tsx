"use client";

import { useAuth } from "@clerk/nextjs";
import {
  useConvex,
  useConvexAuth,
  useMutation,
  useQuery_experimental,
} from "convex/react";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useConnectionStall } from "@/components/system/connectionStall";
import { HR_CODES } from "@/lib/navigation";
import { useEntryLabel } from "@/components/shell/useEntryLabel";
import { useShownTiles } from "./useShownTiles";
import { useOpenAllMenus } from "@/components/shell/useOpenAllMenus";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Sheet,
  SheetTrigger,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import {
  operationErrorCode,
  useAsyncOperation,
} from "@/hooks/useAsyncOperation";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { Link } from "@/i18n/navigation";

import { clientRef, type RefValue } from "@/lib/convex/clientRef";
import { quickMenuTile } from "@/lib/quickMenuCatalog";
import { api } from "../../../convex/_generated/api";
import {
  badgeCount,
  isQuickMenuKey,
  MAX_READ_RETRY_ATTEMPT,
  quickMenuReadArgs,
  sameClerkScope,
  unreadBadgeText,
  type QuickMenuKey as MenuKey,
} from "../../../convex/model/home/quickMenu";

import type { QuickMenuEditorProps } from "./QuickMenuCustomizeSheet";
import { DashboardRecent } from "./DashboardRecent";
import { DashboardWorkQueue } from "./DashboardWorkQueue";
import {
  inspectQuickMenuCommand,
  removeInvalidQuickMenuCommand,
  removeQuickMenuCommand,
  storeQuickMenuCommand,
  type QuickMenuCommand,
  type QuickMenuRecoveryState,
} from "./quickMenuStore";

const currentRef = clientRef(api.workspace.quickMenus.current);
const saveRef = clientRef(api.workspace.quickMenus.save);
const receiptRef = clientRef(api.workspace.quickMenus.receiptStatus);
const unreadRef = clientRef(api.hr.notifications.unreadSummary);
type Snapshot = RefValue<typeof currentRef>;
export type QuickMenuSnapshot = Snapshot;
// The editor loads only when Customize is first wanted.
const loadCustomizeSheet = () =>
  import("./QuickMenuCustomizeSheet").then((module) => ({
    default: module.QuickMenuCustomizeSheet,
  }));
const QuickMenuCustomizeSheet = lazy(loadCustomizeSheet);
type Draft = {
  readonly owner: string;
  readonly baseVersion: number;
  readonly baseKeys: readonly MenuKey[];
  readonly pinned: readonly MenuKey[];
};

const EMPTY_KEYS: readonly MenuKey[] = [];
let lastReadAttempt = -1;
function nextReadAttempt() {
  lastReadAttempt = (lastReadAttempt + 1) % (MAX_READ_RETRY_ATTEMPT + 1);
  return lastReadAttempt;
}
const DEFINITIVE_ROLLBACK_CODES = new Set([
  "INVALID_INPUT",
  "INVALID_WRITE",
  "NOT_FOUND",
  "INVALID_INDEX_RESULT",
  "INVALID_INDEX_QUERY",
  "INVALID_TENANT_TABLE",
  "INVALID_LIMIT",
  "CAPACITY_DATA_LIMIT",
  "TENANT_SCOPE_MISMATCH",
  "ACTOR_SCOPE_MISMATCH",
]);

const DETERMINISTIC_RESEND_REFUSALS = new Set([
  "REQUEST_ID_INVALID",
  "PINNED_KEYS_INVALID",
  "VERSION_INVALID",
  "VERSION_LIMIT",
  "VERSION_STALE",
  "PIN_NOT_AVAILABLE",
  "REQUEST_ARGUMENT_CONFLICT",
]);

function equalKeys(left: readonly MenuKey[], right: readonly MenuKey[]) {
  return (
    left.length === right.length &&
    left.every((key, index) => key === right[index])
  );
}

function sameCommand(left: QuickMenuCommand, right: QuickMenuCommand) {
  return (
    left.requestId === right.requestId &&
    sameClerkScope(left.expectedClerkScope, right.expectedClerkScope) &&
    left.expectedActorUserId === right.expectedActorUserId &&
    left.expectedVersion === right.expectedVersion &&
    equalKeys(left.pinnedKeys, right.pinnedKeys)
  );
}

export function DashboardLiveContent({
  initialQuickMenu,
}: {
  readonly initialQuickMenu?: Snapshot | undefined;
} = {}) {
  const t = useTranslations("Home");
  const label = useEntryLabel();
  const { isLoaded, userId, orgId } = useAuth();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const hr = useHrAccess();
  const convex = useConvex();
  const saveMutation = useMutation(saveRef);
  const openAllMenus = useOpenAllMenus();
  const sheetCompletion = useRef<SheetCompletionHandle>(null);
  const activeClerk = useMemo(
    () =>
      isLoaded && userId && orgId
        ? { clerkUserId: userId, clerkOrgId: orgId }
        : null,
    [isLoaded, userId, orgId],
  );
  // Undefined until a real retry, so Home shares the sidebar's and the SSR
  // preload's read (and the server's cache); a retry splits off a new read.
  const [readRetryAttempt, setReadRetryAttempt] = useState<number>();
  const current = useQuery_experimental({
    query: currentRef,
    args:
      activeClerk && isAuthenticated && !isLoading
        ? quickMenuReadArgs(activeClerk, readRetryAttempt)
        : "skip",
  });
  const snapshot =
    current.status === "success" &&
    current.data.ok &&
    activeClerk &&
    isAuthenticated &&
    !isLoading &&
    sameClerkScope(current.data.value.clerkScope, activeClerk)
      ? current.data.value
      : null;
  const [seedRetired, setSeedRetired] = useState(false);
  // The SSR read paints tiles only until the live read settles for the same
  // Clerk scope; a denial, sign-out or other member retires it for good.
  const seed =
    initialQuickMenu &&
    !seedRetired &&
    current.status === "pending" &&
    (!isLoaded ||
      (activeClerk && sameClerkScope(initialQuickMenu.clerkScope, activeClerk)))
      ? initialQuickMenu
      : null;
  const shown = snapshot ?? seed;
  const readScope = isAuthenticated && !isLoading ? activeClerk : null;
  const canReadUnread =
    shown?.availableKeys.includes("hr.notifications") ||
    (hr.status === "READY" &&
      hr.employee !== undefined &&
      hr.permissions.includes(HR_CODES.self));
  const unread = useQuery_experimental({
    query: unreadRef,
    args:
      readScope && canReadUnread
        ? {
            expectedClerkScope: readScope,
            ...(readRetryAttempt === undefined ? {} : { readRetryAttempt }),
          }
        : "skip",
  });
  const unreadSummary =
    canReadUnread &&
    readScope &&
    unread.status === "success" &&
    unread.data.ok &&
    sameClerkScope(unread.data.value.clerkScope, readScope)
      ? unread.data.value
      : null;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [revocationEpoch, setRevocationEpoch] = useState(0);
  const [message, setMessage] = useState("");
  const [checkedReceipt, setCheckedReceipt] = useState<{
    readonly command: QuickMenuCommand;
    readonly status: "NOT_FOUND" | "CONFLICT" | "INVALID_INPUT";
  }>();
  const [operation, setOperation] =
    useState<QuickMenuEditorProps["operation"]>("save");
  const [recovery, setRecovery] = useState<{
    readonly owner: string;
    readonly state: QuickMenuRecoveryState;
  } | null>(null);
  const snapshotOwner = snapshot
    ? JSON.stringify([
        snapshot.clerkScope.clerkOrgId,
        snapshot.clerkScope.clerkUserId,
        snapshot.actorUserId,
      ])
    : undefined;
  const [visit, setVisit] = useState<{
    owner: string;
    clerk: NonNullable<typeof activeClerk>;
  }>();
  const previous = useRef<{
    scope: typeof activeClerk;
    snapshot: Snapshot | null;
  }>({
    scope: null,
    snapshot: null,
  });
  const denied =
    isLoaded &&
    !isLoading &&
    (!activeClerk ||
      !isAuthenticated ||
      (current.status === "success" && !current.data.ok));
  if (!seedRetired && initialQuickMenu && (snapshot || denied)) {
    setSeedRetired(true);
  }
  useLayoutEffect(() => {
    const prior = previous.current;
    const changedClerk =
      !!prior.scope &&
      (!activeClerk || !sameClerkScope(prior.scope, activeClerk));
    const revoked =
      !!prior.snapshot &&
      (denied ||
        changedClerk ||
        (snapshot !== null &&
          (prior.snapshot.actorUserId !== snapshot.actorUserId ||
            prior.snapshot.availableKeys.some(
              (key) => !snapshot.availableKeys.includes(key),
            ))));
    if (revoked || changedClerk) {
      setOpen(false);
      setDraft(null);
      setMessage("");
      setCheckedReceipt(undefined);
      setRevocationEpoch((epoch) => epoch + 1);
      if (
        changedClerk ||
        (snapshot && prior.snapshot?.actorUserId !== snapshot.actorUserId)
      ) {
        setReadRetryAttempt(nextReadAttempt());
      }
    }
    if (snapshotOwner && activeClerk) {
      // Keep the committed actor through transport retries without reusing a prior Clerk identity.
      // oxlint-disable-next-line react/set-state-in-effect
      setVisit((priorVisit) =>
        priorVisit?.owner === snapshotOwner
          ? priorVisit
          : { owner: snapshotOwner, clerk: activeClerk },
      );
    }
    if (revoked || changedClerk || snapshot) {
      previous.current = { scope: activeClerk, snapshot };
    } else if (!prior.scope) {
      previous.current = { scope: activeClerk, snapshot: null };
    }
  }, [activeClerk, denied, snapshot, snapshotOwner]);
  const operationOwner =
    snapshotOwner ??
    (activeClerk && !denied && visit && sameClerkScope(activeClerk, visit.clerk)
      ? visit.owner
      : undefined);
  const op = useAsyncOperation({
    scope:
      operationOwner === undefined
        ? undefined
        : `${operationOwner}:${revocationEpoch}`,
    navigation: "owned",
    describeError: () => t("saveError"),
  });

  useEffect(() => {
    if (snapshotOwner === undefined || snapshot === null) return;
    const sync = () => {
      setRecovery({
        owner: snapshotOwner,
        state: inspectQuickMenuCommand(
          snapshot.clerkScope,
          snapshot.actorUserId,
        ),
      });
    };
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [snapshotOwner, snapshot]);

  // A reconnect retries a failed read; a healthy one is resubscribed as is.
  const readsFailed = current.status === "error" || unread.status === "error";
  const failedReads = useRef(readsFailed);
  useEffect(() => {
    failedReads.current = readsFailed;
  }, [readsFailed]);
  useEffect(() => {
    let connected = convex.connectionState().isWebSocketConnected;
    return convex.subscribeToConnectionState(({ isWebSocketConnected }) => {
      if (!connected && isWebSocketConnected && failedReads.current)
        setReadRetryAttempt(nextReadAttempt());
      connected = isWebSocketConnected;
    });
  }, [convex]);

  const recoveryReady = !!snapshotOwner && recovery?.owner === snapshotOwner;
  const recoveryState = recoveryReady ? recovery.state : null;
  const command =
    recoveryState?.status === "command" ? recoveryState.command : null;
  const recoveryInvalid = recoveryState?.status === "invalid";
  const recoveryUnavailable = recoveryState?.status === "unavailable";
  const activeDraft = draft?.owner === operationOwner ? draft : null;
  const available = shown?.availableKeys.filter(isQuickMenuKey) ?? EMPTY_KEYS;
  const pinned = (shown?.pinnedKeys ?? EMPTY_KEYS).filter((key) =>
    available.includes(key),
  );
  const draftPinned = activeDraft?.pinned ?? pinned;
  const { shownTile, withPins } = useShownTiles();
  const dirty =
    !!activeDraft && !equalKeys(activeDraft.pinned, activeDraft.baseKeys);
  const stale =
    !!activeDraft && !!snapshot && snapshot.version !== activeDraft.baseVersion;
  const atLimit = !!snapshot && snapshot.version >= snapshot.maxVersion;
  const canSave =
    !!snapshot && recoveryState?.status === "empty" && !stale && !atLimit;
  const readFailed = current.status === "error";
  const retryRead = () => {
    if (recoveryUnavailable) {
      setMessage("");
      op.setError("");
    }
    setReadRetryAttempt(nextReadAttempt());
    if (snapshot && snapshotOwner) {
      refreshRecovery(snapshotOwner, snapshot.clerkScope, snapshot.actorUserId);
    }
  };
  const badgeStatus =
    pinned.some((key) => quickMenuTile(key).badge !== undefined) &&
    !unreadSummary
      ? unread.status === "pending"
        ? "pending"
        : "error"
      : null;

  const discard = () => {
    setDraft(null);
    setMessage("");
    setCheckedReceipt(undefined);
  };

  function loadSavedDraft() {
    if (!snapshot || !snapshotOwner) return;
    setDraft({
      owner: snapshotOwner,
      baseVersion: snapshot.version,
      baseKeys: pinned,
      pinned,
    });
  }

  const [sheetWanted, setSheetWanted] = useState(false);
  if (open && !sheetWanted) setSheetWanted(true);

  function setSheetOpen(next: boolean) {
    if (next && !snapshot) return;
    if (next) loadSavedDraft();
    else discard();
    setOpen(next);
  }

  function finish() {
    setDraft(null);
    setMessage("");
    op.complete(() => {
      if (!sheetCompletion.current?.completeOwned?.(() => setOpen(false))) {
        // A newer foreground may own the current entry. Retire only this editor.
        setRevocationEpoch((epoch) => epoch + 1);
        setOpen(false);
      }
    });
  }

  function refreshRecovery(
    owner: string,
    scope: QuickMenuCommand["expectedClerkScope"],
    actorUserId: string,
  ) {
    const state = inspectQuickMenuCommand(scope, actorUserId);
    setRecovery((current) =>
      current?.owner === owner ? { owner, state } : current,
    );
    return state;
  }

  async function issue(entry: QuickMenuCommand, retry: boolean) {
    try {
      const result = await saveMutation({ ...entry, includePurchasing: true });
      const outcome = result.ok ? result.value : null;
      if (outcome?.ok) {
        removeQuickMenuCommand(entry);
        return true;
      }
      // Initial refusals never wrote; post-receipt resend refusals only release
      // when the server proves this exact payload cannot commit.
      if (
        !retry ||
        (outcome !== null && DETERMINISTIC_RESEND_REFUSALS.has(outcome.code))
      ) {
        removeQuickMenuCommand(entry);
      }
      throw new Error(outcome?.code ?? "ACCESS_DENIED");
    } catch (error) {
      if (!retry && DEFINITIVE_ROLLBACK_CODES.has(operationErrorCode(error))) {
        removeQuickMenuCommand(entry);
      }
      throw error;
    }
  }

  async function save(closeAfterSave = false) {
    if (!snapshot || !snapshotOwner || !activeDraft || !canSave || !dirty)
      return false;
    const owner = snapshotOwner;
    const next: QuickMenuCommand = {
      requestId: crypto.randomUUID(),
      expectedClerkScope: snapshot.clerkScope,
      expectedActorUserId: snapshot.actorUserId,
      expectedVersion: activeDraft.baseVersion,
      pinnedKeys: activeDraft.pinned,
    };
    setMessage("");
    setOperation("save");
    return (
      (await op
        .run(
          async () => {
            // Recheck storage immediately before issuing a mutation. A tab may
            // have created or damaged a record since our last storage event.
            const pending = inspectQuickMenuCommand(
              next.expectedClerkScope,
              next.expectedActorUserId,
            );
            if (pending.status !== "empty") {
              setRecovery({ owner, state: pending });
              throw new Error(
                pending.status === "command"
                  ? "RECOVERY_PENDING"
                  : pending.status === "invalid"
                    ? "INVALID_RECOVERY"
                    : "STORAGE_UNAVAILABLE",
              );
            }
            storeQuickMenuCommand(next);
            return issue(next, false);
          },
          closeAfterSave ? finish : discard,
        )
        .finally(() =>
          refreshRecovery(
            owner,
            next.expectedClerkScope,
            next.expectedActorUserId,
          ),
        )) === true
    );
  }

  function finishRecovered(entry: QuickMenuCommand) {
    if (
      !dirty ||
      (activeDraft?.baseVersion === entry.expectedVersion &&
        equalKeys(activeDraft.pinned, entry.pinnedKeys))
    )
      finish();
  }

  const receiptForCommand =
    command && checkedReceipt && sameCommand(checkedReceipt.command, command)
      ? checkedReceipt.status
      : null;

  const canResend =
    !!snapshot &&
    !!command &&
    receiptForCommand === "NOT_FOUND" &&
    snapshot.version === command.expectedVersion &&
    !atLimit &&
    command.pinnedKeys.every((key) => available.includes(key));

  // After a legitimate scoped receipt check proves this payload cannot be
  // replayed (CONFLICT/INVALID_INPUT, or NOT_FOUND blocked by version, limit,
  // or lost grants), the member can explicitly release just this command.
  const canDismissUnavailable =
    !!snapshot &&
    !!command &&
    (receiptForCommand === "CONFLICT" ||
      receiptForCommand === "INVALID_INPUT" ||
      (receiptForCommand === "NOT_FOUND" && !canResend));

  function dismissUnavailable() {
    if (!canDismissUnavailable || !command || !snapshotOwner || op.busy) return;
    const target = command;
    const owner = snapshotOwner;
    try {
      removeQuickMenuCommand(target);
      loadSavedDraft();
      setMessage("");
      op.setError("");
      setCheckedReceipt(undefined);
      refreshRecovery(
        owner,
        target.expectedClerkScope,
        target.expectedActorUserId,
      );
    } catch {
      refreshRecovery(
        owner,
        target.expectedClerkScope,
        target.expectedActorUserId,
      );
      setMessage(t("checkError"));
    }
  }

  function resetInvalid() {
    if (
      !snapshot ||
      !snapshotOwner ||
      op.busy ||
      recoveryState?.status !== "invalid"
    )
      return;
    const owner = snapshotOwner;
    const invalidKey = recoveryState.key;
    try {
      removeInvalidQuickMenuCommand(
        snapshot.clerkScope,
        snapshot.actorUserId,
        invalidKey,
      );
      setMessage("");
      op.setError("");
      setCheckedReceipt(undefined);
      refreshRecovery(owner, snapshot.clerkScope, snapshot.actorUserId);
    } catch {
      setRecovery({ owner, state: { status: "unavailable" } });
      setMessage(t("checkError"));
    }
  }

  function resend() {
    if (!command || !snapshotOwner || !canResend) return;
    const target = command;
    const owner = snapshotOwner;
    setMessage("");
    setCheckedReceipt(undefined);
    setOperation("resend");
    void op
      .run(
        () => issue(target, true),
        () => {
          const next = refreshRecovery(
            owner,
            target.expectedClerkScope,
            target.expectedActorUserId,
          );
          if (next.status === "empty") finishRecovered(target);
        },
      )
      .finally(() =>
        refreshRecovery(
          owner,
          target.expectedClerkScope,
          target.expectedActorUserId,
        ),
      );
  }

  function verify() {
    if (!snapshot || !snapshotOwner || !command) return;
    const target = command;
    const owner = snapshotOwner;
    setMessage("");
    setCheckedReceipt(undefined);
    setOperation("verify");
    void op.run(
      async () => {
        try {
          const result = await convex.query(receiptRef, target);
          if (!result.ok) throw new Error("RECEIPT_DENIED");
          const receipt = result.value?.status;
          if (
            receipt === "NOT_FOUND" ||
            receipt === "CONFLICT" ||
            receipt === "INVALID_INPUT"
          ) {
            return receipt;
          }
          if (receipt !== "CONFIRMED") throw new Error(String(receipt));
          removeQuickMenuCommand(target);
          return "CONFIRMED" as const;
        } catch (error) {
          throw new Error("VERIFICATION_FAILED", { cause: error });
        }
      },
      (receipt) => {
        if (receipt === "NOT_FOUND") {
          setMessage(t("unconfirmed"));
          setCheckedReceipt({ command: target, status: "NOT_FOUND" });
          return;
        }
        if (receipt === "CONFLICT" || receipt === "INVALID_INPUT") {
          setMessage(t("receiptCannotReplay"));
          setCheckedReceipt({ command: target, status: receipt });
          return;
        }
        const next = refreshRecovery(
          owner,
          target.expectedClerkScope,
          target.expectedActorUserId,
        );
        retryRead();
        if (next.status === "empty") finishRecovered(target);
      },
    );
  }

  const status =
    message ||
    (readFailed
      ? t("readError")
      : command
        ? op.errorCode === "VERIFICATION_FAILED"
          ? t("checkError")
          : t("recovery")
        : recoveryInvalid
          ? t("invalidRecovery")
          : recoveryUnavailable
            ? t("storageUnavailable")
            : atLimit
              ? t("versionLimit")
              : stale
                ? t("stale")
                : snapshot
                  ? op.error ||
                    (badgeStatus === "error" ? t("badgesUnavailable") : "")
                  : t("loading"));

  return (
    <Sheet
      open={open}
      onOpenChange={setSheetOpen}
      backPending={op.busy}
      backRevocationEpoch={revocationEpoch}
      completionRef={sheetCompletion}
    >
      <div className="@container">
        <div className="grid items-start gap-x-6 gap-y-4 @min-[46rem]:has-[>[data-home-work-queue]]:grid-cols-[minmax(0,1fr)_minmax(16rem,19rem)] @min-[46rem]:[&>[data-home-recent]]:col-start-1 @min-[46rem]:[&>[data-home-work-queue]]:col-start-2 @min-[46rem]:[&>[data-home-work-queue]]:row-span-2 @min-[46rem]:[&>[data-home-work-queue]]:row-start-1">
          <section aria-labelledby="quick-menu-heading" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <h2
                  id="quick-menu-heading"
                  className="min-w-0 text-[0.9375rem] font-semibold tracking-tight text-text"
                >
                  {t("quickMenus")}
                </h2>
                {!shown && !denied && !readFailed ? (
                  <QuickMenuLoadingCue />
                ) : null}
              </div>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-me-3 text-link hover:bg-accent-surface hover:text-link dense:-me-2.5"
                  disabled={!snapshot}
                  onPointerEnter={() => void loadCustomizeSheet()}
                  onFocus={() => void loadCustomizeSheet()}
                >
                  <SlidersHorizontal aria-hidden />
                  {t("customize")}
                </Button>
              </SheetTrigger>
            </div>
            <QuickMenuOverview
              denied={denied}
              readFailed={readFailed}
              loading={!shown}
              onRetry={retryRead}
              pinned={pinned.filter(shownTile)}
              count={(key) =>
                unreadSummary
                  ? (badgeCount(quickMenuTile(key).badge, unreadSummary) ?? 0)
                  : 0
              }
              label={(key) => label(quickMenuTile(key))}
            />
            <UnreadBadgeStatus state={badgeStatus} onRetry={retryRead} />
            <div className="flex items-center justify-start">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ms-3 text-muted hover:bg-raised hover:text-text dense:-ms-2.5"
                onClick={openAllMenus}
              >
                {t("allMenus")}
                <ChevronRight aria-hidden />
              </Button>
            </div>
          </section>
          <DashboardWorkQueue
            clerkScope={readScope}
            unreadSummary={unreadSummary}
          />
          {shown ? (
            <DashboardRecent
              availableKeys={available.filter(
                (key) => !pinned.includes(key) && shownTile(key),
              )}
            />
          ) : null}
        </div>
      </div>
      <Suspense fallback={null}>
        {sheetWanted ? (
          <QuickMenuCustomizeSheet
            pinned={draftPinned.filter(shownTile)}
            available={available.filter(shownTile)}
            onChange={(next) => setDraft((current) => withPins(current, next))}
            canEdit={canSave && !op.busy}
            dirty={dirty}
            pending={op.busy}
            operation={operation}
            save={canSave ? save : undefined}
            discard={discard}
            status={status}
            readRetry={
              readFailed || recoveryUnavailable || badgeStatus === "error"
                ? retryRead
                : undefined
            }
            verify={command ? verify : undefined}
            resend={
              canResend || (op.busy && operation === "resend")
                ? resend
                : undefined
            }
            dismissUnavailable={
              canDismissUnavailable ? dismissUnavailable : undefined
            }
            resetInvalid={recoveryInvalid ? resetInvalid : undefined}
          />
        ) : null}
      </Suspense>
    </Sheet>
  );
}

const LOADING_CUE_DELAY_MS = 250;

/** A visible cue beside the heading once loading outlasts a blink. */
function QuickMenuLoadingCue() {
  const t = useTranslations("Home");
  const stalled = useConnectionStall() !== null;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), LOADING_CUE_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (stalled || !(delayed || reducedMotion)) return null;
  return (
    <span
      aria-hidden
      data-home-loading-cue=""
      className="flex min-w-0 items-center gap-1.5 text-xs text-muted"
    >
      <Spinner role={undefined} aria-label={undefined} className="size-3.5" />
      <span className="truncate">{t("loading")}</span>
    </span>
  );
}

function UnreadBadgeStatus({
  state,
  onRetry,
}: {
  readonly state: "pending" | "error" | null;
  readonly onRetry: () => void;
}) {
  const t = useTranslations("Home");
  if (state === null) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-muted">
      <p role="status">
        {t(state === "error" ? "badgesUnavailable" : "badgesLoading")}
      </p>
      {state === "error" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-link hover:bg-accent-surface hover:text-link"
          onClick={onRetry}
        >
          {t("retryBadges")}
        </Button>
      )}
    </div>
  );
}

function QuickMenuOverview({
  denied,
  readFailed,
  loading,
  onRetry,
  pinned,
  count,
  label,
}: {
  readonly denied: boolean;
  readonly readFailed: boolean;
  readonly loading: boolean;
  readonly onRetry: () => void;
  readonly pinned: readonly MenuKey[];
  readonly count: (key: MenuKey) => number;
  readonly label: (key: MenuKey) => string;
}) {
  const t = useTranslations("Home");
  if (denied) return <Notice title={t("denied")} />;
  if (readFailed)
    return (
      <Notice
        tone="warning"
        title={t("readError")}
        action={
          <Button type="button" variant="outline" onClick={onRetry}>
            {t("retry")}
          </Button>
        }
      />
    );
  if (loading)
    return (
      <div role="status" className="grid grid-cols-2 gap-2 sm:gap-2.5">
        <span className="sr-only">{t("loading")}</span>
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            aria-hidden
            data-quick-menu-skeleton=""
            className={
              index === 0
                ? "grid min-h-22 content-start gap-2 rounded-lg border border-primary-border/30 bg-accent-surface/65 px-3 py-2.5 sm:flex sm:min-h-15 sm:items-center sm:gap-3"
                : "grid min-h-22 content-start gap-2 rounded-lg border border-border bg-surface px-3 py-2.5 sm:flex sm:min-h-15 sm:items-center sm:gap-3"
            }
          >
            <Skeleton
              className={
                index === 0
                  ? "size-8 rounded-md bg-primary/20 sm:size-9"
                  : "size-8 rounded-md sm:size-9"
              }
            />
            <Skeleton
              className={
                index === 0
                  ? "h-4 w-24 rounded-sm bg-primary/15"
                  : "h-4 w-24 rounded-sm"
              }
            />
          </div>
        ))}
      </div>
    );
  if (pinned.length === 0)
    return (
      <p className="rounded-lg border border-dashed border-border bg-surface px-4 py-5 text-sm leading-relaxed text-muted">
        {t("empty")}
      </p>
    );
  return (
    <ul className="grid grid-cols-2 gap-2 sm:gap-2.5">
      {pinned.map((key, index) => {
        const { href, Icon } = quickMenuTile(key);
        const title = label(key);
        const unread = count(key);
        const pill = unreadBadgeText(unread);
        const lead = index === 0;
        return (
          <li key={key} className="min-w-0">
            <Link
              href={href}
              aria-label={
                pill
                  ? [
                      title,
                      pill === "99+"
                        ? t("unreadOverflow")
                        : t("unread", { count: unread }),
                    ].join(", ")
                  : undefined
              }
              data-lead={lead ? "" : undefined}
              data-unread={pill ? "" : undefined}
              className={
                lead
                  ? "group/tile grid h-full min-h-22 min-w-0 grid-cols-[2rem_minmax(0,1fr)] content-start items-center gap-x-2 gap-y-2 rounded-lg border border-primary-border/30 bg-accent-surface/65 px-3 py-2.5 text-sm text-text focus-ring transition-colors hover:border-primary-border hover:bg-accent-surface sm:flex sm:min-h-15 sm:items-center sm:gap-3 sm:px-3 sm:py-2.5"
                  : "group/tile grid h-full min-h-22 min-w-0 grid-cols-[2rem_minmax(0,1fr)] content-start items-center gap-x-2 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-text focus-ring transition-colors hover:border-border-strong/55 hover:bg-raised sm:flex sm:min-h-15 sm:items-center sm:gap-3 sm:px-3 sm:py-2.5"
              }
            >
              <span
                aria-hidden
                className={
                  lead
                    ? "col-start-1 row-start-1 grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground sm:size-9"
                    : "col-start-1 row-start-1 grid size-8 shrink-0 place-items-center rounded-md bg-raised text-link sm:size-9"
                }
              >
                <Icon aria-hidden className="size-4" />
              </span>
              <span
                className={
                  lead
                    ? "col-span-2 row-start-2 min-w-0 text-sm leading-[1.45] font-semibold [overflow-wrap:anywhere] whitespace-normal text-text sm:flex-1 sm:leading-[1.35]"
                    : "col-span-2 row-start-2 min-w-0 text-sm leading-[1.45] font-medium [overflow-wrap:anywhere] whitespace-normal text-text sm:flex-1 sm:leading-[1.35]"
                }
              >
                {title}
              </span>
              {pill && (
                <span
                  aria-hidden
                  className={
                    lead
                      ? "col-start-2 row-start-1 inline-flex h-5.5 min-w-6 shrink-0 items-center justify-center justify-self-end rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums sm:ms-auto"
                      : "col-start-2 row-start-1 inline-flex h-5.5 min-w-6 shrink-0 items-center justify-center justify-self-end rounded-full bg-accent-surface px-1.5 text-xs font-semibold text-link tabular-nums sm:ms-auto"
                  }
                >
                  {pill}
                </span>
              )}
              <ChevronRight
                aria-hidden
                className={
                  lead && !pill
                    ? "col-start-2 row-start-1 size-4 shrink-0 justify-self-end text-link transition-transform group-hover/tile:translate-x-0.5 sm:ms-auto"
                    : "hidden"
                }
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
