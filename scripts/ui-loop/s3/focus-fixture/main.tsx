// Presentation fixture only: actual controls/styles, exact packing footer classes/copy.
// No app providers, backend, authentication, business handler or network data.
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/FormField";
import { PackingActionScope } from "@/features/finishedGoods/PackingActionScope";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import th from "../../../../messages/th.json";
import en from "../../../../messages/en.json";
import "../../../../src/app/globals.css";
// Exact shared.panel classes checked against source by the browser regression.
const panel = "rounded-lg border border-border bg-surface p-4";
const locale =
  new URLSearchParams(location.search).get("locale") === "th" ? "th" : "en";
const extraControls =
  new URLSearchParams(location.search).get("controls") === "1";
const copy = (locale === "th" ? th : en).FinishedGoods.copy;
const t = (key: keyof typeof copy) => copy[key];
document.documentElement.lang = locale;
document.documentElement.classList.toggle("dark", locale === "en");
createRoot(document.getElementById("root")!).render(
  <main className="p-3 md:p-4">
    <PackingActionScope>
      {extraControls && (
        <fieldset className="min-w-0 space-y-5 [&_button]:max-w-full [&_button]:whitespace-normal">
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={t("preparation-mode")}
          >
            <Button type="button" variant="outline" aria-pressed={false}>
              {t("simple-packing")}
            </Button>
            <Button type="button" variant="active" aria-pressed={true}>
              {t("exact-measurements-optional")}
            </Button>
          </div>
          <section
            className={`${panel} space-y-4`}
            aria-label={t("selected-storage-unit")}
          >
            <div
              className="flex flex-wrap gap-2"
              aria-label={t("dimension-units")}
              data-testid="dimension-units"
            >
              <Button type="button" variant="active" aria-pressed={true}>
                {t("metres")}
              </Button>
              <Button type="button" variant="outline" aria-pressed={false}>
                {t("centimetres")}
              </Button>
            </div>
          </section>
        </fieldset>
      )}
      <h1 className="text-xl font-semibold">
        {t("exact-measurements-optional")}
      </h1>
      <div style={{ height: 500 }} aria-hidden="true" />
      <FormField id="height" label={`${t("height")} (${t("m")})`}>
        {(field) => (
          <Input
            {...field}
            type="number"
            defaultValue="1"
            min={0.001}
            max={100}
            step="0.001"
          />
        )}
      </FormField>
      <StickyActionBar
        placement="responsive"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div
          aria-live="polite"
          className="flex flex-wrap gap-x-4 gap-y-1 text-sm"
        >
          <p>
            {t("allocated")}: <strong>50 / 50</strong> {t("pallet-4bb673")}
          </p>
          <p className="text-muted">
            {t("remaining")}: 0 {t("pallet-4bb673")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline">
            {t("save-draft")}
          </Button>
          <Button type="button" disabled>
            {t("review-and-create")}
          </Button>
        </div>
      </StickyActionBar>
    </PackingActionScope>
  </main>,
);
