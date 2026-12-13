import {
  CHAT_LEVELS,
  CHAT_TOPIC_KEYS,
  topicEnabled,
  webLevel,
  type ChatEntitlements,
  type ChatLevel,
  type ChatTopic,
} from "./topics";

interface ChatRole {
  readonly permissionCodes: readonly string[];
  readonly levels?: Partial<Record<ChatTopic, ChatLevel>>;
}

export function lowerLevel(a: ChatLevel, b: ChatLevel): ChatLevel {
  return CHAT_LEVELS.indexOf(a) < CHAT_LEVELS.indexOf(b) ? a : b;
}

export function roleChatLevel(role: ChatRole, topic: ChatTopic): ChatLevel {
  const web = webLevel(topic, role.permissionCodes);
  return lowerLevel(web, role.levels?.[topic] ?? web);
}

/** The topics any of these active roles can use in chat, in topic order. */
export function chatTopics(
  roles: readonly ChatRole[],
  enabled: ChatEntitlements,
): ChatTopic[] {
  return CHAT_TOPIC_KEYS.filter(
    (topic) =>
      topicEnabled(topic, enabled) &&
      roles.some((role) => roleChatLevel(role, topic) !== "off"),
  );
}

/** The caller supplies only active roles for this member. */
export function canUseChat(
  roles: readonly ChatRole[],
  enabled: ChatEntitlements,
) {
  return chatTopics(roles, enabled).length > 0;
}

/** Test each role separately. Name the first gate no role passes at the requested level. */
export function chatAccess(
  roles: readonly ChatRole[],
  enabled: ChatEntitlements,
  topic: ChatTopic,
  required: Exclude<ChatLevel, "off">,
  agent: ChatLevel,
) {
  let level: ChatLevel = "off";
  let lock: "webRight" | "chatLevel" | "agent" = "webRight";
  if (topicEnabled(topic, enabled)) {
    for (const role of roles) {
      const web = webLevel(topic, role.permissionCodes);
      const chat = roleChatLevel(role, topic);
      const allowed = lowerLevel(chat, agent);
      if (CHAT_LEVELS.indexOf(allowed) > CHAT_LEVELS.indexOf(level))
        level = allowed;
      if (lowerLevel(chat, required) === required) lock = "agent";
      else if (lock === "webRight" && lowerLevel(web, required) === required)
        lock = "chatLevel";
    }
  }
  return lowerLevel(level, required) === required
    ? ({ allowed: true, level, lock: null } as const)
    : ({ allowed: false, level, lock } as const);
}
