/**
 * Staff LINE rich menu layout: tabs, buttons, labels and geometry. No imports,
 * so `scripts/line/rich-menu-artwork.mjs` can load this file directly in Node
 * to draw the PNGs that match it. Change a label or the geometry here, rerun
 * the script, and bump `MENU_ARTWORK_VERSION` so deployments rebuild menus.
 */

export const MENU_ARTWORK_VERSION = 2;
export const MENU_LANGUAGES = ["th", "en"] as const;
export type MenuLanguage = (typeof MENU_LANGUAGES)[number];

export const MENU_TABS = ["today", "waiting", "stock", "myHr"] as const;
export type MenuTab = (typeof MENU_TABS)[number];

/** LINE's compact rich menu size; under 1 MB as PNG. */
export const MENU_SIZE = { width: 2500, height: 843 } as const;
export const MENU_HEADER_HEIGHT = 230;

type Text = Readonly<Record<MenuLanguage, string>>;

export const TAB_LABELS: Readonly<Record<MenuTab, Text>> = {
  today: { en: "Today", th: "วันนี้" },
  waiting: { en: "Waiting for me", th: "รอฉัน" },
  stock: { en: "Stock", th: "สต็อก" },
  myHr: { en: "My HR", th: "งาน HR ของฉัน" },
};

export interface MenuButton {
  readonly id: string;
  /** Short label drawn on the artwork. */
  readonly label: Text;
  /** The question shown in the chat when tapped. */
  readonly question: Text;
  /** Opens the keyboard with this text instead of sending a question. */
  readonly fillIn?: Text;
}

export const TAB_BUTTONS: Readonly<Record<MenuTab, readonly MenuButton[]>> = {
  today: [
    {
      id: "today.attention",
      label: { en: "Needs attention", th: "ต้องดูวันนี้" },
      question: {
        en: "What needs attention today?",
        th: "วันนี้มีอะไรต้องดูบ้าง",
      },
    },
    {
      id: "today.deliveries",
      label: { en: "Late or due deliveries", th: "ส่งของช้าหรือใกล้ถึง" },
      question: {
        en: "Which deliveries are late or due this week?",
        th: "ส่งของไหนช้าหรือถึงกำหนดสัปดาห์นี้",
      },
    },
  ],
  waiting: [
    {
      id: "waiting.approvals",
      label: { en: "Waiting for my approval", th: "รออนุมัติจากฉัน" },
      question: {
        en: "What's waiting for my approval?",
        th: "มีอะไรรอฉันอนุมัติบ้าง",
      },
    },
    {
      id: "waiting.myRequest",
      label: { en: "Where is my PR?", th: "PR ของฉันถึงไหน" },
      question: {
        en: "Where is my purchase request?",
        th: "ใบขอซื้อของฉันถึงไหนแล้ว",
      },
    },
    {
      id: "waiting.arriving",
      label: { en: "Arriving this week", th: "ของเข้าสัปดาห์นี้" },
      question: {
        en: "What's arriving this week?",
        th: "สัปดาห์นี้มีของเข้าอะไรบ้าง",
      },
    },
  ],
  stock: [
    {
      id: "stock.find",
      label: { en: "Find a product", th: "ค้นหาสินค้า" },
      question: { en: "Stock of a product", th: "สต็อกสินค้า" },
      fillIn: { en: "Stock: ", th: "สต็อก: " },
    },
    {
      id: "stock.aging",
      label: { en: "Over 90 days", th: "ค้างเกิน 90 วัน" },
      question: {
        en: "What stock has sat over 90 days?",
        th: "สต็อกไหนค้างเกิน 90 วัน",
      },
    },
    {
      id: "stock.space",
      label: { en: "Space left", th: "พื้นที่ว่าง" },
      question: {
        en: "How much space is left in each zone?",
        th: "แต่ละโซนเหลือพื้นที่เท่าไร",
      },
    },
  ],
  myHr: [
    {
      id: "myHr.clock",
      label: { en: "Clocked in?", th: "ลงเวลาแล้วหรือยัง" },
      question: {
        en: "Am I clocked in today?",
        th: "วันนี้ฉันลงเวลาเข้างานแล้วหรือยัง",
      },
    },
    {
      id: "myHr.leave",
      label: { en: "Leave left", th: "วันลาคงเหลือ" },
      question: {
        en: "How much leave do I have left?",
        th: "ฉันเหลือวันลากี่วัน",
      },
    },
    {
      id: "myHr.requests",
      label: { en: "My requests", th: "คำขอของฉัน" },
      question: {
        en: "Where is my leave request?",
        th: "คำขอลาของฉันถึงไหนแล้ว",
      },
    },
    {
      id: "myHr.announcements",
      label: { en: "Announcements", th: "ประกาศ" },
      question: { en: "Any announcements for me?", th: "มีประกาศถึงฉันไหม" },
    },
  ],
};

export const UNLINKED_KEY = "unlinked";
export const UNLINKED_LABEL: Text = {
  en: "Link to Yongkit",
  th: "เชื่อมบัญชีโยงกิจ",
};
export const CHAT_BAR: Text & { unlinked: string } = {
  en: "Menu",
  th: "เมนู",
  unlinked: "เมนู · Menu",
};

export interface TabMenu {
  readonly language: MenuLanguage;
  readonly tabs: readonly MenuTab[];
  readonly active: MenuTab;
}

/** `th-1011-stock`: language, tab set as bits in MENU_TABS order, active tab. */
export function tabMenuKey({ language, tabs, active }: TabMenu): string {
  const mask = MENU_TABS.map((tab) => (tabs.includes(tab) ? "1" : "0")).join(
    "",
  );
  return `${language}-${mask}-${active}`;
}

export function parseTabMenuKey(key: string): TabMenu | null {
  const match = /^(th|en)-([01]{4})-([A-Za-z]+)$/.exec(key);
  if (!match) return null;
  const tabs = MENU_TABS.filter((_, index) => match[2]![index] === "1");
  const active = tabs.find((tab) => tab === match[3]);
  if (!active) return null;
  return { language: match[1] as MenuLanguage, tabs, active };
}

/** Every tab menu: each non-empty tab set, each of its tabs, each language. */
export function allTabMenus(): TabMenu[] {
  const menus: TabMenu[] = [];
  for (const language of MENU_LANGUAGES)
    for (let mask = 1; mask < 1 << MENU_TABS.length; mask++) {
      const tabs = MENU_TABS.filter((_, index) => mask & (1 << index));
      for (const active of tabs) menus.push({ language, tabs, active });
    }
  return menus;
}

export const menuImagePath = (key: string) => `/line/rich-menu/${key}.png`;

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Split the width into `count` boxes; the last absorbs rounding. */
function columns(count: number, y: number, height: number): Box[] {
  const width = Math.floor(MENU_SIZE.width / count);
  return Array.from({ length: count }, (_, index) => ({
    x: index * width,
    y,
    width: index === count - 1 ? MENU_SIZE.width - index * width : width,
    height,
  }));
}

export function tabMenuBoxes(menu: TabMenu) {
  return {
    tabs: columns(menu.tabs.length, 0, MENU_HEADER_HEIGHT),
    buttons: columns(
      TAB_BUTTONS[menu.active].length,
      MENU_HEADER_HEIGHT,
      MENU_SIZE.height - MENU_HEADER_HEIGHT,
    ),
  };
}

export const unlinkedBox: Box = { x: 0, y: 0, ...MENU_SIZE };
