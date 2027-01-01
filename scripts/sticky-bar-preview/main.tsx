/**
 * The sticky action bar in a box that scrolls, as on a page of the app, with
 * nothing to sign in to. The browser test is `tests/e2e/smoke/sticky-bar.spec.ts`.
 */
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { Button } from "@/components/ui/button";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { Textarea } from "@/components/ui/textarea";
import { AskBox } from "@/features/sales/DeskBar";

import "../../src/app/globals.css";

const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => (
    <p key={i} className="py-2">
      Row {from + i}
    </p>
  ));

function Page() {
  const [note, setNote] = useState("one\ntwo\nthree\nfour\nfive\nsix");
  const [ask, setAsk] = useState("A question");
  return (
    // The height is fixed, so that the numbers are the same on every screen.
    <main className="h-150 overflow-y-auto p-3 sm:p-4">
      {rows(1, 20)}
      <label htmlFor="note">Note</label>
      <Textarea
        id="note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {rows(21, 40)}
      <StickyActionBar className="grid gap-2">
        <p tabIndex={-1}>Saved</p>
        <AskBox
          id="ask"
          label="Ask"
          value={ask}
          onChange={setAsk}
          send="Send"
          cancel="Cancel"
          onSend={() => undefined}
          onCancel={() => undefined}
          pending={false}
          disabled={false}
        />
        <Button type="button">More</Button>
      </StickyActionBar>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <NextIntlClientProvider
    locale="en"
    messages={{ Sales: { saving: "Saving" } }}
  >
    <Page />
  </NextIntlClientProvider>,
);
