import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { useStockTexts } from "./useStockTexts";

type Text = Parameters<ReturnType<typeof useStockTexts>["eventText"]>[0];

function History({ text }: { readonly text: Text }) {
  return <p>{useStockTexts().eventText(text)}</p>;
}

const step = (rule: string, state: string): Text => ({
  key: "counts.step",
  values: { rule, state },
});

describe("a change of the steps in the history", () => {
  for (const [locale, one, several, unknown] of [
    ["en", "Scan onto the truck: Must", "3 steps changed", "Stock changed"],
    ["th", "สแกนขึ้นรถ: ต้องทำ", "เปลี่ยน 3 ขั้นตอน", ""],
  ] as const)
    it(`is said in the words of the settings page, ${locale}`, () => {
      renderWithIntl(
        <>
          <History text={step("scan", "must")} />
          <History text={{ key: "counts.steps", values: { changed: 3 } }} />
          <History text={step("later", "must")} />
        </>,
        { locale, workspace: false },
      );
      expect(screen.getByText(one)).toBeVisible();
      expect(screen.getByText(several)).toBeVisible();
      // A newer version wrote it: no raw key is shown.
      if (unknown) expect(screen.getByText(unknown)).toBeVisible();
      expect(document.body.textContent).not.toMatch(/rules\.|later/);
    });
});

describe("a pallet that was counted on storing", () => {
  for (const [locale, said] of [
    ["en", "counted: 400"],
    ["th", "นับได้ 400"],
  ] as const)
    it(`is said with the number, ${locale}`, () => {
      renderWithIntl(
        <History
          text={{
            key: "pallets.placed",
            values: {
              pallets: 1,
              products: 1,
              product: "Film",
              places: 1,
              place: "A1",
              counted: 400,
            },
          }}
        />,
        { locale, workspace: false },
      );
      expect(document.body.textContent).toContain(said);
    });
});
