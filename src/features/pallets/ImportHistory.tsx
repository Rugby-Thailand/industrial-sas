"use client";

import { Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Disclosure } from "@/components/ui/Disclosure";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { valueOf } from "@/features/storageKit";
import { useMutation, useQuery } from "@/lib/convex/react";
import { jobImportRefs } from "@/lib/convex/stockApi";
import { useImportCall, useProblemText, type ForYou } from "./useJobImport";

const WHEN = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
} as const;
/** Numbers of the jobs that stay that are named. */
const NAMED = 20;

/** The rows somebody has to look at, each with its reason. */
export function ForYouList({ rows }: { readonly rows: readonly ForYou[] }) {
  const t = useTranslations("PalletsOffice.import");
  const problemText = useProblemText();
  return (
    <RowList flush>
      {rows.map(({ ref, number, code, values }) => (
        <ListRow
          key={`${ref} ${code}`}
          title={number || t("row", { row: ref })}
          facts={number ? t("row", { row: ref }) : undefined}
        >
          <span className="block text-xs wrap-anywhere text-warning">
            {problemText(code, values)}
          </span>
        </ListRow>
      ))}
    </RowList>
  );
}

/** The last imports, each with what it left open and a way to take it back. */
export function ImportHistory({
  warehouseId,
}: {
  readonly warehouseId: string;
}) {
  const t = useTranslations("PalletsOffice.import");
  const format = useFormatter();
  const imports = valueOf(useQuery(jobImportRefs.recent, { warehouseId }));
  const [asked, setAsked] = useState<string>();
  if (!imports?.length) return null;
  return (
    <section aria-label={t("history")} className="space-y-1">
      <h2 className="text-sm font-semibold">{t("history")}</h2>
      <RowList flush>
        {imports.map((one) => (
          <ListRow
            key={one.id}
            title={[one.by.name, format.dateTime(one.at, WHEN)].join(" · ")}
            facts={t("sums", {
              added: one.added,
              changed: one.changed,
              same: one.same,
            })}
            status={
              one.takenBackAt !== null && !one.unfinished ? (
                <span className="text-xs text-muted">
                  {[
                    t("takenBack"),
                    ...(one.kept ? [t("stayed", { count: one.kept })] : []),
                  ].join(" · ")}
                </span>
              ) : undefined
            }
            actions={
              // Nothing to take back from a file that said nothing new.
              one.unfinished ||
              (one.takenBackAt === null && one.added + one.changed > 0) ? (
                <IconButton
                  label={t(one.unfinished ? "takeBackRest" : "takeBack")}
                  onClick={() => setAsked(one.id)}
                >
                  <Undo2 aria-hidden="true" />
                </IconButton>
              ) : undefined
            }
            footer={
              one.skippedCount && one.takenBackAt === null ? (
                <Disclosure
                  plain
                  label={t("forYou", { count: one.skippedCount })}
                >
                  <ForYouList rows={one.skipped} />
                </Disclosure>
              ) : undefined
            }
          />
        ))}
      </RowList>
      {asked ? (
        <TakeBack
          key={asked}
          warehouseId={warehouseId}
          importId={asked}
          onClose={() => setAsked(undefined)}
        />
      ) : null}
    </section>
  );
}

/** Says what goes and what stays, then takes it back part by part. */
function TakeBack({
  warehouseId,
  importId,
  onClose,
}: {
  readonly warehouseId: string;
  readonly importId: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations("PalletsOffice.import");
  const plan = valueOf(
    useQuery(jobImportRefs.takeBackPlan, { warehouseId, importId } as never),
  );
  const mutate = useMutation(jobImportRefs.takeBack);
  const call = useImportCall();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  // What was asked about stays on screen while the parts change the answer.
  const [shown, setShown] = useState<typeof plan>();
  if (!busy && plan !== undefined && plan !== shown) setShown(plan);
  const stay = shown?.stay.length ?? 0;
  const some = shown ? shown.removes + shown.restores > 0 : false;

  async function run() {
    setBusy(true);
    setFailure(undefined);
    for (;;) {
      const answer = await call<{ readonly left: number }>(() =>
        mutate({
          requestId: crypto.randomUUID(),
          warehouseId,
          importId,
          ...(stay ? { others: true } : {}),
        } as never),
      );
      if ("failure" in answer) {
        setFailure(answer.failure);
        setBusy(false);
        return;
      }
      if (!answer.done.left) break;
    }
    onClose();
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("backTitle")}
      cancelLabel={t("no")}
      confirmLabel={t(stay ? "confirmOthers" : "confirmBack")}
      pendingLabel={t("confirmBack")}
      pending={busy}
      confirmDisabled={!shown}
      tone="destructive"
      error={failure}
      onConfirm={() => void run()}
    >
      {shown ? (
        <ul className="space-y-1 text-sm">
          {shown.removes ? (
            <li>{t("removes", { count: shown.removes })}</li>
          ) : null}
          {shown.restores ? (
            <li>{t("restores", { count: shown.restores })}</li>
          ) : null}
          {stay ? (
            <li className="wrap-anywhere text-warning">
              {t("stay", { count: stay })}
              {": "}
              {shown.stay.slice(0, NAMED).join(", ")}
              {stay > NAMED ? " …" : ""}
            </li>
          ) : null}
          {!some && !stay ? <li>{t("nothingBack")}</li> : null}
        </ul>
      ) : null}
    </ConfirmDialog>
  );
}
