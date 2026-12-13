# File storage inventory and recovery

Production stores new job-ticket photos in Cloudflare R2
(`JOB_PHOTO_STORAGE=r2`). The default setting, `convex`, uses Convex Storage.
Each asset's `r2Key` or `storageId` determines how it is finished, read and
cleaned up, so existing photos remain readable when the flag changes.

Uploading requires `finishedGoods.scanRecords.create` in the warehouse, the same
grant as saving job scans. The browser opens an organization- and warehouse-owned
intent, uploads the bytes, then calls the idempotent `finishUpload`. Scans
attach photos by asset ID. Hourly cleanup removes expired pending and detached
assets after a seven-day grace period.

## Cloudflare R2

- **Credentials:** `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and
  `R2_SECRET_ACCESS_KEY` on each Convex deployment (dev bucket
  `industrial-files-dev`). They are optional app env passed to the component,
  so codegen and deployments without them still start. `pnpm dev` copies them
  from the main checkout's `.env.local` into each worktree's local Convex.
- **Keys:** `org/<orgId>/job-tickets/<uuid>`, stored as `jobTicketAssets.r2Key`.
  The tenant port (`ctx.photos`) refuses any key outside the caller's
  organization prefix.
- **Uploads** use `aws4fetch` to sign a PUT for 120 seconds. `beginUpload`
  stores the validated MIME type and byte count on the intent. R2 returns 403
  if the PUT changes either signed header (`Content-Type` or `Content-Length`).
  The browser sets the length automatically. Do not send `Cache-Control` on
  uploads because bucket CORS allows only `Content-Type`.
- **Completion** immediately promotes the uploader's PENDING row to READY and
  returns `{ assetId }`. The client calls once after a successful PUT. A retry
  after a lost response returns the same ID. There is no HEAD or metadata sync,
  so a client that skips the PUT can leave a READY asset with no object.
- **Reads** require `finishedGoods.scanRecords.read` in the warehouse.
  `listJobScans` returns only `photoAssetId` for R2 photos. The mutation
  `finishedGoods/attachments:signTicketPhotoUrls` reads and signs up to 50
  photos in parallel, keeping the first occurrence of each requested ID.
  Readers can view ATTACHED photos and their own READY photos.
- **Caching** uses the same signed GET URL for a given key throughout each
  UTC hour. The signature expires 7,200 seconds after the hour began, so
  the client can reuse a link for one hour from request time. The signed
  `response-cache-control` override sets `Cache-Control: private, max-age=31536000, immutable`
  for the UUID key. Link expiry limits new downloads. A browser can retain
  previously downloaded bytes after expiry.
- **Deletion** passes only `{ key }` to the `@convex-dev/r2` component. Its
  retrier deletes the object without storing credentials in queued arguments.

### Bucket setup and rollout

- **CORS** on each bucket allows `GET` and `PUT` with header `Content-Type`:
  the dev bucket from any origin (worktree ports change), the prod bucket from
  `https://app.thaipropertyai.com` and `https://industrial-sas.vercel.app`.
  Browser uploads fail without it.
- **Rollout order** for immediate completion is backend first. Existing
  polling clients accept the immediate result. New clients expect it on
  the first call. Older pending rows can finish without a metadata backfill.
- **Rollback:** set `JOB_PHOTO_STORAGE=convex`. Keep the `R2_*` values set
  while any `jobTicketAssets` row has an `r2Key`: R2 photos are still signed
  for viewing and their objects are deleted by cleanup.

## Convex Storage and backups

The browser POSTs to a Convex Storage upload URL and supplies the returned
`storageId` to `finishUpload`, which checks the file type and size before
binding it. A Convex file uploaded but never bound has no asset reference.
The inventory below reports it among the unreferenced storage objects.

Release backups request `includeStorage=false`, so a database restore returns
asset references without the bytes. R2 objects live outside Convex backups.
Include storage in the backup contract before photos become recovery-critical.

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
