"use client";

import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import {
  CODE,
  type FeatureAction,
  type FeatureKey,
} from "../../convex/model/authorization/featureRegistry";

/**
 * Whether the member holds a feature's cell, such as
 * `useCan("companyHolidays", "delete")`. False until grants load. Display
 * affordance only: every server operation still authorizes the request.
 */
export function useCan<F extends FeatureKey>(
  feature: F,
  action: FeatureAction<F>,
): boolean {
  const grants = useEffectiveGrants();
  const code: string = CODE[feature][action];
  return grants?.ready === true && grants.grantedCodes.includes(code);
}
