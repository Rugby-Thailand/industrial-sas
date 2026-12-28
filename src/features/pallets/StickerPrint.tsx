"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { PrintSheet } from "@/components/system/PrintSheet";
import type { StickerPallet } from "@/lib/convex/stockApi";
import {
  DEFAULT_STICKER,
  type StickerStyle,
} from "../../../convex/model/stock/prints";
import { OldSheet } from "./OldSheet";
import { Sticker, STICKER_PAGE } from "./Sticker";

/**
 * Sends one sticker a page to the printer, and says when the window closed. The
 * old sheet follows it once, for a customer who still wants that.
 */
export function StickerPrint({
  pallets,
  style = DEFAULT_STICKER,
  onDone,
}: {
  readonly pallets: readonly StickerPallet[];
  readonly style?: StickerStyle;
  /** Gets the pallets as they stood on the paper. */
  readonly onDone: (paper: readonly StickerPallet[]) => void;
}) {
  const { organization } = useWorkspace();
  const ready = useThaiLetters();
  const latest = useRef(pallets);
  useEffect(() => {
    latest.current = pallets;
  });
  // As they are when the letters are there. A change that comes while the
  // print window is open is not on this paper.
  const [paper, setPaper] = useState<readonly StickerPallet[] | null>(null);
  useEffect(() => {
    if (ready) setPaper(latest.current);
  }, [ready]);
  return (
    <PrintSheet
      page={STICKER_PAGE}
      ready={paper !== null}
      onDone={() => onDone(paper ?? pallets)}
    >
      {(paper ?? pallets).flatMap((pallet) => [
        ...Array.from({ length: style.copies }, (_, copy) => (
          <Page key={`${pallet.id}:${copy}`}>
            <Sticker
              pallet={pallet}
              timeZone={organization?.timezone}
              style={style}
            />
          </Page>
        )),
        ...(pallet.job?.sheet
          ? [
              <Page key={`${pallet.id}:sheet`}>
                <OldSheet pallet={pallet} timeZone={organization?.timezone} />
              </Page>,
            ]
          : []),
      ])}
    </PrintSheet>
  );
}

const Page = ({ children }: { readonly children: ReactNode }) => (
  <div className="break-inside-avoid break-after-page last:break-after-auto">
    {children}
  </div>
);

/**
 * The sheet is not on the screen, so the browser would only fetch the Thai
 * letters once the page is already drawn for paper.
 */
function useThaiLetters() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const family = getComputedStyle(document.body).fontFamily || "sans-serif";
    let open = true;
    const done = () => {
      if (open) setReady(true);
    };
    void Promise.all(
      [400, 700, 800].map((weight) =>
        document.fonts.load(`${weight} 16px ${family}`, "กขP0"),
      ),
    ).then(done, done);
    return () => {
      open = false;
    };
  }, []);
  return ready;
}
