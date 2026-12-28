"use client";

import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { preferences } from "@/lib/browser/storage";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import {
  isFloorLanguage,
  type FloorLanguage,
} from "../../convex/model/stock/languages";
import { FLOOR_WORDS, withWords, type Words } from "./floorWords";
import { usePathname } from "./navigation";
import { SpokenLanguage } from "./spokenLanguage";

/** The pages of the simple way. Only these have words in every language. */
const PAGES: readonly string[] = [
  ROUTES.palletFloor,
  ROUTES.palletPacking,
  ROUTES.palletStore,
  ROUTES.palletLoading,
];

// On the device, as people share the phones and not the accounts.
const KEY = "floor:language";
/** On a phone that keeps nothing, the choice holds until the page is closed. */
let unsaved: FloorLanguage | null = null;
const read = () =>
  preferences.read(
    KEY,
    (saved) => (isFloorLanguage(saved) ? saved : null),
    null,
  ) ?? unsaved;
function write(next: FloorLanguage | null) {
  unsaved = null;
  if (!next) preferences.remove(KEY);
  else if (!preferences.write(KEY, next)) unsaved = next;
  for (const listener of listeners) listener();
}
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

interface FloorLanguageValue {
  /** The one this page is in now. Null: Thai or English, as the address says. */
  readonly language: FloorLanguage | null;
  readonly choose: (language: FloorLanguage | null) => void;
}
const Chosen = createContext<FloorLanguageValue>({
  language: null,
  choose: () => {},
});
export const useFloorLanguage = () => useContext(Chosen);

/**
 * Gives the floor pages the words of the language that was chosen on this
 * device. The address stays Thai, so what has no words in it is Thai.
 */
export function FloorLanguageProvider({
  fonts,
  children,
}: {
  /** Classes that name the letters of these languages. */
  readonly fonts: string;
  readonly children: ReactNode;
}) {
  const base = useMessages();
  const locale = useLocale();
  const page = usePathname();
  const { readiness, selectedWarehouseId } = useWorkspace();
  const chosen = useSyncExternalStore(subscribe, read, () => null);
  const wanted = locale === "th" && PAGES.includes(page) ? chosen : null;
  // Nobody else asks for it. Until the answer is there, the choice stands.
  const settings = useQuery(
    stockSettingsRefs.get,
    wanted && readiness.kind === "READY_TO_QUERY" && selectedWarehouseId
      ? { warehouseId: selectedWarehouseId }
      : "skip",
  );
  const off =
    wanted !== null &&
    settings?.ok === true &&
    !settings.value.rules.floorLanguages.includes(wanted);

  // It has no button any more to take it back, so the phone forgets it.
  useEffect(() => {
    if (off) write(null);
  }, [off]);

  const [words, setWords] = useState<Partial<Record<FloorLanguage, Words>>>({});
  /** Counts what may bring words that did not come the last time. */
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const retry = () => setAgain((count) => count + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  useEffect(() => {
    if (!wanted || words[wanted]) return;
    let open = true;
    void FLOOR_WORDS[wanted]().then(
      ({ default: found }) => {
        if (open) setWords((all) => ({ ...all, [wanted]: found }));
      },
      // Without a signal it stays Thai, until there is one again.
      () => {},
    );
    return () => {
      open = false;
    };
  }, [wanted, words, again]);

  const over = wanted && !off ? words[wanted] : undefined;
  const language = over ? wanted : null;
  const messages = useMemo(
    () => (over ? withWords(base as Words, over) : base),
    [base, over],
  );
  // On the whole page: a dialog or a sheet of paper is not inside this.
  useEffect(() => {
    const { classList } = document.documentElement;
    const names = fonts.split(" ").filter(Boolean);
    classList.add(...names);
    return () => classList.remove(...names);
  }, [fonts]);

  const choose = useCallback((next: FloorLanguage | null) => {
    write(next);
    setAgain((count) => count + 1);
  }, []);
  const value = useMemo(() => ({ language, choose }), [language, choose]);
  return (
    <Chosen.Provider value={value}>
      <SpokenLanguage value={language ?? undefined}>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <div lang={language ?? undefined} className="contents">
            {children}
          </div>
        </NextIntlClientProvider>
      </SpokenLanguage>
    </Chosen.Provider>
  );
}
