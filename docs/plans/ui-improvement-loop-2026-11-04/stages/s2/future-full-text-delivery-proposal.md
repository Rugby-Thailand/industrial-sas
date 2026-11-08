# Prospective complete-text delivery

Loop13 is closed at checkpoint `96d9b7e42eac5564dfd20850b1ed626202d9e0dc`. Sol4–6 and Kiro2–6 remain unlaunched. This is offline preparation for a later source freeze, not a repair, retry, pilot or campaign release. Current frozen prompts/runners and all raw findings remain unchanged.

Root's local-help readiness receipt, SHA `93220c9c158629e406f60a047a9bafa7ef63a755082bfc8c38a0f99229389d4e`, and both exact help outputs were copied and hash-verified in `output/ui-loop/s2/future-full-text-delivery/`. Codex help explicitly documents prompt stdin, already used by the Sol runner. Kiro help documents `[INPUT]` as its first question, already used by the Kiro runner. It does **not** document full-text stdin. No Kiro stdin support is inferred or proposed.

## Lossless specimen

`prepare-and-check.py` reads only the exact non-PNG rows of the existing mandatory manifest. All six groups have the same14 text paths, hashes and order. It emits a UTF-8 package with a version marker, then each document's index, exact path, byte length, SHA256 and original bytes. Length-delimited framing preserves whitespace, newlines, JSON key/array order and Thai bytes without escaping or compressing document bodies. There is no summary, projection, omission or substituted title beyond the already independently verified runtime companion itself.

The package is684,908 bytes. All14 recovered bodies match their source bytes exactly; source hashes remain unchanged. A specimen combining the largest old group prompt with this package is714,425 bytes. It is only a size specimen, not an approved future prompt. Truncated framing, a changed version marker and an extra trailing byte are rejected.

One bounded offline phase ran three harmless Python child processes with a fixed credential-free environment: a4KB positional control, the complete specimen through stdin, and the complete specimen through one positional argument. Each returned the exact expected byte count and SHA256, exit0. The machine reports `SC_ARG_MAX=1048576`. No Codex/Kiro executable, model, auth, browser, backend or existing audit runner was invoked.

The immutable package, specimen, exact source manifest, process receipts and rejection results are bound by [the offline verification](audits/future-full-text-delivery-offline-verification.json). The [packager source](audits/future-full-text-delivery-prepare-and-check.py) is archived for inspection; its canonical executed location remains under `output/ui-loop/s2/future-full-text-delivery/`.

## Proposed transport boundary

At a later approved source freeze, construct the full text package from that freeze's exact manifest, not these historical bytes. Both auditors receive the identical complete text package in the same document order, alongside their already paired group instructions and exact original image paths. Preserve the required full semantic read, rubric, schema, image requirements, scope restrictions, model/options and20/30-minute deadlines.

The narrow runner change would append this package to the complete existing model input. Sol continues using its documented stdin path; Kiro continues using its documented positional `[INPUT]`. Do not add a new orchestrator, session resume, fallback provider, context projection, shortened runtime or changed model. The existing observer must bind the actual new runner hash only after review at the new freeze. Current frozen runners are untouched.

Proposed neutral delivery wording, for review only:

> The complete text of every mandatory document is embedded below in manifest order, with its exact source path, byte length and SHA256. Read every embedded document in full. The embedded bytes are the required source material; reopening the identical file is not required merely to establish access. Inspect every required original PNG as image pixels. In your access attestation, distinguish embedded text read in full, any partial/unread text, and actual image access. Disclose any clipping or context limitation; structural hashes alone do not establish semantic reading.

This removes repeated shell reads as the delivery mechanism; it does not reduce what must be read. Exact stdin/argv byte hashes and lengths should be recorded before spawn without logging secrets or entire command arguments. Existing raw output, selected-model evidence, child deadlines, fair admission, ownership cleanup and first-group access assessment remain necessary. A genuine omission or mechanical failure still invokes the existing pause/stop rules.

## Limits and readiness

The fake-process proof establishes native delivery only at the recorded size and small environment. It is not a Kiro parser, provider request, token/context capacity or semantic-attention test. The714,425-byte specimen does not include every runner-specific wrapper prefix or the runner's separately appended mandatory manifest. A real future freeze must account for its exact full argv, UTF-8 bytes, argument count and environment overhead; do not treat the remaining `SC_ARG_MAX` difference as a guaranteed application allowance. Image encoding and model context limits are separate from OS argument limits.

Kiro's positional input is a documented interface and the observed specimen fits native argv. Whether Kiro relays that complete larger input without internal truncation is not established by help or the fake child. Codex's documented stdin likewise does not establish provider/model context acceptance. No live pilot was run to fill these gaps. Any future ordinary campaign still needs explicit release of the reviewed transport/freeze and actual first-group payload/access assessment before later same-auditor launches.

Package assignment remains CLOSED. This preparation does not authorize application changes, auth, fixtures, model retries or an automatic next campaign.
