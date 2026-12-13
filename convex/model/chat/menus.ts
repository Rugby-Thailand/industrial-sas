import {
  CHAT_BAR,
  MENU_ARTWORK_VERSION,
  MENU_SIZE,
  MENU_TABS,
  TAB_BUTTONS,
  TAB_LABELS,
  UNLINKED_KEY,
  UNLINKED_LABEL,
  allTabMenus,
  parseTabMenuKey,
  tabMenuBoxes,
  tabMenuKey,
  unlinkedBox,
  type MenuLanguage,
  type MenuTab,
} from "./menuLayout";
import type { ChatTopic } from "./topics";

/** Which chat topics put a tab on the bottom menu. */
const TAB_TOPICS: Readonly<Record<MenuTab, readonly ChatTopic[]>> = {
  today: ["today"],
  waiting: [
    "purchaseApprovals",
    "myPurchaseRequests",
    "arrivingGoods",
    "teamLeave",
  ],
  // Stock answers come from Buildings and from the inventory dashboard.
  stock: ["stock", "today"],
  myHr: ["myHr"],
};

/** The member's tabs, in menu order; empty means no tab menu. */
export function menuTabs(topics: readonly ChatTopic[]): MenuTab[] {
  return MENU_TABS.filter((tab) =>
    TAB_TOPICS[tab].some((topic) => topics.includes(topic)),
  );
}

/** The menu a linked member starts on, or null when they have no tab. */
export function memberMenuKey(
  topics: readonly ChatTopic[],
  language: MenuLanguage,
): string | null {
  const tabs = menuTabs(topics);
  return tabs.length === 0
    ? null
    : tabMenuKey({ language, tabs, active: tabs[0]! });
}

export const ALL_MENU_KEYS: readonly string[] = [
  UNLINKED_KEY,
  ...allTabMenus().map(tabMenuKey),
];

/** Rich menu alias IDs: `[a-z0-9_-]{1,32}`. */
export const menuAliasId = (key: string) => `yk-${key.toLowerCase()}`;

/** Postback data a tab switch sends; the chat router ignores it. */
export const TAB_SWITCH_PREFIX = "tab=";
/** Postback data a menu button sends; PR 6 answers it. */
export const ASK_PREFIX = "ask=";
/** Postback data that asks for a new Link card. */
export const LINK_POSTBACK = "link";

type Action = Record<string, string>;

function tabAreas(key: string) {
  const menu = parseTabMenuKey(key);
  if (!menu) return null;
  const { language } = menu;
  const boxes = tabMenuBoxes(menu);
  const areas: { bounds: object; action: Action }[] = [];
  menu.tabs.forEach((tab, index) => {
    if (tab === menu.active) return;
    areas.push({
      bounds: boxes.tabs[index]!,
      action: {
        type: "richmenuswitch",
        richMenuAliasId: menuAliasId(tabMenuKey({ ...menu, active: tab })),
        data: TAB_SWITCH_PREFIX + tab,
        label: TAB_LABELS[tab][language].slice(0, 20),
      },
    });
  });
  TAB_BUTTONS[menu.active].forEach((button, index) => {
    const action: Action = {
      type: "postback",
      data: ASK_PREFIX + button.id,
      label: button.label[language].slice(0, 20),
    };
    if (button.fillIn) {
      action.inputOption = "openKeyboard";
      action.fillInText = button.fillIn[language];
    } else action.displayText = button.question[language];
    areas.push({ bounds: boxes.buttons[index]!, action });
  });
  return {
    chatBarText: CHAT_BAR[language],
    areas,
  };
}

/**
 * The LINE rich menu object for a key, without its name. `null` for an
 * unknown key. The not-linked menu has 1 button that asks for a Link card.
 */
export function richMenuBody(key: string) {
  const body =
    key === UNLINKED_KEY
      ? {
          chatBarText: CHAT_BAR.unlinked,
          areas: [
            {
              bounds: unlinkedBox,
              action: {
                type: "postback",
                data: LINK_POSTBACK,
                label: UNLINKED_LABEL.en,
                displayText: `${UNLINKED_LABEL.th} · ${UNLINKED_LABEL.en}`,
              },
            },
          ],
        }
      : tabAreas(key);
  return body && { size: MENU_SIZE, selected: true, ...body };
}

/** Names carry the connection so cleanup never touches another deployment's menus. */
export const richMenuName = (connectionTag: string, key: string) =>
  `yongkit:${connectionTag}:${key}`;
export const richMenuNamePrefix = (connectionTag: string) =>
  `yongkit:${connectionTag}:`;

/** Changes whenever the menu object or its artwork changes. */
export function menuLayoutHash(key: string): string {
  const text = `${MENU_ARTWORK_VERSION}:${key}:${JSON.stringify(richMenuBody(key))}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
