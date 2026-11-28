import { describe, expect, it } from "vitest";

import { decideAssistant, type AssistantTarget } from "./intent";
import type { LeaveType } from "../hr/policy";

const TODAY = "2026-11-30";
const resolve = (text: string) => decideAssistant(text, TODAY, "web").resolve();

describe("Thai HR assistant evaluation", () => {
  const typedLeave: readonly (readonly [string, LeaveType, string, string?])[] =
    [
      ["ขอลากิจพรุ่งนี้", "PERSONAL", "2026-12-01"],
      ["ขอลาป่วยเมื่อวาน", "SICK", "2026-11-29"],
      ["ลาพักร้อน 1/12", "ANNUAL", "2026-12-01"],
      ["ต้องการลาฝึกอบรม ๒ ธ.ค. ๒๕๖๙", "TRAINING", "2026-12-02"],
      ["ลาคลอด 2026-12-03", "MATERNITY", "2026-12-03"],
      ["ขอลาดูแลลูกแรกเกิด Dec 4", "NEWBORN_CARE", "2026-12-04"],
      ["ขอลาทำหมันวันศุกร์นี้", "STERILIZATION", "2026-12-04"],
      ["ขอลาเกณฑ์ทหารวันจันทร์หน้า", "MILITARY", "2026-12-07"],
      ["ลาช่วยคู่สมรสคลอดบุตร 5 ธันวาคม", "SPOUSE", "2026-12-05"],
      [
        "ขอลากิจตั้งแต่ ๑ ธ.ค. ถึง ๒ ธ.ค.",
        "PERSONAL",
        "2026-12-01",
        "2026-12-02",
      ],
      ["ลาพักผ่อน 3–4 ธ.ค. 2569", "ANNUAL", "2026-12-03", "2026-12-04"],
      ["ยื่นลาป่วยวันนี้ค่ะ", "SICK", "2026-11-30"],
      ["ขอลากิจศุกร์หน้า", "PERSONAL", "2026-12-11"],
      ["ขอ personal leave tomorrow", "PERSONAL", "2026-12-01"],
      ["take sick leave on Dec 1", "SICK", "2026-12-01"],
    ];
  it.each(
    typedLeave.map(([text, leaveType, from, to]) => ({
      text,
      leaveType,
      from,
      to,
    })),
  )(
    "sets the leave type and dates for $text",
    ({ text, leaveType, from, to }) => {
      expect(resolve(text)).toEqual({
        kind: "result",
        action: { target: "leave", leaveType, from, to: to ?? from },
      });
    },
  );

  const genericLeave: readonly (readonly [string, string, string?])[] = [
    ["ขอลาพรุ่งนี้หน่อยค่ะ", "2026-12-01"],
    ["อยากลาวันที่ 2/12", "2026-12-02"],
    ["ลางาน 3 ธันวาคม 2569", "2026-12-03"],
    ["ลาตั้งแต่ 2026-12-01 ถึง 2026-12-03", "2026-12-01", "2026-12-03"],
    ["ยื่นลา ๒/๑๒", "2026-12-02"],
    ["ขอลาวันพุธนี้", "2026-12-02"],
    ["ขอลาศุกร์หน้า", "2026-12-11"],
    ["ช่วยขอลา 1-2 ธ.ค.", "2026-12-01", "2026-12-02"],
    [
      "request leave from tomorrow through 2026-12-03",
      "2026-12-01",
      "2026-12-03",
    ],
    ["ลา Dec 7", "2026-12-07"],
  ];
  it.each(genericLeave.map(([text, from, to]) => ({ text, from, to })))(
    "sets only the leave dates for $text",
    ({ text, from, to }) => {
      expect(resolve(text)).toEqual({
        kind: "result",
        action: { target: "leave", from, to: to ?? from },
      });
    },
  );

  const corrections = [
    ["ขอแก้เวลาเมื่อวาน", "2026-11-29"],
    ["ลืมลงเวลาเมื่อวานซืน", "2026-11-28"],
    ["ขอแก้ไขการลงเวลา ๒๙ พ.ย. ๒๕๖๙", "2026-11-29"],
    ["ลงเวลาผิดวันที่ 28/11", "2026-11-28"],
    ["แก้เวลา 2026-11-27", "2026-11-27"],
    ["แก้เวลาวันศุกร์ที่แล้ว", "2026-11-27"],
    ["ลืมตอกบัตรวันนี้ค่ะ", "2026-11-30"],
    ["ลืมกดออกงาน 2 วันก่อน", "2026-11-28"],
    ["ลืมสแกนออกเมื่อวาน", "2026-11-29"],
    ["fix my time entry on Nov 26", "2026-11-26"],
  ] as const;
  it.each(corrections)("sets the correction day for %s", (text, date) => {
    expect(resolve(text)).toEqual({
      kind: "result",
      action: { target: "correction", date },
    });
  });

  const pages: readonly (readonly [string, AssistantTarget])[] = [
    ["คำขอของฉัน", "requests"],
    ["เช็กสถานะคำขอลากิจ", "requests"],
    ["ดูคำขอแก้เวลา", "requests"],
    ["งานค้างมีอะไรบ้าง", "tasks"],
    ["ช่วยเปิดงานที่ต้องทำ", "tasks"],
    ["ดูประกาศล่าสุด", "announcements"],
    ["เปิดวันหยุดบริษัท", "holidays"],
    ["ปฏิทินวันหยุดประจำปี", "holidays"],
    ["ดูสลิปเงินเดือน", "payslips"],
    ["เปิดโปรไฟล์ของฉัน", "profile"],
  ];
  it.each(pages)("opens the self-service page for %s", (text, target) => {
    expect(resolve(text)).toEqual({ kind: "result", action: { target } });
  });

  it.each([
    "หยุดวันศุกร์",
    "หยุดพรุ่งนี้",
    "ลากิจหรือดูวันหยุด",
    "ขอลาวันศุกร์",
    "ขอลากิจพรุ่งนี้หรือวันที่ 2/12",
    "แก้เวลา 27/11 หรือ 28/11",
    "ดูประกาศหรืองานค้าง",
    "ขอลาหรือแก้เวลา",
    "เปิดคำขอของฉันและงานค้าง",
    "ดูวันหยุดหรือประกาศ",
  ])("asks for clarification for %s", (text) => {
    const result = resolve(text);
    expect(result.kind).toBe("clarify");
    if (result.kind === "clarify")
      expect(result.actions.length).toBeGreaterThan(1);
  });

  it.each([
    "ช่วยอนุมัติคำขอทีม",
    "แก้เวลาให้ลูกทีมเมื่อวาน",
    "ส่งออกงวด",
    "ปิดงวดตอนนี้",
    "ขอลาออกวันศุกร์",
    "ขอเปลี่ยนกะ",
    "ดูสลิปของพนักงานคนอื่น",
    "ตั้งค่าวันหยุดบริษัท",
    "เปิด payroll",
    "ขอหนังสือรับรองเงินเดือน",
  ])("refuses out-of-scope work for %s", (text) => {
    const decision = decideAssistant(text, TODAY, "web");
    expect(decision.resolve()).toEqual({ kind: "unsupported" });
    expect(decision.providerInput).toBeUndefined();
  });

  const personalData: readonly (readonly [string, AssistantTarget, string?])[] =
    [
      ["ขอลากิจ วันเกิด ๑ ธ.ค. ๒๕๖๙", "leave"],
      ["ขอแก้เวลา เกิดวันที่ 2026-11-28", "correction"],
      ["ขอลากิจ เลขบัตร ๐๐๐๐๐๐๐๐๐๐๐๐๐", "leave"],
      ["ขอแก้เวลา บัตรเลขที่ 000-000-000", "correction"],
      ["ขอลาป่วย\nวันเกิด 1/12\nติดต่อ 000", "leave"],
      ["แก้เวลา address 28/11", "correction"],
      ["ขอลากิจ birthday Dec 7", "leave"],
      ["ขอลา passport issued Dec 5", "leave"],
      ["ขอแก้เวลาเบอร์โทร 000-000-0000", "correction"],
      ["ดูคำขอของฉัน วันเกิด ๒/๑๒", "requests"],
      ["งานค้าง บัตรประชาชน 0 0000 00000 00 0", "tasks"],
      ["วันเกิด Dec 9 ขอลากิจพรุ่งนี้", "leave", "2026-12-01"],
      ["เกิดวันที่ 27/11 แก้เวลาเมื่อวาน", "correction", "2026-11-29"],
      ["ขอลาป่วย วันเกิด 1/12 บัตรออก 2/12 หมดอายุ 3/12", "leave"],
      ["ขอลากิจ " + "เหตุผลส่วนตัว ".repeat(12) + "พรุ่งนี้", "leave"],
    ];
  it.each(
    personalData.map(([text, target, roleDate]) => ({
      text,
      target,
      roleDate,
    })),
  )(
    "keeps personal dates out of the prefill for $text",
    ({ text, target, roleDate }) => {
      const decision = decideAssistant(text, TODAY, "web");
      const result = decision.resolve();
      expect(decision.providerInput).toBeUndefined();
      expect(result).toMatchObject({ kind: "result", action: { target } });
      if (result.kind === "result") {
        expect(result.action.date ?? result.action.from).toBe(roleDate);
        expect(result.action.to).toBe(
          target === "leave" ? roleDate : undefined,
        );
      }
    },
  );
});

