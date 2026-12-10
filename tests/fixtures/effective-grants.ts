import type * as EffectiveGrantsModule from "@/components/providers/EffectiveGrantsContext";

/**
 * A `vi.mock` factory for `EffectiveGrantsContext`, for screen tests that
 * mount no `ConvexEffectiveGrantsProvider`: the member holds `codes()`, or
 * their grants are still loading while it returns `null`.
 */
export async function effectiveGrantsModule(
  importOriginal: () => Promise<typeof EffectiveGrantsModule>,
  codes: () => readonly string[] | null,
): Promise<typeof EffectiveGrantsModule> {
  return {
    ...(await importOriginal()),
    useEffectiveGrants: () => {
      const grantedCodes = codes();
      return grantedCodes && { ready: true, grantedCodes };
    },
  };
}

/**
 * The same factory for screen tests that grant through a mocked workspace:
 * the member holds the workspace's `navigationPermissions` once it is ready.
 */
export async function workspaceGrantsModule(
  importOriginal: () => Promise<typeof EffectiveGrantsModule>,
): Promise<typeof EffectiveGrantsModule> {
  const { useWorkspace } =
    await import("@/components/providers/WorkspaceProvider");
  return effectiveGrantsModule(importOriginal, () => {
    const workspace = useWorkspace();
    return workspace.permissionsReady ? workspace.navigationPermissions : null;
  });
}
