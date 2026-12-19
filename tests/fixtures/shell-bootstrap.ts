/**
 * `session/bootstrap:current` answers for provider tests. Every section a
 * test does not name is refused, as the server refuses a member without
 * that section's permission.
 */
type SectionName =
  "workspace" | "hrAccess" | "aiUsageAccess" | "effectiveGrants";

export const deniedSection = (requestId = "req_section_denied") => ({
  ok: false as const,
  requestId,
  denial: {
    kind: "AUTHORIZATION_DENIED" as const,
    code: "FORBIDDEN" as const,
    requestId,
    message: "Access denied." as const,
  },
});

/** A section whose standalone query would have thrown this code. */
export const failedSection = (
  code: string,
  requestId = "req_section_failed",
) => ({
  ok: false as const,
  requestId,
  failure: { code, requestId },
});

export function shellBootstrap(
  sections: Partial<Record<SectionName, unknown>> = {},
) {
  return {
    ok: true as const,
    requestId: "req_shell_bootstrap",
    value: {
      workspace: deniedSection(),
      hrAccess: deniedSection(),
      aiUsageAccess: deniedSection(),
      effectiveGrants: deniedSection(),
      ...sections,
    },
  };
}
