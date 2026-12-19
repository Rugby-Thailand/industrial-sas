import { describe, expect, it } from "vitest";

import {
  SCENARIOS,
  classifyRequest,
  hostSlug,
  markdownTable,
  parseOptions,
  percentile,
  selectVisibleControl,
  summarize,
} from "./lib.mjs";

const LOCAL = "http://localhost:3100";

describe("parseOptions", () => {
  it("defaults to every scenario, ten runs and the full Android profile", () => {
    expect(parseOptions([], LOCAL)).toEqual({
      baseUrl: LOCAL,
      runs: 10,
      scenarios: SCENARIOS,
      login: false,
      cpu: true,
      network: true,
      mobile: true,
    });
  });

  it("reads each flag and keeps only the origin of the base URL", () => {
    expect(
      parseOptions(
        [
          "--base-url",
          "https://app.example.com/th/dashboard",
          "--runs",
          "3",
          "--scenarios",
          "home,back",
          "--no-cpu-throttle",
          "--no-network-throttle",
          "--desktop",
          "--login",
        ],
        LOCAL,
      ),
    ).toEqual({
      baseUrl: "https://app.example.com",
      runs: 3,
      scenarios: ["home", "back"],
      login: true,
      cpu: false,
      network: false,
      mobile: false,
    });
  });

  it.each([
    [["--runs", "0"], "--runs must be a positive integer"],
    [["--runs"], "--runs needs a value"],
    [["--scenarios", "home,nope"], "Unknown scenario nope"],
    [["--base-url", "ftp://example.com"], "--base-url must be an http(s) URL"],
    [["--fast"], "Unknown option --fast"],
  ])("rejects %j", (argv, message) => {
    expect(() => parseOptions(argv, LOCAL)).toThrow(message);
  });
});

it("makes a filename-safe host", () => {
  expect(hostSlug("http://localhost:18000")).toBe("localhost_18000");
  expect(hostSlug("https://app.thaipropertyai.com")).toBe(
    "app.thaipropertyai.com",
  );
});

describe("percentile", () => {
  it("uses the nearest rank and ignores missing values", () => {
    const values = [50, 10, undefined, 40, 30, 20];
    expect(percentile(values, 0.5)).toBe(30);
    expect(percentile(values, 0.95)).toBe(50);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([undefined], 0.5)).toBeUndefined();
  });
});

describe("classifyRequest", () => {
  it("separates documents, prefetches and RSC requests", () => {
    expect(classifyRequest("document", {})).toBe("documents");
    expect(
      classifyRequest("fetch", { rsc: "1", "next-router-prefetch": "1" }),
    ).toBe("prefetch");
    expect(classifyRequest("fetch", { rsc: "1" })).toBe("rsc");
    expect(classifyRequest("script", {})).toBeUndefined();
  });
});

describe("selectVisibleControl", () => {
  it("skips hidden and disabled matches", () => {
    expect(
      selectVisibleControl([
        { visible: false, disabled: false },
        { visible: true, disabled: true },
        { visible: true, disabled: false },
      ]),
    ).toBe(2);
  });

  it("reports a missing control when only hidden links match", () => {
    expect(
      selectVisibleControl([
        { visible: false, disabled: false },
        { visible: false, disabled: false },
      ]),
    ).toBe("error/missing-control");
    expect(selectVisibleControl([])).toBe("error/missing-control");
  });
});

describe("summarize and markdownTable", () => {
  const results = [
    { scenario: "home", readyMs: 900, ttfbMs: 100, documents: 1, rsc: 0 },
    { scenario: "home", readyMs: 1100, ttfbMs: 140, documents: 1, rsc: 2 },
    { scenario: "home", error: "timeout" },
    { scenario: "back", readyMs: 80, documents: 0, rsc: 1 },
  ];

  it("excludes failed runs from the percentiles and lists their errors", () => {
    const [home, back] = summarize(results);
    expect(home).toMatchObject({
      scenario: "home",
      runs: 3,
      failed: 1,
      errors: ["timeout"],
      readyMs: { p50: 900, p95: 1100 },
      ttfbMs: { p50: 100, p95: 140 },
      wsFramesSent: { p50: undefined, p95: undefined },
    });
    expect(back.ttfbMs).toEqual({ p50: undefined, p95: undefined });
  });

  it("renders one row per scenario and the errors below", () => {
    expect(markdownTable(summarize(results)).split("\n")).toEqual([
      "| Scenario | OK/runs | Ready p50 / p95 | TTFB p50 / p95 | Docs | RSC | Prefetch | WS frames sent |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      "| home | 2/3 | 900 ms / 1100 ms | 100 ms / 140 ms | 1 / 1 | 0 / 2 | – | – |",
      "| back | 1/1 | 80 ms / 80 ms | – | 0 / 0 | 1 / 1 | – | – |",
      "",
      "Errors:",
      "- home: timeout",
    ]);
  });
});
