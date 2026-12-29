"use client";

import { useMutation } from "convex/react";
import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  Download,
  Sigma,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { Spinner } from "@/components/ui/spinner";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { downloadCsv } from "@/lib/csv";

import { useHrError } from "../HrShared";
import { KIND_ICON } from "../parts/requestKinds";
import { readableFile } from "./readableFile";
import {
  FILE_KINDS,
  fileName,
  readTimeFile,
  TimeFileError,
  type FileFilter,
  type FileKind,
  type Progress,
} from "./timeFile";
import { useFileWords } from "./useFileWords";

const ICON: Readonly<Record<FileKind, LucideIcon>> = {
  SUMMARY: Sigma,
  TIME: CalendarDays,
  OVERTIME: KIND_ICON.OVERTIME,
  LEAVE: KIND_ICON.LEAVE,
};

type State =
  | { readonly kind: "IDLE" }
  | { readonly kind: "BUSY"; readonly file: FileKind; readonly at: Progress }
  | { readonly kind: "DONE"; readonly file: FileKind; readonly rows: number }
  | { readonly kind: "FAILED"; readonly file: FileKind; readonly code: string };

/**
 * The time on the page as a file for a spreadsheet. It goes on when the dialog
 * is closed, and stops when the page is left.
 */
export function TimeDownload({
  filter,
  scope,
  filtered,
  shown,
  chosen,
}: {
  readonly filter: FileFilter;
  /** The days and the people the file is about, in words. */
  readonly scope: string;
  /** Narrowed to a site, a department or a name. */
  readonly filtered: boolean;
  /** How many people the page lists, when that is known. */
  readonly shown: number | undefined;
  /** The page lists only who is late, on leave …; a file holds everybody. */
  readonly chosen: boolean;
}) {
  const t = useTranslations("Hr.timeSheet.download");
  const message = useHrError();
  const words = useFileWords();
  const send = useMutation(hrRefs.downloadTime);
  const [state, setState] = useState<State>({ kind: "IDLE" });
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const [open, setOpen] = useState(false);
  const answer = useHrQuery(
    hrRefs.downloadCovers,
    open ? filter : "skip",
    false,
  );
  const covers = answer?.ok && answer.value.ok ? answer.value : undefined;
  const people = covers?.people ?? undefined;
  const more =
    covers === undefined
      ? null
      : people === undefined
        ? covers.wider || chosen
          ? t("maybeMore")
          : null
        : shown === undefined
          ? covers.wider || chosen
            ? t("covers", { count: people })
            : null
          : people > shown
            ? t("coversMore", { count: people, shown })
            : null;
  const busy = state.kind === "BUSY";
  const start = async (file: FileKind) => {
    if (busy) return;
    setState({ kind: "BUSY", file, at: { people: 0, rows: 0 } });
    try {
      const whole = await readTimeFile({
        send,
        kind: file,
        filter,
        onProgress: (at) => setState({ kind: "BUSY", file, at }),
        stopped: () => left.current,
      });
      if (whole === null) return;
      if (whole.rows > 0)
        downloadCsv(fileName(file, filter), readableFile(whole.csv, words));
      setState({ kind: "DONE", file, rows: whole.rows });
    } catch (error) {
      if (left.current) return;
      setState({
        kind: "FAILED",
        file,
        code: error instanceof TimeFileError ? error.code : "FAILED",
      });
    }
  };
  return (
    <Dialog
      onOpenChange={(next) => {
        setOpen(next);
        // What the last file came to is old news the next time.
        if (next && !busy) setState({ kind: "IDLE" });
      }}
    >
      <DialogTrigger asChild>
        <IconButton label={t(busy ? "busy" : "open")}>
          {busy ? (
            <Spinner aria-hidden="true" />
          ) : (
            <Download aria-hidden="true" />
          )}
        </IconButton>
      </DialogTrigger>
      <DialogContent
        size="sm"
        closeLabel={t("close")}
        aria-describedby={undefined}
        className="gap-2"
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <p className="text-sm leading-5 text-muted">{scope}</p>
          <p
            role="note"
            className="flex items-center gap-1.5 text-sm leading-5 text-text empty:hidden"
          >
            {more === null ? null : (
              <>
                <Users aria-hidden="true" className="size-4 shrink-0" />
                {more}
              </>
            )}
          </p>
        </DialogHeader>
        <ul>
          {FILE_KINDS.map((file) => {
            const Icon = ICON[file];
            const name = t(`kind.${file}`);
            const mine = state.kind !== "IDLE" && state.file === file;
            return (
              <li
                key={file}
                className="border-t border-border/60 first:border-t-0"
              >
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t("get", { name })}
                  onClick={() => void start(file)}
                  className="flex min-h-11 w-full items-center gap-3 rounded text-left text-sm text-text focus-ring hover:text-link disabled:text-muted"
                >
                  <Icon
                    aria-hidden="true"
                    className="size-5 shrink-0 text-muted"
                  />
                  <span className="min-w-0 flex-1">{name}</span>
                  {mine && busy ? (
                    <Spinner aria-hidden="true" />
                  ) : (
                    <Download aria-hidden="true" className="size-4 text-link" />
                  )}
                </button>
                {mine ? (
                  <FileState
                    state={state}
                    // Filtered, the server also looks at who is left out.
                    people={filtered ? undefined : people}
                    message={message}
                    onAgain={() => void start(file)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function FileState({
  state,
  people,
  message,
  onAgain,
}: {
  readonly state: Exclude<State, { kind: "IDLE" }>;
  readonly people: number | undefined;
  readonly message: (code: string) => string;
  readonly onAgain: () => void;
}) {
  const t = useTranslations("Hr.timeSheet.download");
  if (state.kind === "BUSY") {
    // The last part is never known to be the last before it is here.
    const done =
      people === undefined || people === 0
        ? undefined
        : Math.min(95, Math.round((state.at.people / people) * 100));
    return (
      <div className="space-y-1 pb-3 pl-8">
        <span
          role="progressbar"
          aria-label={t("busy")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={done}
          className="block h-1.5 overflow-hidden rounded-full bg-data-track forced-colors:border"
        >
          <span
            className={
              done === undefined
                ? "block h-full w-1/3 animate-pulse rounded-full bg-data-1 forced-colors:bg-[CanvasText]"
                : "block h-full rounded-full bg-data-1 transition-[width] forced-colors:bg-[CanvasText]"
            }
            style={done === undefined ? undefined : { width: `${done}%` }}
          />
        </span>
        {state.at.rows === 0 ? null : (
          <p className="text-xs leading-4 text-muted tabular-nums">
            {t("rows", { count: state.at.rows })}
          </p>
        )}
      </div>
    );
  }
  if (state.kind === "DONE")
    return (
      <p
        role="status"
        className="flex items-center gap-1.5 pb-3 pl-8 text-sm leading-5 text-muted"
      >
        {state.rows > 0 ? (
          <CircleCheck aria-hidden="true" className="size-4 text-success" />
        ) : null}
        {state.rows > 0 ? t("saved", { count: state.rows }) : t("empty")}
      </p>
    );
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-2 pl-8 text-sm leading-5 text-text"
    >
      <span className="flex min-w-0 flex-1 basis-48 items-start gap-1.5">
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-danger"
        />
        <span>
          {t("failed")}
          {state.code === "FAILED" || state.code === "UNKNOWN"
            ? null
            : ` ${message(state.code)}`}
        </span>
      </span>
      <Button type="button" variant="outline" onClick={onAgain}>
        {t("again")}
      </Button>
    </div>
  );
}
