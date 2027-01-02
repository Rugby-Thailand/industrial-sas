"use client";

import {
  ImageOff,
  ImagePlus,
  MessageSquareWarning,
  PackageMinus,
  PackagePlus,
  PackageSearch,
  PackageX,
  RotateCw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { ProblemKind } from "../../../convex/model/customers/problems";
import { optionClasses } from "@/components/ui/optionClasses";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useSignedLinks } from "@/hooks/useSignedLinks";
import { useMutation } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import type { Problem } from "./customerRecords";
import type { NewPhoto } from "./useProblemPhotos";

/** One picture per kind, for whoever reads slowly. */
export const PROBLEM_ICONS: Readonly<Record<ProblemKind, LucideIcon>> = {
  MISSING: PackageMinus,
  TOO_MANY: PackagePlus,
  BAD_QUALITY: PackageX,
  WRONG_PRODUCT: PackageSearch,
  OTHER: MessageSquareWarning,
};

/** Drawn 36 px high on a phone; a tap counts 6 px around it too. */
const TAP_AREA =
  "relative after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] dense:after:hidden";

/** One of a few, each in sight. A second tap takes the choice back. */
export function Choices<Value extends string>({
  label,
  required = false,
  hint,
  value,
  options,
  onChoose,
}: {
  readonly label: string;
  readonly required?: boolean;
  readonly hint?: ReactNode;
  readonly value: Value | null;
  readonly options: readonly {
    readonly value: Value;
    readonly label: string;
    readonly icon?: LucideIcon;
  }[];
  readonly onChoose: (value: Value | null) => void;
}) {
  return (
    <div className="min-w-0">
      <p className="mb-label text-xs leading-[1.125rem] font-medium text-text">
        {label}
        {required ? <Required /> : null}
      </p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2.5">
        {options.map((option) => {
          const pressed = option.value === value;
          const Icon = option.icon;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={pressed}
              onClick={() => onChoose(pressed ? null : option.value)}
              className={cn(
                "inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1 text-left text-sm focus-ring transition-colors disabled:cursor-not-allowed dense:min-h-control",
                TAP_AREA,
                optionClasses(pressed),
              )}
            >
              {Icon ? (
                <Icon aria-hidden="true" className="size-4 shrink-0" />
              ) : null}
              {option.label}
            </button>
          );
        })}
      </div>
      {hint ? <div className="mt-field text-xs">{hint}</div> : null}
    </div>
  );
}

export const Required = () => (
  <span className="text-danger" aria-hidden="true">
    {" "}
    *
  </span>
);

const Careful = ({ children }: { readonly children: string }) => (
  <span className="mr-2 inline-flex items-center gap-1 font-medium text-warning">
    <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
    {children}
  </span>
);

/** Under what AI read but could not be sure of, until somebody touches it. */
export const PleaseCheck = () => (
  <Careful>{useTranslations("CustomerProblems.form")("check")}</Careful>
);

/** Under words that were longer than what is kept of them. */
export const OnlyTheStart = () => (
  <Careful>{useTranslations("CustomerProblems.form")("onlyTheStart")}</Careful>
);

const TILE =
  "relative grid size-18 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-raised text-muted";

