import { flowRules, type FlowRow } from "../../../../convex/model/stock/flow";
import {
  signsInUse,
  type ChosenSigns,
} from "../../../../convex/model/stock/nextSigns";

/** The rules as the server sends them: the steps of the floor filled in. */
export const withFlow = <Rules extends FlowRow & { signs?: ChosenSigns }>(
  rules: Rules,
) => {
  const flow = flowRules(rules);
  const signs = rules.signs ?? {};
  return {
    ...{ ...rules, flow, signs, floorLanguages: [] },
    nextSigns: signsInUse(flow.next, signs),
  };
};
