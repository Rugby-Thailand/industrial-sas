# Customer records

Requirements, delivery sites, contacts, documents, notes, problems and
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

| Needed for                 | Setting                                                                               | Without it                                       |
| -------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Document and photo uploads | The existing `R2_*` settings; files go under `org/<id>/customer-documents/`           | Uploading is refused; everything else works      |
| Set up with AI, problems   | `OPENROUTER_API_KEY`; the model is `OPENROUTER_SEARCH_MODEL`, else `OPENROUTER_MODEL` | Both answer that AI is unavailable; typing works |

An hourly job, `delete abandoned customer document uploads`, removes uploads
that were not finished within 24 hours, and photos that were not saved with a
problem in that time. It looks for organizations that have some, then cleans
each one up in its own batches of 50.

Set up with AI sends the pasted text or the chosen document to the AI provider.
Its use is counted under Customer setup on the AI usage page. One person can ask
30 times in 10 minutes. The form for a problem does the same with pasted words
and screenshots, counted under Customer problem with its own 30 times. A photo
is read only while the words, the kind or the customer is still missing.

## Problems

What a customer says went wrong: pieces missing, too many, bad quality, the
wrong product, or something else. It is the table `customerComplaints`. It
changes no stock, job or bill.

- Customer, kind and the customer's words are enough to save. Of a message
  longer than 2,000 characters the start is kept, and the form says so.
- One person looks after it until somebody writes what was done. That is whoever
  saved it, until it is passed on to another member who may see customers. When
  that person leaves the organization or may not see customers any more, the
  problem stays open and asks for somebody else.
- A problem that is done is not edited. It can be opened again, and then shows
  what was tried before.
- Its month is the month of the day the customer said it, and not the day it was
  saved or done.
- The month counts its first 1,000 problems. With more, the page says so, every
  number on it has a plus, and the list behind a number says that it is from
  those 1,000. It looks up 500 products to know which ones the reader may see.
  With more, the number of other products and of hidden ones gets a plus too.
- Photos are stored like documents, and are never listed or counted as such. A
  photo that is taken out of a problem goes with the next cleanup.
- A problem that was saved from a customer's LINE messages keeps those messages
  and their photos for as long as it exists, and shows the photos to everybody
  who may see customers. They cannot be taken out later. When the customer
  deletes one in LINE, the photo goes, and the words in the problem stay.

## Who can see what

- Reading these records needs customer read; changing them needs customer edit.
- Due, stock and on-time figures also need access to the warehouse. The page
  counts only the warehouses the member can see.
- Naming or choosing a product on a document or problem needs Buildings read
  and access to the product's warehouse. A link that is already there stays when
  someone without that access edits the record. In the month, such products are
  counted together, without names.
- People who pack or ship see the customer's name, requirement lines and
  delivery sites for the job or product in front of them, without customer
  read. They never see contacts, the tax ID or notes there.
