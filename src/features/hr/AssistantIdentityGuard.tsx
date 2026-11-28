"use client";

import { useLayoutEffect } from "react";
import { useAuth } from "@clerk/nextjs";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { clearLeaveGrantExcept } from "./leavePrefill";
import { clearLeaveDraftExcept } from "./useLeaveDraft";

/** Mounted across HR routes to drop tab-local data when the actor changes. */
export function AssistantIdentityGuard() {
  const { isLoaded, isSignedIn, userId, orgId } = useAuth();
  const { status, identityKey, clerkUserId, clerkOrganizationId } =
    useHrAccess();
  const identity =
    isSignedIn &&
    status === "READY" &&
    userId === clerkUserId &&
    orgId === clerkOrganizationId
      ? identityKey
      : undefined;
  useLayoutEffect(() => {
    if (!isLoaded || (isSignedIn && status === "LOADING")) return;
    clearLeaveGrantExcept(identity);
    clearLeaveDraftExcept(identity);
  }, [isLoaded, isSignedIn, status, identity]);
  return null;
}

/** Convex may still be refreshing after the active Clerk actor changes. */
export function useAssistantIdentity() {
  const { isLoaded, userId, orgId } = useAuth();
  const access = useHrAccess();
  if (
    !isLoaded ||
    !userId ||
    !orgId ||
    access.status !== "READY" ||
    userId !== access.clerkUserId ||
    orgId !== access.clerkOrganizationId
  )
    return null;
  return access.identityKey ? { identity: access.identityKey, orgId } : null;
}
