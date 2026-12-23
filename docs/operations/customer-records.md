# Customer records

Requirements, delivery sites, contacts, documents, notes, complaints and
returnable containers for a customer. The code is described in the
[module map](../architecture/module-map.md#customer-records).

## Deploy

1. Deploy the backend before the frontend. Every new table, index and field is
   additive, so existing rows stay valid.

   The deploy also builds the new indexes on tables that already hold rows,
   `finishedGoodsProducts` and `finishedGoodsJobScans`. It finishes only once
   they are built, so on production data it takes longer than usual. Deploy at a
   quiet time and let it run. The new customer tables start empty and add no
   wait.

2. Count the rows the next step would create. This writes nothing:

   ```sh
   npx convex run customers/placesBackfill:run '{"dryRun":true}'
   ```

   The answer covers the first 50 customers: `customers` read, `created` as the
   rows it would create. While `isDone` is false, repeat with the returned
   `continueCursor`:

   ```sh
   npx convex run customers/placesBackfill:run '{"dryRun":true,"cursor":"<continueCursor>"}'
   ```

   With `"chain":true` the later pages run on their own, and their counts are
   not returned.

3. Give customers saved earlier their own site and contact rows. Run once per
   deployment; it schedules its own next pages:

   ```sh
   npx convex run customers/placesBackfill:run '{"chain":true}'
   ```

   It is safe to run again: a customer that already has a row is left alone.
   Until it has run, the customer page shows the address and contact on the
   customer itself, and the first change to them creates the rows.

## Settings it uses

| Needed for                 | Setting                                                                               | Without it                                              |
| -------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Document and photo uploads | The existing `R2_*` settings; files go under `org/<id>/customer-documents/`           | Uploading is refused; everything else works             |
| Set up with AI             | `OPENROUTER_API_KEY`; the model is `OPENROUTER_SEARCH_MODEL`, else `OPENROUTER_MODEL` | The button answers that AI is unavailable; typing works |

An hourly job, `delete abandoned customer document uploads`, removes uploads
that were not finished within 24 hours. It looks for organizations that have
some, then cleans each one up in its own batches of 50.

Set up with AI sends the pasted text or the chosen document to the AI provider.
Its use is counted under Customer setup on the AI usage page. One person can ask
30 times in 10 minutes.

## Who can see what

- Reading these records needs customer read; changing them needs customer edit.
- Due, stock and on-time figures also need access to the warehouse. The page
  counts only the warehouses the member can see.
- Naming or choosing a product on a document or complaint needs Buildings read
  and access to the product's warehouse. A link that is already there stays when
  someone without that access edits the record.
- People who pack or ship see the customer's name, requirement lines and
  delivery sites for the job or product in front of them, without customer
  read. They never see contacts, the tax ID or notes there.
