import { writeFileSync } from "node:fs";
const results = [];
for (const host of ["localhost", "127.0.0.1"]) {
  for (const path of ["/th/sign-in", "/en/sign-in"]) {
    const started = Date.now();
    try {
      const r = await fetch(`http://${host}:3172${path}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(12000),
      });
      const body = await r.text();
      results.push({
        host,
        path,
        status: r.status,
        location: r.headers.get("location")?.split("?")[0],
        bytes: body.length,
        asset: body.match(/src="([^" ]*\/_next\/static\/[^" ]+)"/)?.[1],
        elapsedMs: Date.now() - started,
      });
    } catch (e) {
      results.push({
        host,
        path,
        error: e.name,
        elapsedMs: Date.now() - started,
      });
    }
  }
}
writeFileSync(
  `output/ui-loop/s2/loop-10/bind-probe-${process.argv[2]}.json`,
  JSON.stringify({ ticketFree: true, authMinted: 0, results }, null, 2) + "\n",
);
console.log(JSON.stringify(results));
