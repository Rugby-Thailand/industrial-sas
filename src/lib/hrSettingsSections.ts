import { SETTINGS_SECTIONS } from "../../convex/model/search/intent";

type ParamReader = { get(name: string): string | null };

/** The rules a company sets first: their rows are on the settings list. */
export const SETTINGS_RULES = [
  "late",
  "approvals",
  "requests",
  "places",
  "overtime",
  "leavers",
  "money",
] as const;
export type SettingsRule = (typeof SETTINGS_RULES)[number];

/** The list behind the row "Company and the rest". */
export const SETTINGS_REST = "rest";

/** Pages behind that row. The ones search names come from its contract. */
const REST_SECTIONS = [
  ...SETTINGS_SECTIONS,
  "company",
  "branches",
  "organization",
  "leave",
  "leave-used",
  "notices",
  "payslips",
  "reminders",
  "documents",
  "devices",
] as const;

export type HrSettingsSection =
  SettingsRule | typeof SETTINGS_REST | (typeof REST_SECTIONS)[number];

const SECTIONS: readonly string[] = [
  ...SETTINGS_RULES,
  SETTINGS_REST,
  ...REST_SECTIONS,
];

/**
 * Not a page of settings any more: the row opens the Access page, and an old
 * link leads there, or to the people for whoever gives the basic roles only.
 */
export const SETTINGS_ACCESS = "access";
export type SettingsPageKey = Exclude<
  HrSettingsSection,
  typeof SETTINGS_ACCESS
>;

/** The settings page `?section=` names, or null for the list itself. */
export function readSettingsSection(
  params: ParamReader,
): HrSettingsSection | null {
  const section = params.get("section");
  return section !== null && SECTIONS.includes(section)
    ? (section as HrSettingsSection)
    : null;
}

/** The list a settings page belongs to, as its `section`; null is the first. */
export const settingsParent = (
  section: HrSettingsSection,
): typeof SETTINGS_REST | "leave" | null =>
  section === "leave-used"
    ? "leave"
    : (REST_SECTIONS as readonly string[]).includes(section)
      ? SETTINGS_REST
      : null;

/** What a settings page keeps in its address besides its section. */
export const SETTINGS_LIST_DEFAULTS = {
  hsite: "",
  hyear: "",
} as const;

export const settingsPath = (section: SettingsPageKey) =>
  `/hr/settings?section=${section}`;
