import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { messagesFor } from "@/i18n/messages";

import { DEFAULT_ROLES } from "../../../convex/lib/permissions";
import { BUILTIN_ROLE_NAMES } from "../../../convex/model/authorization/builtinRoleNames";
import { PROCUREMENT_ROLES } from "../../../convex/procurement/provision";
import { roleHint, roleLabel } from "./roleLabel";

const SEEDED = [
  ...DEFAULT_ROLES.map(({ key, name }) => ({ key, name, seeded: true })),
  ...Object.entries(PROCUREMENT_ROLES).map(([key, { name }]) => ({
    key,
    name,
    seeded: true,
  })),
];

describe.each(["th", "en"] as const)("role labels in %s", (locale) => {
  const messages = messagesFor(locale);
  const t = createTranslator({ locale, messages, namespace: "Access" });

  it.each(SEEDED)("names $key", (role) => {
    // The server refuses a custom role by the same words.
    const names: Readonly<Record<string, Record<typeof locale, string>>> =
      BUILTIN_ROLE_NAMES;
    expect(roleLabel(role, t as never)).toBe(names[role.key]![locale]);
    if (locale === "th")
      expect(roleLabel(role, t as never)).toMatch(/^[\u0E00-\u0E7F]+$/u);
  });

  it("has no label without a role, and no two alike", () => {
    expect(Object.keys(messages.Access.builtinRoles).sort()).toEqual(
      SEEDED.map(({ key }) => key).sort(),
    );
    expect(new Set(Object.values(messages.Access.builtinRoles)).size).toBe(
      SEEDED.length,
    );
  });

  it.each(SEEDED)("says in this language what $key is for", (role) => {
    const stored = { ...role, description: "Stored English description" };
    const hint = roleHint(stored, t as never)!;
    expect(hint).not.toContain("Stored");
    if (locale === "th") expect(hint).toMatch(/[\u0E00-\u0E7F]/u);
    // An organization's own role has only its own description.
    expect(roleHint({ ...stored, seeded: false }, t as never)).toBe(
      "Stored English description",
    );
    expect(Object.keys(messages.Access.builtinRoleHints).sort()).toEqual(
      SEEDED.map(({ key }) => key).sort(),
    );
  });

  it("uses the same words on an employee's page", () => {
    expect(messages.Access.builtinRoles).toMatchObject(
      messages.Hr.person.access.role,
    );
  });

  it("keeps a custom role's own name, even with a built-in key or words", () => {
    for (const role of [
      { key: "custom_1", name: "Night clerks", seeded: false },
      { key: "HR_ADMIN", name: "Copied by hand", seeded: false },
      { key: "RETIRED_ROLE", name: "An older role", seeded: true },
      { key: "toString", name: "A strange key", seeded: true },
    ])
      expect(roleLabel(role, t as never)).toBe(role.name);
  });
});
