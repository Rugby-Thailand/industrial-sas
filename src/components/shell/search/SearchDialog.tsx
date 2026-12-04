"use client";

import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type RefObject,
} from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import type { DestinationTarget } from "@/lib/navigation";
import type { PageSearchContext } from "@/lib/search/resolveIntent";
import { cn } from "@/lib/utils";

import type { SearchMode } from "./GlobalSearchProvider";
import { searchesPeople } from "./searchScope";
import type { SearchResults } from "./SearchResults";

export interface SearchResultsControls {
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly clear: () => void;
}

export interface ResultsCombobox {
  readonly expanded: boolean;
  readonly activeDescendant: string | undefined;
}

// Cache the implementation, never the state of a search or its access grants.
let loadedResults: typeof SearchResults | null = null;
let pendingResults: Promise<typeof SearchResults> | null = null;

/**
 * Loads the deferred search results and AI implementation on demand.
 * Concurrent callers share one in-flight import; a rejection clears the
 * pending slot so closing and reopening retries cleanly.
 */
export function loadSearchResults(): Promise<typeof SearchResults> {
  if (loadedResults !== null) return Promise.resolve(loadedResults);
  if (pendingResults !== null) return pendingResults;
  const request = import("./SearchResults").then(
    ({ SearchResults }) => {
      loadedResults = SearchResults;
      if (pendingResults === request) pendingResults = null;
      return SearchResults;
    },
    (error: unknown) => {
      if (pendingResults === request) pendingResults = null;
      throw error;
    },
  );
  pendingResults = request;
  return request;
}

/** Starts loading the results chunk as soon as open intent fires. */
export function preloadSearchResults(): void {
  void loadSearchResults().catch(() => undefined);
}

