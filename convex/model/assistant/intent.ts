import { isIsoDate, type IsoDate } from "../hr/calendar";
import type { LeaveType } from "../hr/policy";
import { normalizeSearchText } from "../search/text";
import { allDateCount, assistantDate } from "./dates";

const TARGETS = {
  ANNOUNCEMENTS: "announcements",
  CORRECTION: "correction",
  HOLIDAYS: "holidays",
  LEAVE: "leave",
  PAYSLIP: "payslips",
  PROFILE: "profile",
  REQUESTS: "requests",
  TASKS: "tasks",
} as const;

type ActionableCategory = keyof typeof TARGETS;
export type AssistantCategory =
  ActionableCategory | "POLICY_QUESTION" | "TEAM_OR_ADMIN";
export type AssistantTarget = (typeof TARGETS)[ActionableCategory];
export type AssistantAction = {
  readonly target: AssistantTarget;
  readonly leaveType?: LeaveType;
  readonly from?: string;
  readonly to?: string;
  readonly date?: string;
};

export type AssistantResult =
  | { readonly kind: "result"; readonly action: AssistantAction }
  | { readonly kind: "clarify"; readonly actions: AssistantAction[] }
  | { readonly kind: "needs_form" }
  | { readonly kind: "unsupported" };

export type AssistantProviderInput = {
  readonly v: 1;
  readonly categories: readonly AssistantCategory[];
  readonly leaveTypeMentioned: boolean;
  readonly roleDates: 0 | 1 | 2;
  readonly rangeMarker: boolean;
  readonly negation: boolean;
};

export type AssistantProviderChoice =
  | { readonly category: AssistantCategory }
  | { readonly clarify: readonly AssistantCategory[] }
  | { readonly unsupported: true };

export type AssistantDecision = {
  readonly local: AssistantResult & { readonly category?: ActionableCategory };
  readonly providerInput?: AssistantProviderInput;
  /** Use within the same request only. LINE callers persist local.category and providerInput. */
  readonly resolve: (choice?: AssistantProviderChoice) => AssistantResult;
};

const LEAVE_TYPES = {
  ANNUAL: "ลาพักร้อน|ลาพักผ่อน|annual leave|vacation leave|vacation",
  SICK: "ลาป่วย|sick leave",
  PERSONAL: "ลากิจ|personal leave|business leave",
  MATERNITY: "ลาคลอด(?:บุตร)?|maternity leave",
  SPOUSE:
    "ลาช่วยคู่สมรสคลอด(?:บุตร)?|ลาเพื่อช่วยเหลือคู่สมรส|paternity leave|spouse leave",
  NEWBORN_CARE: "ลาดูแลบุตรแรกเกิด|ลาดูแลลูกแรกเกิด|newborn care leave",
  STERILIZATION: "ลาทำหมัน|sterilization leave",
  MILITARY: "ลาทหาร|ลาเกณฑ์ทหาร|ลารับราชการทหาร|military leave",
  TRAINING: "ลาฝึกอบรม|ลาอบรม|training leave",
} satisfies Record<LeaveType, string>;

const TYPE_PATTERNS = Object.entries(LEAVE_TYPES) as [LeaveType, string][];
const typedLeave = TYPE_PATTERNS.map(([, words]) => words).join("|");

