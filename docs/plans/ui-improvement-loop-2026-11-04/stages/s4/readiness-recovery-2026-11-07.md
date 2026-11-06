# Review readiness recovery

On frozen source `639032f6`, all eight malformed review arrivals failed before the not-found frame: the unconditional readiness subscription sent the route string to its unchanged ID validator. Those failed runtime receipts and PNGs remain in the Loop 3 archive, whose `overallPassed` stays false.

`ReviewContent` now calls the same query hook on every render with `"skip"` until the building outcome is successful and found. A found building uses the original warehouse/building arguments. No validator, permission, backend, activation command, navigation owner or geometry rule changes.

Four new actual caller cases refuse readiness calls during loading, not-found and denial, and exercise recovery plus building/warehouse changes with an earlier readiness result retained in the mock cache. Existing version, activation success/replay, other callers’ pending states, recovery and navigation cases run alongside them: **115/115 passed across three files**, one worker, unchanged timeout, source hashes unchanged during the phase. The exact log and source hashes are under `evidence/loop-4/readiness-checks.json` and the byte-preserving `readiness-checks.log.gz`.

A separately added held-activation caller regression now covers native Back → pending guard with disabled Discard → Keep → activation settlement → next Back to the exact full origin/query/hash. The complete Actions file passed **46/46** with this case included, one worker and unchanged timeout. Its separate `pending-activation-checks.json` and `.log.gz` preserve the distinction from the earlier 115-case batch.

The shared no-save description update `bb530423` is integrated as `04becff1`. It is outside frozen Loop 3 inputs. Normal navigation/lint/type checks, a new production build, fresh malformed-route pixels and Back/Forward/reload verification remain pending. The eight earlier failures are not yet claimed resolved in the browser. Registered fixture and business-write windows remain closed.
