"use client";

import {
  Factory,
  Forklift,
  MapPin,
  Minus,
  Package,
  Plus,
  Route,
  Rows3,
  Tag,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { TextLink } from "@/components/ui/TextLink";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { jobScanRecordsPath, ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import {
  BUILT,
  FLOW_RULES,
  flowRules,
  offersPresets,
  PRESET_IDS,
  presetChoice,
  presetOf,
  STEP_STATES,
  type ChosenFlow,
  type Flow,
  type FlowRule,
  type RuleShape,
} from "../../../../convex/model/stock/flow";
import { AlwaysOn } from "./AlwaysOn";
import { useQueuedChoices } from "./useQueuedChoices";
import { WaitPlaces } from "./WaitPlaces";

/** Off, can be skipped or must, for each step of the floor that is built. */
export function StepsScreen({
  built = BUILT,
}: {
  /** The tests show steps that are not built yet. */
  readonly built?: readonly FlowRule[];
}) {
  const t = useTranslations("PalletsOffice.steps");
  const head = (meta?: string) => (
    <PageHeader
      compact
      title={t("title")}
      meta={meta}
      backFallbackHref={ROUTES.palletSettings}
    />
  );
  return (
    <PageContainer size="compact">
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Steps
            key={warehouseId}
            warehouseId={warehouseId}
            built={built}
            head={head}
          />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Steps({
  warehouseId,
  built,
  head,
}: {
  readonly warehouseId: string;
  readonly built: readonly FlowRule[];
  readonly head: (meta?: string) => ReactNode;
}) {
  const t = useTranslations("PalletsOffice.steps");
  const mayChange = useCan("stock", "changePlaces");
  const outcome = useQuery(stockSettingsRefs.get, { warehouseId });
  const choices = useChoices(warehouseId);
  if (!outcome?.ok)
    return (
      <>
        {head()}
        <LedgerPanelStatus
          state={
            outcome
              ? { kind: "DENIED", requestId: outcome.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      </>
    );
  const { chosen, rules, version } = outcome.value;
  const {
    sheets = rules.sheets,
    waitPlaces = rules.waitPlaces,
    ...unsaved
  } = choices.unsaved;
  // The server's own rule for what sits under what, with what is not saved yet.
  const flow = flowRules({ flow: { ...chosen, ...unsaved } });
  const disabled = !mayChange;
  const offered = offersPresets(built);
  const preset = presetOf(flow, built);
  const sheetsStay = choices.failure?.code.endsWith("SHEETS_IN_STOCK");
  const choose = (next: Choices) =>
    choices.choose(next, {
      chosen: {
        ...chosen,
        sheets: rules.sheets,
        waitPlaces: rules.waitPlaces,
      },
      version,
    });
  return (
    <>
      {head(offered ? t(`presets.${preset ?? "own"}`) : undefined)}
      <div className="space-y-4">
        {mayChange ? null : <Notice title={t("readOnly")} />}
        {offered ? (
          <Segmented
            fill
            label={t("way")}
            value={preset ?? "own"}
            options={PRESET_IDS.map((value) => ({
              value: value as string,
              label: t(`presets.${value}`),
            }))}
            onValueChange={(value) => {
              const chosen = PRESET_IDS.find((id) => id === value);
              if (chosen) choose(presetChoice(chosen, built));
            }}
            disabled={disabled}
          />
        ) : null}
        <RuleTable
          flow={flow}
          built={built}
          disabled={disabled}
          onChoose={choose}
        />
        {built.includes("fetch") && flow.fetch !== "off" ? (
          <WaitPlaces
            places={waitPlaces}
            disabled={disabled}
            onChange={(next) => choose({ waitPlaces: next })}
          />
        ) : null}
        <div className="flex min-h-11 items-center justify-between gap-3 border-y border-border">
          <span className="text-sm leading-5 font-semibold">{t("sheets")}</span>
          <AnimatedToggle
            label={t("sheets")}
            checked={sheets}
            disabled={disabled}
            onChange={(next) => choose({ sheets: next })}
          />
        </div>
        <ErrorNotice message={choices.failure?.message ?? null} />
        {sheetsStay ? (
          <TextLink
            href={jobScanRecordsPath({ warehouseId, search: "" })}
            className="inline-flex min-h-11 items-center"
          >
            {t("sheetsLink")}
          </TextLink>
        ) : null}
        <StepsInUse flow={flow} built={built} />
        <Price flow={flow} built={built} />
        <AlwaysOn rules={["number", "hold", "trail"]} />
      </div>
    </>
  );
}

/** The steps, and whether paper sheets can still be added. */
type Choices = ChosenFlow & {
  readonly sheets?: boolean;
  readonly waitPlaces?: number;
};

function useChoices(warehouseId: string) {
  const save = useStockCommand(stockSettingsRefs.save);
  const queued = useQueuedChoices<Choices>(
    ({ sheets, waitPlaces, ...flow }, version, done, refused) =>
      save.run(
        {
          warehouseId,
          expectedVersion: version!,
          set: {
            flow,
            ...(sheets === undefined ? {} : { sheets }),
            ...(waitPlaces === undefined ? {} : { waitPlaces }),
          },
        },
        done,
        refused,
      ),
  );
  return { ...queued, failure: save.failure };
}

const COLUMNS = "grid grid-cols-[minmax(0,1fr)_repeat(3,3.25rem)] items-center";

function RuleTable({
  flow,
  built,
  disabled,
  onChoose,
}: {
  readonly flow: Flow;
  readonly built: readonly FlowRule[];
  readonly disabled: boolean;
  readonly onChoose: (next: ChosenFlow) => void;
}) {
  const t = useTranslations("PalletsOffice.steps");
  const name = useId();
  const [more, setMore] = useState(false);
  const shapes: readonly RuleShape[] = FLOW_RULES;
  // A rule under a step that is off is not there at all.
  const shown = shapes.filter(
    ({ id, parent }) =>
      built.includes(id) && (!parent || flow[parent] !== "off"),
  );
  const rare = shown.filter(({ id, later }) => later && flow[id] === "off");
  return (
    <div>
      <div aria-hidden="true" className={cn(COLUMNS, "pb-1")}>
        <span />
        {STEP_STATES.map((state) => (
          <span
            key={state}
            className="text-center text-xs leading-4 text-muted"
          >
            {t(`states.${state}`)}
          </span>
        ))}
      </div>
      {shown.map((rule) =>
        !more && rare.includes(rule) ? null : (
          <div
            key={rule.id}
            role="radiogroup"
            aria-label={t(`rules.${rule.id}`)}
            className={cn(COLUMNS, "border-t border-border")}
          >
            <span
              className={cn(
                "py-1 text-sm leading-5",
                rule.parent ? "pl-4" : "font-semibold",
              )}
            >
              {t(`rules.${rule.id}`)}
            </span>
            {STEP_STATES.map((state) => (
              <label
                key={state}
                className="relative grid h-9 cursor-pointer place-items-center rounded-md after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:opacity-60"
              >
                <input
                  type="radio"
                  className="peer sr-only"
                  name={`${name}-${rule.id}`}
                  aria-label={`${t(`rules.${rule.id}`)}: ${t(`states.${state}`)}`}
                  checked={flow[rule.id] === state}
                  disabled={disabled}
                  onChange={() => onChoose({ [rule.id]: state })}
                />
                <span
                  aria-hidden="true"
                  className="size-4.5 rounded-full border-[1.5px] border-muted peer-checked:border-[5px] peer-checked:border-link"
                />
              </label>
            ))}
          </div>
        ),
      )}
      {rare.length ? (
        <Button
          type="button"
          variant="ghost"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          {more ? <Minus aria-hidden="true" /> : <Plus aria-hidden="true" />}
          {t(more ? "fewer" : "more")}
        </Button>
      ) : null}
    </div>
  );
}

/** The way of a pallet. Only a step that is not always there has a rule. */
const WAY: readonly (readonly [
  "pack" | "next" | "store" | "plan" | "fetch" | "load" | "arrive",
  LucideIcon,
  FlowRule?,
])[] = [
  ["pack", Package],
  ["next", Tag, "next"],
  ["store", MapPin, "store"],
  ["plan", Route, "plan"],
  ["fetch", Forklift, "fetch"],
  ["load", Truck],
  ["arrive", Factory, "arrive"],
];

/**
 * The steps in use: a dashed ring can be skipped, a step that is off is gone.
 * It says nothing while none of its steps can be chosen.
 */
function StepsInUse({
  flow,
  built,
}: {
  readonly flow: Flow;
  readonly built: readonly FlowRule[];
}) {
  const t = useTranslations("PalletsOffice.steps");
  if (!WAY.some(([, , rule]) => rule && built.includes(rule))) return null;
  // A step with a rule is drawn only once it is built.
  const steps = WAY.filter(
    ([, , rule]) => !rule || (built.includes(rule) && flow[rule] !== "off"),
  );
  return (
    <ol aria-label={t("inUse")} className="flex flex-wrap gap-3">
      {steps.map(([step, Icon, rule]) => {
        const skip = rule && flow[rule] === "skip";
        return (
          <li
            key={step}
            className="grid justify-items-center gap-1 text-xs text-muted"
          >
            <span
              className={cn(
                "grid size-9 place-items-center rounded-full border-2 border-link text-link",
                skip && "border-dashed",
              )}
            >
              <Icon aria-hidden="true" className="size-4.5" />
            </span>
            <span>
              {t(`strip.${step}`)}
              {skip ? (
                <span className="sr-only">, {t("states.skip")}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** What is off or can be skipped has a price, so it is said. */
const PRICE: readonly (readonly [
  FlowRule,
  LucideIcon,
  (flow: Flow) => PriceText | null,
])[] = [
  ["store", MapPin, (flow) => (flow.store === "off" ? "store" : null)],
  [
    "scan",
    Truck,
    ({ scan }) =>
      scan === "off" ? "scanOff" : scan === "skip" ? "scanSkip" : null,
  ],
  [
    "deep",
    Rows3,
    ({ store, deep }) => (store === "off" || deep !== "off" ? null : "deep"),
  ],
  [
    "label",
    Tag,
    ({ store, label }) =>
      store === "off" || label === "must"
        ? null
        : label === "off"
          ? "label"
          : "labelSkip",
  ],
  [
    "count",
    Package,
    // It is checked while storing: without that there is nothing to say.
    ({ store, count }) =>
      store === "off" || count === "must"
        ? null
        : count === "off"
          ? "countOff"
          : "countSkip",
  ],
  ["next", Tag, (flow) => (flow.next === "off" ? "next" : null)],
  [
    "arrive",
    Factory,
    ({ arrive }) =>
      arrive === "off" ? "arrive" : arrive === "skip" ? "arriveSkip" : null,
  ],
  [
    "plan",
    Route,
    ({ plan }) =>
      plan === "off" ? "plan" : plan === "skip" ? "planSkip" : null,
  ],
  [
    "fetch",
    Forklift,
    ({ fetch }) =>
      fetch === "off" ? "fetch" : fetch === "skip" ? "fetchSkip" : null,
  ],
  [
    "order",
    Route,
    // Without a plan there is no order to give up.
    ({ plan, order }) =>
      plan === "off" || order === "must"
        ? null
        : order === "off"
          ? "orderOff"
          : "orderSkip",
  ],
];
type PriceText =
  | "store"
  | "scanOff"
  | "scanSkip"
  | "deep"
  | "label"
  | "labelSkip"
  | "countOff"
  | "countSkip"
  | "next"
  | "arrive"
  | "arriveSkip"
  | "plan"
  | "planSkip"
  | "orderOff"
  | "orderSkip"
  | "fetch"
  | "fetchSkip";
const MOST_PRICES = 5;

function Price({
  flow,
  built,
}: {
  readonly flow: Flow;
  readonly built: readonly FlowRule[];
}) {
  const t = useTranslations("PalletsOffice.steps.price");
  const price = PRICE.flatMap(([rule, Icon, costs]) => {
    const text = built.includes(rule) ? costs(flow) : null;
    return text ? [{ text, Icon }] : [];
  }).slice(0, MOST_PRICES);
  return (
    <section className="space-y-1.5">
      <h2 className="text-xs leading-4 font-medium text-muted">{t("title")}</h2>
      {price.length ? (
        <ul className="space-y-1.5">
          {price.map(({ text, Icon }) => (
            <li key={text} className="flex gap-2 text-sm leading-5">
              <Icon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-warning"
              />
              {t(text)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-5">{t("speed")}</p>
      )}
    </section>
  );
}
