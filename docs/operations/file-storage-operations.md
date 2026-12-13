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
  A list thumbnail, when there is one, is `<r2Key>-thumb` in `thumbR2Key`.
  The tenant port (`ctx.photos`) refuses any key outside the caller's
  organization prefix.
- **Uploads** use `aws4fetch` to sign a PUT for 120 seconds. `beginUpload`
  stores the validated MIME type and byte count on the intent. R2 returns 403
  if the PUT changes either signed header (`Content-Type` or `Content-Length`).
  The browser sets the length automatically. Browser uploads send no
  `Cache-Control`: view links add it with `response-cache-control`. (Bucket
  CORS allows `Content-Type` and `Cache-Control`.)
- **Thumbnails:** in the same pass that makes the upload JPEG (at most
  1600 px), the phone draws a JPEG of at most 400 px at quality 0.75 (Safari
  cannot encode WebP from a canvas) and a [ThumbHash](https://evanw.github.io/thumbhash/)
  from a canvas of at most 100 px, sent as base64. `beginUpload` takes the
  optional `thumbContentType`, `thumbSize` and `thumbhash`: the thumbnail must
  be `image/jpeg` of at most 200 KB and come with its thumbhash, and a
  thumbhash (at most 64 base64 characters) may come alone. With a thumbnail it
  returns `thumb`, a second presigned PUT for `<r2Key>-thumb` signed the same
  way. The browser PUTs both in parallel before `finishUpload`. A failed
  thumbnail PUT does not fail the photo, and no thumbnail fails the upload.
  Clients that send none of these fields upload as before. The Convex Storage
  path ignores them.
- **Completion** immediately promotes the uploader's PENDING row to READY and
  returns `{ assetId }`. The client calls once after a successful PUT. A retry
  after a lost response returns the same ID. There is no HEAD or metadata sync,
  so a client that skips the PUT can leave a READY asset with no object.
- **Reads** require `finishedGoods.scanRecords.read` in the warehouse.
  `listJobScans` returns `photoAssetId` for R2 photos, plus `photoThumbhash`
  when the upload sent one. The mutation
  `finishedGoods/attachments:signTicketPhotoUrls` reads and signs up to 50
  photos in parallel, keeping the first occurrence of each requested ID, and
  adds `thumbUrl` for a row with `thumbR2Key`. Readers can view ATTACHED
  photos and their own READY photos.
- **Display:** list rows and ticket cards load `thumbUrl` when it exists. If
  it fails (for example, the thumbnail PUT failed), they fall back once to the
  full `url`, then re-sign as before. The photo dialog always loads `url`.
  The thumbhash is drawn as the placeholder instead of the pulsing box.
  Older photos, including legacy copies from UploadThing, have neither and
  show the full photo.
- **Caching** uses the same signed GET URL for a given key throughout each
  UTC hour. The signature expires 7,200 seconds after the hour began, so
  the client can reuse a link for one hour from request time. The signed
  `response-cache-control` override sets `Cache-Control: private, max-age=31536000, immutable`
  for the UUID key. Link expiry limits new downloads. A browser can retain
  previously downloaded bytes after expiry.
- **Deletion** passes only `{ key }` to the `@convex-dev/r2` component. Its
  retrier deletes the object without storing credentials in queued arguments.
  Only hourly cleanup deletes R2 objects: deleting a scan returns its photo to
  READY with the seven-day grace. Cleanup deletes the thumbnail object with
  the photo.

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

On 2026-10-13 the production UploadThing `industrial` app held 19 files
(12,670,474 bytes) and the dedicated `industrial-sas-staging` app held none.
No database row referenced either store at the time of that inventory.

## Legacy UploadThing migration

The internal action scans **all organizations** in pages of ten scans.
Confirm the selected Convex deployment and its R2 bucket before starting.
Only the operator targeting production should add `--prod`. Run one pass
at a time and wait for its completion log before starting the next one.

1. Dry-run the copy. This downloads eligible HTTPS `*.ufs.sh` photos with GET
   (UploadThing refuses HEAD), checks the image content type and counts the
   actual bytes up to 16 MiB per image. It changes no application rows or
   objects. Both modes schedule their own remaining pages.

   ```sh
   npx convex run finishedGoods/legacyPhotos:run '{"dryRun":true}'
   ```

   The CLI returns the first page's counts. In the deployment logs, find
   `Legacy photos dry run complete` for cumulative `wouldCopy`, `totalBytes`,
   `skipped`, `ineligible`, `raced`, `failed` and failure counts by reason.
   `ineligible` counts legacy URLs this run cannot copy whose scan has no R2 or
   Convex Storage photo either. Compare with the expected
   inventory. Skips include scans without legacy photos, mismatched attachments
   and assets already on R2 or Convex Storage.

2. With the deployment's four `R2_*` values configured, run the copy.

   ```sh
   npx convex run finishedGoods/legacyPhotos:run '{"dryRun":false}'
   ```

   The server signs a PUT with private immutable caching, then signs a HEAD
   to verify the stored length. The mutation checks the original URL and
   attachment again before updating the asset or creating an ATTACHED one.
   A failed check leaves the rows alone. A failed verification or concurrent
   edit can leave an unreferenced object. Rerunning uses the same
   `org/<orgId>/job-tickets/legacy-<assetId>` or
   `org/<orgId>/job-tickets/legacy-scan-<scanId>` key for each remaining photo.

3. Find `Legacy photos migration complete` in the logs. Compare `copied` and
   `totalBytes` with the dry run. Investigate any shortfall or failures
   (fetch, type, size, upload/verification or database update). Failed photos
   are attempted once per pass. After correcting the cause, rerun the copy.
   Repeat the dry run and check for zero `wouldCopy`, zero `failed` and zero
   `ineligible`. Do not delete UploadThing files until all three are zero.
   As a warehouse reader, open examples of both kinds of scan and confirm
   that `listJobScans` supplies `photoAssetId` without `imageUrl` and the
   links from `signTicketPhotoUrls` display the photos.

Keep the UploadThing originals throughout verification. Deleting legacy files
is a separate, later operator decision. This migration never deletes them and
needs no UploadThing token.
