# Payroll: what an accountant checks before anybody is paid

The calculation follows the rules below. Nobody has confirmed yet that they are
right for this company or that the rates are the current ones, so no screen says
so. Keep `hr.payrollPayments` off until an accountant has gone through this list
and two whole months match the payroll that pays people now
([Turning it on](hr-foundation.md#turning-it-on)).

Rates and limits are constants in `convex/model/hr/payrollStatutory.ts`; the
arithmetic is `convex/model/hr/payrollCalc.ts`. A change needs a deploy.

## Social security

- 5% from the employee and 5% from the company, on a wage from ฿1,650 to
  ฿17,500 a month from January 2026, ฿20,000 from 2029 and ฿23,000 from 2032.
- One side's contribution rounds to the whole baht, 50 satang up.
- What counts as wage: salary less unpaid time, and each allowance or one-off
  marked as counting. Overtime does not count.
- Somebody without saved tax and social security details is treated as insured.
  The pay run says how many people that is. A person who is not insured under
  Section 33 needs their details saved first.

## Tax

- The yearly brackets (0% to ฿150,000, then 5% to 35%), expenses at half the
  income up to ฿100,000, and an allowance of ฿60,000 until a person's own
  allowances are saved.
- The year's salary is projected and its tax spread over the pays that are left.
  Overtime and bonuses carry their whole extra tax in the month they are paid.
- The tax month and year follow the pay day, not the days worked. December paid
  in January is income of the new year. Whoever prepares a run can set its pay
  day until it is approved, and the page says when that changes the tax year.
- Paid twice a month, both halves carry the company's one pay day until somebody
  sets another for the first half. Check that each run shows the day the money
  really goes out.
- Income, tax, social security and fund savings from before the first month here
  must be entered for each person, else the projection starts from zero.
- A person without saved details is taxed automatically.

## Provident fund

- The percentage is taken from salary less unpaid time, on membership days only,
  never from overtime or allowances. Savings lower the taxable income up to
  ฿500,000 a year. Check both percentages, the vesting rules and the fund's file.

## Salary and time

- An hour is the monthly salary ÷ the company's days in a month ÷ its hours in a
  day. Both numbers are the company's own answers.
- A part month pays the calendar days employed out of the days in the period.
  Unpaid absence and leave are cut by the company's days in a month instead.
- After a change of cut-off the first month is longer or shorter once. Each added
  day pays the monthly salary ÷ the company's days in a month. A shorter month
  pays its days out of the days it usually has. Allowances that come every month
  follow the same rule. Check that this is what the company agreed with staff,
  and what it means for social security in that month.
- Paid twice a month, somebody who leaves in the first half gets their final pay
  with it: their days, their part of the monthly allowances, the repayments due
  and the month's tax. An allowance for no absence or lateness looks at the whole
  month, not at one half.
- Days an earlier month missed, because somebody was entered late or left out,
  are paid with the next run or in a run of their own. Each day earns what its own
  month would have paid. With the next run they count as wage of that month, for
  social security and its limit; in a run of their own they count for the month
  they belong to. Tax follows the pay day in both. Check which of the two is right
  for social security, and whether the return of the earlier month needs a
  correction.
- A last day entered after days past it were paid takes nothing back by itself. The
  next run names the person and the number of days. Decide how the company
  recovers that money, with the tax and social security already sent for it.
- Overtime rates come from the approved overtime. Check which hours count as
  workday overtime, holiday work and holiday overtime, and at which rate.
- Lateness takes nothing from the salary. It only ends an allowance that is for
  perfect attendance.
- A day-paid person is paid for public holidays that are not planned work days.
- Repayments never take the pay below zero. In a final pay, those brought forward
  stay within one fifth of it (Labour Protection Act, Section 76).
- Final pay: unused annual leave has its own server command
  (`leaveSettlements`), without a screen yet. Notice and severance are not worked
  out at all; they would be one-off pay, with their own tax rules to check.

## Files

- Bank, register, social security, ภ.ง.ด.1, ภ.ง.ด.1ก, 50 ทวิ and fund files are
  plain CSV with the figures. They are not the layouts that the bank, the Social
  Security Office or the Revenue Department accept.
- Check due dates and who sends each one. The app reminds nobody.

## Payslips

- A payslip shows each amount, the net pay, the period and the pay day. Check
  whether the company must also show its name and tax number, or give a PDF:
  payslips calculated here have none.
- An imported payslip shows what its file says. Nothing is calculated again.
  It gives the pay day of the file, never “paid”: no payment is recorded for it.
