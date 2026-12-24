# Test fixtures

Shared, checked-in test data for the suites in `tests/`.

Current checked-in fixtures:

- `barcode/demo-product.png`: synthetic Code128 pixels for the compiled Next.js
  worker smoke test; no customer identity or photograph
- Synthetic two-tenant identity, membership, and warehouse data for tenant-context
  integration and isolation tests
- `tenant-storage-port.ts`: an in-memory `TenantStoragePort` that enforces nothing
  and records every call, so the document-access suites prove the accessor's own
  guards rather than the fake's
- `convex-tenant-world.ts`: a two-tenant world on `convex-test`, the
  Convex-authored in-process mock. It runs the real database implementation,
  schema validators, index semantics, and pagination budget, offline and with no
  deployment, so the Convex storage adapter is tested against Convex rather than
  against an imitation of it
- `layout-writer.ts`: buildings, areas and exact spots for tests that need stock
  to stand somewhere; the app writes layouts only by applying the ones in code.

Rules:

- Fixtures must be deterministic and free of real customer or supplier data.
- Never commit real credentials, tokens, or personal data (PDPA).