function Picture({
  url,
  alt,
  onBroken,
}: {
  readonly url: string | undefined;
  readonly alt: string;
  readonly onBroken?: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  if (!url) return <Skeleton className="size-full" />;
  if (failed === url)
    return <ImageOff role="img" aria-label={alt} className="size-6" />;
  return (
    // oxlint-disable-next-line nextjs/no-img-element -- a private file, or one that is only here
    <img
      src={url}
      alt={alt}
      decoding="async"
      className="size-full object-cover"
      onError={() => {
        setFailed(url);
        onBroken?.();
      }}
    />
  );
}

/** The photos of one problem: those of the chat, then the added ones. */
export function PhotoList({ children }: { readonly children: ReactNode }) {
  const t = useTranslations("CustomerProblems.photos");
  return (
    <ul aria-label={t("title")} className="flex flex-wrap gap-2.5">
      {children}
    </ul>
  );
}

/** A photo that is saved, opened in full by a tap. */
function PhotoTile({
  url,
  name,
  onBroken,
  onRemove,
}: {
  readonly url: string | undefined;
  readonly name: string;
  readonly onBroken: () => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const t = useTranslations("CustomerProblems.photos");
  const picture = <Picture url={url} alt={name} onBroken={onBroken} />;
  return (
    <li className="relative">
      {url && !onRemove ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className={cn(TILE, "focus-ring")}
        >
          {picture}
        </a>
      ) : (
        <span className={TILE}>{picture}</span>
      )}
      {onRemove ? (
        <RemoveTile label={t("remove", { photo: name })} onClick={onRemove} />
      ) : null}
    </li>
  );
}

/** The photos somebody added to a saved problem. */
export function SavedPhotos({
  files,
  before = 0,
  onRemove,
}: {
  readonly files: readonly Id<"customerDocuments">[];
  /** How many stand before them. */
  readonly before?: number;
  /** For the form; absent where they are only shown. */
  readonly onRemove?: (file: Id<"customerDocuments">) => void;
}) {
  const t = useTranslations("CustomerProblems.photos");
  const sign = useMutation(api.customers.problems.signPhotos);
  const { links, invalidate } = useSignedLinks(files, (ids) =>
    sign({ fileIds: ids as Id<"customerDocuments">[] }),
  );
  return files.map((file, index) => (
    <PhotoTile
      key={file}
      url={links.get(file)}
      name={t("photo", { number: before + index + 1 })}
      onBroken={() => invalidate(file)}
      onRemove={onRemove && (() => onRemove(file))}
    />
  ));
}

export type ChatPhoto = Problem["chatPhotos"][number];
export type SignPhotos = Parameters<typeof useSignedLinks>[1];

/** Photos that stay in the customer's chat, and what became of them there. */
export function ChatPhotos({
  photos,
  sign,
  onRemove,
}: {
  readonly photos: readonly ChatPhoto[];
  /** Their addresses, by the ID of the message. */
  readonly sign: SignPhotos;
  /** For a new problem: one that is saved keeps them. */
  readonly onRemove?: (messageId: ChatPhoto["messageId"]) => void;
}) {
  const t = useTranslations("CustomerProblems.photos");
  const { links, invalidate } = useSignedLinks(
    photos.flatMap(({ messageId, state }) =>
      state === "READY" ? [messageId] : [],
    ),
    sign,
  );
  return photos.map(({ messageId, state }, index) => {
    const name = t("photo", { number: index + 1 });
    return state === "READY" || state === "LOADING" ? (
      <PhotoTile
        key={messageId}
        url={links.get(messageId)}
        name={name}
        onBroken={() => invalidate(messageId)}
        onRemove={onRemove && (() => onRemove(messageId))}
      />
    ) : (
      <li key={messageId}>
        <span
          className={cn(
            TILE,
            "content-center gap-1 px-1 text-center text-[0.6875rem] leading-3",
          )}
        >
          <ImageOff aria-hidden="true" className="size-4" />
          <span className="sr-only">{name}</span>
          {t(`inChat.${state}`)}
        </span>
      </li>
    );
  });
}

/** The same for a saved problem: signed for whoever may read it. */
export function SavedChatPhotos({
  problem: { problemId, chatPhotos },
}: {
  readonly problem: Pick<Problem, "problemId" | "chatPhotos">;
}) {
  const sign = useMutation(api.customers.problems.signChatPhotos);
  return (
    <ChatPhotos
      photos={chatPhotos}
      sign={async () => {
        const signed = await sign({ problemId });
        return signed.ok
          ? {
              ok: true,
              value: signed.value.map(({ messageId, url }) => ({
                documentId: messageId,
                url,
              })),
            }
          : { ok: false };
      }}
    />
  );
}

/** A photo that was just added, on its way to the server. */
export function NewPhotoTile({
  photo,
  name,
  onRemove,
  onAgain,
}: {
  readonly photo: NewPhoto;
  readonly name: string;
  readonly onRemove: () => void;
  readonly onAgain: () => void;
}) {
  const t = useTranslations("CustomerProblems.photos");
  return (
    <li className="relative">
      <span className={cn(TILE, photo.state === "FAILED" && "border-danger")}>
        <Picture url={photo.url} alt={name} />
        {photo.state === "SENDING" ? (
          <span className="absolute inset-0 grid place-items-center bg-surface/60 text-link">
            <Spinner aria-label={t("sending", { photo: name })} />
          </span>
        ) : photo.state === "FAILED" ? (
          <button
            type="button"
            onClick={onAgain}
            className="absolute inset-0 grid cursor-pointer place-items-center content-center gap-0.5 bg-surface/85 text-[0.6875rem] leading-3 font-medium text-danger focus-ring"
          >
            <RotateCw aria-hidden="true" className="size-4" />
            {t("again")}
            <span className="sr-only">{name}</span>
          </button>
        ) : null}
      </span>
      <RemoveTile label={t("remove", { photo: name })} onClick={onRemove} />
    </li>
  );
}

function RemoveTile({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="absolute -top-1.5 -right-1.5 grid size-6 cursor-pointer place-items-center rounded-full border border-border bg-surface text-text focus-ring after:absolute after:-inset-2 after:content-['']"
    >
      <X aria-hidden="true" className="size-3.5" />
    </button>
  );
}

/** Opens the camera or the photos of a phone, or the files of a computer. */
export function AddPhoto({
  first,
  onAdd,
}: {
  /** No photo yet: it says what it is for. */
  readonly first: boolean;
  readonly onAdd: (files: readonly File[]) => void;
}) {
  const t = useTranslations("CustomerProblems.photos");
  const input = useRef<HTMLInputElement>(null);
  return (
    <li className={cn(first && "w-full")}>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className={cn(
          "grid cursor-pointer place-items-center content-center gap-1 rounded-md border border-dashed border-border-strong/60 bg-surface text-center text-sm font-medium text-link focus-ring hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60",
          first ? "min-h-18 w-full px-3 py-2" : "size-18",
        )}
      >
        <ImagePlus aria-hidden="true" className="size-5" />
        <span className={cn(!first && "sr-only")}>{t("add")}</span>
        {first ? (
          <span className="hidden text-xs font-normal text-muted dense:block">
            {t("paste")}
          </span>
        ) : null}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t("add")}
        onChange={(event) => {
          onAdd([...(event.target.files ?? [])]);
          // The same photo can be chosen again after it was taken out.
          event.target.value = "";
        }}
      />
    </li>
  );
}
