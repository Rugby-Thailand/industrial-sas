"use client";

import { useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { cn } from "@/lib/utils";
import { HrSiteChecklist } from "../HrSiteSelect";
import type { NoticeAudience } from "./notice";

/** Who can open the app; `people: null` is more than one notice may reach. */
interface People {
  readonly people: number | null;
  /** The others there, who have no account yet. */
  readonly noAccount: number;
}
export interface AudienceCount {
  readonly policy: { readonly confirmation: boolean } | null;
  /** null when the rules or the writer's own reach do not allow everybody. */
  readonly everyone: People | null;
  readonly sites: readonly (People & { readonly id: string })[];
}

/** What one notice may reach, the same as the server's limit. */
const LIMIT = 500;

/** An audience in numbers: undefined while unknown, `people: null` above the limit. */
export function countOf(
  audience: NoticeAudience | null,
  counts: AudienceCount | undefined,
): People | undefined {
  if (!audience || !counts) return undefined;
  if (audience.mode === "ORGANIZATION") return counts.everyone ?? undefined;
  let people = 0;
  let noAccount = 0;
  for (const id of audience.warehouseIds) {
    const site = counts.sites.find((known) => known.id === id);
    if (!site) return undefined;
    if (site.people === null) return { people: null, noAccount: 0 };
    people += site.people;
    noAccount += site.noAccount;
  }
  return people + noAccount > LIMIT
    ? { people: null, noAccount: 0 }
    : { people, noAccount };
}

/** Workplaces and Everyone as words with their number of people. */
export function AudiencePicker({
  value,
  counts,
  words,
  disabled,
  onChange,
}: {
  readonly value: NoticeAudience | null;
  readonly counts: AudienceCount | undefined;
  /** Few enough workplaces to write out; otherwise a searchable list. */
  readonly words: boolean;
  readonly disabled: boolean;
  readonly onChange: (audience: NoticeAudience) => void;
}) {
  const t = useTranslations("Hr.news.writer");
  const picker = useTranslations("Hr.sitePicker");
  const { sites } = useHrAccess();
  const chosen = value?.mode === "SITES" ? value.warehouseIds : [];
  const everyone = value?.mode === "ORGANIZATION";
  const choose = (warehouseIds: readonly string[]) =>
    onChange({ mode: "SITES", warehouseIds });
  const toggle = (id: string) =>
    choose(
      chosen.includes(id)
        ? chosen.filter((known) => known !== id)
        : [...chosen, id],
    );
  const number = (people: number | null | undefined) =>
    people === undefined ? null : people === null ? `${LIMIT}+` : people;
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t("audience")}
        className="flex flex-wrap gap-x-5"
      >
        {words ? (
          <>
            {sites.map((site) => (
              <Word
                key={site.id}
                label={site.name}
                people={number(
                  counts?.sites.find(({ id }) => id === site.id)?.people,
                )}
                pressed={chosen.includes(site.id)}
                disabled={disabled}
                onPress={() => toggle(site.id)}
              />
            ))}
            {/* Closed since the draft was saved: shown so it can be removed. */}
            {chosen
              .filter((id) => !sites.some((site) => site.id === id))
              .map((id) => (
                <Word
                  key={id}
                  label={picker("unavailableSelection", { id })}
                  people={null}
                  pressed
                  disabled={disabled}
                  onPress={() => toggle(id)}
                />
              ))}
          </>
        ) : (
          <Word
            label={t("sites")}
            people={null}
            pressed={!everyone}
            disabled={disabled}
            onPress={() => choose(chosen)}
          />
        )}
        {counts?.everyone ? (
          <Word
            label={t("everyone")}
            people={number(counts.everyone.people)}
            pressed={everyone}
            disabled={disabled}
            onPress={() => onChange({ mode: "ORGANIZATION", warehouseIds: [] })}
          />
        ) : null}
      </div>
      {words || everyone ? null : (
        <fieldset disabled={disabled} className="space-y-1">
          <legend className="sr-only">{t("sites")}</legend>
          <HrSiteChecklist
            surface="announcement-audience"
            value={chosen}
            onChange={choose}
            emptyLabel={t("noSites")}
          />
        </fieldset>
      )}
      {words && sites.length === 0 && !counts?.everyone ? (
        <p className="text-sm leading-6 text-muted">{t("noSites")}</p>
      ) : null}
    </div>
  );
}

function Word({
  label,
  people,
  pressed,
  disabled,
  onPress,
}: {
  readonly label: string;
  readonly people: number | string | null;
  readonly pressed: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        "min-h-touch cursor-pointer border-b-2 px-0.5 text-left text-sm leading-6 focus-ring transition-colors disabled:cursor-not-allowed disabled:opacity-60 dense:min-h-9",
        pressed
          ? "border-primary font-semibold text-text"
          : "border-transparent text-muted hover:text-text",
      )}
    >
      {label}
      {people === null ? null : (
        <>
          {" "}
          <span className="tabular-nums">{people}</span>
        </>
      )}
    </button>
  );
}