const CUES: Record<ActionableCategory, RegExp> = {
  ANNOUNCEMENTS: /ประกาศ|\b(?:announcements?|bulletins?)\b/g,
  CORRECTION:
    /แก้(?:ไข)?(?:เวลา|การลงเวลา)|ปรับ(?:แก้)?เวลา|ลงเวลา(?:ผิด|ไม่ครบ)|ตอกบัตร(?:ผิด|ไม่ครบ)|ลืม(?:ลงเวลา|ตอกบัตร|สแกน(?:เข้า|ออก)?|กด(?:เข้างาน|ออกงาน)|(?:ลงชื่อ)?(?:เข้า|ออก)งาน)|\b(?:correct|fix|edit|change) (?:my )?(?:attendance|time entry|(?:clock|punch)(?:[ -](?:in|out))?)(?![a-z])|\b(?:time correction|forgot to (?:clock|punch)[ -](?:in|out)|missed (?:my )?(?:punch|clock[ -](?:in|out)))\b/g,
  HOLIDAYS:
    /(?:ดู|เช็ก|เช็ค|เปิด|ปฏิทิน|เช็คปฏิทิน)วันหยุด|วันหยุด(?:บริษัท|นักขัตฤกษ์|ประจำปี|ของบริษัท)?|\b(?:holidays?|days? off)\b/g,
  LEAVE: new RegExp(
    `(?:ขอ|อยาก|จะ|ยื่น|ต้องการ|ช่วย)\\s*(?:ขอ\\s*)?(?:${typedLeave}|ลา(?:งาน)?(?!ออก))|(?:^|(?<=[\\s,;!?]))ลา(?:งาน)?(?=\\s|วันที่|วัน|วันนี้|พรุ่งนี้|เมื่อวาน|ตั้งแต่|ศุกร์|จันทร์|อังคาร|พุธ|พฤหัส|เสาร์|อาทิตย์|\\d|$)|\\b(?:request|take|apply for|book|need|want) (?:a |some )?(?:${typedLeave}|leave)(?![a-z])|(?<![a-z])(?:${typedLeave})(?![a-z])|^leave\\b`,
    "g",
  ),
  PAYSLIP:
    /สลิป(?:เงินเดือน|ค่าจ้าง)?|ใบแจ้งเงินเดือน|\b(?:pay[ -]?slips?|pay[ -]?stubs?)\b/g,
  PROFILE:
    /โปรไฟล์|ข้อมูล(?:พนักงาน)?ของฉัน|ประวัติส่วนตัว|\b(?:my profile|profile|my employee record)\b/g,
  REQUESTS:
    /(?:ดู|เปิด|เช็ก|เช็ค|ตรวจ|ติดตาม)\s*(?:สถานะ\s*)?คำขอ|สถานะคำขอ|คำขอของ(?:ฉัน|ผม|หนู)|ประวัติ(?:การลา|คำขอ|แก้เวลา)|\b(?:my (?:leave |time correction )?requests?|request status|leave history|track (?:my )?request)\b/g,
  TASKS:
    /งาน(?:ที่ต้องทำ|ค้าง|ที่ค้าง|รอฉัน)|สิ่งที่ต้องทำ|\b(?:my tasks|tasks|to[ -]?do|action items)\b/g,
};

const ADMIN =
  /ลาออก|เปลี่ยนกะ|สลับกะ|ทำโอที|ขอเอกสาร|หนังสือรับรอง|ออกหนังสือ|อนุมัติ|ปฏิเสธคำขอ|จัดการ(?:พนักงาน|ทีม|สิทธิ|ประกาศ)|รายชื่อพนักงาน|ตั้งค่า(?:hr|องค์กร|วันหยุด|สิทธิ|ระบบ)|นำเข้า|ปิดงวด|เปิดงวด|ส่งออก|(?:ของ|ให้)(?:ลูกทีม|ทีมงาน|เพื่อนร่วมงาน|พนักงานคนอื่น|คนอื่น)|\b(?:admin|approve|reject requests?|review (?:team|staff|employees?)|for (?:my )?(?:team|staff|another employee|someone else)|(?:team|staff) (?:leave|requests?|attendance|payroll|payslips?)|all employees|payroll|import|export|resign|swap shifts?|change shift|delete|weather|write (?:me )?code)\b/;
const POLICY =
  /นโยบาย|ระเบียบ|เงื่อนไข|ได้กี่วัน|เหลือกี่วัน|ลาได้ไหม|สิทธิ(?:การลา|วันลา)|\b(?:policy|entitlement|eligibility|leave balance|how many (?:days|hours)|am i eligible)\b/;
