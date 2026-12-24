"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useMutation } from "@/lib/convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  MAX_CUSTOMER_TAG_NAME_LENGTH,
  normalizeCustomerTagName,
} from "../../../convex/model/customers/customerFilters";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface CustomerTag {
  readonly tagId: Id<"customerTags">;
  readonly name: string;
  readonly colour: number;
}

/** Saved tags keep their colour: `cat-1…7`, the user-picked category tokens. */
const DOT: Record<number, string> = {
  1: "bg-cat-1",
  2: "bg-cat-2",
  3: "bg-cat-3",
  4: "bg-cat-4",
  5: "bg-cat-5",
  6: "bg-cat-6",
  7: "bg-cat-7",
};
const tagDotClass = (colour: number) => DOT[colour] ?? "bg-cat-7";

const chipClass =
  "inline-flex min-h-6 max-w-40 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-2 text-xs font-medium text-text";

export function TagDot({ colour }: { readonly colour: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn("size-2 shrink-0 rounded-full", tagDotClass(colour))}
    />
  );
}

/** A tag; pressing it filters the list to customers with that tag. */
function TagChip({
  tag,
  onFilter,
  className,
}: {
  readonly tag: CustomerTag;
  readonly onFilter?: ((tag: CustomerTag) => void) | undefined;
  readonly className?: string | false | undefined;
}) {
  const t = useTranslations("Customers.tags");
  if (!onFilter)
    return (
      <span className={cn(chipClass, className)}>
        <TagDot colour={tag.colour} />
        <span className="truncate">{tag.name}</span>
      </span>
    );
  return (
    <button
      type="button"
      className={cn(
        chipClass,
        "focus-ring hover:border-border-strong",
        className,
      )}
      title={t("filterBy", { name: tag.name })}
      onClick={() => onFilter(tag)}
    >
      <TagDot colour={tag.colour} />
      <span className="truncate">{tag.name}</span>
    </button>
  );
}

/**
 * A customer's tags. In a row, a few chips and a count of the rest; opened,
 * all of them. Editors also get the tag picker.
 */
export function CustomerTagList({
  customer,
  tagIds,
  tags,
  max,
  edit,
  onFilter,
}: {
  readonly customer: {
    readonly customerId: Id<"customers">;
    readonly name: string;
  };
  readonly tagIds: readonly Id<"customerTags">[];
  readonly tags: ReadonlyMap<string, CustomerTag>;
  readonly max?: number;
  /** Present when this person can tag this customer. */
  readonly edit?:
    | {
        readonly version: number;
        readonly options: readonly CustomerTag[];
        readonly wide: boolean;
      }
    | undefined;
  readonly onFilter?: (tag: CustomerTag) => void;
}) {
  const t = useTranslations("Customers.tags");
  const own = tagIds.flatMap((id) => {
    const tag = tags.get(id);
    return tag ? [tag] : [];
  });
  const shown = max === undefined ? own : own.slice(0, max);
  const rest = own.slice(shown.length);
  return (
    <div
      className={cn(
        "flex items-center gap-1",
        max === undefined ? "flex-wrap" : "flex-nowrap overflow-hidden",
      )}
    >
      {shown.map((tag) => (
        <TagChip
          key={tag.tagId}
          tag={tag}
          onFilter={onFilter}
          // A row keeps room for the count and the picker.
          className={max !== undefined && "max-w-24 min-w-0 shrink sm:max-w-28"}
        />
      ))}
      {rest.length > 0 ? (
        <span
          className={cn(chipClass, "text-muted")}
          title={rest.map((tag) => tag.name).join(", ")}
        >
          <span aria-hidden="true">+{rest.length}</span>
          <span className="sr-only">
            {t("more", {
              count: rest.length,
              names: rest.map((tag) => tag.name).join(", "),
            })}
          </span>
        </span>
      ) : null}
      {own.length === 0 && max !== undefined ? (
        // With a mouse the picker waits for hover, so the cell reads as empty.
        <span className={cn("text-muted", edit && "pointer-coarse:hidden")}>
          —
        </span>
      ) : null}
      {edit ? (
        <TagPicker
          customer={customer}
          tagIds={tagIds}
          version={edit.version}
          options={edit.options}
          wide={edit.wide}
        />
      ) : null}
    </div>
  );
}

const ERRORS = [
  "VERSION_CONFLICT",
  "TOO_MANY_TAGS",
  "TAG_LIMIT_REACHED",
  "TAG_NAME_TOO_LONG",
  "CUSTOMER_ARCHIVED",
  "DENIED",
] as const;
const errorKey = (code: string) =>
  (ERRORS as readonly string[]).includes(code) ? code : "UNKNOWN";

