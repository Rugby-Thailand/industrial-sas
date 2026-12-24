"use client";

import {
  createContext,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@/lib/convex/react";
import { stockBoardRefs, type StockFound } from "@/lib/convex/stockApi";
import { useDesk, useMergedLayer } from "./DeskContext";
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
  /** Enter, a hand scanner or the camera. False: nothing has this code. */
  readonly enter: (text: string) => boolean;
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
  const { board, page, open, back, warehouseId, query, setQuery } = desk;
  const { stock, products } = board;
  const wanted = useDeferredValue(query);
  const hits = useMemo(
    () => searchBoard(stock, products, wanted),
    [stock, products, wanted],
  );
  const asked = useLater(hits && hits.codes.size === 0 ? hits.text : "");
  const answer = useQuery(
    stockBoardRefs.find,
    asked === "" ? "skip" : { warehouseId, code: asked },
  );
  const elsewhere =
    asked === "" ? null : answer && (answer.ok ? answer.value : null);

  const search = useMemo<DeskSearch>(() => {
    const onResults = page.at === "results";
    const goThere = (found: StockFound) => {
      setQuery("");
      open(
        found.kind === "pallet"
          ? { at: "pallet", id: found.id }
          : { at: "spot", id: found.id },
        {
          replace: onResults,
          ...(found.buildingId === undefined
            ? {}
            : { buildingId: found.buildingId }),
        },
      );
    };
    return {
      hits,
      elsewhere,
      goThere,
      type(text) {
        setQuery(text);
        // While a page is being filled in, typing only lights the map.
        if (layer.onCode || isForm(page)) return;
        if (text.trim()) open({ at: "results" }, { replace: onResults });
        else if (onResults) back();
      },
      enter(text) {
        if (layer.onCode) {
          const used = layer.onCode(text);
          if (used) setQuery("");
          return used;
        }
        const hit = hitOf(stock, text);
        if (hit) {
          setQuery("");
          open(
            hit.kind === "place"
              ? { at: "spot", id: hit.state.place.id }
              : { at: "pallet", id: hit.id },
            { replace: onResults },
          );
          return true;
        }
        if (elsewhere) goThere(elsewhere);
        else if (!onResults && !isForm(page)) {
          setQuery(text);
          open({ at: "results" });
        }
        return Boolean(elsewhere);
      },
    };
  }, [hits, elsewhere, page, open, back, setQuery, layer, stock]);
  return (
    <SearchContext.Provider value={search}>{children}</SearchContext.Provider>
  );
}

/** The text once nobody typed for a moment. */
function useLater(text: string) {
  const [later, setLater] = useState(text);
  useEffect(() => {
    if (text === later) return;
    const timer = setTimeout(() => setLater(text), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, later]);
  // Nothing to look for needs no waiting.
  return text === "" ? "" : later;
}
