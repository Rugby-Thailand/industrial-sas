"use client";

import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { PrintSheet } from "@/components/system/PrintSheet";
import type { StickerPallet } from "@/lib/convex/stockApi";
import { Sticker, STICKER_PAGE } from "./Sticker";

/** Sends one sticker a page to the printer, and says when the window closed. */
export function StickerPrint({
  pallets,
  onDone,
}: {
  readonly pallets: readonly StickerPallet[];
  readonly onDone: () => void;
}) {
  const { organization } = useWorkspace();
  const ready = useThaiLetters();
  return (
    <PrintSheet page={STICKER_PAGE} ready={ready} onDone={onDone}>
      {pallets.map((pallet) => (
        <div
          key={pallet.id}
          className="break-inside-avoid break-after-page last:break-after-auto"
        >
          <Sticker pallet={pallet} timeZone={organization?.timezone} />
        </div>
      ))}
    </PrintSheet>
  );
}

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
