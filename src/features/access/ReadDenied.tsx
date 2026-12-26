import { useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readDenialReason } from "@/lib/authorization/refusalMessage";

/** A read the member may not make, with its reason and request ID. */
export function ReadDenied({
  outcome,
}: {
  readonly outcome: {
    readonly requestId: string;
    readonly denial: Parameters<typeof readDenialReason>[0];
  };
}) {
  const t = useTranslations("Access.common");
  const formatRefusal = useRefusalFormatter();
  return (
    <Notice
      tone="danger"
      role="alert"
      title={t("deniedTitle")}
      body={formatRefusal({
        reason: readDenialReason(outcome.denial),
        requestId: outcome.requestId,
      })}
      testId="access-screen-denied"
    />
  );
}
