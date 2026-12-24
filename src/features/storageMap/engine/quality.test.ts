import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQuality } from "./quality";

describe("quality", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A graphics card that needs `cost` milliseconds at full size. */
  function play(cost: (level: number) => number) {
    const sharpen = vi.fn();
    const quality = createQuality({ busy: () => false, sharpen });
    let now = 0;
    return {
      sharpen,
      quality,
      move(frames: number) {
        for (let i = 0; i < frames; i++) {
          const spent = cost(quality.level);
          now += spent;
          quality.frame(true, spent, now);
        }
      },
      wait(ms: number) {
        now += ms;
        vi.advanceTimersByTime(ms);
      },
    };
  }

  it("stays sharp on quick graphics", () => {
    const { quality, move } = play(() => 8);
    move(100);
    expect(quality.level).toBe(1);
  });
  it("gets coarser while it moves and sharp when it rests", () => {
    const { quality, move, wait, sharpen } = play((level) => 50 * level ** 2);
    move(60);
    expect(quality.level).toBeLessThan(0.8);
    wait(200);
    expect(quality.level).toBe(1);
    expect(sharpen).toHaveBeenCalledOnce();
  });
  it("goes back when coarser does not help", () => {
    const { quality, move } = play(() => 45);
    move(40);
    expect(quality.level).toBe(1);
  });
  it("recovers after a slow start", () => {
    let slow = true;
    const { quality, move } = play((level) => (slow ? 50 * level ** 2 : 7));
    move(30);
    expect(quality.level).toBeLessThan(1);
    slow = false;
    // One step at a time, and never two within a few seconds.
    move(6_000);
    expect(quality.level).toBe(1);
  });
});
