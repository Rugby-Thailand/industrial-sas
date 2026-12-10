"use client";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useCan } from "@/hooks/useCan";
import { useRouter } from "@/i18n/navigation";
import { storageLayoutRefs } from "@/lib/convex/storageLayoutApi";
import { ROUTES, storageBuildingPath } from "@/lib/navigation";
import { completeTask, returnFromTask } from "@/lib/taskNavigation";
import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import {
  layoutFailure,
  measuredMillimetres,
  layoutRefusal,
  OperationFailure,
  type LayoutRefusal,
} from "./layoutActions";
import { Field, MeasureField } from "./StorageBuildingFields";

export function NewStorageBuildingForm() {
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <NewBuildingContent key={warehouseId} warehouseId={warehouseId} />
      )}
    </QueryGate>
  );
}

function NewBuildingContent({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("StorageLayouts");
  const router = useRouter();
  const permissionsReady = useEffectiveGrants()?.ready === true;
  const canCreate = useCan("buildings", "create");
  const { warehouses } = useWorkspace();
  const warehouse = warehouses?.find((option) => option.id === warehouseId);
  const create = useMutation(storageLayoutRefs.create);
  const operation = useAsyncOperation({
    scope: `new-building:${warehouseId}`,
    describeError: (code) => code || "UNKNOWN",
    navigation: "write",
  });
  const formRef = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const [floorCount, setFloorCount] = useState("1");
  const [refusal, setRefusal] = useState<LayoutRefusal>();
  useNavigationDraft({
    dirty,
    pending: operation.busy,
    discard: () => {
      formRef.current?.reset();
      setFloorCount("1");
      setDirty(false);
    },
  });
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = formRef.current;
    if (!form || operation.busy) return;
    const data = new FormData(form);
    const measure = (name: string) =>
      measuredMillimetres(String(data.get(name) ?? "")) ?? Number.NaN;
    const payload = {
      warehouseId,
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      widthMm: measure("width"),
      depthMm: measure("depth"),
      defaultFloorHeightMm: measure("height"),
      floorCount: Number(data.get("floors")),
    };
    setRefusal(undefined);
    await operation.run(
      async () =>
        create({
          ...payload,
          requestId: operation.request(JSON.stringify(payload)),
        }),
      (outcome) => {
        if (!outcome.ok || !outcome.value.written)
          setRefusal(layoutRefusal(outcome, t("newBuilding")));
        else {
          operation.clearRequests();
          setDirty(false);
          const destination = storageBuildingPath(outcome.value.documentId);
          // The creation entry is consumed: Back from the new building
          // returns to the catalogue the form was opened from.
          operation.complete(() => completeTask(destination, router.replace));
        }
      },
    );
  }
  if (permissionsReady && !canCreate)
    return (
      <div className="max-w-3xl space-y-3">
        <Notice tone="muted" title={t("layoutActions.newBuildingDenied")} />
        <Button
          type="button"
          variant="outline"
          onClick={() => returnFromTask(ROUTES.storageLayouts, router.replace)}
        >
          {t("back")}
        </Button>
      </div>
    );
  const count = Number(floorCount);
  return (
    <form
      ref={formRef}
      onSubmit={submit}
      onInput={() => setDirty(true)}
      className="grid max-w-3xl gap-4 rounded-lg border border-border bg-surface p-4 sm:p-6"
    >
      {warehouse ? (
        <p className="text-sm text-muted">
          {t("layoutActions.newBuildingDestination", {
            warehouse: `${warehouse.code} · ${warehouse.name}`,
          })}
        </p>
      ) : null}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label={t("code")}
          name="code"
          placeholder={t("layoutActions.newBuildingCodePlaceholder")}
          autoComplete="off"
          required
        />
        <Field
          label={t("name")}
          name="name"
          placeholder={t("layoutActions.newBuildingNamePlaceholder")}
          autoComplete="off"
          required
        />
        {(["width", "depth", "height"] as const).map((name) => (
          <MeasureField
            key={name}
            label={t(name)}
            name={name}
            min={0.001}
            placeholder={t("layoutActions.newBuildingMeasurePlaceholder")}
            required
          />
        ))}
        <Field
          label={t("floors")}
          name="floors"
          type="number"
          min="1"
          max="50"
          step="1"
          value={floorCount}
          onChange={(event) => setFloorCount(event.target.value)}
          {...(Number.isSafeInteger(count) && count >= 1
            ? { hint: t("layoutActions.newBuildingFloorsHint", { count }) }
            : {})}
          required
        />
        <div className="sm:col-span-2">
          <OperationFailure
            failure={layoutFailure(refusal, operation)}
            onRetry={() => void submit()}
            retrying={operation.busy}
          />
        </div>
        <div className="flex gap-3 sm:col-span-2">
          <Button disabled={operation.busy}>
            {operation.busy ? t("creating") : t("create")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={operation.busy}
            onClick={() =>
              returnFromTask(ROUTES.storageLayouts, router.replace)
            }
          >
            {t("back")}
          </Button>
        </div>
      </div>
    </form>
  );
}