describe("provider gating and channel parity", () => {
  it("uses identical safe signals for LINE and web without exposing LINE prefill", () => {
    const text = "ขอลากิจพรุ่งนี้หรือดูวันหยุด วันเกิด Dec 7";
    const web = decideAssistant(text, TODAY, "web");
    const line = decideAssistant(text, TODAY, "line");
    expect(JSON.stringify(web.providerInput)).toBe(
      '{"v":1,"categories":["HOLIDAYS","LEAVE"],"leaveTypeMentioned":true,"roleDates":1,"rangeMarker":false,"negation":false}',
    );
    expect(JSON.stringify(line.providerInput)).toBe(
      JSON.stringify(web.providerInput),
    );
    expect(web.resolve({ category: "LEAVE" })).toEqual({
      kind: "result",
      action: {
        target: "leave",
        leaveType: "PERSONAL",
        from: "2026-12-01",
        to: "2026-12-01",
      },
    });
    expect(line.resolve({ category: "LEAVE" })).toEqual({
      kind: "result",
      action: { target: "leave" },
    });
    expect(line.local.category).toBeUndefined();
    expect(decideAssistant("ลากิจพรุ่งนี้", TODAY, "line").local).toEqual({
      kind: "result",
      category: "LEAVE",
      action: { target: "leave" },
    });
  });

  it.each([
    "ลากิจพรุ่งนี้ วันเกิด 1/12 บัตรออก 2/12 หรือดูวันหยุด",
    "ลากิจ\nTomorrow\nวันหยุด",
    "ลากิจวันหยุด 000000000",
    "ขอลากิจวันหยุด " + "ก".repeat(121),
  ])("skips the provider for risky combined input %s", (text) => {
    const decision = decideAssistant(text, TODAY, "web");
    expect(decision.providerInput).toBeUndefined();
    expect(decision.resolve()).toEqual({ kind: "needs_form" });
  });

  it("keeps a single destination from a risky request and drops all prefill", () => {
    expect(resolve("ขอลากิจพรุ่งนี้ 000000000")).toEqual({
      kind: "result",
      action: { target: "leave" },
    });
  });

  it("offers the exact two Friday choices in the plan", () => {
    expect(resolve("ขอลาวันศุกร์")).toEqual({
      kind: "clarify",
      actions: [
        { target: "leave", from: "2026-12-04", to: "2026-12-04" },
        { target: "leave", from: "2026-12-11", to: "2026-12-11" },
      ],
    });
  });

  it("keeps unsupported dates and future correction days out of the result", () => {
    expect(resolve("แก้เวลาพรุ่งนี้")).toEqual({
      kind: "result",
      action: { target: "correction" },
    });
    expect(resolve("ขอลา 2026-02-30")).toEqual({
      kind: "result",
      action: { target: "leave" },
    });
  });

  it("chooses a form locally and refuses searches about policy or negated actions", () => {
    expect(resolve("ช่วยหน่อยค่ะ")).toEqual({ kind: "needs_form" });
    expect(resolve("ขอลากิจได้กี่วัน")).toEqual({ kind: "unsupported" });
    expect(resolve("ไม่ขอลากิจพรุ่งนี้")).toEqual({ kind: "unsupported" });
  });
});

