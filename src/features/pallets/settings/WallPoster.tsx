"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import { PrintSheet } from "@/components/system/PrintSheet";
import { useThaiLetters } from "@/components/system/useThaiLetters";
import { FLOOR_WORDS, type Words } from "@/i18n/floorWords";
import { cn } from "@/lib/utils";
import {
  LANGUAGE_WORDS,
  type FloorLanguage,
} from "../../../../convex/model/stock/languages";
import {
  SIGN_KINDS,
  type NextSign,
} from "../../../../convex/model/stock/nextSigns";

export interface PosterCompany {
  readonly code: string;
  readonly name: string;
  readonly colour: number;
  /** The colour of one of its customers. */
  readonly customer?: number | undefined;
}

type Language = FloorLanguage | "th" | "en";
/** The poster is in every language at once, and the page only in one. */
const WORDS: Readonly<
  Record<Language, () => Promise<{ readonly default: Words }>>
> = {
  th: () => import("../../../../messages/th/customers.json"),
  en: () => import("../../../../messages/en/customers.json"),
  ...FLOOR_WORDS,
};
const WEIGHTS = [500, 800];
/** As many hearts as fit beside each other. */
const MOST_COMPANIES = 3;
const NOBODY: PosterCompany = { code: "", name: "", colour: 11, customer: 3 };

const nameIn = (words: Words | undefined, kind: string) => {
  const names = (words?.Signs as Words | undefined)?.names as Words | undefined;
  return names?.[kind] as string | undefined;
};

/** The wall's signs on one A4 page, in the languages that people here read. */
export function WallPoster({
  signs,
  languages,
  companies,
  onDone,
}: {
  readonly signs: readonly NextSign[];
  readonly languages: readonly FloorLanguage[];
  readonly companies: readonly PosterCompany[];
  readonly onDone: () => void;
}) {
  const letters = useThaiLetters(
    WEIGHTS,
    languages.map((language) => LANGUAGE_WORDS[language]).join(""),
  );
  const [words, setWords] = useState<Partial<Record<Language, Words>>>();
  const asked = languages.join(" ");
  useEffect(() => {
    let open = true;
    const all = ["th", "en", ...asked.split(" ").filter(Boolean)] as Language[];
    void Promise.all(
      all.map(async (one) => [one, (await WORDS[one]()).default] as const),
    ).then(
      (found) => open && setWords(Object.fromEntries(found)),
      // Nothing to print without the words.
      () => open && onDone(),
    );
    return () => {
      open = false;
    };
  }, [asked, onDone]);

  const own = companies.length ? companies.slice(0, MOST_COMPANIES) : [NOBODY];
  const coloured =
    own.find(({ customer }) => customer !== undefined) ?? own[0]!;
  const ofCompanies = (kind: "raw" | "goods") =>
    own.map((company) => (
      <span key={company.code} className="grid justify-items-center gap-1">
        <Sign kind={kind} size={own.length > 1 ? 52 : 72} company={company} />
        {company.name ? (
          <span
            className={cn(
              "line-clamp-2 text-center text-[8pt] leading-tight break-words",
              own.length > 1 ? "max-w-[20mm]" : "max-w-[60mm]",
            )}
          >
            {company.name}
          </span>
        ) : null}
      </span>
    ));
  const rows: readonly (readonly [string, ReactNode])[] = [
    [
      "customer",
      <Sign
        key="customer"
        kind="customer"
        size={88}
        colour={coloured.customer ?? 3}
        company={coloured}
      />,
    ],
    ["raw", ofCompanies("raw")],
    ["goods", ofCompanies("goods")],
    ...[...signs.map((sign) => SIGN_KINDS[sign]), "ready", "cancelled"].map(
      (kind) =>
        [
          kind,
          <Sign
            key={kind}
            kind={kind as "print" | "cut" | "mix" | "ready" | "cancelled"}
            size={88}
          />,
        ] as const,
    ),
  ];
  return (
    <PrintSheet
      page="A4 portrait"
      margin="10mm"
      ready={letters && words !== undefined}
      onDone={onDone}
    >
      <ul className="flex h-[275mm] flex-col [print-color-adjust:exact]">
        {rows.map(([kind, mark]) => (
          <li
            key={kind}
            className="grid min-h-0 flex-1 grid-cols-[66mm_1fr] items-center gap-6 border-t border-[currentColor]/20 first:border-0"
          >
            <span aria-hidden="true" className="flex justify-center gap-2">
              {mark}
            </span>
            <span className="grid gap-1">
              <span
                lang="th"
                className="text-[24pt] leading-tight font-extrabold"
              >
                {nameIn(words?.th, kind)}
              </span>
              <span className="flex flex-wrap gap-x-6 text-[14pt] leading-snug font-medium">
                {(["en", ...languages] as const).map((language) => (
                  <span key={language} lang={language}>
                    {nameIn(words?.[language], kind)}
                  </span>
                ))}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </PrintSheet>
  );
}
