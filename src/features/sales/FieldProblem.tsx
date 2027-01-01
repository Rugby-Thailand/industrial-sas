"use client";

import { useTranslations } from "next-intl";

import type { Desk } from "./useQuotationDesk";

/** Why the number being typed cannot be. */
export function FieldProblem({
  desk,
  idBase,
}: {
  readonly desk: Desk;
  readonly idBase: string;
}) {
  const t = useTranslations("Sales.problems");
  const { problem } = desk.typing;
  return problem?.id.startsWith(idBase) ? (
    <p role="alert" className="text-xs text-danger">
      {t(problem.code, { most: problem.most })}
    </p>
  ) : null;
}