function TagPicker({
  customer,
  tagIds,
  version,
  options,
  wide,
}: {
  readonly customer: {
    readonly customerId: Id<"customers">;
    readonly name: string;
  };
  readonly tagIds: readonly Id<"customerTags">[];
  readonly version: number;
  readonly options: readonly CustomerTag[];
  readonly wide: boolean;
}) {
  const t = useTranslations("Customers.tags");
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("edit", { name: customer.name })}
          title={t("editShort")}
          className={cn(
            "inline-flex min-h-6 shrink-0 items-center justify-center gap-1 rounded-full border border-dashed border-border-strong text-xs text-muted focus-ring hover:text-text",
            wide
              ? "px-2"
              : // In a row: shown on hover or focus with a mouse, always on touch.
                "w-6 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100 pointer-fine:data-[state=open]:opacity-100",
          )}
        >
          <Plus aria-hidden="true" className="size-3" />
          {wide ? t("editShort") : null}
        </button>
      </PopoverTrigger>
      {open ? (
        <TagPickerPanel
          customer={customer}
          tagIds={tagIds}
          version={version}
          options={options}
        />
      ) : null}
    </Popover>
  );
}

/** Mounted only while open so closed rows skip tag normalization and mutations. */
function TagPickerPanel({
  customer,
  tagIds,
  version,
  options,
}: {
  readonly customer: {
    readonly customerId: Id<"customers">;
    readonly name: string;
  };
  readonly tagIds: readonly Id<"customerTags">[];
  readonly version: number;
  readonly options: readonly CustomerTag[];
}) {
  const t = useTranslations("Customers.tags");
  const setTags = useMutation(api.customers.writes.setCustomerTags);
  const createTag = useMutation(api.customers.tags.createCustomerTag);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const normalized = normalizeCustomerTagName(query);
  const needle = normalized.ok ? normalized.normalizedName : "";
  const matching = options.filter((tag) => {
    const candidate = normalizeCustomerTagName(tag.name);
    return candidate.ok && candidate.normalizedName.includes(needle);
  });
  const exact =
    needle !== "" &&
    options.some((tag) => {
      const candidate = normalizeCustomerTagName(tag.name);
      return candidate.ok && candidate.normalizedName === needle;
    });

  async function save(next: readonly Id<"customerTags">[]) {
    const outcome = await setTags({
      requestId: crypto.randomUUID(),
      customerId: customer.customerId,
      expectedVersion: version,
      tagIds: [...next],
    });
    if (!outcome.ok) return setError("DENIED");
    if (!outcome.value.ok) return setError(errorKey(outcome.value.code));
    setError(null);
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch {
      setError("UNKNOWN");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (tagId: Id<"customerTags">) =>
    run(() =>
      save(
        tagIds.includes(tagId)
          ? tagIds.filter((id) => id !== tagId)
          : [...tagIds, tagId],
      ),
    );

  const create = () =>
    run(async () => {
      const outcome = await createTag({
        requestId: crypto.randomUUID(),
        name: query,
      });
      if (!outcome.ok) return setError("DENIED");
      if (!outcome.value.ok) return setError(errorKey(outcome.value.code));
      setQuery("");
      setError(null);
      if (!tagIds.includes(outcome.value.tagId))
        await save([...tagIds, outcome.value.tagId]);
    });

  return (
    <PopoverContent
      aria-label={t("edit", { name: customer.name })}
      align="start"
      onClick={(event) => event.stopPropagation()}
    >
      <Input
        value={query}
        maxLength={MAX_CUSTOMER_TAG_NAME_LENGTH}
        aria-label={t("findOrCreate")}
        placeholder={t("findOrCreate")}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && normalized.ok && !exact) {
            event.preventDefault();
            void create();
          }
        }}
      />
      <div className="mt-1 max-h-64 overflow-y-auto" aria-busy={busy}>
        {matching.map((tag) => (
          <CheckboxField
            key={tag.tagId}
            label={
              <span className="flex min-w-0 items-center gap-2">
                <TagDot colour={tag.colour} />
                <span className="truncate">{tag.name}</span>
              </span>
            }
            checked={tagIds.includes(tag.tagId)}
            disabled={busy}
            onChange={() => void toggle(tag.tagId)}
          />
        ))}
        {options.length === 0 && !needle ? (
          <p className="px-2 py-1.5 text-sm text-muted">{t("none")}</p>
        ) : null}
      </div>
      {normalized.ok && !exact ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          disabled={busy}
          onClick={() => void create()}
        >
          <Plus aria-hidden="true" />
          {t("create", { name: normalized.name })}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="px-2 pt-1 text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </PopoverContent>
  );
}
