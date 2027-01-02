"use client";

import { Plus, Trash2, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { NumberBox, TextLine } from "@/features/storageKit";
import {
  sameSizes,
  SIZE_LIMITS,
  type TruckSize,
} from "../../../../convex/model/stock/trucks";
import { useTruckWords } from "../useTruckWords";

/** In place of an id: the size that is being added. */
const NEW = "new";
const KG = 1000;

const bySize = (a: TruckSize, b: TruckSize) =>
  a.pallets - b.pallets || (a.kg ?? Infinity) - (b.kg ?? Infinity);

/** The trucks a plan can choose from: a name, how many pallets, what weight. */
export function TruckSizes({
  sizes,
  onChange,
}: {
  readonly sizes: readonly TruckSize[];
  /** Left out for somebody who may not change them. */
  readonly onChange?: ((sizes: readonly TruckSize[]) => void) | undefined;
}) {
  const t = useTranslations("PalletsOffice.trucks");
  const id = useId();
  const words = useTruckWords();
  const [open, setOpen] = useState<string>();
  const keep = (size: TruckSize) => {
    setOpen(undefined);
    const next = (
      sizes.some((one) => one.id === size.id)
        ? sizes.map((one) => (one.id === size.id ? size : one))
        : [...sizes, size]
    ).sort(bySize);
    if (!sameSizes(next, sizes)) onChange?.(next);
  };
  const form = (size: TruckSize | undefined) => (
    <SizeForm
      key={size?.id ?? NEW}
      size={size}
      others={sizes
        .filter((one) => one !== size)
        .map((one) => words.size(one).toLowerCase())}
      onSave={keep}
      // One is always left: a plan needs a truck.
      onRemove={
        size && sizes.length > 1
          ? () => {
              setOpen(undefined);
              onChange?.(sizes.filter((one) => one !== size));
            }
          : undefined
      }
    />
  );
  return (
    <section aria-labelledby={id} className="pt-2">
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("sizes")}
      </h2>
      <RowList flush>
        {sizes.map((size) => (
          <ListRow
            key={size.id}
            leading={
              <Truck
                aria-hidden="true"
                className="size-5 shrink-0 text-muted"
              />
            }
            title={words.size(size)}
            facts={
              size.kg === undefined
                ? t("sizeOf", { pallets: size.pallets })
                : t("sizeWith", {
                    pallets: size.pallets,
                    weight: words.weight(size.kg),
                  })
            }
            {...(onChange
              ? {
                  expanded: open === size.id,
                  onOpen: () => setOpen(open === size.id ? undefined : size.id),
                }
              : {})}
            footer={open === size.id ? form(size) : null}
          />
        ))}
      </RowList>
      {!onChange || sizes.length >= SIZE_LIMITS.sizes ? null : open === NEW ? (
        <div className="border-t border-border py-2">{form(undefined)}</div>
      ) : (
        <Button variant="ghost" onClick={() => setOpen(NEW)}>
          <Plus aria-hidden="true" />
          {t("addSize")}
        </Button>
      )}
    </section>
  );
}

function SizeForm({
  size,
  others,
  onSave,
  onRemove,
}: {
  readonly size: TruckSize | undefined;
  /** The names that are taken. */
  readonly others: readonly string[];
  readonly onSave: (size: TruckSize) => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsOffice.trucks");
  const words = useTruckWords();
  const was = {
    name: size ? words.size(size) : "",
    pallets: size?.pallets ?? null,
    tonnes: size?.kg === undefined ? null : size.kg / KG,
  };
  const [draft, setDraft] = useState(was);
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { name, pallets, tonnes } = draft;
  useNavigationDraft({
    dirty:
      name !== was.name || pallets !== was.pallets || tonnes !== was.tonnes,
    pending: false,
    discard: () => setDraft(was),
  });
  const text = name.trim();
  const kg = tonnes === null ? undefined : Math.round(tonnes * KG);
  const wrong = {
    name: !text || others.includes(text.toLowerCase()),
    pallets: pallets === null || pallets < 1 || pallets > SIZE_LIMITS.pallets,
    weight: kg !== undefined && (kg < 1 || kg > SIZE_LIMITS.kg),
  };
  return (
    <form
      ref={form}
      noValidate
      aria-label={t(size ? "changeSize" : "newSize", { size: was.name })}
      className="grid grid-cols-2 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (
          pallets === null ||
          Object.values(wrong).some(Boolean) ||
          // A number that nobody can read stays there with its own message.
          form.current?.querySelector("[data-unclear]")
        )
          return;
        // The usual name of a usual size is written in every language.
        const usual = size && size.name === undefined && text === was.name;
        onSave({
          id: size?.id ?? crypto.randomUUID(),
          ...(usual ? {} : { name: text }),
          pallets,
          ...(kg === undefined ? {} : { kg }),
        });
      }}
    >
      <TextLine
        className="col-span-2"
        label={t("sizeName")}
        value={name}
        maxLength={SIZE_LIMITS.name}
        onValueChange={(next) => setDraft((now) => ({ ...now, name: next }))}
        error={tried && wrong.name ? t("needsName") : undefined}
      />
      <NumberBox
        label={t("sizePallets")}
        value={pallets}
        onChange={(next) => setDraft((now) => ({ ...now, pallets: next }))}
        error={
          tried && wrong.pallets
            ? t("needsPallets", { most: SIZE_LIMITS.pallets })
            : undefined
        }
      />
      <NumberBox
        label={t("sizeWeight")}
        whole={false}
        value={tonnes}
        onChange={(next) => setDraft((now) => ({ ...now, tonnes: next }))}
        error={
          tried && wrong.weight
            ? t("needsWeight", { most: SIZE_LIMITS.kg / KG })
            : undefined
        }
      />
      <div className="col-span-2 flex items-center gap-2 [--button-height:2.25rem]">
        <Button type="submit">{t("saveSize")}</Button>
        {onRemove ? (
          <IconButton
            label={t("removeSize", { size: was.name })}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </form>
  );
}
