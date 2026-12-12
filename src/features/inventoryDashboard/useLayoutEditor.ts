"use client";

import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import {
  dashboardLayoutProblem,
  sameDashboardLayout,
} from "../../../convex/model/dashboard/layout";
import { commandRefs } from "./dashboardApi";
import {
  effectiveLayout,
  registryLayout,
  toStored,
  warehouseDefaultLayout,
  type Layout,
  type SavedLayouts,
} from "./layout";
import { useCommand } from "./useCommand";

/** Whose arrangement the editor changes. */
export type LayoutTarget = "own" | "default";

interface Draft {
  readonly target: LayoutTarget;
  readonly tabs: Layout;
  /** The saved version this draft started from. */
  readonly base: number;
  /** After Reset: saves "not set", so yours follows the default and the default the registry. */
  readonly followDefault: boolean;
}

export type SaveProblem =
  | { readonly kind: "stale"; readonly currentVersion: number }
  | { readonly kind: "invalid" }
  | { readonly kind: "denied" }
  | { readonly kind: "failed" };

/**
 * Customize mode: a workflow step (`?customize=1`), so Back leaves it and a
 * dirty draft asks first. Edits stay local until Save; a save that finds a
 * newer version offers to load it or save over it.
 */
export function useLayoutEditor({
  warehouseId,
  scope,
  saved,
  hasPlacements,
}: {
  readonly warehouseId: string;
  readonly scope: string;
  readonly saved: SavedLayouts;
  readonly hasPlacements: boolean;
}) {
  const [target, setTarget] = useState<LayoutTarget>("own");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const saveOwn = useCommand(commandRefs.saveLayout);
  const saveDefault = useCommand(commandRefs.saveDefaultLayout);
  const pending = saveOwn.pending || saveDefault.pending;
  const step = useWorkflowStep(
    "customize",
    `inventory-dashboard-customize:${scope}`,
    true,
    undefined,
    { blocked: pending },
  );

  const own = target === "own";
  const source = own
    ? effectiveLayout(saved, hasPlacements)
    : warehouseDefaultLayout(saved, hasPlacements);
  const savedTabs = own ? saved.own.tabs : saved.warehouseDefault.tabs;
  const version = own ? saved.own.version : saved.warehouseDefault.version;
  const fallback = own
    ? warehouseDefaultLayout(saved, hasPlacements).tabs
    : registryLayout(hasPlacements);
  const active = draft?.target === target ? draft : null;
  const tabs = active?.tabs ?? source.tabs;
  const dirty =
    active !== null &&
    (active.followDefault
      ? savedTabs !== null
      : !sameDashboardLayout(toStored(active.tabs), toStored(source.tabs)));

  // Leaving the step by any route (Back, a link) drops what it held.
  if (!step.active && (draft !== null || !own || problem !== null)) {
    setDraft(null);
    setTarget("own");
    setProblem(null);
  }

  const change = (edit: (tabs: Layout) => Layout) => {
    setProblem(null);
    setDraft((current) => {
      const start =
        current?.target === target
          ? current
          : { target, tabs: source.tabs, base: version, followDefault: false };
      return { ...start, tabs: edit(start.tabs), followDefault: false };
    });
  };

  async function save(base = active?.base): Promise<boolean> {
    if (!dirty || active === null || base === undefined) return true;
    const stored = active.followDefault ? null : toStored(active.tabs);
    if (stored !== null && dashboardLayoutProblem(stored) !== null) {
      setProblem({ kind: "invalid" });
      return false;
    }
    const input = { warehouseId, expectedVersion: base, tabs: stored };
    const result =
      active.target === "own"
        ? await saveOwn.run(input)
        : await saveDefault.run(input);
    if (result.status === "saved") {
      setDraft(null);
      setProblem(null);
      return true;
    }
    if (base !== active.base) setDraft({ ...active, base });
    setProblem(
      result.status !== "refused"
        ? { kind: result.status }
        : result.code === "VERSION_STALE" && "currentVersion" in result.value
          ? {
              kind: "stale",
              currentVersion: Number(result.value.currentVersion),
            }
          : { kind: "invalid" },
    );
    return false;
  }

  const guard = useNavigationDraft({
    dirty,
    pending,
    discard: () => {
      setDraft(null);
      setProblem(null);
    },
    save: () => save(),
  });

  /** Save, then leave customize mode. */
  async function done(base?: number) {
    if (!dirty) step.back();
    else if (await save(base)) guard.settle(() => step.back());
  }

  return {
    active: step.active,
    enter: () => {
      if (!step.active) step.enter();
    },
    /** Back out: a dirty draft asks first. */
    cancel: () => step.back(),
    done: () => done(),
    target,
    /** Offered only while nothing is unsaved. */
    setTarget: (next: LayoutTarget) => {
      if (dirty) return;
      setDraft(null);
      setProblem(null);
      setTarget(next);
    },
    tabs,
    /** Yours follows the warehouse default, or the default the registry. */
    followsDefault: active ? active.followDefault : savedTabs === null,
    dirty,
    pending,
    problem,
    change,
    /** Back to the warehouse default (yours) or the registry default (the default). */
    reset: () => {
      setProblem(null);
      setDraft({
        target,
        tabs: fallback,
        base: active?.base ?? version,
        followDefault: true,
      });
    },
    /** Drop the draft and show what is saved now. */
    loadSaved: () => {
      setDraft(null);
      setProblem(null);
    },
    /** Keep the draft and save it over the newer version. */
    saveOver: (currentVersion: number) => done(currentVersion),
  };
}
