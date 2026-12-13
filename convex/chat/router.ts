import {
  type Intent,
  type OpenIntent,
  isTool,
  intentRequest,
  readIntent,
} from "../model/chat/intent";
import { TAB_BUTTONS, MENU_LANGUAGES } from "../model/chat/menuLayout";
import { requestIntent } from "../lib/searchProvider";
import type { AiUsagePort } from "../lib/aiUsage";
import { isIsoDate } from "../model/hr/calendar";

export function menuIntent(
  question: string,
  selection?: string,
): Intent | null {
  if (selection) {
    const [tool, argument = ""] = selection.split(":");
    return isTool(tool) &&
      (!argument || (tool === "today.deliveries" && isIsoDate(argument)))
      ? { tool, argument }
      : null;
  }
  const text = question.trim();
  for (const button of Object.values(TAB_BUTTONS).flat()) {
    if (!isTool(button.id)) continue;
    for (const language of MENU_LANGUAGES) {
      if (button.question[language] === text)
        return { tool: button.id, argument: "" };
      const prefix = button.fillIn?.[language].trim();
      if (prefix && text.startsWith(prefix))
        return { tool: button.id, argument: text.slice(prefix.length).trim() };
    }
  }
  return null;
}

export async function route(
  question: string,
  selection: string | undefined,
  usage: AiUsagePort,
): Promise<Intent | OpenIntent | null> {
  const direct = menuIntent(question, selection);
  if (direct || selection) return direct;
  const apiKey = process.env.OPENROUTER_API_KEY?.trim(),
    model = process.env.OPENROUTER_SEARCH_MODEL?.trim();
  if (!apiKey || !model) return null;
  const answer = await requestIntent(
    { apiKey, model, usage, timeoutMs: 8000 },
    intentRequest(model, question),
    (body) => readIntent(body, question),
  );
  return answer.ok ? answer.value : null;
}
