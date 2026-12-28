/**
 * The steps of the floor that a business switches: off, can be skipped, or
 * must. This is the only place that knows the defaults, which step sits under
 * which, and the ready-made sets. The server and the settings page both use it.
 */
export const STEP_STATES = ["off", "skip", "must"] as const;
export type StepState = (typeof STEP_STATES)[number];

/**
 * In the order of the settings page. A rule under a `parent` is off while the
 * parent is off. A `later` rule is rare, so it is folded away while it is off.
 */
export const FLOW_RULES = [
  { id: "next", fallback: "skip" },
  { id: "store", fallback: "skip" },
  { id: "deep", parent: "store", fallback: "off" },
  { id: "label", parent: "store", fallback: "skip" },
  { id: "count", parent: "store", fallback: "skip" },
  { id: "height", parent: "store", later: true, fallback: "off" },
  { id: "plan", later: true, fallback: "off" },
  { id: "order", parent: "plan", later: true, fallback: "off" },
  { id: "fetch", later: true, fallback: "off" },
  { id: "scan", fallback: "skip" },
  { id: "arrive", later: true, fallback: "off" },
] as const;

export type FlowRule = (typeof FLOW_RULES)[number]["id"];
export type Flow = Readonly<Record<FlowRule, StepState>>;
/** What a business chose itself. The rest has its default. */
export type ChosenFlow = Readonly<Partial<Flow>>;

export interface RuleShape {
  readonly id: FlowRule;
  readonly parent?: FlowRule;
  readonly later?: boolean;
  readonly fallback: StepState;
}
const SHAPES: readonly RuleShape[] = FLOW_RULES;

/**
 * The rules whose step is built. The page shows only these, and a ready-made
 * set changes only these. A step that is built adds its rules here.
 */
export const BUILT: readonly FlowRule[] = [
  "next",
  "store",
  "deep",
  "label",
  "count",
  "height",
  "plan",
  "order",
  "fetch",
  "scan",
  "arrive",
];

/**
 * The old switch "Scan to finish" speaks for these until a business chooses
 * them itself, so nobody's way of working changes by itself.
 */
const WAS_SCAN_LABELS: readonly FlowRule[] = ["label", "scan"];

export interface FlowRow {
  readonly scanLabels?: boolean | undefined;
  readonly flow?: ChosenFlow | undefined;
}

/**
 * What this version understands. A newer one may have stored something else,
 * which counts as not chosen.
 */
const isState = (value: unknown): value is StepState =>
  (STEP_STATES as readonly unknown[]).includes(value);

/** What was chosen or is the default, without looking at the parents. */
export function chosenFlow(row: FlowRow | null): Flow {
  return Object.fromEntries(
    SHAPES.map(({ id, fallback }) => {
      const own = row?.flow?.[id];
      if (isState(own)) return [id, own];
      const asked = row?.scanLabels && WAS_SCAN_LABELS.includes(id);
      return [id, asked ? "must" : fallback];
    }),
  ) as Flow;
}

/** A choice without what this version does not understand. */
export const knownChoice = (flow: ChosenFlow | undefined): ChosenFlow =>
  Object.fromEntries(
    Object.entries(flow ?? {}).filter(([, value]) => isState(value)),
  );

/** How a warehouse works now. Null: nobody saved anything yet. */
export function flowRules(row: FlowRow | null): Flow {
  const chosen = chosenFlow(row);
  return Object.fromEntries(
    SHAPES.map(({ id, parent }) => [
      id,
      parent && chosen[parent] === "off" ? "off" : chosen[id],
    ]),
  ) as Flow;
}

/** The rules that this choice would really change. */
export function changedRules(
  row: FlowRow | null,
  next: ChosenFlow,
): FlowRule[] {
  const chosen = chosenFlow(row);
  return SHAPES.flatMap(({ id }) =>
    next[id] !== undefined && next[id] !== chosen[id] ? [id] : [],
  );
}

export const PRESET_IDS = ["simple", "careful", "all"] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export const PRESETS: Readonly<Record<PresetId, Flow>> = {
  simple: flowRules(null),
  careful: {
    next: "skip",
    store: "must",
    deep: "skip",
    label: "must",
    count: "skip",
    height: "skip",
    plan: "off",
    order: "off",
    fetch: "off",
    scan: "must",
    arrive: "skip",
  },
  all: Object.fromEntries(SHAPES.map(({ id }) => [id, "must"])) as Flow,
};

/** One ready-made set, as far as its steps are built. */
export const presetChoice = (
  preset: PresetId,
  rules: readonly FlowRule[] = BUILT,
): ChosenFlow =>
  Object.fromEntries(rules.map((id) => [id, PRESETS[preset][id]]));

/** Which ready-made set this is. None: the business's own way. */
export const presetOf = (
  flow: Flow,
  rules: readonly FlowRule[] = BUILT,
): PresetId | undefined =>
  PRESET_IDS.find((preset) =>
    rules.every((id) => PRESETS[preset][id] === flow[id]),
  );

/**
 * The sets are offered once all of them differ in what is built. Two names for
 * the same thing would only puzzle somebody.
 */
export const offersPresets = (rules: readonly FlowRule[] = BUILT) =>
  new Set(
    PRESET_IDS.map((preset) =>
      rules.map((id) => PRESETS[preset][id]).join(" "),
    ),
  ).size === PRESET_IDS.length;
