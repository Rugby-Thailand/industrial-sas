import { decideAssistant } from "../model/assistant/intent";
import type { Category } from "./policy";

/**
 * LINE input → one fixed category. Postback data is an exact allowlist; typed
 * text uses the shared closed lexicon and keeps only the category (§7.1 rule
 * 7). Text never yields `PERSONAL_LEAVE`; only the ลากิจ postback does.
 * Ambiguous, unsupported or empty input answers with the menu.
 */

const POSTBACK: Readonly<Record<string, Category>> = Object.freeze({
  "hr:LEAVE": "LEAVE",
  "hr:PERSONAL_LEAVE": "PERSONAL_LEAVE",
  "hr:CORRECTION": "CORRECTION",
  "hr:REQUESTS": "REQUESTS",
  "hr:TASKS": "TASKS",
  "hr:TODAY": "TODAY",
  "hr:MENU": "MENU",
});

export function postbackCategory(data: unknown): Category {
  return typeof data === "string" && Object.hasOwn(POSTBACK, data)
    ? POSTBACK[data]!
    : "MENU";
}

export function textCategory(input: unknown): Category {
  if (typeof input !== "string") return "MENU";
  const category = decideAssistant(input, null, "line").local.category;
  switch (category) {
    case "CORRECTION":
    case "REQUESTS":
    case "TASKS":
    case "LEAVE":
      return category;
    default:
      return "MENU";
  }
}
