"use client";

import { Mail, MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { SectionHeader } from "@/components/ui/SectionHeader";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { summaryRefs } from "@/lib/convex/stockApi";
import { INLINE } from "@/features/storageKit";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Toggles } from "../parts/Choices";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { CutOff } from "./CutOff";

type Choice = NonNullable<RefValue<typeof summaryRefs.mine>>;

export function SummaryPage() {
  const t = useTranslations("StockOffice.summary");
  const { warehouseId, building } = useDesk();
  const outcome = useQuery(summaryRefs.mine, {
    warehouseId,
    buildingId: building.id,
  });
  const saved = outcome?.ok ? outcome.value : null;
  if (saved) return <Summary saved={saved} />;
  return (
    <PanelPage title={t("title")} parent={{ at: "settings" }}>
      <DataGate outcome={outcome}>{() => null}</DataGate>
    </PanelPage>
  );
}

function Summary({ saved }: { readonly saved: Choice }) {
  const t = useTranslations("StockOffice.summary");
  const id = useId();
  const { warehouseId, building, back } = useDesk();
  const [edit, setEdit] = useState<Partial<Choice>>({});
  const choice = { ...saved, ...edit };
  const { time, line, email } = choice;
  const dirty =
    time !== saved.time || line !== saved.line || email !== saved.email;
  const task = useStockTask(summaryRefs.subscribe, {
    dirty,
    reset: () => setEdit({}),
  });
  const [tried, setTried] = useState(false);
  const change = (part: Partial<Choice>) => setEdit({ ...edit, ...part });
  const wanted = line || email;
  const save = () => {
    setTried(true);
    if (!dirty) return back();
    if (wanted && time === "") return;
    task.send(
      {
        warehouseId,
        buildingId: building.id,
        // Without a message the time does not matter, and cannot be typed.
        time: time || saved.time,
        line,
        email,
      },
      t(wanted ? "saved" : "off"),
    );
  };
  return (
    <PanelPage
      title={t("title")}
      facts={building.name}
      parent={{ at: "settings" }}
      onSubmit={save}
      foot={<TaskFoot task={task} label={t("save")} />}
    >
      <Notice title={t("notYet")} />
      <Toggles
        label={t("how")}
        options={[
          {
            label: t("line"),
            icon: MessageCircle,
            on: line,
            onChange: (on) => change({ line: on }),
          },
          {
            label: t("email"),
            icon: Mail,
            on: email,
            onChange: (on) => change({ email: on }),
          },
        ]}
      />
      <FormField
        id={id}
        className={INLINE}
        label={t("time")}
        error={
          task.errorOf("time") ??
          (tried && wanted && time === "" ? t("enterTime") : undefined)
        }
      >
        {(control) => (
          <Input
            {...control}
            type="time"
            value={time}
            disabled={!wanted}
            className="min-h-9 py-1"
            onChange={(event) => change({ time: event.target.value })}
          />
        )}
      </FormField>
      <Preview />
      <TaskFailure task={task} />
    </PanelPage>
  );
}

/** What it would say if it was sent now. */
function Preview() {
  const t = useTranslations("StockOffice.summary");
  const lines = useTranslations("StockCounts.summary");
  const id = useId();
  const words = useWords();
  const { warehouseId, building } = useDesk();
  const outcome = useQuery(summaryRefs.preview, {
    warehouseId,
    buildingId: building.id,
  });
  return (
    <section aria-labelledby={id} className="space-y-2">
      <SectionHeader id={id} level={3} title={t("today")} />
      <DataGate outcome={outcome}>
        {(preview) =>
          preview ? (
            <>
              {preview.more ? <CutOff /> : null}
              {preview.lines.length ? (
                <div className="space-y-2 rounded-lg border border-border bg-raised p-3 text-sm">
                  <p className="font-semibold">
                    {words.line(preview.building, words.day(preview.day))}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-xs leading-4">
                    {preview.lines.map(({ key, values }) => (
                      <li key={key}>{lines(key, { ...values } as never)}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted">{t("nothing")}</p>
              )}
            </>
          ) : null
        }
      </DataGate>
    </section>
  );
}
