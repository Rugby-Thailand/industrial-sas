"use client";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";

/**
 * The time zone the organization's days are in. Somebody who may read
 * customers but no warehouse has no workspace read, and gets the factory's.
 */
export const useOrganizationZone = () =>
  useWorkspace().organization?.timezone ?? DEFAULT_TIME_ZONE;
