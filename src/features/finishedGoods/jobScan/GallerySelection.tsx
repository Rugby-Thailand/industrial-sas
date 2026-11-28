"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";

export function GallerySelection({
  files,
  remaining,
  onAdd,
  onCancel,
}: {
  files: readonly File[];
  remaining: number;
  onAdd: (files: File[]) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("JobScan");
  const [selected, setSelected] = useState<ReadonlySet<File>>(new Set());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <section
      className="space-y-2 rounded-md border border-border p-3"
      aria-label={t("selectGalleryPhotos")}
    >
      <h2
        tabIndex={-1}
        ref={heading}
        className="text-sm font-semibold focus-ring"
      >
        {t("selectGalleryPhotos")}
      </h2>
      <p role="status" className="text-sm text-muted">
        {t("galleryCapacity", { selected: selected.size, remaining })}
      </p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-2">
        {files.map((file, index) => (
          <li key={index}>
            <label className="flex h-full cursor-pointer flex-col gap-1.5 rounded-md border border-border p-2 has-checked:border-ring has-disabled:cursor-default has-disabled:opacity-60">
              <GalleryThumbnail file={file} />
              <span className="flex min-w-0 items-start gap-2 text-xs wrap-anywhere">
                <CheckboxControl
                  checked={selected.has(file)}
                  disabled={!selected.has(file) && selected.size >= remaining}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(file);
                    else next.delete(file);
                    setSelected(next);
                  }}
                />
                {file.name}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button
          type="button"
          disabled={!selected.size || selected.size > remaining}
          onClick={() => onAdd(files.filter((file) => selected.has(file)))}
        >
          {t("addSelectedPhotos", { count: selected.size })}
        </Button>
      </div>
    </section>
  );
}

function GalleryThumbnail({ file }: { file: File }) {
  const imageRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const url = URL.createObjectURL(file);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- local gallery object URL
    <img
      ref={imageRef}
      alt=""
      loading="lazy"
      className="h-16 w-full rounded bg-raised object-contain"
    />
  );
}
