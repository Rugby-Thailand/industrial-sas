import type { useTranslations } from "next-intl";

import { BUILTIN_ROLE_NAMES } from "../../../convex/model/authorization/builtinRoleNames";

export interface NamedRole {
  readonly key: string;
  readonly name: string;
  readonly seeded: boolean;
}

type AccessMessages = ReturnType<typeof useTranslations<"Access">>;

/** The key of a built-in role, which has words of its own; else undefined. */
const builtinKey = ({ key, seeded }: Pick<NamedRole, "key" | "seeded">) =>
  seeded && Object.hasOwn(BUILTIN_ROLE_NAMES, key)
    ? (key as keyof typeof BUILTIN_ROLE_NAMES)
    : undefined;

/**
 * What a role is called on screen. A built-in role is named by its key,
 * because the stored name is English for everybody; a custom role has only
 * the name its organization gave it.
 */
export const roleLabel = (role: NamedRole, t: AccessMessages): string => {
  const key = builtinKey(role);
  return key === undefined ? role.name : t(`builtinRoles.${key}`);
};

/** What a role is for, in one line, from its key like `roleLabel`. */
export const roleHint = (
  role: NamedRole & { readonly description?: string | null },
  t: AccessMessages,
): string | null => {
  const key = builtinKey(role);
  return key === undefined
    ? (role.description ?? null)
    : t(`builtinRoleHints.${key}`);
};
