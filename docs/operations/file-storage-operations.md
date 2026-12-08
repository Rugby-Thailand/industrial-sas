# File storage inventory and recovery

Job-ticket photos are stored in Convex Storage. An authorized mutation opens an
organization/warehouse-owned intent with a short-lived upload URL; the browser
posts the photo there and an authorized, idempotent mutation binds the stored
file to the intent after checking its type and size. New saves attach by asset
ID. Detached photos have a seven-day recovery grace, after which the hourly
cleanup deletes the file and its row in one transaction. No provider credential
is involved.

A file whose upload finished but was never bound is not referenced by any row.
The inventory below reports it among the unreferenced storage objects.

Release backups request `includeStorage=false`: a database restore returns
photo URLs but not the bytes. Include storage in the backup contract before
photos become recovery-critical.

## Current inventory evidence

The operator used existing authorized credentials in memory, checked the
reviewed deployment identity before reads, and exhausted `_system/cli/tables`
and `_system/cli/tableData` pagination. The scan visited nested document values,
counted photoURLs/imageURLs by host (Convex or other), matched exact `_storage` IDs and Convex
file URLs, and checked unresolved explicit storage IDs. Storage metadata was
read again after scanning all tables and remained empty.

| Target     | Scan start UTC          | Scan completion UTC     | Tables | Documents | Convex objects / bytes | Convex references / file URLs / unresolved IDs | Saved photo/image URLs |
| ---------- | ----------------------- | ----------------------- | ------ | --------- | ---------------------- | ---------------------------------------------- | ---------------------- |
| Production | 2026-10-13 04:12:08.292 | 2026-10-13 04:12:30.248 | 61     | 3,375     | 0 / 0                  | 0 / 0 / 0                                      | 0                      |
| Staging    | 2026-10-13 04:12:30.690 | 2026-10-13 04:12:51.137 | 61     | 317       | 0 / 0                  | 0 / 0 / 0                                      | 0                      |

These are independent paginated reads, not an atomic database snapshot. They
prove the observed empty inventories at the recorded times. No customer
records, file names, identifiers, URLs, signed links or credentials were
published, and no objects were downloaded, modified or deleted.

Repeat the aggregate inventory using an explicitly supplied operator
`CONVEX_INVENTORY_ADMIN_KEY` and one reviewed target:

```sh
node scripts/operations/inventory-file-storage.mjs --target=production
node scripts/operations/inventory-file-storage.mjs --target=staging
```

The command does not load `.env.local`, select an ambient developer deployment,
or obtain account credentials. Supply the target's authorized credential at
runtime through a private secret store. Output is aggregate JSON only. Any
provider failure, repeated pagination cursor, page limit, deadline or changing
storage inventory returns failure without publishing partial clearance. A
credential-free run refuses before any network request.

## Retired UploadThing store

Job-ticket photos were previously uploaded to UploadThing. On 2026-10-13 the
production `industrial` app held 19 files (12,670,474 bytes) and the dedicated
`industrial-sas-staging` app held none, while no database row referenced either
store. The application no longer reads or writes these apps, and neither
Next nor Convex needs `UPLOADTHING_TOKEN`. Retiring the apps and their legacy
files is an operator decision outside the release workflow; this change
deletes no provider file.
