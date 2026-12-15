import {
  providerRequest as lineRequest,
  readBoundedBody,
  parseJson,
  jsonRecord,
  isLineUserId,
} from "../customerLine";
const maxJsonBytes = 16 * 1024;
async function json(response: Response) {
  const body = await readBoundedBody(response, maxJsonBytes);
  if (body === null) return null;
  try {
    return jsonRecord(parseJson(body));
  } catch {
    return null;
  }
}

/** `POST /v2/bot/user/{userId}/linkToken`; null on any failure. */
export async function issueLinkToken(
  token: string,
  lineUserId: string,
): Promise<string | null> {
  if (!isLineUserId(lineUserId)) return null;
  try {
    return await lineRequest(
      `/v2/bot/user/${lineUserId}/linkToken`,
      token,
      { method: "POST" },
      async (response) => {
        if (!response.ok) return null;
        const value = (await json(response))?.linkToken;
        return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)
          ? value
          : null;
      },
    );
  } catch {
    return null;
  }
}

/**
 * - `accepted`: LINE accepted the reply (not proof of delivery).
 * - `invalid_handle`: 400 for an unusable reply token.
 * - `rejected`: any other definite 4xx.
 * - `unknown`: 5xx, 408, 429, network error or timeout; LINE may have accepted.
 */
export type ReplyResult =
  "accepted" | "invalid_handle" | "rejected" | "unknown";

export async function sendReply(
  token: string,
  replyHandle: string,
  preparedBody: string,
): Promise<ReplyResult> {
  let messages: unknown;
  try {
    messages = jsonRecord(JSON.parse(preparedBody))?.messages;
  } catch {
    return "rejected";
  }
  if (!Array.isArray(messages) || messages.length === 0) return "rejected";
  try {
    return await lineRequest(
      "/v2/bot/message/reply",
      token,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ replyToken: replyHandle, messages }),
      },
      async (response) => {
        if (response.ok) return "accepted";
        if (response.status === 400) {
          const message = (await json(response))?.message;
          return typeof message === "string" && /reply token/i.test(message)
            ? "invalid_handle"
            : "rejected";
        }
        if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429
        )
          return "rejected";
        return "unknown";
      },
    );
  } catch {
    return "unknown";
  }
}

export async function leaveChat(token: string, id: string) {
  if (!/^[CR][a-fA-F0-9]{32}$/.test(id)) return false;
  const kind = id.startsWith("C") ? "group" : "room";
  return lineRequest(
    "/v2/bot/" + kind + "/" + id + "/leave",
    token,
    { method: "POST" },
    (response) => response.ok,
  ).catch(() => false);
}

/**
 * Rich menu calls. `rate_limited` and `unknown` are worth a later retry;
 * `rejected` is a definite refusal; `missing` is a 404.
 */
export type MenuResult =
  "ok" | "missing" | "rate_limited" | "rejected" | "unknown";

function menuStatus(response: Response): MenuResult {
  if (response.ok) return "ok";
  if (response.status === 404) return "missing";
  if (response.status === 429) return "rate_limited";
  if (
    response.status >= 400 &&
    response.status < 500 &&
    response.status !== 408
  )
    return "rejected";
  return "unknown";
}

const isRichMenuId = (value: unknown): value is string =>
  typeof value === "string" && /^richmenu-[0-9a-f]{32}$/.test(value);
const pathId = (value: string) => encodeURIComponent(value);

async function menuCall(
  path: string,
  token: string,
  init: RequestInit,
  host: "api" | "data" = "api",
): Promise<MenuResult> {
  try {
    return await lineRequest(path, token, init, menuStatus, undefined, host);
  } catch {
    return "unknown";
  }
}

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined
    ? {}
    : {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
});

export async function createRichMenu(
  token: string,
  menu: object,
): Promise<{ richMenuId: string } | { failed: MenuResult }> {
  try {
    return await lineRequest(
      "/v2/bot/richmenu",
      token,
      jsonInit("POST", menu),
      async (response) => {
        const status = menuStatus(response);
        if (status !== "ok") return { failed: status };
        const id = (await json(response))?.richMenuId;
        return isRichMenuId(id)
          ? { richMenuId: id }
          : { failed: "unknown" as const };
      },
    );
  } catch {
    return { failed: "unknown" };
  }
}

export const uploadRichMenuImage = (
  token: string,
  richMenuId: string,
  png: Uint8Array<ArrayBuffer>,
) =>
  menuCall(
    `/v2/bot/richmenu/${pathId(richMenuId)}/content`,
    token,
    { method: "POST", headers: { "content-type": "image/png" }, body: png },
    "data",
  );

