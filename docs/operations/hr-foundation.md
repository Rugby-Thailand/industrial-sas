# HR: organization, time, requests and payroll

This page describes HR: what it implements, what it defers, how it stays
compatible with existing data, how to test it, and its known limits.
The research specs are archived in [`docs/plans/hr-parity/`](https://github.com/Rugby-Thailand/industrial-sas/tree/c62834f568d244288f51e650105f4298094641bc/docs/plans/hr-parity).

## Implemented

- **Company and organization (S01).** Company profile (Thai/English name,
  13-digit tax ID, address, bank accounts, logo with revision fencing),
  Revenue Department branches with Social Security employer accounts,
  departments, positions and position levels. Employees reference branch,
  department, position, level and supervisor. Payslip downloads carry the
  company employer block.
- **Work rules (S02).** `workRules` holds dated rule versions (lateness,
  early leave, absence scoring, overtime, clock-in evidence and reminders).
  The older work-condition settings on the LEAVE policy stay stored and inert.
- **Employee profile, payment and lifecycle (S03).** Personal, contact and
  emergency details; private payment details (masked outside the authorized
  editor; audit stores no values); probation confirmation, offboarding
  (resignation/termination with reason and last working day) and
  reinstatement as dated employment intervals with an event history.
- **Fixed shifts and dated roster (S04).** Up to 99 named fixed shifts per
  workplace, and a dated roster of SHIFT/OFF/Clear for up to 50 employees ×
  31 days (1,550 cells) in one atomic, revision-checked save. A save holds the
  days of one month. Assigned dates snapshot the shift version. Live plans
  (Today, period preview, paged draft view, staged close) use: recorded day,
  then site holiday, then dated assignment, then the weekly schedule. The
  roster is read 50 people at a time; a read without a page size refuses a
  workplace with more than 50 eligible employees.
- **Shifts page.** `/hr/shifts` shows one week. HR taps days, a name (that
  person's working days) or a date (everybody), then a shift, Off or Usual.
  Usual clears the day back to the weekly hours. Each change is saved at once
  and has an Undo. A week that touches two months is saved as one command per
  month. A locked day says why when it is tapped, and a worked day opens its
  correction, which previews and then recalculates. People per shift are
  counted only when everybody in the department is on the page. The Repeat
  view applies a cycle to at most 50 people and 62 days, skips locked days and
  has no Undo. `/hr/roster` redirects here; the shift list is on
  `/hr/settings/shifts`.
- **Company holidays.** `/hr/holidays` shows everybody the year of their own
  workplace, the next holiday first. A workplace's own dates (`hrHolidays`) are
  the one list; single dates and whole years write to the same rows. HR sets a
  year with `holidayYear.save` for up to 20 workplaces at once, after
  `holidayYear.plan` showed what it adds, moves, renames and removes. Dates in a
  closed month, and changes the person has no right to, stay as they are and are
  named; a holiday that cannot leave a closed month stays, and its new date is
  added next to it. Each list has a fingerprint, which saving and Undo send
  back: a list changed by somebody else in between is refused
  (`HOLIDAYS_CHANGED`). A holiday moves to a substitute day by itself only when
  `holidayYear.workdays` knows that nobody at the chosen workplaces works on its
  weekday; somebody without a weekly schedule makes that unknown, and then it
  stays. For the leave policy a substitute counts as Labour Day only when nobody
  at the workplace works on 1 May. Years outside 2000–2200 are refused; rows
  saved with such a year before are listed on the page to be removed. The usual public holidays are in
  `convex/model/hr/thaiHolidays.ts`. Add the dates of the moon holidays there
  each year from the Bank of Thailand's announcement; until then the page asks
  for them.
- **Leave from day one.** `/hr/settings?section=leave` shows the leave days,
  filled in with the [least the law gives](#leave-days-and-the-law), a start date
  and one button (`leaveRules.save`). Nothing is written per person, so it takes
  the same time for any number of people and may be sent twice. A balance follows
  from the rules, the person's start date and the days HR counted
  (`convex/model/hr/leaveStart.ts`); the first request writes it to the ledger
  (`leaveOpening.openYears`), and unused annual days go on into the next year.
  Somebody added later needs no extra step. Until a request or a stored balance
  uses the rules, HR may correct them freely down to the law's minimum;
  afterwards days can only go up (`LEAVE_RULE_LOWER`), so nobody loses a day they
  used or asked for. Missing holidays, working days or approvers are named on the
  page (`leaveChecks`) and stop nobody else; it looks at 500 people at most and
  says so when that is not everybody.
- **Which leave years give days.** A leave year gives all its days when the person
  worked here on any day of it, as for everybody who starts or leaves in the
  middle of one. A year without any work, between leaving and coming back, gives
  none and only passes on the annual days that were left. Annual leave counts
  its years from the first hire date, also after a return. Days that rose during
  a year belong to that year, also when nobody opened the app until later.
- **Days used before.** `?section=leave-used` is one table with annual, sick and
  personal days per person (`leaveUsed`), saved up to 50 people at a time. It is
  optional and can be done later. An empty field is never read as 0: that balance
  says "not counted before (date)" to HR, to the approver and to the person. A
  number may not exceed what is still free, so taken and requested days stay.
  When the first day moves, days counted for the old date no longer hold, and the
  person is "not counted" again; days from earlier years stay.
- **Balances typed one by one before leave was on** (`leaveTyped`). They stay in
  the ledger. The year the first day falls in is opened from the rules when only
  an earlier year was typed, with the unused annual days of that year. A balance
  typed for the same year before the first day counts as unfinished: the table
  shows it as "1+", one or more, until HR confirms or corrects it. One typed on the last
  day before the start is complete but can be corrected. With two typed annual
  years, the next renewal moves the unused days of the first into the second.
  Only days typed beyond the second year's own days are taken as moved already;
  otherwise they are added, so the person never loses them, and may get a few
  days twice if HR had put them into the typed number without saying so.
- **News switch.** `?section=notices` turns News on or off, for everybody or for
  chosen workplaces, with or without a confirmation of reading (`newsSwitch`).
- **Start list.** Today lists what a company still needs, at most five lines:
  people, clock-in, shifts, holidays (next year's from December) and leave.
  `startList.current` answers only the steps the reader may do, and Today shows
  nothing once all are done.
- **Adding one person.** The form asks for the name, start date and code, the
  workplace when there are several and the shift when there are two or more.
  The rest is folded away. `employeeSave` takes `assignLater` for a new person
  only, so a department or position the company requires may follow on their
  page, where every later save asks for it.
- **People from a file.** `/hr/employees?mode=file` reads a CSV in the browser
  ([peopleFile.ts](../../src/features/hr/people/peopleFile.ts)): UTF-8 or the
  older Thai encoding, comma, semicolon or tab, Buddhist years, Thai or English
  column names. It shows everything it converted. `employeeBulk.importPreview`
  checks the file in parts of 50, and nothing can be saved while a row is wrong.
  `importEmployees` then saves only new and changed people, part by part. A part
  is all or nothing and keeps its request ID until it is answered. Nothing stays
  in the browser: after a reload, choose the same file again and saved people
  show as "the same". Excel workbooks are refused with how to save as CSV.
  The preview gives each person's versions and the import sends them back: a
  part with somebody whom a colleague changed since is refused as a whole and
  names who (`EMPLOYEE_STALE`). Only cells that differ from what is stored, after
  the same cleaning as a save, are checked and saved.
- **The list as a file, and many people at once.** `exportEmployees` gives every
  person the reader may see; personal details need `hr.private.read` and are
  audited. The file can be imported again. `update` changes the department,
  position, level or supervisor of up to 50 ticked people.

- **Month of a team.** `/hr/team?view=month` shows a page of people with one
  mark a day (`timeResults.board`) and how many people are late, absent, on
  leave or have something to fix (`timeResults.summary`). A chip chooses people;
  their row keeps the whole month. The summary refuses more than 3,100 days or
  200 people (`LIMIT_EXCEEDED`): the page then shows the list without numbers.
  It covers a month, or up to 31 days such as a pay period, and never asks for a
  day to come. It replaced the list of past days: `?view=days` opens it on the
  last 31 days with who has something to fix.
  `timeExport.download` writes one CSV a kind in parts of 20 people; the page
  joins them and saves nothing when a part fails. The server's file keeps codes;
  the page puts words in the reader's language in their place, and keeps codes
  such as `00123` or `MAR-1` as text for a spreadsheet (`team/readableFile.ts`).
  A file holds everybody the reader sees on the page and everybody their export
  right covers (`exportScope` in `reach.ts`); `timeExport.covers` counts them, so
  the download window can say when that is more people than the page shows. For
  somebody whose leave the reader may not see, the Leave file has the number of
  days and hours without the kind; leave HR entered from paper has none either. Leave by the hour counts as leave and leaves
  the day on time or late (`hasChip`); files tell whole days from part days.

## Implemented without screens

The modules below are complete commands and queries with tests. No screen calls
them yet, so the [operator list](../../scripts/ci/public-convex-operators.json)
names each one until the HR screens add a caller.

- **Requests and approvals.** `requests`, `requestReads`, `approvalFlows` and
  `requestKinds/` run overtime, off-site work, holiday change, shift change,
  shift swap, expense and advance requests through one engine with delegation,
  resubmission and cancellation. `leaveFlow` gives leave the same steps.
- **Time.** `clockPlaces` and `clockDevices` add places, QR codes, selfies and
  imported device punches. `overtime` and `dayResults` turn closed and open days
  into results; the month of a team shows them (above). `shiftPatterns` and
  `recalculate` plan and re-plan days. `holidayCalendars` keeps named calendars
  with their own work times and pay; no screen makes one.
- **Payroll.** `payrollRuns` calculates, confirms and reopens a run in chunks;
  `payrollPayments` records results, `payrollFiles` writes CSV datasets and
  `payrollSlips` shows a payslip to its owner. Inputs are `salary`, `payItems`,
  `bonuses`, `payAdjustments`, closed attendance and approved overtime.
- **People.** `claims`, `claimPayments`, `warnings`, `employeeDocuments`,
  `lifecycleSchedules`, `leaveSettlements` and `peopleReports`.

`tests/integration/hr-backend/month-end.test.ts` runs one month through the real
commands, from clocking to an opened payslip. Start there.

### Payroll rules worth knowing

- Amounts are whole satang. By default a day's overtime comes from the approved request and
  the recorded time, whichever is shorter.
- A run pays only from closed periods. Confirming recalculates every row and
  returns the run to draft when anything changed (`PAYROLL_STALE`).
- A period that a confirmed run paid from cannot be revised
  (`PERIOD_USED_BY_PAYROLL`). Reopen that run first; a paid run cannot reopen,
  so later corrections go into the next payroll as one-off pay.
- Leave marked by hand has no request to say whether it is paid. It blocks that
  employee (`LEAVE_PAY_UNKNOWN`) until `leavePay.save` states the percentage.
- A pay figure leaves the server only through an audited command built on
  `convex/hr/payAccess.ts`: it checks for a recent sign-in, reads, and records
  who opened whose pay in `hrPayViews`, also when a request is repeated. A
  query answers states and counts and may not answer an amount. A new command
  that shows pay belongs on `payCommand`, and its screen on `useFreshAccess`
  (`src/features/hr/useFreshAccess.ts`), which keeps nothing in the live query
  cache and hides amounts when the page is left.
- Access administrators read `hrPayViews` under History on the Access page. One
  look at a person counts once in ten minutes for each kind of figure.

- `/hr/payroll` shows one month and drives its run: the server works in short
  steps and the page asks for the next one, so an interrupted calculation goes
  on from where it stopped. It opens on the month in hand: the newest one until
  every half of it is paid, or approved while the company does not pay from here.
  `payrollReads.month` answers where the run stands, `payrollReads.changes` whose
  pay differs from last month. The comparison is worked out while the run
  calculates (`convex/hr/payrollCompare.ts`). It names the first 200 people who
  are not in the run any more and the first 100 who still owe money, and counts
  the others.
- How the company pays is `hrPayrollSettings`, on `/hr/payroll/settings`. No
  answer has a default: until it is saved, nothing calculates
  (`PAYROLL_SETTINGS_REQUIRED`). Two answers are fixed, also in the server
  (`FIXED_SETTINGS`): whoever calculates cannot approve, and staff see a payslip
  once it is recorded as paid. Saving anything else is refused
  (`PAYROLL_SETTING_INVALID`), and what was stored before counts as the fixed
  answer.
- A run starts the day after the last approved run for everybody and ends on the
  cut-off (`convex/hr/payrollDates.ts`, `payDates`). A new cut-off therefore
  makes one month longer or shorter and leaves no day out. The settings page
  shows the dates before they are saved, and refuses a cut-off that leaves no
  day to pay (`PAY_DAYS_NONE`). A run that is not approved moves to the new
  dates when somebody calculates it again; it stays the same run, with the same
  people left out.
- The pay day comes from the settings too, and a new one reaches a run when it is
  calculated again. Whoever prepares the run can set its own day
  (`payrollRuns.update`, `ownPayDate`), which then stays; setting the company's
  day again makes the run follow the settings. Tax goes by this day.
- Employed days that no approved run paid stand on the next run by name
  (`convex/hr/payrollUnpaidDays.ts`, `hrUnpaidDays`), from the first day the
  company's payroll here covers. The run is not approved (`PAYROLL_DAYS_OPEN`)
  before whoever prepares pay has settled each of them (`payrollUnpaid.settle`):
  paid in this run, paid in a run of their own, or nothing owed with a reason
  that is kept. Somebody left out again is not asked about; the days come up in
  the next run that covers the person. A run for chosen people takes the dates of
  the company's own run of that month and is a page inside its month
  (`?month=…&run=…`).
- An approver confirms a calculated run or gives it back with a reason
  (`payrollRuns.sendBack`). The reason stands on the payroll page and in the
  history, not in the notice (`PAYROLL_SENT_BACK`), and opens without a recent
  sign-in: the form asks to write no amount. `reopen` does the same for a
  confirmed run until somebody is paid or a run approved since was worked out on
  it (`laterApproved` in `convex/hr/payrollDates.ts`): a later half or month, or
  an earlier month's own run for some of the same people in the same tax year.
- Pay for days after somebody's last day, because that day was entered too late,
  is not taken back. The next company run names the person and the days
  (`convex/hr/payrollPastEnd.ts`, `paidPastEnd`), without an amount.
- A downloaded bank file is kept with its run (`hrBankFiles`,
  `convex/hr/payrollBankFiles.ts`): who made it, when and for how many people. A
  person keeps every file they stand in (`bankFileIds`), so payments are recorded
  by file. Another file is refused (`PAYROLL_BANK_FILE_EXISTS`) until the request
  names the newest one it comes after (`afterFileId`). A repeated request gives
  the same file, or none when other people would stand in it now.
  Until somebody states that the bank did not pay it, the run cannot be opened
  again (`PAYROLL_BANK_FILE_MADE`). The statement, its reason and who made it stay
  with the file, which then counts as withdrawn; the next approver sees it.
- An account changed after the approval stands on the run by name. The bank file
  leaves that person out until an approver approves it again
  (`payrollBankFiles.approveAccounts`), with the version of the account they saw.
  Nobody approves it who calculated the run or saved the account since the
  approval, last or not (`convex/hr/accountEditors.ts`, from the audit history).
- Payments are recorded by how people are paid: those in the bank file, then
  cash, people without an account and people with nothing to pay, by name.
- The files of a confirmed run are read in parts. The page saves the bank file
  and the register only when the parts add up to the run (`runFile.ts`).
- Staff find every payslip of their own at `/hr/payslips`: those calculated here
  (`payrollSlips.self`, `open`) and the imported files (`payslips`), one row a
  month. Neither list holds an amount. Import stays, for old months and as the
  way back.
- `hr/access:display` answers `payslips: { own, files }`, whether each payslip
  page has something for the member (`payslipReach.ts`). Menus, the phone's bar,
  Home and search leave an empty one out (`payslipsOff` in `navigationHr.ts`);
  its address still opens.
- Without `hr.payroll.read`, a member with `hr.payslips.manage` finds the same
  address as "Payslip files" (`payslipOverview.overview`, counts only): the
  people sent theirs and those still waiting, over every file of a month.

### Turning it on

- `hr.payroll.*` comes with the built-in roles Payroll officer and Pay approver,
  or a custom role. Seeded roles cannot be edited and nobody can assign a role to
  themselves, so this needs a second access administrator.
- Salaries, payroll and payslips open only with
  `HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED=true` and a recent sign-in. The server
  reads that from Clerk's token: its `convex` JWT template must carry the claims
  `fva` and `sid`. Without them every amount stays locked
  (`REVERIFICATION_REQUIRED`), also right after somebody signed in again. Check
  the template before turning the switch on. Clock QR codes need `HR_CLOCK_CODE_KEY` (32 characters or more).
- Paying from here is off for every organization: the bank file and
  `payrollPayments.record` refuse with `PAYROLL_PAYMENTS_OFF`, also for a repeated
  request. Compare two whole months with the payroll that pays people now, outside
  the app, and write a reason for every difference. Confirm the first month
  before calculating the second, because tax builds on the confirmed months.
  Once whoever runs payroll accepts both and an accountant has gone through
  [their list](payroll-accountant-check.md), an operator switches it on for that
  organization, and off again with `"enabled": false`:

  ```sh
  npx convex run hr/payrollProvision:setPayments '{"orgId":"<organization>","enabled":true}'
  ```

  The register, the social security and tax files and the fund file stay open:
  the comparison and the accountant need them. While payments are off a run ends
  at "confirmed", and nobody gets a payslip from it.

- External request notifications stay off unless `HR_EXTERNAL_NOTIFICATIONS=on`.
  A channel names a deployment variable `HR_NOTIFY_<ORG ID>_<NAME>`, with the
  organization ID in capitals, so a tenant can only use its own credentials.
- Leave without approval steps tells approvers nothing new until HR saves a
  switch for the event (`requestEvents.saveSwitch`).
- Two crons run: `peopleJobs.dispatch` daily at 00:30 Bangkok and
  `clockReminders.dispatch` every 15 minutes. Reminders do nothing for a tenant
  until it saves the matching settings.
- **Inviting.** The Access tab of somebody without an account, and the bar for
  ticked people in the list, invite them by email. It takes both `peopleManage`
  and the right to give the basic roles. The browser asks our own route
  `/api/hr/invitations` (`src/lib/invitations`), since only the Next server
  holds the Clerk key: `invitations.begin` opens an `hrInvitations` row, Clerk
  mails the invitation, `invitations.settle` keeps what Clerk said.
- The invitation carries one thing, the ID of that row, in Clerk's
  `publicMetadata`. Clerk copies it to the membership, and the
  `organizationMembership` webhook brings it back. `invitationJoin.joined` then
  links the account to the employee of that row and gives `HR_EMPLOYEE` and that
  person's workplace, acting as whoever invited. A row works once, so a repeated
  or late message changes nothing. If something stands in the way, the row says
  why (`UNLINKED`) and HR links them with one press once it is solved.
- The address is kept only while the invitation is open, and never in history.
  One that ran out or failed keeps it for seven days, so HR can send it again;
  then the daily job clears it (`peopleJobs`, step `INVITATIONS`).
- Only an active member counts as an account. Somebody hired again whose
  account was removed can be invited again, and the new account takes the place
  of the old one. A link to an active account is never replaced.
- Whoever has a last day that has passed cannot be invited or come in, also
  while that leaving is not saved yet.
- Clerk decides who can be invited. Today that takes an email address. People
  without one need Username or Phone sign-in switched on in Clerk first, and the
  invitation would have to be built for it. Clerk's limit of members for each
  organization counts open invitations too. The email itself is Clerk's own
  template, changed in its dashboard.
- **Leaving.** "Last day" on a person's Job tab sends one command,
  `employeeProfile.recordEmploymentEvent`. A day before today is saved at once.
  Today or later becomes an `hrLifecycleSchedules` row that the daily job
  carries out the day after, and that HR can change or take back
  (`plannedChanges`). `leaving.preview` counts what it brings about.
- HR access ends by itself after every leaving saved this way
  (`separation.endsAccess`), `leaverAccessDays` after the last day. That takes
  the HR employee and supervisor roles. HR officer, HR manager, the two payroll
  roles and custom roles stay: the person's page and the Access page say so.
  Older leavings end only if HR once chose a `leaverAccessFrom` date.
- A last day is refused while approved leave or recorded work lies after it.
  Leave approved later shows on the person's page at once, before the day comes.
- A planned leaving that cannot be saved is shown as failed, or tried again each
  night while a pay period is closing or a shift is still open. Access ends on
  its normal day all the same (`peopleJobs.endUnsavedAccess`), once. Only a last
  night shift that is still open gets one more night, to clock out.
- The roles that go this way are kept with the leaving (`endedRoles`). Taking it
  back, or entering a new day that is still ahead, gives exactly those back if
  whoever does it may give the basic roles; else the page says that access has
  ended and opens the Access tab. New requests skip an approver who has left.
- An end date on the job form only stops clocking in and attendance. It takes no
  access; the person's page says so once it has passed.
- An organization from before the built-in roles HR officer, Payroll officer and
  Pay approver gets them only from `authorization/builtinRoles:seed`, run after
  `authorization/hrSplit:backfill` and a clean `verify`. Only a new organization
  gets them by itself; an identity sync adds none. Nobody holds a new role until
  somebody gives it.

## Settings

`/hr/settings` lists every rule with its value now; `?section=<key>` opens the
page behind a row ([hrSettingsSections.ts](../../src/lib/hrSettingsSections.ts)
names them). The list opens for whoever keeps the rules, the shifts or the two
basic roles, and shows each of them only the pages they may use. Its values
come from one query, `settingsOverview.current`.

- **Dated rules.** Lateness, overtime rates and clock reminders are one record
  per start date (`workRules`). A page changes only its own part and sends the
  rest back unchanged, with the version it loaded
  ([DatedRules.tsx](../../src/features/hr/settings/DatedRules.tsx)). The usual
  start is the first of next month. A past date asks first, and closed periods
  keep what they had. Overtime and reminders need lateness set first, because a
  record cannot exist without it.
- **Approval steps** have no date: a request keeps the steps it was sent with.
- **Clock places.** "Only at these places" is refused while no place is on.
  A QR place shows a code that changes every 30 seconds, so it needs a screen at
  the gate; a printed code stops working within a minute. "Use where I am" needs
  `geolocation=(self)` in the `Permissions-Policy` header.
- **Fingerprint devices** are a register and the numbers people have on them.
  Punches still arrive through `clockDevices.importPunches`, which has no screen.

### Leave days and the law

The defaults (`thailandDefaults`) are the minimum of the Labour Protection Act,
checked on 28 December 2026. A company may give more, never less.

| Leave                  | Default                      | Law                                                                  |
| ---------------------- | ---------------------------- | -------------------------------------------------------------------- |
| Annual, after one year | 6 working days               | s. 30 [1]                                                            |
| Annual, first year     | 0                            | s. 30 lets the employer give days in proportion; it does not have to |
| Sick                   | as long as ill; 30 days paid | s. 32 and 57 [1]                                                     |
| Personal               | 3 days paid                  | s. 34 and 57/1, Act No. 7 [2]                                        |
| Maternity              | 120 days, 60 paid            | s. 41 and 59, Act No. 9 [3]                                          |
| Partner gives birth    | 15 days paid                 | Act No. 9 [3]                                                        |
| Care of a sick newborn | 15 days at 50% of wages      | Act No. 9 [3]                                                        |
| Military service       | 60 days paid                 | s. 35 and 58 [1]                                                     |

1. [Ministry of Labour: rights of employers and employees](https://www.mol.go.th/employee/สิทธิหน้าที่นายจ้าง-ลูกจ้าง)
   and [Labour Protection Act](https://www.labour.go.th/index.php/hm7/56-2011-06-02-03-42-46)
2. [Labour Protection Act No. 7](https://www.mol.go.th/wp-content/uploads/sites/2/2019/07/labour_2541_7.pdf)
3. [Labour Protection Act No. 9](https://ratchakitcha.soc.go.th/documents/89818.pdf),
   Royal Gazette 7 November 2025, in force from 7 December 2025

A bill for ten annual days was still a draft on that date. When a law changes,
update `thailandDefaults`, `floors` and `POLICY_SOURCES` in
`convex/model/hr/policy.ts` together.

## Locks and integrity rules

A roster date refuses changes when it has recorded attendance, a frozen plan,
an active leave claim, falls outside employment, or is covered by a CLOSED or
CLOSING period (`PERIOD_CLOSED` / `HR_PERIOD_CLOSING`). While a site has a
staged close in progress, employee saves and lifecycle changes on that site
are refused with `HR_PERIOD_CLOSING`. A staged close also discards its build
if a roster row on the site changed after its snapshot. Leave approval refuses
dates that employment no longer covers.

## Paged lists and what they cost

The database is far from the people who use it, so a list is slow when a screen has to ask many times, not when one answer reads many rows. `hrScanPage` ([pagination.ts](../../convex/hr/pagination.ts)) reads one chunk a request:

- `match` runs one row after another and should cost no read of its own. `prepare` names the document it needs, and a chunk's are read together.
- `keep` is the costly rest of matching, such as working out somebody's day. It runs `concurrency` at once, on the rows `match` let through.
- `timePage` takes `leavesOut`: `NOBODY` works out only the people a page shows, `MOST` looks at more people in each request. A list where one person can cost very many reads, such as overtime, sets `atMost`.

[hr-people-read-cost](../../tests/integration/hr-people-read-cost.integration.test.ts) holds the number of requests and reads at 130 people. Within one query use `createQueryDocumentReader` and `memoizeLookup` instead of a `Map` of promises.

## Workplace terminology

HR calls an employee's `warehouseId` site its **Workplace** (Thai
สถานที่ทำงาน). Storage pages keep **Warehouse** (คลังสินค้า). The legal
company **Branch** (สาขา) is the separate `hrBranches` record. Each HR page
chooses its workplace in-page; the sidebar's storage warehouse selector does
not scope HR, so the shell hides it on `/hr` routes.

## Compatibility and permissions

- New tables are additive; no existing field is removed. Legacy employees
  without lifecycle fields keep their stored status and stay editable, and
  callers that omit new fields never erase them (only an explicit empty value
  clears).
- HR admin functions require the permission of their area (`HR_PERMISSION` in
  `convex/model/authorization/navigationPermissions.ts`) and the actor's site
  scope; other tenants and out-of-scope sites read as not found. Personal and
  payment details need `hr.private.read` and never reach registry lists or
  audit payloads.
- `hr.admin.manage` was split into those permissions. No function asks for it.
  A role without `hrSplitAt` that stores it holds all of them
  (`convex/model/authorization/roleSplits.ts`).
- No built-in role that can give roles holds a payroll permission. Payroll
  functions refuse a member who is limited to some workplaces, and each payroll
  file needs the permissions of what it shows (`FILE_CODES` in
  `convex/hr/payrollFiles.ts`).
- `hr.period.export` without `hr.period.close` reads published period versions
  only (`convex/hr/periodReading.ts`).
- Built-in roles are named on screen from their key (`roleLabel` in
  `src/features/access`); the stored name is not shown and stays as it was.
- Employee editor writes recover by request ID after reload without
  replaying private drafts; an expired write shows as unconfirmed (FENCED).
- `staging/hrDemo` local-test mutations are internal and refuse outside the
  local bootstrap organization.

## Deferred

All screens for the section above; payslip PDF and email; Excel and PDF reports;
the bank's, Social Security Office's and Revenue Department's own file formats
(the CSV files hold the data, not the accepted layout); fingerprint vendor
protocols; deletion of old clock selfies; Thai province and district master
data; and multi-company tenants (S01-05). Whether site holiday or weekly-schedule
edits after a leave submission should be refused is an open product decision;
today approval records the captured plan.

Known limits for the screens round: an approver's own lane and the leave
approval queue read their 100 oldest items and report `complete: false` past
that, with no cursor yet; the social security rate and wage ceilings and the
tax brackets are dated constants in `convex/model/hr/payrollStatutory.ts`, so a
change in the law needs a deploy.

## Tests

```sh
pnpm exec vitest run --project integration tests/integration/hr-parity \
  tests/integration/hr-backend \
  tests/integration/hr-work-rules-policy.integration.test.ts
pnpm exec vitest run --project unit --project a11y src/features/hr src/components/shell
pnpm lint && pnpm typecheck
```

`pnpm test:e2e:hr:local` runs the opt-in real-browser suite against a local
Clerk test session and Convex; see `tests/e2e/hr-local/README.md` for setup.

## Evidence and known limitations

- Integration and component suites above pass on the merged tree (see the PR
  description for counts).
- The 2026-11-04 local preview audit for PR #124 completed 82 distinct
  desktop/mobile Chromium cases: the latest relevant executions have 81
  passes and one no-action mobile clock skip. These are bounded groups, not
  one uninterrupted suite; the earlier failed attempts remain in private
  evidence. All 30 employee/lifecycle/recovery and four authenticated role
  cases passed. The roster month field was also visually checked in Thai on
  desktop and mobile after widening it to show the full year.
- Leave readiness was checked both with the retained active policy and in a
  fresh inactive database. Real submission, reservation and roster claim
  locking passed on a small fresh site. Approval by a separate reviewer is
  still untested: the single authorized test identity correctly receives
  `SELF_REVIEW`. Original local data was restored byte-for-byte afterward.
- The audit used real local Next/Convex and Clerk TEST authentication, not a
  remote PR deployment. Physical devices and full Thai workflow coverage are
  outside this evidence. See the PR for current CI and exact source commits.
- A pending leave request whose dates fall outside employment after
  offboarding cannot be approved; it stays reserved until withdrawn.
- Write recovery is fenced by actor, tenant and operation, not by employee.
