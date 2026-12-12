import { Notice } from "@/components/ui/Notice";
import { useFGText } from "./shared";

/** Why the packing screen cannot replace the whole batch. */
export function BatchBlockedNotice({
  reason,
}: {
  reason?: string | undefined;
}) {
  const { t } = useFGText();
  if (reason === "BATCH_SHIPPED")
    return (
      <Notice
        tone="warning"
        title={t("copy.some-units-of-this-batch-have-shipped-out")}
        body={t(
          "copy.repack-the-remaining-units-instead-of-replacing-the-whole-batch",
        )}
      />
    );
  return (
    <Notice
      tone="warning"
      title={t(
        "copy.this-batch-cannot-be-repacked-while-its-units-are-reserved-moving-or-sto",
      )}
      body={
        reason
          ? t(
              "copy.finish-the-move-or-release-reservations-first-stored-units-require-a-phy",
            )
          : ""
      }
    />
  );
}
