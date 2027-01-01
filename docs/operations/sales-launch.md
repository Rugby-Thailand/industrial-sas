# Turning on quotations and orders

The deploy turns nothing on. Nobody has a sales role until an administrator gives it.

## After the deploy

1. **Reload every print station**, and ask the office to reload the page. A station
   opened before the deploy stops at the first sticker without a delivery day,
   and prints nothing more until it is reloaded.
2. **Add the five roles.** Ask the owner first: this writes to production.

   ```sh
   npx convex run --prod authorization/builtinRoles:seed '{}'
   ```

   Run it again with `cursor` set to the `continueCursor` it answers, until
   `isDone`. It gives nobody a role.

3. **Give the roles** in Access: Customer contact, Cost maker, Price setter,
   Price approver, Planner. Administrators cannot give one to themselves, so
   another administrator has to.
4. **Set what matters first.**

   | Setting               | Where                          | Who                 |
   | --------------------- | ------------------------------ | ------------------- |
   | Our name and address  | HR settings, Company, branches | Whoever keeps those |
   | Lowest profit (12%)   | The list of quotations         | Price approver      |
   | Reminder (30 days)    | The list of quotations         | Customer contact    |
   | Credit limits, if any | Each customer's page           | Price approver      |

## What people see on the first day

- **An administrator**: one new area in Access, "Quotations and orders", with
  rights that nobody has, and after step 2 the five roles. No Sales menu until
  they have a role themselves.
- **Everybody else without a sales role**, planners and warehouse workers too:
  nothing new. The job form and "Move the day" ask for a day, as before.
- **Later**, a person with a sales role, or an order, can leave a job without a
  day. Everybody then sees it under "No day yet", and whoever may move jobs can
  give it one. Its sticker says "เก็บไว้ให้" and the customer's name instead of a
  day, and it cannot go on a truck until it has a day.

## Going back

**Before anybody has a sales role**, revert the merge. Nothing is in the way.

**After that**, the old schema refuses rows the new version writes:

- a pallet job without a delivery day;
- a job made by an order;
- a delivery from stock for an order;
- a file of a quotation or an order.

The Convex deploy of a plain revert then fails, and the web build stops with it.
**Fix forward.** Going back is a piece of work, not a click. The revert has to
keep these, so the database still fits:

| Keep                                                                      | Why                                             |
| ------------------------------------------------------------------------- | ----------------------------------------------- |
| `convex/schema.ts`, `convex/lib/schemaPolicy.ts`                          | They name the sales tables                      |
| `convex/sales/`: `schema.ts`, `ordersSchema.ts`, both `validators` files  | The tables the other rows point at              |
| `convex/model/sales/`                                                     | Those files read their lists of values there    |
| `convex/model/authorization/`: `featureRegistry`, `navigationPermissions` | `convex/model/sales/` reads the rights there    |
| `convex/stock/schema.ts`                                                  | Job without a day, job and delivery of an order |
| `convex/customers/schema.ts`                                              | File state `SALES`                              |
| `convex/customerLine/schema.ts`                                           | LINE messages of quotations                     |

That is still not enough to deploy. The old code takes a job's day as always
there and no longer type-checks, and the deploy checks types: `customers/due.ts`,
`dashboard/`, `lib/dailyHistory.ts` and `stock/` must each handle a job without a
day first.

And before the revert, while the new version still runs, give every open job
without a day a day. The old screens show such a job wrong, and an old print
station stops on it.
