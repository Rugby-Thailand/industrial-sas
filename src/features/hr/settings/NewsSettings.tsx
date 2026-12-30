"use client";

import { CheckCheck, Megaphone, UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";

import { Loaded } from "./Loaded";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";
import { useVersionedDraft } from "./useVersionedDraft";

type News = Extract<RefValue<typeof hrRefs.newsSwitch>, { readonly ok: true }>;

/** News on or off, who it may go to and whether people confirm reading. */
export function NewsSettings() {
  return (
    <Loaded outcome={useQuery(hrRefs.newsSwitch, {})}>
      {(news: News) => <NewsForm news={news} />}
    </Loaded>
  );
}

function NewsForm({ news }: { readonly news: News }) {
  const { t: page } = useSettingsWords();
  const t = useTranslations("Hr.leaveSettings.news");
  const save = useMutation(hrRefs.saveNewsSwitch);
  const { version, on, audience, confirm } = news;
  const { draft, dirty, write, change, submit, retry } = useVersionedDraft({
    intent: "news-switch",
    saved: { on, audience, confirm },
    version,
    stale: "POLICY_STALE",
  });
  const icon = "size-5 shrink-0 text-muted";
  return (
    <form
      noValidate
      className="max-w-3xl space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit((requestId, expectedVersion) =>
          save({ requestId, expectedVersion, ...draft }),
        );
      }}
    >
      <RowList flush>
        <ListRow
          leading={<Megaphone aria-hidden="true" className={icon} />}
          title={t("title")}
          actions={
            <AnimatedToggle
              checked={draft.on}
              disabled={write.locked}
              label={t("title")}
              onChange={(next) => change({ ...draft, on: next })}
            />
          }
        />
        {draft.on ? (
          <>
            <ListRow
              leading={<UsersRound aria-hidden="true" className={icon} />}
              title={t("audience")}
              facts={t(`audienceFacts.${draft.audience}`)}
              footer={
                <Segmented
                  label={t("audience")}
                  value={draft.audience}
                  disabled={write.locked}
                  options={(["ORGANIZATION", "SITE"] as const).map((value) => ({
                    value,
                    label: t(value),
                  }))}
                  onValueChange={(next) => change({ ...draft, audience: next })}
                />
              }
            />
            <ListRow
              leading={<CheckCheck aria-hidden="true" className={icon} />}
              title={t("confirm")}
              actions={
                <AnimatedToggle
                  checked={draft.confirm}
                  disabled={write.locked}
                  label={t("confirm")}
                  onChange={(next) => change({ ...draft, confirm: next })}
                />
              }
            />
          </>
        ) : null}
      </RowList>
      <SaveBar
        state={write.state}
        onRetry={retry}
        problem={dirty ? undefined : page("unchanged")}
        locked={write.locked}
      />
    </form>
  );
}