const NEGATION =
  /ไม่(?:ใช่|ขอ|อยาก|ต้องการ|ได้จะ|ได้ขอ|เอา|ลา|แก้)|\b(?:not|don't|do not|no)\b/;
const CONNECTOR = /^(?:[,;]\s*|หรือ\s*|กับ\s*|และ\s*|(?:or|and)\s+)/;
const DATE_ROLE_PREFIX =
  /^(?:(?:ใน|ของ|วันที่|วันที|ตั้งแต่|เริ่ม|วัน(?=พรุ่งนี้|เมื่อวาน|\d)|for\b|on\b|from\b|starting\b)\s*)+/;

function categoriesOf(source: string) {
  const matches = new Map<ActionableCategory, RegExpExecArray[]>();
  for (const [category, cue] of Object.entries(CUES) as [
    ActionableCategory,
    RegExp,
  ][]) {
    const hits = Array.from(source.matchAll(cue));
    if (hits.length) matches.set(category, hits);
  }
  // A bare "หยุดวันที่..." could mean taking leave or checking the calendar.
  const stop =
    /(?:^|\s)(?:อยาก|ขอ|จะ)?หยุด(?=\s|วัน|พรุ่งนี้|ศุกร์|จันทร์|อังคาร|พุธ|พฤหัส|เสาร์|อาทิตย์|\d)/g;
  const stops = Array.from(source.matchAll(stop));
  if (stops.length && !matches.has("LEAVE") && !matches.has("HOLIDAYS")) {
    matches.set("LEAVE", stops);
    matches.set("HOLIDAYS", []);
  }

  // Status of a request is its history, including "ดูคำขอลากิจ".
  const requests = matches.get("REQUESTS");
  if (requests) {
    for (const category of ["LEAVE", "CORRECTION"] as const) {
      const hits = matches.get(category)?.filter(
        (hit) =>
          !requests.some((request) => {
            const end = request.index + request[0].length;
            return hit.index >= request.index && hit.index <= end;
          }),
      );
      if (hits?.length) matches.set(category, hits);
      else matches.delete(category);
    }
  }
  return matches;
}

function roleDates(
  source: string,
  today: IsoDate | null,
  hits: readonly RegExpExecArray[],
  isLeave: boolean,
) {
  const parts: NonNullable<ReturnType<typeof assistantDate>>[] = [];
  if (today === null) return parts;
  let scannedTo = -1;
  for (const hit of hits) {
    if (hit.index < scannedTo) continue;
    const end = hit.index + hit[0].length;
    // Skip only closed-list grammatical markers. This prevents a date after
    // "birthday"/"เลขบัตร" or a free-text reason from becoming a prefill.
    const clause = source.slice(end).trimStart();
    const afterMarker = clause.replace(DATE_ROLE_PREFIX, "");
    const first = assistantDate(afterMarker, today, isLeave);
    if (!first) continue;
    parts.push(first);
    scannedTo = source.length - afterMarker.length + first.length;
    const alternative = CONNECTOR.exec(
      afterMarker.slice(first.length).trimStart(),
    );
    if (alternative) {
      const rest = afterMarker
        .slice(first.length)
        .trimStart()
        .slice(alternative[0].length)
        .replace(DATE_ROLE_PREFIX, "");
      const second = assistantDate(rest, today, isLeave);
      if (second) parts.push(second);
    }
  }
  return parts;
}

function dateActions(
  category: "LEAVE" | "CORRECTION",
  parts: ReturnType<typeof roleDates>,
  leaveType: LeaveType | undefined,
  today: IsoDate | null,
): AssistantAction[] {
  const target = TARGETS[category];
  const base: AssistantAction = {
    target,
    ...(category === "LEAVE" && leaveType ? { leaveType } : {}),
  };
  const dates = new Set<string>();
  const options: AssistantAction[] = [];
  for (const part of parts) {
    if (category === "CORRECTION" && part.range) continue;
    for (const [from, to = from] of part.choices) {
      if (!isIsoDate(from) || !isIsoDate(to) || from > to) continue;
      if (category === "CORRECTION" && (today === null || from > today))
        continue;
      const key = `${from}:${to}`;
      if (dates.has(key)) continue;
      dates.add(key);
      options.push(
        category === "LEAVE" ? { ...base, from, to } : { ...base, date: from },
      );
    }
  }
  return options.length ? options.slice(0, 3) : [base];
}

const unsupported: AssistantResult = { kind: "unsupported" };
const needsForm: AssistantResult = { kind: "needs_form" };

/**
 * Shared server-only analysis. Call with the organization's business date.
 * The LINE path returns category-only results and never exposes grounded
 * fields on the decision. Store only local.category and providerInput.
 */
export function decideAssistant(
  text: string,
  today: IsoDate | null,
  channel: "web" | "line",
): AssistantDecision {
  const resultOnly = (local: AssistantDecision["local"]): AssistantResult => {
    if (local.kind === "result")
      return { kind: "result", action: local.action };
    if (local.kind === "clarify")
      return { kind: "clarify", actions: local.actions };
    return local.kind === "needs_form" ? needsForm : unsupported;
  };
  const fixed = (local: AssistantDecision["local"]): AssistantDecision => ({
    local,
    resolve: () => resultOnly(local),
  });
  if (!text.trim() || text.length > 2048) return fixed(needsForm);
  const source = normalizeSearchText(text);
  if (ADMIN.test(source)) return fixed(unsupported);
  const hits = categoriesOf(source);
  const policy = POLICY.test(source);
  if (hits.size === 0) return fixed(policy ? unsupported : needsForm);
  const categories: AssistantCategory[] = [...hits.keys()];
  if (policy) categories.push("POLICY_QUESTION");
  categories.sort();

  const risky =
    Array.from(text).length > 120 ||
    text.split(/\r\n|[\r\n]/).length > 2 ||
    /\d(?:[ .-]?\d){8}/.test(source) ||
    allDateCount(source, today) >= 3;
  if (risky) {
    if (hits.size !== 1 || policy) return fixed(needsForm);
    const [category] = hits.keys();
    if (!category || NEGATION.test(source)) return fixed(needsForm);
    return fixed({
      kind: "result",
      action: { target: TARGETS[category] },
      category,
    });
  }

  // A personal-data cue before a role may still be followed by an explicit
  // request. Never interpret the cue (or details following it) as a date role.
  const types = TYPE_PATTERNS.filter(([, pattern]) =>
    (hits.get("LEAVE") ?? []).some((hit) => new RegExp(pattern).test(hit[0])),
  ).map(([type]) => type);
  const leaveDates = roleDates(source, today, hits.get("LEAVE") ?? [], true);
  const correctionDates = roleDates(
    source,
    today,
    hits.get("CORRECTION") ?? [],
    false,
  );
  const negation = NEGATION.test(source);
  const actionsFor = (category: ActionableCategory): AssistantAction[] => {
    if (channel === "line") return [{ target: TARGETS[category] }];
    if (category === "LEAVE" || category === "CORRECTION")
      return dateActions(
        category,
        category === "LEAVE" ? leaveDates : correctionDates,
        types.length === 1 ? types[0] : undefined,
        today,
      );
    return [{ target: TARGETS[category] }];
  };
  const choose = (category: ActionableCategory): AssistantDecision["local"] => {
    const actions = actionsFor(category);
    if (actions.length > 1) return { kind: "clarify", actions, category };
    return { kind: "result", action: actions[0]!, category };
  };

  if (categories.length === 1) {
    const category = categories[0]!;
    return fixed(
      negation || category === "POLICY_QUESTION" || category === "TEAM_OR_ADMIN"
        ? unsupported
        : choose(category),
    );
  }

  // An explicit policy question about a single destination does not open a
  // draft merely because the question mentioned that destination.
  if (policy && hits.size === 1) return fixed(unsupported);

  // An unrecognized subject never becomes an action. Negation is visible to
  // the classifier, and disables provider-selected single-action dispatch.
  const clarify = (choices: readonly AssistantCategory[]): AssistantResult => {
    const actions: AssistantAction[] = [];
    for (const category of choices) {
      if (
        category === "POLICY_QUESTION" ||
        category === "TEAM_OR_ADMIN" ||
        !hits.has(category)
      )
        continue;
      const options = actionsFor(category);
      if (options.length === 1) actions.push(options[0]!);
      else if (choices.length === 1) actions.push(...options);
      // Choosing a task category should never pick the first ambiguous date.
      else actions.push({ target: TARGETS[category] });
    }
    return actions.length
      ? { kind: "clarify", actions: actions.slice(0, 3) }
      : unsupported;
  };
  const local = clarify(categories);
  const parts = [...leaveDates, ...correctionDates];
  const dayCount = parts.reduce((sum, part) => sum + part.days, 0);
  const providerInput: AssistantProviderInput = {
    v: 1,
    categories,
    leaveTypeMentioned: types.length > 0,
    roleDates: dayCount >= 2 ? 2 : dayCount === 1 ? 1 : 0,
    rangeMarker: parts.some((part) => part.range),
    negation,
  };
  return {
    local,
    providerInput,
    resolve: (choice) => {
      if (!choice) return local;
      if ("unsupported" in choice) return unsupported;
      if ("clarify" in choice) return clarify(choice.clarify);
      const { category } = choice;
      if (category === "POLICY_QUESTION" || category === "TEAM_OR_ADMIN")
        return unsupported;
      if (negation || !hits.has(category)) return local;
      return resultOnly(choose(category));
    },
  };
}
