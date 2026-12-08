import type {
  PlaywrightTestConfig,
  ReporterDescription,
} from "@playwright/test";

/**
 * Shared Playwright policy (T4/T10/T13).
 *
 * - Required runs start with zero retries. `PLAYWRIGHT_DIAGNOSTIC_RETRIES`
 *   enables retries for diagnosis only, and `failOnFlakyTests` then turns a
 *   pass-on-retry into a failure so a flake can never read as green.
 * - Credential-free suites keep failure-only traces/screenshots of synthetic
 *   fixtures.
 */
export function runPolicy(options: {
  readonly sensitive?: false;
  readonly outputName: string;
}): Pick<
  PlaywrightTestConfig,
  | "retries"
  | "failOnFlakyTests"
  | "forbidOnly"
  | "reporter"
  | "outputDir"
  | "preserveOutput"
> & { readonly use: NonNullable<PlaywrightTestConfig["use"]> } {
  const ci = Boolean(process.env.CI);
  const diagnosticRetries = Number(
    process.env.PLAYWRIGHT_DIAGNOSTIC_RETRIES ?? 0,
  );
  const retries =
    Number.isSafeInteger(diagnosticRetries) && diagnosticRetries > 0
      ? Math.min(diagnosticRetries, 2)
      : 0;

  const reporter: ReporterDescription[] = [
    [ci ? "github" : "list"],
    ["junit", { outputFile: `test-results/${options.outputName}-junit.xml` }],
  ];
  if (process.env.PLAYWRIGHT_JSON_OUTPUT_FILE) {
    reporter.push([
      "json",
      { outputFile: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE },
    ]);
  }
  reporter.push([
    "html",
    {
      open: "never",
      outputFolder: `playwright-report/${options.outputName}`,
    },
  ]);

  return {
    forbidOnly: ci,
    retries,
    failOnFlakyTests: retries > 0,
    reporter,
    outputDir: `test-results/${options.outputName}`,
    preserveOutput: "failures-only",
    use: {
      trace: "retain-on-failure",
      screenshot: "only-on-failure",
      video: "off",
    },
  };
}
