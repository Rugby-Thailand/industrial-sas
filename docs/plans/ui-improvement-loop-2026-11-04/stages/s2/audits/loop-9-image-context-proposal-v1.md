# Optional image-review context proposal (not implemented)

Source inspected: frozen73cd3bde, `LocationPicker.tsx` lines550–717 and860–891; `BarcodeImagePicker.tsx` result region around313–350. This is a next-boundary proposal only. It is not part of Loop9 app/capture inputs and supplies no new validation, resolver or availability claim.

Proposed optional plain-string API: `BarcodeImagePicker.codeDescription?: (decodedCode: string) => string | undefined`, forwarded from `BarcodeCameraBox.imageCodeDescription` with default undefined. Render the returned text as an ordinary secondary paragraph under that code in the existing result list. Do not change status tone, add a check/success badge, select an item, reorder/hide the location list, change acceptance, or pass the description to onCodes. DestinationScanner and all callers omitting the prop retain exact default output/lifecycle.

Actual data source: the existing `LocationChoices` query is `fgRefs.searchJobScanLocations`, using warehouseId, settledText, optional buildingId, pageSize/cursor and recovery scanCursor/attempt. Only its current successful `fresh = outcome.ok ? outcome.value : undefined` with `fresh.status === "ready"`, `!typing`, `!denied`, `!stalled`, `!paused`, `!resetStuck` qualifies. Use `fresh.items` only. Do not use `held`, `previous`, `shown`, or the separate exact resolver result. No query arguments or calls are added/changed. The list is a page, so matching uniqueness is explicitly page-local, not global identity verification.

An internal optional `onLoadedContext` callback from LocationChoices would publish `{criteriaKey, pageKey, rows}` or null from the existing successful response. Row projection is only locationId, code, name, buildingName, floorNumber. Scope criteria must match the current warehouse/settled text/building; loading/typing/denied/recovery/page transitions invalidate context. The implementation must show no old-page description during the transition: clear the published context on the existing pagination/retry/criteria events and publish the new authorized ready response. These are presentation invalidations only; callbacks must not restart a camera, reset a selected image, initiate a lookup or mutate navigation registration.

Exact unique-match predicate for a candidate code:

```ts
const matches = scopedReadyPage.rows.filter((row) => row.code === decodedCode);
return matches.length === 1 ? describe(matches[0]) : undefined;
```

Use literal equality, with no trim, case folding, barcode normalization or fallback by name/ID. Do not deduplicate multiple entries into apparent uniqueness. Zero or multiple matches, an unavailable page, a filtered-out item or a different scope returns undefined and leaves the existing raw code/accept action unchanged. This cannot establish invalidity or availability elsewhere.

`describe` uses only the existing ChoiceText path fields: buildingName; localized floor number only when buildingName exists and floorNumber is defined; name only if different from code. If the path is empty, omit description. Proposed exact labels: EN `Current list: {path}` / TH `ในรายการนี้: {path}`. These qualify the source; avoid “verified”, “available”, “registered” or “not found”. The raw code remains separately visible and the existing explicit Use location code action still performs the original resolver at the same time.

Required caller regressions before adopting: one exact loaded-page code adds context with no extra resolve/search requests; ambiguous/unknown/case-different/filtered code gets no description and unchanged acceptance; typing/page/building/warehouse/denied/recovery clears context without stale disclosure; selected image and pending decoding survive help/context updates; acceptance invokes the same raw code once; Close/next Back/Forward retain existing ownership. Rerun default BarcodeCameraBox/BarcodeImagePicker/DestinationScanner tests and actual selected-image TH/light EN/dark phone/desktop hierarchy. No score or eligibility claim follows this proposal.
