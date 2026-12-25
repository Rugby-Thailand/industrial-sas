import { describe, expect, it, vi } from "vitest";
import { createMapLayers } from "./mapLayers";

describe("layers on the map", () => {
  it("lets the newest page win, part by part", () => {
    const layers = createMapLayers();
    const heard = vi.fn();
    layers.subscribe(heard);
    layers.set("task", {
      arrows: [{ from: "A1", to: "B1", kind: "planning" }],
      legend: "Lit spots have room.",
    });
    layers.set("question", { legend: "Which one?", arrows: undefined });
    expect(layers.get()).toEqual({
      arrows: [{ from: "A1", to: "B1", kind: "planning" }],
      legend: "Which one?",
    });
    layers.set("question", null);
    expect(layers.get().legend).toBe("Lit spots have room.");
    layers.set("question", null);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
