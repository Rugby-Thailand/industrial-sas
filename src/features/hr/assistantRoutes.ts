import { hrDayPath, ROUTES } from "@/lib/navigation";
import { isIsoDate } from "../../../convex/model/hr/calendar";
import type { LeaveType } from "../../../convex/model/hr/policy";

export type AssistantTarget =
  | "leave"
  | "correction"
  | "requests"
  | "tasks"
  | "announcements"
  | "holidays"
  | "payslips"
  | "profile"
  | "notifications"
  | "line";

export type AssistantAction = {
  readonly target: AssistantTarget;
  readonly leaveType?: string;
  readonly from?: string;
  readonly to?: string;
  readonly date?: string;
};

export const ASSISTANT_ENABLED =
  process.env.NEXT_PUBLIC_HR_ASSISTANT_ENABLED === "true";

export const ASSISTANT_ROOT = {
  tasks: "/hr/tasks",
  line: "/hr/line",
} as const;

export const REQUEST_TAB = {
  leave: `${ROUTES.hrRequests}?tab=leave`,
  time: `${ROUTES.hrRequests}?tab=time`,
} as const;

export type LeavePrefill = {
  readonly type?: LeaveType;
  readonly from?: string;
  readonly to?: string;
};

const LEAVE_TYPES: readonly LeaveType[] = [
  "ANNUAL",
  "PERSONAL",
  "SICK",
  "MATERNITY",
  "SPOUSE",
  "NEWBORN_CARE",
  "STERILIZATION",
  "MILITARY",
  "TRAINING",
];

export function leavePrefill(
  action: AssistantAction,
): LeavePrefill | undefined {
  if (action.target !== "leave") return undefined;
  const type = LEAVE_TYPES.find((candidate) => candidate === action.leaveType);
  const from = action.from && isIsoDate(action.from) ? action.from : undefined;
  const to = action.to && isIsoDate(action.to) ? action.to : undefined;
  if (!type && !from && !to) return undefined;
  return {
    ...(type ? { type } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

export function assistantHref(action: AssistantAction): string {
  switch (action.target) {
    case "leave":
      return `${ROUTES.hrLeave}?new=1`;
    case "correction":
      return action.date && isIsoDate(action.date)
        ? hrDayPath(action.date)
        : ROUTES.hrTime;
    case "requests":
      return REQUEST_TAB.leave;
    case "tasks":
      return ASSISTANT_ROOT.tasks;
    case "announcements":
      return ROUTES.hrAnnouncements;
    case "holidays":
      return ROUTES.hrHolidays;
    case "payslips":
      return ROUTES.hrPayslips;
    case "profile":
      return ROUTES.hrProfile;
    case "notifications":
      return ROUTES.hrNotifications;
    case "line":
      return ASSISTANT_ROOT.line;
  }
}

export const TASK_OVERFLOW = {
  leave: REQUEST_TAB.leave,
  correction: `${REQUEST_TAB.time}&status=RETURNED`,
  acknowledgment: ROUTES.hrAnnouncements,
} as const;

export type AssistantTask = {
  readonly kind: keyof typeof TASK_OVERFLOW;
  readonly id: string;
  readonly date: string;
  readonly title?: string;
};

export function assistantTaskHref(task: AssistantTask): string {
  if (task.kind === "correction") return hrDayPath(task.date);
  const root = task.kind === "leave" ? ROUTES.hrLeave : ROUTES.hrAnnouncements;
  return `${root}/${encodeURIComponent(task.id)}`;
}

export function lineChatHref(basicId?: string) {
  return basicId && /^@[a-zA-Z0-9._-]+$/.test(basicId)
    ? `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}`
    : undefined;
}