export function SearchDialog({
  completionRef,
  open,
  mode,
  aiAvailable,
  granted,
  pageContext,
  onOpenChange,
  onModeChange,
  onNavigate,
}: {
  /** Consumes this dialog's entry before a chosen destination is pushed. */
  readonly completionRef?: Ref<DialogCompletionHandle>;
  readonly open: boolean;
  readonly mode: SearchMode;
  readonly aiAvailable: boolean;
  readonly granted: readonly string[];
  readonly pageContext: PageSearchContext | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onModeChange: (mode: SearchMode) => void;
  readonly onNavigate: (target: DestinationTarget, trail: string) => boolean;
}) {
  // An accepted destination takes focus itself (a deep-link section), so
  // this close must not hand focus back to the opener after it. Escape, the
  // close button and a refused target leave the ordinary return in place.
  const navigated = useRef(false);
  const navigate = (target: DestinationTarget, trail: string) => {
    const accepted = onNavigate(target, trail);
    if (accepted) navigated.current = true;
    return accepted;
  };
  // Escape clears typed text first and closes only an empty search. Back is
  // not a key press: it still dismisses the dialog through its disclosure.
  const clearOnEscape = useRef<(() => boolean) | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      {...(completionRef === undefined ? {} : { completionRef })}
    >
      <DialogContent
        size="lg"
        showCloseButton={false}
        className="top-0 left-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 content-start gap-3 rounded-none p-3 sm:top-[10vh] sm:left-1/2 sm:h-auto sm:max-h-[min(42rem,80dvh)] sm:w-[calc(100%-2rem)] sm:max-w-2xl sm:-translate-x-1/2 sm:rounded-xl sm:p-4"
        data-testid="global-search"
        // Focus the input here rather than with autoFocus: the dialog first
        // records the opener, so Escape returns focus to the trigger.
        onOpenAutoFocus={(event) => {
          navigated.current = false;
          const field = (
            event.currentTarget as HTMLElement | null
          )?.querySelector<HTMLInputElement>(
            '[data-testid="global-search-input"]',
          );
          if (field) {
            event.preventDefault();
            field.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (navigated.current) event.preventDefault();
          navigated.current = false;
        }}
        onEscapeKeyDown={(event) => {
          // An IME uses Escape to drop its candidate; the search stays put.
          if (event.isComposing || event.keyCode === 229)
            event.preventDefault();
          else if (clearOnEscape.current?.()) event.preventDefault();
        }}
      >
        {open ? (
          <SearchBody
            clearOnEscape={clearOnEscape}
            mode={mode}
            aiAvailable={aiAvailable}
            granted={granted}
            pageContext={pageContext}
            onModeChange={onModeChange}
            onNavigate={navigate}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SearchBody({
  clearOnEscape,
  mode,
  aiAvailable,
  granted,
  pageContext,
  onModeChange,
  onNavigate,
}: {
  /** Clears typed text for Escape; false when there is nothing to clear. */
  readonly clearOnEscape: RefObject<(() => boolean) | null>;
  readonly mode: SearchMode;
  readonly aiAvailable: boolean;
  readonly granted: readonly string[];
  readonly pageContext: PageSearchContext | null;
  readonly onModeChange: (mode: SearchMode) => void;
  readonly onNavigate: (target: DestinationTarget, trail: string) => boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<SearchResultsControls>(null);
  const [query, setQuery] = useState("");
  const [composing, setComposing] = useState(false);
  const [combobox, setCombobox] = useState<ResultsCombobox>({
    expanded: false,
    activeDescendant: undefined,
  });
  const [Results, setResults] = useState(() => loadedResults);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    if (Results !== null) return;
    let live = true;
    void loadSearchResults().then(
      (SearchResults) => {
        if (live) setResults(() => SearchResults);
      },
      () => {
        if (live) setLoadFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [Results]);

  const clear = () => {
    controlsRef.current?.clear();
    setComposing(false);
    setQuery("");
    inputRef.current?.focus();
  };
  useImperativeHandle(clearOnEscape, () => () => {
    if (query === "") return false;
    clear();
    return true;
  });
  const canSearchPeople = searchesPeople(granted);
  return (
    <div className="flex max-h-[calc(100dvh-1.5rem)] min-h-0 flex-col gap-3 sm:max-h-[calc(min(42rem,80dvh)-2rem)]">
      {/* Search owns its close so it shares the title's row and centre line;
          other dialogs keep the shared corner close. */}
      <div className="flex min-h-touch shrink-0 items-center justify-between gap-2 dense:min-h-control">
        <DialogHeader className="min-w-0 pr-0">
          <DialogTitle>{t(mode === "AI" ? "aiTitle" : "title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("description")}
          </DialogDescription>
        </DialogHeader>
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-1 shrink-0"
            aria-label={t("close")}
            data-testid="global-search-close"
          >
            <X aria-hidden="true" className="size-4" />
          </Button>
        </DialogClose>
      </div>
      {/* The box has the row to itself: the AI is offered in the list. */}
      <div className="relative min-w-0 shrink-0">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
        />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={t("inputLabel")}
          aria-expanded={combobox.expanded}
          aria-controls={Results === null ? undefined : `${id}-results`}
          aria-autocomplete="list"
          aria-activedescendant={combobox.activeDescendant}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={mode === "AI" ? "send" : "go"}
          maxLength={300}
          placeholder={t(
            mode === "AI"
              ? "aiPlaceholder"
              : canSearchPeople
                ? "placeholderPeople"
                : "placeholder",
          )}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={(event) => {
            setComposing(false);
            setQuery(event.currentTarget.value);
          }}
          onKeyDown={(event) => controlsRef.current?.onKeyDown(event)}
          className={cn(
            "min-h-touch w-full rounded-md border border-input bg-surface py-2 pl-9 text-base text-text outline-none placeholder:text-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring",
            // Typed text stops short of the clear button.
            query === "" ? "pr-3" : "pr-12 dense:pr-11",
          )}
          data-testid="global-search-input"
        />
        {query === "" ? null : (
          <IconButton
            label={t("clear")}
            variant="ghost"
            className="absolute inset-y-0 right-0 my-auto text-muted hover:text-text dense:right-1.5"
            // The caret stays in the box: a click must not move focus here.
            onMouseDown={(event) => event.preventDefault()}
            onClick={clear}
            data-testid="global-search-clear"
          >
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>

      {Results === null ? (
        loadFailed ? (
          <p role="alert" className="px-2 text-sm text-warning">
            {t("implementationUnavailable")}
          </p>
        ) : (
          <p role="status" className="px-2 text-sm text-muted">
            {t("implementationLoading")}
          </p>
        )
      ) : (
        <Results
          controlsRef={controlsRef}
          onComboboxChange={setCombobox}
          inputRef={inputRef}
          id={id}
          query={query}
          setQuery={setQuery}
          composing={composing}
          mode={mode}
          aiAvailable={aiAvailable}
          granted={granted}
          pageContext={pageContext}
          onModeChange={onModeChange}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