export const deleteRichMenu = (token: string, richMenuId: string) =>
  menuCall(`/v2/bot/richmenu/${pathId(richMenuId)}`, token, {
    method: "DELETE",
  });

/** Point an alias at a menu: create it, or move it when it already exists. */
export async function setRichMenuAlias(
  token: string,
  richMenuAliasId: string,
  richMenuId: string,
): Promise<MenuResult> {
  const created = await menuCall(
    "/v2/bot/richmenu/alias",
    token,
    jsonInit("POST", { richMenuAliasId, richMenuId }),
  );
  if (created !== "rejected") return created;
  return menuCall(
    `/v2/bot/richmenu/alias/${pathId(richMenuAliasId)}`,
    token,
    jsonInit("POST", { richMenuId }),
  );
}

export function linkUserMenu(
  token: string,
  lineUserId: string,
  richMenuId: string,
): Promise<MenuResult> {
  if (!isLineUserId(lineUserId)) return Promise.resolve("rejected");
  return menuCall(
    `/v2/bot/user/${lineUserId}/richmenu/${pathId(richMenuId)}`,
    token,
    { method: "POST" },
  );
}

/** Back to the default (not-linked) menu; a user without one is fine. */
export async function unlinkUserMenu(
  token: string,
  lineUserId: string,
): Promise<MenuResult> {
  if (!isLineUserId(lineUserId)) return "rejected";
  const result = await menuCall(`/v2/bot/user/${lineUserId}/richmenu`, token, {
    method: "DELETE",
  });
  return result === "missing" ? "ok" : result;
}

/** LINE's limit on user IDs in one bulk link or unlink call. */
const BULK_MENU_USERS_MAX = 500;

const bulkUsers = (lineUserIds: readonly string[]) =>
  lineUserIds.length > 0 &&
  lineUserIds.length <= BULK_MENU_USERS_MAX &&
  lineUserIds.every(isLineUserId);

/**
 * `POST /v2/bot/richmenu/bulk/link`. A 202 means LINE accepted the request
 * and links in the background; one invalid user ID refuses it all (400).
 */
export function linkUsersMenu(
  token: string,
  lineUserIds: readonly string[],
  richMenuId: string,
): Promise<MenuResult> {
  if (!bulkUsers(lineUserIds)) return Promise.resolve("rejected");
  return menuCall(
    "/v2/bot/richmenu/bulk/link",
    token,
    jsonInit("POST", { richMenuId, userIds: lineUserIds }),
  );
}

/** `POST /v2/bot/richmenu/bulk/unlink`: back to the default menu. */
export function unlinkUsersMenu(
  token: string,
  lineUserIds: readonly string[],
): Promise<MenuResult> {
  if (!bulkUsers(lineUserIds)) return Promise.resolve("rejected");
  return menuCall(
    "/v2/bot/richmenu/bulk/unlink",
    token,
    jsonInit("POST", { userIds: lineUserIds }),
  );
}

export const setDefaultRichMenu = (token: string, richMenuId: string) =>
  menuCall(`/v2/bot/user/all/richmenu/${pathId(richMenuId)}`, token, {
    method: "POST",
  });

const maxListBytes = 2 * 1024 * 1024;
async function list<T>(
  path: string,
  token: string,
  field: string,
  pick: (item: Record<string, unknown>) => T | null,
): Promise<T[] | null> {
  try {
    return await lineRequest(path, token, {}, async (response) => {
      if (!response.ok) return null;
      const body = await readBoundedBody(response, maxListBytes);
      if (body === null) return null;
      const items = jsonRecord(parseJson(body))?.[field];
      if (!Array.isArray(items)) return null;
      return items.flatMap((item) => {
        const picked = pick(jsonRecord(item) ?? {});
        return picked === null ? [] : [picked];
      });
    });
  } catch {
    return null;
  }
}

/** The bot's rich menus (id and name); null when LINE didn't answer. */
export const listRichMenus = (token: string) =>
  list("/v2/bot/richmenu/list", token, "richmenus", (item) =>
    isRichMenuId(item.richMenuId) && typeof item.name === "string"
      ? { richMenuId: item.richMenuId, name: item.name }
      : null,
  );

export const listRichMenuAliases = (token: string) =>
  list("/v2/bot/richmenu/alias/list", token, "aliases", (item) =>
    typeof item.richMenuAliasId === "string" && isRichMenuId(item.richMenuId)
      ? { richMenuAliasId: item.richMenuAliasId, richMenuId: item.richMenuId }
      : null,
  );
