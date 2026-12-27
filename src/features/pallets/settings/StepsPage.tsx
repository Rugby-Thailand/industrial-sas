"use client";

import {
  Factory,
  Forklift,
  MapPin,
  Minus,
  Package,
  Plus,
  Route,
  Tag,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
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
  const { chosen, version } = outcome.value;
  // The server's own rule for what sits under what, with what is not saved yet.
  const flow = flowRules({ flow: { ...chosen, ...choices.unsaved } });
  const disabled = !mayChange;
  const offered = offersPresets(built);
  const preset = presetOf(flow, built);
  const choose = (next: ChosenFlow) =>
    choices.choose(next, { chosen, version });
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
        <ErrorNotice message={choices.failure?.message ?? null} />
        <StepsInUse flow={flow} built={built} />
        <Price flow={flow} built={built} />
        <AlwaysOn rules={["number", "hold", "trail"]} />
      </div>
    </>
  );
}

/**
 * Saves every choice at once, one save after the other. What is chosen while
 * one runs is kept and goes in one piece after it, the last choice of each
 * step. A refusal drops what was not sent.
 */
function useChoices(warehouseId: string) {
  const save = useStockCommand(stockSettingsRefs.save);
  /** Null: no save runs. Else what was chosen meanwhile. */
  const next = useRef<ChosenFlow | null>(null);
  const [unsaved, setUnsaved] = useState<ChosenFlow>({});

  function send(set: ChosenFlow, has: ChosenFlow, version: number) {
    next.current = {};
    const stop = () => {
      next.current = null;
      setUnsaved({});
    };
    save.run(
      { warehouseId, expectedVersion: version, set: { flow: set } },
      (done) => {
        const now = { ...has, ...set };
        // What the server has by now is not sent again.
        const rest: ChosenFlow = Object.fromEntries(
          Object.entries(next.current ?? {}).filter(
            ([id, state]) => now[id as FlowRule] !== state,
          ),
        );
        if (Object.keys(rest).length === 0) return stop();
        setUnsaved(rest);
        send(rest, now, done.version ?? version);
      },
      stop,
    );
  }

  return {
    unsaved,
    failure: save.failure,
    choose(
      set: ChosenFlow,
      server: { readonly chosen: ChosenFlow; readonly version: number },
    ) {
      setUnsaved((before) => ({ ...before, ...set }));
      if (next.current) next.current = { ...next.current, ...set };
      else send(set, server.chosen, server.version);
    },
  };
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
  ["arrive", Factory, (flow) => (flow.arrive === "off" ? "arrive" : null)],
  ["plan", Route, (flow) => (flow.plan === "off" ? "plan" : null)],
];
type PriceText =
  | "store"
  | "scanOff"
  | "scanSkip"
  | "label"
  | "labelSkip"
  | "countOff"
  | "countSkip"
  | "next"
  | "arrive"
  | "plan";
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
