# Inventory summaries and catalogue reads

## Summary preparation

The authenticated application exposes bounded summary preparation to
storage-layout managers. A missing projection is shown as unavailable while
preparation runs, never as a zero warehouse total. Normal mutations reconcile an
idempotent per-unit ledger, so retries and concurrent edits do not double-count
quantities.

## Catalogue paging and occupancy

Catalogue pages contain 20, 50 or 100 records. Indexed pages use cursor
boundaries; residual substring matching and complex sorting can require several
bounded scan requests before the page is ready. Sparse searches may therefore
read many candidates overall even though each request is bounded. Building
occupancy is a separate per-building query; location placements load only when
the row is expanded. Occupancy retains the geometric-union calculation and
fails explicitly at scoped capacity limits rather than displaying a partial
footprint. Scene reads remain independent of list pagination.
