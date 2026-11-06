# Catalogue hierarchy and search scope

Independent frozen Loop 3 audits both scored the building list and filtered empty state 8. They identified constrained building identity/occupancy columns and a second large no-results card beneath the primary empty state. Those scores stay bound to `639032f6`.

The next implementation uses one phone column: identity and status, compact floor/dimension metadata, then the existing occupancy summary at full width. Desktop uses two zero-minimum grid columns, with occupancy spanning the identity and metadata rows. The same full code/name link has a 48px minimum height and an aria-hidden chevron. Its destination, the single occupancy subscription, status `sharedControl`, area arithmetic and all occupancy component props remain unchanged.

The approved StorageLayouts search label now names buildings and registered locations in TH/EN, matching the existing shared search scope. Table search labels and the JobScan namespace are unchanged. A settled, filtered registered-location empty result uses the existing message in `p[role=status]`. First-use guidance, section heading/description, scan/loading/refusal states, filters and paging retain their existing behavior. No total count or active-constraint guidance was added.

Main `17de256e` integrated cleanly as `91663130`, after the `9efe6609` targeted runtime checkpoint was frozen in `6bcfb62c`. The inspected shared navigation, formatter, capture and renderer files equal main. Existing native Back/Forward waits remain intact. All 24 Loop 2 bindings, 26 Loop 3 bindings and 179 targeted Loop 4 inputs were reverified unchanged.

Verification passed **151 tests across seven related files plus 10 focused catalogue tests**, with one worker and unchanged timeouts. New localized caller cases cover long full identities, one shared occupancy subscription, first-use versus filtered messages, loading/scan transitions without stale empty announcements, and paging recovery. Normal navigation checks, full ESLint, pinned Bun type checking of 1,201 files and normal formatting passed. Exact checked source hashes and logs are in `evidence/loop-5/`.

The old frontend is stopped. A new build, real phone/desktop and intermediate-width pixels, geometry/Back verification and independent audits remain required. These source and test results do not establish a visual gate or physical-device behavior. Registered fixture windows remain closed.
