"use client";

import { Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { CountBadge } from "@/components/ui/CountBadge";
import { IconButton } from "@/components/ui/IconButton";
import { SearchField } from "@/components/ui/SearchField";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { CodeCameraButton } from "@/features/finishedGoods";
import { cn } from "@/lib/utils";
import { useDesk } from "./DeskContext";
import { useDeskSearch } from "./DeskSearch";
import { HOME } from "./pages";
import { fieldOf, useScannerKeys } from "@/features/storageKit";

/** More buildings than this are chosen from a list. */
const MOST_BUTTONS = 3;

/**
 * The building, the search box and the settings, in one low row. On a phone
 * there is no room for all of it: whoever searches gets the whole row.
 */
export function DeskHeader() {
  const t = useTranslations("StockMap");
  const { building, buildings, open, back, page, query } = useDesk();
  const { hits, type, enter, scan } = useDeskSearch();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const searching = focused || query !== "";
  const aside = searching && "@max-[27rem]:hidden";
  useScannerKeys(scan);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey) return;
      if (fieldOf(event.target)) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const goTo = (buildingId: string) => open(HOME, { buildingId });
  return (
    <div className="@container">
      <div className="flex min-w-0 items-center gap-1.5 [--button-height:2.25rem] sm:gap-2">
        {buildings.length > MOST_BUTTONS ? (
          <SelectControl
            label={t("building")}
            placeholder={t("building")}
            emptyLabel={t("noBuildings")}
            value={building.id}
            options={buildings.map(({ id, name, coming }) => ({
              value: id,
              // What comes to the open building stands in its "To do".
              label:
                coming && id !== building.id
                  ? t("buildingComing", { name, count: coming })
                  : name,
            }))}
            onValueChange={goTo}
            size="compact"
            className={cn(
              "relative min-h-9 w-32 shrink-0 py-1 after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-[''] sm:w-40 @max-[21rem]:w-26",
              aside,
            )}
          />
        ) : buildings.length > 1 ? (
          <Segmented
            label={t("building")}
            value={building.id}
            options={buildings.map(({ id, name, coming }) => ({
              value: id,
              label: coming ? (
                <>
                  {name}
                  <CountBadge
                    count={coming}
                    label={t("coming", { count: coming })}
                  />
                </>
              ) : (
                name
              ),
            }))}
            onValueChange={goTo}
            className={cn("shrink-0", aside)}
          />
        ) : null}
        <search className="relative ml-auto min-w-0 flex-1 md:max-w-96">
          <SearchField
            inputRef={input}
            inputClassName={cn(hits && "md:pr-28 dense:md:pr-28")}
            label={t("search")}
            placeholder={t("searchShort")}
            clearLabel={t("clearSearch")}
            value={query}
            onValueChange={type}
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(event) => {
              // What stands in the box: a scanner types faster than it is drawn.
              const typed = event.currentTarget.value;
              if (event.key === "Enter" && typed.trim()) {
                enter(typed);
                // The keyboard of a phone would cover what was found.
                if (matchMedia("(pointer: coarse)").matches)
                  event.currentTarget.blur();
                // The next scan replaces what is there.
                else event.currentTarget.select();
              } else if (event.key === "Escape" && typed) {
                event.preventDefault();
                event.stopPropagation();
                type("");
              }
            }}
          />
          {/* On a phone the box is too short to show it. */}
          <p
            role="status"
            className="max-md:sr-only md:pointer-events-none md:absolute md:inset-y-0 md:right-10 md:flex md:items-center md:text-xs md:text-muted md:tabular-nums"
          >
            {hits ? t("lit", { count: hits.codes.size }) : ""}
          </p>
        </search>
        <CodeCameraButton
          label={t("scanWithCamera")}
          hint={t("scanHint")}
          onCode={scan}
          className="-mx-1 shrink-0"
        />
        <IconButton
          label={t("settings")}
          aria-pressed={page.at === "settings"}
          className={cn(
            "shrink-0 aria-pressed:bg-selected aria-pressed:text-link",
            aside,
          )}
          onClick={() =>
            page.at === "settings" ? back() : open({ at: "settings" })
          }
        >
          <Settings aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}
