import type { useTranslations } from "next-intl";

import { BUILTIN_ROLE_NAMES } from "../../../convex/model/authorization/builtinRoleNames";

export interface NamedRole {
  readonly key: string;
  readonly name: string;
  readonly seeded: boolean;
}

/**
 * What a role is called on screen. A built-in role is named by its key,
 * because the stored name is English for everybody; a custom role has only
 * the name its organization gave it.
 */
export const roleLabel = (
  role: NamedRole,
  t: ReturnType<typeof useTranslations<"Access">>,
): string =>
  role.seeded && Object.hasOwn(BUILTIN_ROLE_NAMES, role.key)
    ? t(`builtinRoles.${role.key as keyof typeof BUILTIN_ROLE_NAMES}`)
    : role.name;
