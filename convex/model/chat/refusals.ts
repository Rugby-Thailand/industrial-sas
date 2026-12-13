/**
 * The web's refusal words for the codes the chat actions can return, copied
 * from `messages/{en,th}/purchasing.json` (Purchasing.errors) and
 * `messages/{en,th}/hr.json` (Hr.errors). Pure: Convex never loads the web
 * catalogues. `refusals.test.ts` keeps each entry equal to the web's wording.
 */
export const REFUSAL_WORDS = {
  purchasing: {
    NOT_FOUND: {
      en: "This request is no longer available.",
      th: "ไม่พบคำขอนี้แล้ว",
    },
    NOT_PENDING: {
      en: "This request is no longer waiting for a decision.",
      th: "คำขอนี้ไม่ได้รอการพิจารณาแล้ว",
    },
    NOT_ELIGIBLE: {
      en: "This request is not assigned to you.",
      th: "คำขอนี้ไม่ได้ส่งถึงคุณ",
    },
    NOT_EDITABLE: {
      en: "This request can no longer be edited.",
      th: "คำขอนี้แก้ไขไม่ได้แล้ว",
    },
    VERSION_CONFLICT: {
      en: "This request changed while you had it open. Reload to see the latest.",
      th: "คำขอนี้มีการเปลี่ยนแปลงระหว่างที่คุณเปิดอยู่ โหลดใหม่เพื่อดูฉบับล่าสุด",
    },
    REASON_REQUIRED: {
      en: "Enter a reason.",
      th: "ระบุเหตุผล",
    },
    SELF_APPROVAL: {
      en: "You cannot decide a request you raised or edited, or approve spend beyond it.",
      th: "คุณพิจารณาคำขอที่คุณสร้างหรือแก้ไขเอง หรืออนุมัติยอดที่เกินวงเงินของคำขอนั้นไม่ได้",
    },
    REQUEST_ARGUMENT_CONFLICT: {
      en: "This request reference was already used with different details. Review the order and try again.",
      th: "เลขอ้างอิงคำสั่งนี้ถูกใช้กับข้อมูลอื่นแล้ว กรุณาตรวจสอบใบสั่งซื้อแล้วลองอีกครั้ง",
    },
  },
  hr: {
    NOT_FOUND: {
      en: "Not found, or not in your scope",
      th: "ไม่พบรายการ หรือไม่อยู่ในขอบเขตของคุณ",
    },
    SELF_REVIEW: {
      en: "You cannot review your own attendance",
      th: "คุณรับรองเวลาของตนเองไม่ได้",
    },
    LIMIT_EXCEEDED: {
      en: "There is more data than can be shown completely; nothing partial is shown",
      th: "ข้อมูลเกินขีดจำกัดที่แสดงได้ทั้งหมด ไม่แสดงบางส่วน",
    },
    TIMEZONE_UNSUPPORTED: {
      en: "The organization timezone is not supported",
      th: "ยังไม่รองรับเขตเวลาขององค์กร",
    },
    REASON_REQUIRED: {
      en: "Enter a reason of at least 3 characters",
      th: "กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร",
    },
    REASON_INVALID: {
      en: "The reason must be 3–500 characters",
      th: "เหตุผลต้องยาว 3–500 ตัวอักษร",
    },
    LEAVE_STALE: {
      en: "This leave request changed. Reload before deciding or resubmitting.",
      th: "คำขอลานี้เปลี่ยนแล้ว โหลดใหม่ก่อนพิจารณาหรือส่งอีกครั้ง",
    },
    LEAVE_ATTENDANCE_CONFLICT: {
      en: "Attendance is already recorded on these dates. Ask HR to reconcile it.",
      th: "วันที่นี้มีบันทึกการเข้างานแล้ว ให้ HR ตรวจและปรับข้อมูลให้ตรงกัน",
    },
    LEAVE_PLAN_CHANGED: {
      en: "The work calendar changed after submission. Return the request for a new leave calculation.",
      th: "ปฏิทินการทำงานเปลี่ยนหลังยื่นคำขอ กรุณาส่งกลับเพื่อคำนวณวันลาใหม่",
    },
    LEAVE_EMPLOYMENT_CHANGED: {
      en: "Employment no longer covers a requested date, so this request cannot be approved.",
      th: "ช่วงการจ้างงานไม่ครอบคลุมวันที่ขอลาแล้ว จึงอนุมัติคำขอนี้ไม่ได้",
    },
    LEAVE_STARTED_HR_ADJUSTMENT_REQUIRED: {
      en: "The leave has started. Ask HR to adjust the affected days.",
      th: "เริ่มลาแล้ว โปรดให้ HR ปรับวันที่เกี่ยวข้อง",
    },
    STATUTORY_LEAVE_EVIDENCE_REVIEW_REQUIRED: {
      en: "HR must review the evidence for this leave type.",
      th: "HR ต้องตรวจหลักฐานของการลาชนิดนี้",
    },
    HR_PERIOD_CLOSED: {
      en: "This attendance period is closed. HR must start a revision first",
      th: "งวดเวลานี้ปิดแล้ว ต้องให้ฝ่ายบุคคลเปิดฉบับแก้ไขก่อน",
    },
    HR_PERIOD_CLOSING: {
      en: "This attendance period is being closed. Try again after HR publishes or cancels the close",
      th: "งวดเวลานี้กำลังปิด โปรดลองใหม่หลังฝ่ายบุคคลเผยแพร่หรือยกเลิกการปิด",
    },
    CERTIFICATION_HISTORY_LIMIT: {
      en: "This day has reached the supported number of re-certifications. Contact your administrator",
      th: "วันนี้รับรองซ้ำครบจำนวนที่รองรับแล้ว กรุณาติดต่อผู้ดูแลระบบ",
    },
    CORRECTION_ORDER_INVALID: {
      en: "The end time must be after the start time",
      th: "เวลาออกต้องหลังเวลาเข้า",
    },
    CORRECTION_STALE: {
      en: "Attendance changed after the request. The employee must resubmit",
      th: "มีการลงเวลาใหม่หลังส่งคำขอ พนักงานต้องส่งคำขอใหม่",
    },
    DECISION_STALE: {
      en: "This record changed. Check the latest version",
      th: "รายการนี้เปลี่ยนไปแล้ว กรุณาตรวจข้อมูลล่าสุดอีกครั้ง",
    },
    HR_DAY_ON_APPROVED_LEAVE: {
      en: "This day has approved leave. Ask HR to adjust it before changing attendance.",
      th: "วันนี้มีการลาที่อนุมัติแล้ว ให้ HR ปรับการลาก่อนแก้ไขเวลาเข้างาน",
    },
    HR_OUTSIDE_EMPLOYMENT: {
      en: "This date is outside your employment",
      th: "วันที่นี้อยู่นอกช่วงการจ้างงาน",
    },
    HR_NOT_LINKED: {
      en: "This account is not linked to an employee",
      th: "บัญชีนี้ยังไม่ได้เชื่อมกับพนักงาน",
    },
    ANNOUNCEMENT_STALE: {
      en: "This announcement changed. Reload before saving or publishing.",
      th: "ประกาศนี้เปลี่ยนแล้ว โหลดข้อมูลใหม่ก่อนบันทึกหรือเผยแพร่",
    },
    ANNOUNCEMENT_ACKNOWLEDGMENT_UNAVAILABLE: {
      en: "This announcement does not require formal acknowledgment.",
      th: "ประกาศนี้ไม่ต้องกดยืนยันรับทราบ",
    },
  },
} as const;
export type RefusalDomain = keyof typeof REFUSAL_WORDS;

const FALLBACK = {
  en: "Yongkit didn't save this change ({code}).",
  th: "โยงกิจไม่ได้บันทึกการเปลี่ยนแปลงนี้ ({code})",
} as const;

/** The web's words for a refusal code, else a generic line naming the code. */
export function refusalWords(
  domain: RefusalDomain,
  code: string,
  language: "en" | "th",
): string {
  const words: Record<string, { en: string; th: string }> =
    REFUSAL_WORDS[domain];
  return Object.hasOwn(words, code)
    ? words[code]![language]
    : FALLBACK[language].replace("{code}", code.slice(0, 60));
}
