# Prospective native adapter draft

Prepared under independent-review receipt SHA `34c6197ba101353432574faacc354221ab9a9792eac4ef4848acaa8d06e34774`. This is one final wiring draft, not adoption or a model release. The accepted offline candidates, current frozen runners and checkpoint commits remain unchanged.

The adapter consumes the byte-exact effective-input files produced by the verified builder. It checks the full payload length/hash, original envelope, approved neutral wording and identical complete packet exactly once before native spawn. Sol retains stdin; Kiro retains positional INPUT. The separate worker integration diffs are 35 lines for Sol and 38 for Kiro. Existing model/options, image arguments, deadlines, logs, output handling and child lifecycle code remain in place.

Native entry is explicit: the worker requires `--native`, an exact release path/hash and an exact native-input manifest path/hash. It accepts only a distinct `stage2-native-first-pair-release` with OPEN status, native execution mode and a matching READY manifest. The independent-review receipt and offline authorization do not qualify. Fake wiring has a separate explicit API and cannot become native through a missing configuration or fallback.

Before preparation and spawn, the adapter rechecks the exact release/input manifest, current source and source/input bindings. It requires the existing fair-lock ancestry and own-runner identity checks through the reviewed observer functions, together with the matching live queue/observer phase. Missing or stale admission evidence fails closed without a new wait/retry mechanism. The existing observer continues to own model-child identity, keep-awake and cleanup; no scheduler or replacement observer is introduced.

An exclusive input claim precedes opening model logs. Raw/log/result/lifecycle paths must be unused. Immediately before native spawn, the adapter verifies that claim and identity again, resolves the expected executable, checks the exact planned argv/stdio, and measures **current** argv/environment bytes against current ARG_MAX with the disclosed pointer allowance/reserve. The exclusive delivery receipt contains hashes, counts and identity metadata, never full prompt arguments or environment names/values. It records validation before spawn, not a claim that a provider accepted the input. The unchanged runner retains the 20/30-minute deadline and its result handling.

## Effective plan and execution status

The [effective native plan and DRAFT manifest](audits/future-native-adapter-plan.json) specify the first Sol/Kiro group pair, exact worker hashes, complete input hashes/bytes, options, paths and bootstrap arguments. These are historical wiring inputs, not a new campaign designation. The manifest remains DRAFT, no native release file exists, historical outputs already exist and their observer phases are closed. Real execution must refuse this specimen. Any later approved freeze must supply fresh exact inputs, unused output paths and a distinct release; current paused groups are not retries.

The [exact source/diff bundle](audits/future-native-adapter-sources.json) preserves the adapter, worker drafts and two small integration diffs as reversible UTF-8 text. Canonical files remain under `output/ui-loop/s2/future-full-text-delivery/native-adapter-draft/`.

## One changed-wiring check

Only one Sol1 fake-spawn path was exercised in one normal fair phase. The test reuses the accepted v2 fakeSpawn method body without changing it. One harmless Node receiver received 731,582 bytes with exact SHA `63e2355899bb1e6044d92e61a9c7900daded2f103cbe986a48f288fa1028b074`. Missing real release, DRAFT manifest and duplicate spawn were refused. The native release/READY fixture existed only in the fake filesystem; no real release, raw audit or model process was created.

The new adapter's admission was injected in that check. Its real Python observer bridge is source-inspected, not live-exercised. Kiro's integration is source/syntax checked; this narrow wiring check does not claim another Kiro execution or repeat the accepted 12-input/24-refusal campaign. The prior proof remains separately attributed. All four draft/checker syntax checks passed.

The harmless receiver again observed 38 more environment bytes and one extra entry than the supplied environment. Its exact origin remains unknown. This does not alter the native gate's current supplied argv/environment accounting and is not described as equality after child initialization.

The [wiring evidence](audits/future-native-adapter-wiring.json) and [preservation review bundle](audits/future-native-adapter-review.json) retain these limits. Real CLI parsing, provider/context capacity, image delivery and semantic full reading remain unproven. No app/build/auth/browser/backend/shared/fixture activity or additional campaign was performed. Sol4–6 and Kiro2–6 remain unlaunched; package assignment remains CLOSED.
