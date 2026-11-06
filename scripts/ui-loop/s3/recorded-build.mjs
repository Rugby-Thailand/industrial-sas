// Bind evidence to the actual recorded build, independently of later source edits.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
// Playwright's request cookie filtering accepts HTTP Secure cookies on
// localhost, but not 127.0.0.1. Keep the browser and request client on one base.
export function stage3AppBase(override = process.env.UI_LOOP_BASE_URL) {
  const base = override ?? "http://localhost:3173";
  if (!/^http:\/\/(127\.0\.0\.1|localhost):3173$/.test(base))
    throw Error("Stage 3 app must use loopback port 3173");
  return base;
}
export function recordedBuild(loop) {
  const dir = resolve(`output/ui-loop/s3/loop-${loop}`);
  const build = JSON.parse(readFileSync(`${dir}/build-source.json`, "utf8"));
  let sourceRoot = process.cwd();
  const distDir = resolve(build.distDir ?? ".next-loop");
  let boundary;
  if (String(loop) === "0") {
    boundary = JSON.parse(readFileSync(`${dir}/frozen-boundary.json`, "utf8"));
    sourceRoot = boundary.bundle;
    if (
      sha256(readFileSync(resolve(sourceRoot, "identity.json"))) !==
      boundary.bundleIdentitySha256
    )
      throw Error("Baseline identity changed");
  }
  function verify() {
    if (
      readFileSync(resolve(distDir, "BUILD_ID"), "utf8").trim() !==
      build.buildId
    )
      throw Error("Recorded build ID differs");
    for (const [path, digest] of Object.entries(build.files))
      if (sha256(readFileSync(resolve(sourceRoot, path))) !== digest)
        throw Error(`Recorded production source differs: ${path}`);
    if (boundary) {
      for (const [path, digest] of Object.entries(boundary.buildFiles)) {
        if (
          sha256(readFileSync(resolve(distDir, path))) !== digest ||
          sha256(readFileSync(resolve(boundary.preservedBuild, path))) !==
            digest
        )
          throw Error(`Preserved baseline build differs: ${path}`);
      }
    }
  }
  async function verifyServed(base = stage3AppBase()) {
    if (!/^http:\/\/(127\.0\.0\.1|localhost):3173$/.test(base))
      throw Error("Stage 3 app must use loopback port 3173");
    const asset = `static/${build.buildId}/_buildManifest.js`;
    const response = await fetch(`${base}/_next/${asset}`, {
      signal: AbortSignal.timeout(5_000),
      redirect: "error",
    });
    if (
      !response.ok ||
      sha256(Buffer.from(await response.arrayBuffer())) !==
        sha256(readFileSync(resolve(distDir, asset)))
    )
      throw Error("Port 3173 is not serving this recorded production build");
    // A static asset does not exercise Next's localized proxy/rewrite path.
    // This GET carries no ticket/cookie and does not execute browser auth code.
    const signIn = await fetch(`${base}/en/sign-in`, {
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (
      signIn.status !== 200 ||
      !signIn.headers.get("content-type")?.includes("text/html")
    )
      throw Error(
        "Localized /en/sign-in must return HTTP 200 before authentication",
      );
    await signIn.arrayBuffer();
  }
  verify();
  return {
    build,
    sourceRoot,
    distDir,
    verify,
    verifyServed,
    fingerprint: sha256(JSON.stringify(build)),
    sourceCommit: boundary?.sourceCommit,
  };
}
