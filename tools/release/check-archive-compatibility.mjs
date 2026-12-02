import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const vercel = createRequire(require.resolve("vercel/package.json"));
const builder = createRequire(vercel.resolve("@vercel/node"));
const tracer = createRequire(builder.resolve("@vercel/nft"));
const native = createRequire(
  tracer.resolve("@mapbox/node-pre-gyp/package.json"),
);
const runtime = createRequire(vercel.resolve("@vercel/fun/package.json"));
const container = createRequire(vercel.resolve("@vercel/container"));
const tar = container("tar");
const previousDirectory = process.cwd();
const directory = await mkdtemp(join(tmpdir(), "release-archives-"));
try {
  process.chdir(directory);
  await mkdir("bin");
  await writeFile("bin/fixture.node", "fixture");
  const fixture = {
    package_json: {
      name: "fixture",
      version: "1.0.0",
      main: "index.js",
      binary: {
        host: "https://fixture.invalid/",
        module_name: "fixture",
        module_path: "bin",
        package_name: "fixture.tgz",
      },
    },
    opts: {},
  };
  // Use the native installer's local archive path on every platform.
  process.env.npm_config_fixture_binary_host_mirror = pathToFileURL(
    join(directory, "build/stage") + "/",
  ).href;
  await promisify(native("./lib/package.js"))(fixture, []);
  await rm("bin/fixture.node");
  await promisify(native("./lib/install.js"))(fixture, []);
  assert.equal(await readFile("bin/fixture.node", "utf8"), "fixture");

  await mkdir("runtime/bin", { recursive: true });
  for (const name of ["node", "python"]) {
    await writeFile("runtime/bin/" + name, name);
  }
  await tar.create({ file: "runtime.tgz", gzip: true }, ["runtime"]);
  const archive = await readFile("runtime.tgz");
  // Only replace the HTTP response; both published installers extract real bytes.
  runtime("node-fetch");
  runtime.cache[runtime.resolve("node-fetch")].exports = async () => ({
    ok: true,
    body: Readable.from([archive]),
  });
  for (const [name, version, install] of [
    ["node", "24.0.0", runtime("./dist/src/install-node.js").installNode],
    ["python", "3.12", runtime("./dist/src/install-python.js").installPython],
  ]) {
    await mkdir(name);
    await install(name, version, "linux", "x64");
    assert.equal(await readFile(join(name, "bin", name), "utf8"), name);
  }

  // The container builder selects and renames entries when extracting a layer.
  await mkdir("container");
  await tar.extract({
    file: "runtime.tgz",
    cwd: "container",
    strict: true,
    filter: (_path, entry) => {
      if (entry.path !== "runtime/bin/node") return false;
      entry.path = "selected";
      return true;
    },
  });
  assert.equal(await readFile("container/selected", "utf8"), "node");
  console.log("Release archive compatibility passed.");
} finally {
  process.chdir(previousDirectory);
  await rm(directory, { recursive: true, force: true });
}