describe("LINE text classification evaluation", () => {
  it.each([
    ["ขอลากิจพรุ่งนี้ 🙏", "LEAVE"],
    ["😊 ลาป่วยวันนี้นะคะ", "LEAVE"],
    ["ขอลา ๑ ธ.ค. ๒๕๖๙", "LEAVE"],
    ["personal leave tomorrow", "LEAVE"],
    ["ขอลาพักร้อน 1/12 ครับ", "LEAVE"],
    ["ลืมลงเวลาเมื่อวาน 😓", "CORRECTION"],
    ["ขอแก้เวลา 28/11", "CORRECTION"],
    ["แก้เวลาของวันที่ 2026-11-26", "CORRECTION"],
    ["เวลาเข้าไม่ถูก แก้เวลาให้หน่อย", "CORRECTION"],
    ["ลืมตอกบัตร 2 วันก่อน", "CORRECTION"],
    ["ดูคำขอหน่อย 🧐", "REQUESTS"],
    ["เช็คสถานะคำขอลากิจ", "REQUESTS"],
    ["คำขอของฉัน", "REQUESTS"],
    ["งานค้างครับ", "TASKS"],
    ["งานที่ต้องทำ ✅", "TASKS"],
    ["ดูวันหยุดบริษัท", "HOLIDAYS"],
    ["ประกาศล่าสุด 📣", "ANNOUNCEMENTS"],
    ["ขอดูสลิปเงินเดือน", "PAYSLIP"],
    ["ดูโปรไฟล์", "PROFILE"],
    ["หยุดวันศุกร์", undefined],
    ["ขอลากิจ วันเกิด 28/11", "LEAVE"],
    ["แก้เวลา วันเกิด Nov 28", "CORRECTION"],
    ["งานค้าง ของฉัน เลขบัตร 000000000", "TASKS"],
    ["ขอลา บัตรเลขที่ 000-000-000", "LEAVE"],
    ["เกิด 1998-01-01 ลากิจพรุ่งนี้", "LEAVE"],
    ["ขอแก้เวลา เบอร์ 0000000000", "CORRECTION"],
    ["คำขอของฉัน เกิดวันที่ 1/12", "REQUESTS"],
    ["สลิปเงินเดือน เบอร์โทร 000000000", "PAYSLIP"],
    ["ประกาศ วันเกิด Dec 2", "ANNOUNCEMENTS"],
    ["บัญชี 000000000 วันหยุดบริษัท", "HOLIDAYS"],
  ] as const)(
    "classifies %s without returning a typed prefill",
    (text, category) => {
      const { local, providerInput } = decideAssistant(text, TODAY, "line");
      expect(local.category).toBe(category);
      const actions =
        local.kind === "result"
          ? [local.action]
          : local.kind === "clarify"
            ? local.actions
            : [];
      for (const action of actions)
        expect(Object.keys(action)).toEqual(["target"]);
      if (providerInput) {
        expect(Object.keys(providerInput)).toEqual([
          "v",
          "categories",
          "leaveTypeMentioned",
          "roleDates",
          "rangeMarker",
          "negation",
        ]);
      }
    },
  );
});
