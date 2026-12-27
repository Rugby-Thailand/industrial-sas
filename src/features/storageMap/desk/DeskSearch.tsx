"use client";

import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useConvex, useQuery } from "@/lib/convex/react";
import { stockBoardRefs, type StockFound } from "@/lib/convex/stockApi";
import { clearCode, fromThaiKeys } from "@/features/storageKit";
import { useDesk, useMergedLayer, type Desk } from "./DeskContext";
import type { MapLayer } from "./mapLayers";
import { isForm } from "./pages";
import { hitOf, searchBoard, type SearchHits } from "./search";

const PAUSE_MS = 250;

interface DeskSearch {
  readonly hits: SearchHits | null;
  /**
   * The same code in another building, or a pallet that is not on the map.
   * Undefined while asking, null when there is nothing.
   */
  readonly elsewhere: StockFound | null | undefined;
  /** What was typed, letter by letter. */
  readonly type: (text: string) => void;
  /** Enter in the search box: opens it, or goes on to the next spot. */
  readonly enter: (text: string) => void;
  /** A hand scanner or the camera. Something is always done or said. */
  readonly scan: (text: string) => void;
  /** Opens what `elsewhere` found. */
  readonly goThere: (found: StockFound) => void;
}
const SearchContext = createContext<DeskSearch | null>(null);

export function useDeskSearch(): DeskSearch {
  const search = useContext(SearchContext);
  if (!search) throw new Error("useDeskSearch needs a DeskSearchProvider");
  return search;
}

export function DeskSearchProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const desk = useDesk();
  const layer = useMergedLayer();
  const { stock, products, unplaced } = desk.board;
  const wanted = useDeferredValue(desk.query);
  const hits = useMemo(
    () => searchBoard(stock, products, wanted, unplaced.waiting),
    [stock, products, wanted, unplaced.waiting],
  );
  const elsewhere = useElsewhere(
    desk.warehouseId,
    hits && hits.codes.size + hits.waiting.length === 0 ? wanted.trim() : "",
  );
  const codes = useCodes(desk, layer);
  const search = useMemo<DeskSearch>(
    () => ({ hits, elsewhere, ...codes }),
    [hits, elsewhere, codes],
  );
  return (
    <SearchContext.Provider value={search}>{children}</SearchContext.Provider>
  );
}

/** Asks for a text nothing here has, once nobody typed for a moment. */
function useElsewhere(warehouseId: string, text: string) {
  const [asked, setAsked] = useState("");
  useEffect(() => {
    if (text === asked) return;
    const timer = setTimeout(() => setAsked(text), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, asked]);
  // The answer to an earlier text is no answer to this one.
  const current = text !== "" && text === asked;
  const answer = useQuery(
    stockBoardRefs.find,
    current ? { warehouseId, code: text } : "skip",
  );
  if (text === "") return null;
  return current && answer ? (answer.ok ? answer.value : null) : undefined;
}

/** Something that is on no spot, but on the page with the results. */
const listsAny = ({ products, waiting }: SearchHits) =>
  products.length + waiting.length > 0;

type Codes = Pick<DeskSearch, "type" | "enter" | "scan" | "goThere">;

/** What a typed or scanned code does. */
function useCodes(desk: Desk, layer: MapLayer): Codes {
  const t = useTranslations("StockMap");
  const convex = useConvex();
  /** Only the answer to the last code counts. */
  const asking = useRef(0);
  const latest = useRef<Codes>(null);
  const { board, page, open, back, warehouseId, show, tell, setQuery } = desk;
  const codes = useMemo<Codes>(() => {
    const { stock, products, unplaced } = board;
    const onResults = page.at === "results";
    const loose = [...unplaced.waiting, ...unplaced.missing];

    const goThere = (found: StockFound) =>
      open(
        found.kind === "pallet"
          ? { at: "pallet", id: found.id }
          : { at: "spot", id: found.id },
        {
          replace: onResults,
          first: () => setQuery(""),
          ...(found.buildingId === undefined
            ? {}
            : { buildingId: found.buildingId }),
        },
      );
    /** True when the open page or a page of its own took the code. */
    const known = (text: string) => {
      if (layer.onCode?.(text)) {
        setQuery("");
        return true;
      }
      const hit = hitOf(stock, text, loose);
      if (!hit) return false;
      if (layer.onCode) {
        tell({ text: t("codeNotHere", { code: clearCode(text) }) });
        return true;
      }
      open(
        hit.kind === "place"
          ? { at: "spot", id: hit.state.place.id }
          : { at: "pallet", id: hit.id },
        { replace: onResults, first: () => setQuery("") },
      );
      return true;
    };
    const ask = async (text: string) => {
      const mine = ++asking.current;
      const code = text.trim();
      const answers = [];
      for (const one of new Set([code, fromThaiKeys(code)])) {
        const answer = await convex
          .query(stockBoardRefs.find, { warehouseId, code: one })
          .catch(() => null);
        if (mine !== asking.current) return;
        if (answer?.ok && answer.value) {
          latest.current?.goThere(answer.value);
          return;
        }
        answers.push(answer);
      }
      tell({
        text: answers.every((answer) => answer?.ok)
          ? t("codeUnknown", { code: clearCode(text) })
          : t("codeNotAsked"),
      });
    };
    return {
      goThere,
      type(text) {
        asking.current += 1;
        setQuery(text);
        // While a page is being filled in, typing only lights the map.
        if (layer.onCode || isForm(page)) return;
        if (text.trim()) open({ at: "results" }, { replace: onResults });
        else if (onResults) back();
      },
      enter(text) {
        if (known(text)) return;
        const found = searchBoard(stock, products, text, unplaced.waiting);
        const lit = found?.codes;
        if (!lit?.size) {
          // The page lists it already: goods that have no spot.
          if (onResults && found && listsAny(found)) return;
          void ask(text);
          return;
        }
        if (layer.onCode || isForm(page)) {
          show([...lit]);
          return;
        }
        const ids = stock.places.flatMap(({ place }) =>
          lit.has(place.code) ? [place.id] : [],
        );
        const onSpot = page.at === "spot";
        const now = onSpot && page.id ? ids.indexOf(page.id) : -1;
        open(
          { at: "spot", id: ids[(now + 1) % ids.length]! },
          { replace: onResults || onSpot },
        );
      },
      scan(text) {
        if (known(text)) return;
        const found = searchBoard(stock, products, text, unplaced.waiting);
        // The label of a product or a lot. A page being filled in stays.
        if (
          found &&
          (found.codes.size || listsAny(found)) &&
          !layer.onCode &&
          !isForm(page)
        ) {
          setQuery(text);
          open({ at: "results" }, { replace: onResults });
        } else void ask(text);
      },
    };
  }, [
    board,
    page,
    open,
    back,
    warehouseId,
    show,
    tell,
    setQuery,
    layer,
    convex,
    t,
  ]);
  useEffect(() => {
    latest.current = codes;
  });
  useEffect(
    () => () => {
      asking.current += 1;
    },
    [warehouseId],
  );
  return codes;
}
