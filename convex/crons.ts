import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.daily(
  "expire temporary credentials and replay cache",
  { hourUTC: 3, minuteUTC: 0 },
  internal.operations.temporaryRetention.dispatch,
  {},
);
crons.interval(
  "backfill derived zone occupancy where not ready",
  { hours: 1 },
  internal.storageLayouts.zoneOccupancyBackfill.sweep,
  {},
);
crons.interval(
  "build warehouse catalogue totals where not current",
  { hours: 1 },
  internal.finishedGoods.totalsBackfill.sweep,
  {},
);
crons.interval(
  "backfill derived search indexes where not ready",
  { hours: 1 },
  internal.finishedGoods.searchIndexBackfill.sweep,
  {},
);
// Only a rollback to code that does not maintain the search indexes leaves
// writes for this to repair (convex/lib/searchReadiness.ts), so a half-hourly
// pass is enough; run `reconcile` or `invalidate` by hand after a roll-forward
// for exact results sooner.
crons.interval(
  "reconcile derived search indexes with unmaintained writes",
  { minutes: 30 },
  internal.finishedGoods.searchIndexBackfill.reconcileSweep,
  {},
);
// 00:05 Bangkok: carry unchanged zones into the day that just ended.
crons.cron(
  "carry zone occupancy history forward",
  "5 17 * * *",
  internal.finishedGoods.dailyHistorySweep.sweep,
  {},
);
crons.interval(
  "delete abandoned job ticket uploads",
  { hours: 1 },
  internal.finishedGoods.attachments.dispatchCleanup,
  {},
);
crons.interval(
  "delete abandoned customer document uploads",
  { hours: 1 },
  internal.customers.documents.dispatchCleanup,
  {},
);
// 02:30 Bangkok: re-check Staff LINE rich menus and re-link linked people.
crons.cron(
  "reconcile staff LINE rich menus",
  "30 19 * * *",
  internal.staffLine.menus.reconcile,
  {},
);
// 03:00 Bangkok: delete chat text, Staff LINE routing rows and link attempts
// after 30 days.
crons.cron(
  "delete staff LINE chat text after 30 days",
  "0 20 * * *",
  internal.chat.retention.dispatch,
  {},
);
// 03:30 Bangkok: delete messages of customers' LINE chats after 2 years, chats
// nobody linked and event ids after 30 days, and files nobody sent.
crons.cron(
  "delete old customer LINE messages and events",
  "30 20 * * *",
  internal.customerLine.retention.dispatch,
  {},
);
// 00:15 Bangkok, after the day's reference rates: USD/THB for agent spend.
crons.cron(
  "fetch the USD/THB rate for staff LINE agent spend",
  "15 17 * * *",
  internal.chat.usdThbRate.refresh,
  {},
);
// 00:30 Bangkok: apply planned employment changes, warn about expiring
// documents and end the HR access of leavers.
crons.cron(
  "run daily HR people changes",
  "30 17 * * *",
  internal.hr.peopleJobs.dispatch,
  {},
);
// Remind staff who have not clocked in or out; only where the work rules ask.
crons.interval(
  "remind staff about missing clock-ins and clock-outs",
  { minutes: 15 },
  internal.hr.clockReminders.dispatch,
  {},
);
export default crons;
