import {
  Bell,
  Box,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  ChartNoAxesCombined,
  CircleAlert,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Gauge,
  Contact,
  FileClock,
  FilePlus2,
  FileText,
  FileUp,
  History,
  KeyRound,
  MapPin,
  MessageCircle,
  Megaphone,
  PackageCheck,
  ReceiptText,
  ScanLine,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  UserRound,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

import {
  PURCHASING_NEW_REQUEST_ITEM,
  purchasingQueueItem,
  staticDestination,
} from "@/lib/navigation";
import {
  QUICK_MENU_BY_KEY,
  type QuickMenuKey,
} from "../../convex/model/home/quickMenu";

const icons: Record<QuickMenuKey, LucideIcon> = {
  "planner.finishedGoods": Box,
  "planner.jobScan": ScanLine,
  "planner.jobScanRecords": ClipboardList,
  "planner.inventoryDashboard": Gauge,
  "planner.storageLayouts": Warehouse,
  "planner.storageLocations": MapPin,
  "planner.customers": Contact,
  "hr.today": Clock3,
  "hr.time": History,
  "hr.requests": FileClock,
  "hr.holidays": CalendarDays,
  "hr.leave": CalendarOff,
  "hr.leaveReview": CalendarCheck,
  "hr.announcements": Megaphone,
  "hr.announcementsManage": ClipboardCheck,
  "hr.notifications": Bell,
  "hr.payslips": FileText,
  "hr.payslipImport": FileUp,
  "hr.profile": UserRound,
  "hr.review": ShieldCheck,
  "hr.employees": Users,
  "hr.periods": CalendarClock,
  "hr.settings": Settings2,
  "admin.access": KeyRound,
  "admin.aiUsage": ChartNoAxesCombined,
  "admin.staffLine": MessageCircle,
  "purchasing.newRequest": FilePlus2,
  "purchasing.mine": ClipboardList,
  "purchasing.approvals": ClipboardCheck,
  "purchasing.orders": ShoppingCart,
  "purchasing.receiving": PackageCheck,
  "purchasing.finance": ReceiptText,
  "purchasing.exceptions": CircleAlert,
};

export function quickMenuTile(key: QuickMenuKey) {
  const entry = QUICK_MENU_BY_KEY.get(key)!;
  const item =
    entry.module !== "purchasing"
      ? staticDestination(entry.key)
      : entry.view === "newRequest"
        ? PURCHASING_NEW_REQUEST_ITEM
        : purchasingQueueItem(entry.view);
  return {
    ...item,
    Icon: icons[key],
    badge: entry.badge,
  };
}
