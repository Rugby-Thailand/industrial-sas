import { flowRules, type FlowRow } from "../../../../convex/model/stock/flow";

/** The rules as the server sends them: the steps of the floor filled in. */
export const withFlow = <Rules extends FlowRow>(rules: Rules) => ({
  ...rules,
  flow: flowRules(rules),
});
