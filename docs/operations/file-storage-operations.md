# File storage inventory and recovery

Job-ticket photos are stored in Convex Storage. An authorized mutation opens an
organization/warehouse-owned intent with a short-lived upload URL; the browser
posts the photo there and an authorized, idempotent mutation binds the stored
file to the intent after checking its type and size. New saves attach by asset
ID. Detached photos have a seven-day recovery grace, after which the hourly
cleanup deletes the file and its row in one transaction. No provider credential
is involved.

Uploading needs `finishedGoods.scanRecords.create` in the warehouse, the same
grant as saving job scans.

## Cloudflare R2

Photos can be stored in Cloudflare R2 through `@convex-dev/r2`, mounted in
`convex/convex.config.ts`. `JOB_PHOTO_STORAGE` (`convex` default, `r2`) picks
where new uploads go; existing Convex Storage photos stay readable, and each
row's own `r2Key` or `storageId` decides how it is finished, read and cleaned
up, so mixed data and flipping the flag back are safe.

- **Credentials:** `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and
  `R2_SECRET_ACCESS_KEY` on each Convex deployment (dev bucket
  `industrial-files-dev`). They are optional app env passed to the component,
  so codegen and deployments without them still start. `pnpm dev` copies them
  from the main checkout's `.env.local` into each worktree's local Convex.
- **Keys:** `org/<orgId>/job-tickets/<uuid>`, stored as `jobTicketAssets.r2Key`.
  The tenant port (`ctx.photos`) refuses any key outside the caller's
  organization prefix.
- **Uploads:** a presigned PUT valid for 120 s that signs `Content-Type` and
  `Content-Length`, so R2 answers 403 to any other type or size. The short
  lifetime limits re-uploading over a key after it was verified.
- **Verification:** `finishUpload` asks the component to sync the object's
  metadata; `verifyTicketPhoto` then marks the row READY, or deletes a bad
  object with its row. The client polls `finishUpload` while it answers
  `verifying`.
- **Reads:** `finishedGoods/attachments:signTicketPhotoUrls` signs GET links
  valid for 900 s, up to 50 at a time, in the caller's warehouse: ATTACHED
  photos for any reader with `finishedGoods.scanRecords.read`, READY ones only
  for their uploader. It is a mutation so expired links are never served from
  a query cache. `listJobScans` returns only `photoAssetId` for R2 photos.
- **Deletes and metadata** call the component with the key only, so the
  credentials never become stored function arguments (the R2 client's helpers
  forward them, and its delete queues them in the action retrier).

### Bucket setup and rollout

- **CORS** on each bucket allows `GET` and `PUT` with header `Content-Type`:
  the dev bucket from any origin (worktree ports change), the prod bucket from
  `https://app.thaipropertyai.com` and `https://industrial-sas.vercel.app`.
  Browser uploads fail without it.
- **Rollout order:** deploy the frontend first and let open tabs reload before
  setting `JOB_PHOTO_STORAGE=r2`. Older clients call `beginUpload` without
  `contentType` and `size`, which R2 mode refuses.
- **Rollback:** set `JOB_PHOTO_STORAGE=convex`. Keep the `R2_*` values set
  while any `jobTicketAssets` row has an `r2Key`: R2 photos are still signed
  for viewing and their objects are deleted by cleanup.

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

## Retired UploadThing store

Job-ticket photos were previously uploaded to UploadThing. On 2026-10-13 the
production `industrial` app held 19 files (12,670,474 bytes) and the dedicated
`industrial-sas-staging` app held none, while no database row referenced either
store. The application no longer reads or writes these apps, and neither
Next nor Convex needs `UPLOADTHING_TOKEN`. Retiring the apps and their legacy
files is an operator decision outside the release workflow; this change
deletes no provider file.
