import { vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import * as periodClose from "../../convex/hr/periodClose";
import * as periods from "../../convex/hr/periods";
import * as self from "../../convex/hr/self";
import * as workRules from "../../convex/hr/workRules";
import { HR_USER, hrRequestId, hrWorld, ready, saved } from "./hr-backend";

/** Bangkok wall time on 2026-12-<day>; the 21st is a Monday. */
export const at = (day: number, hour: number, minute = 0, second = 0) =>
  Date.UTC(2026, 11, day, hour - 7, minute, second);
export const dec = (day: number) => `2026-12-${String(day).padStart(2, "0")}`;
export const range = (from: number, to = from) => ({
  from: dec(from),
  to: dec(to),
});

type Call = Awaited<ReturnType<typeof hrWorld>>["call"];
type PageAnswer<Row> = {
  ok: true;
  status: "ready" | "scanning" | "reset";
  page: Row[];
  isDone: boolean;
  continueCursor: string;
  scanCursor?: string;
};

/** Every row of a paged HR list. */
export async function everyPage<Row>(
  call: Call,
  subject: string,
  fn: never,
  args: Record<string, unknown>,
): Promise<Row[]> {
  const rows: Row[] = [];
  let next: Record<string, string> = {};
  for (let guard = 0; guard < 50; guard += 1) {
    const page = ready(
      (await call(subject, fn, { ...args, ...next } as never)) as {
        ok: boolean;
      },
    ) as unknown as PageAnswer<Row>;
    if (page.status === "scanning") {
      next = { ...next, scanCursor: page.scanCursor! };
      continue;
    }
    rows.push(...page.page);
    if (page.isDone) return rows;
    next = { cursor: page.continueCursor };
  }
  throw new Error("paging did not finish");
}

/** A world with E001… linked to their own accounts, ready to clock. */
export async function timeWorld(
  modules: Readonly<Record<string, Record<string, unknown>>>,
  options: { rules?: unknown; people?: number } = {},
) {
  const hr = await hrWorld({
    "hr/self": self,
    "hr/periods": periods,
    "hr/periodClose": periodClose,
    "hr/workRules": workRules,
    ...modules,
  });
  const people: {
    code: string;
    subject: string;
    userId: Id<"users">;
    id: Id<"hrEmployees">;
  }[] = [];
  for (let index = 1; index <= (options.people ?? 3); index += 1) {
    const code = `E${String(index).padStart(3, "0")}`;
    const member = await hr.member(code);
    people.push({
      code,
      ...member,
      id: await hr.employee(code, { userId: member.userId }),
    });
  }
  const person = (code = "E001") => people.find((row) => row.code === code)!;
  const siteId = hr.world.warehouses.alphaA as Id<"warehouses">;
  const saveRules = async (
    rules: unknown,
    effectiveFrom = dec(1),
    expectedVersion = 0,
  ) =>
    saved(
      await hr.call(HR_USER, workRules.save, {
        requestId: hrRequestId(),
        effectiveFrom,
        expectedVersion,
        rules: rules as never,
        confirmRetroactive: true,
      }),
    );
  if (options.rules !== undefined) await saveRules(options.rules);
  const clockIn = async (code: string, when: number, extra: object = {}) => {
    vi.setSystemTime(when);
    return await hr.call(person(code).subject, self.clockIn, {
      requestId: hrRequestId(),
      ...extra,
    });
  };
  const clockOut = async (code: string, when: number, extra: object = {}) => {
    vi.setSystemTime(when);
    return await hr.call(person(code).subject, self.clockOut, {
      requestId: hrRequestId(),
      ...extra,
    });
  };
  const work = async (code: string, start: number, end: number) => {
    saved(await clockIn(code, start));
    saved(await clockOut(code, end));
  };
  /** Close a period through the staged close, as the period screen does. */
  const close = async (from: number | string, to: number) => {
    const periodId = saved(
      await hr.call(HR_USER, periods.create, {
        requestId: hrRequestId(),
        warehouseId: siteId,
        startDate: typeof from === "string" ? from : dec(from),
        endDate: dec(to),
      }),
    ).documentId as Id<"hrPeriods">;
    return await publish(periodId);
  };
  const publish = async (periodId: Id<"hrPeriods">) => {
    saved(
      await hr.call(HR_USER, periodClose.begin, {
        requestId: hrRequestId(),
        periodId,
      }),
    );
    for (let guard = 0; guard < 20; guard += 1) {
      const { view } = (await hr.call(HR_USER, periods.preview, {
        periodId,
        clockFree: true,
      })) as {
        view: {
          state: string;
          step: number;
          versionId: Id<"hrPeriodVersions">;
          fingerprint: string;
          closeFailure?: object;
        };
      };
      if (view.state === "READY") {
        saved(
          await hr.call(HR_USER, periodClose.publish, {
            requestId: hrRequestId(),
            periodId,
            versionId: view.versionId,
            expectedFingerprint: view.fingerprint,
          }),
        );
        return periodId;
      }
      if (view.versionId === undefined)
        throw new Error(`close stopped: ${JSON.stringify(view.closeFailure)}`);
      saved(
        await hr.call(HR_USER, periodClose.advance, {
          requestId: hrRequestId(),
          periodId,
          versionId: view.versionId,
          step: view.step,
        }),
      );
    }
    throw new Error("close did not settle");
  };
  const rows = <T>(table: string) =>
    hr.world.t.run((ctx) =>
      ctx.db.query(table as "hrPeriodRows").collect(),
    ) as unknown as Promise<T[]>;
  return {
    ...hr,
    siteId,
    person,
    saveRules,
    clockIn,
    clockOut,
    work,
    close,
    publish,
    rows,
    all: <Row>(fn: unknown, args: Record<string, unknown>, subject = HR_USER) =>
      everyPage<Row>(hr.call, subject, fn as never, args),
  };
}
