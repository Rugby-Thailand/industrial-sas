# Job-ticket photos in Cloudflare R2

Cloudflare R2 stores the photo bytes. Convex stores ownership, object keys,
upload state and scan references. A draft can show a local blob preview, but
saving a scan sends only the photo's asset ID.

## R2 operations

Use a separate private bucket for each environment. Development uses
`industrial-files-dev`. For production, use the bucket named by the production
Convex deployment's `R2_BUCKET`. Keep object keys and credentials out of the
browser's configuration.

Set `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`
on the Convex deployment. For local development, `pnpm dev` supplies these
settings from the main checkout's `.env.local` to the worktree's local
Convex backend. Code generation can run without credentials. If any setting
is missing, signing fails with `R2_PHOTO_STORAGE_NOT_CONFIGURED` and cleanup
leaves the rows intact for a later run.

Configure CORS on both buckets for GET and PUT with the `Content-Type` and
`Cache-Control` headers. Development allows any origin because worktree ports
vary. Production allows `https://app.thaipropertyai.com` and
`https://industrial-sas.vercel.app`. If browser uploads fail, check the origin
and verify the PUT matches the signed type and length.

### Upload and attachment

1. A user with `finishedGoods.scanRecords.create` in the warehouse calls
   `beginUpload`. It validates JPEG, PNG or WebP up to 16 MiB, records a
   PENDING asset in `jobTicketAssets` and signs a PUT valid for 120 seconds.
   New keys use `org/<orgId>/job-tickets/<uuid>`. The tenant photo port
   checks the organization prefix before signing.
2. The browser PUTs the file with its signed `Content-Type`. The browser
   supplies `Content-Length` automatically. A mismatch returns 403. When
   available, the browser uploads a JPEG thumbnail in parallel to a second
   signed URL for `<r2Key>-thumb`. Thumbnail failure leaves the main upload usable.
3. After the main PUT succeeds, `finishUpload` moves the uploader's asset to
   READY and returns its ID. Retrying a lost response returns the same ID.
   Completion trusts the client and makes no HEAD request. If a READY photo
   cannot load, check whether the main object exists.
4. `saveJobScans` accepts an unexpired READY asset from the same uploader and
   warehouse, stores `imageAssetId` and marks the asset ATTACHED. Shipping and
   returning the scan to stock preserve the attachment.

The browser prepares a JPEG up to 1600 px, a thumbnail up to 400 px at
quality 0.75 and a ThumbHash from a canvas up to 100 px. A thumbnail must
be JPEG, at most 200 KiB, and include its ThumbHash. A ThumbHash can also be
sent alone. Older photos without thumbnails display the full photo.

### Reading and caching

Warehouse readers with `finishedGoods.scanRecords.read` receive `photoAssetId`
and, when available, `photoThumbhash` from `listJobScans`.
`signTicketPhotoUrls` signs up to 50 requested assets per call, deduplicating
IDs in request order. Readers can view attached photos and their own READY
photos. Rows sign on demand and show the ThumbHash while loading. If the
thumbnail fails, the row tries the full photo before requesting a fresh link.
The photo dialog uses the full image.

GET links stay stable for each UTC hour and expire two hours after that hour
began. Clients can reuse them for one hour from request time. The signed
`response-cache-control` sets `Cache-Control: private, max-age=31536000, immutable`.
Expiry limits new downloads. A browser can retain previously downloaded bytes.

### Cleanup and recovery

Deleting a scan returns its asset to READY for seven days. Abandoned uploads
also expire after seven days. Hourly `dispatchCleanup` schedules
`cleanupExpired` per organization. Each run removes up to 50 expired PENDING
and 50 expired READY rows per organization. ATTACHED assets are excluded.
The R2 component receives only each object key and retries deletion of the
photo and any thumbnail without storing credentials in the queued arguments.

**Convex backups do not contain R2 objects.** Restoring the database
restores references only.
Plan separate R2 backup and recovery for both photos and thumbnails, and
verify that restored keys resolve before relying on a restore.

## Retired

Convex Storage and UploadThing photo paths were removed on 2026-12-13.
All UploadThing files were copied or archived to R2 and then deleted, and the
`UPLOADTHING_TOKEN` and `JOB_PHOTO_STORAGE` deployment variables are no longer
read; remove them from any deployment that still has them.
