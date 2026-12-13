/** Chat text and Staff LINE routing rows are kept this long (5.15). */
export const CHAT_RETENTION_DAYS = 30;
export const CHAT_RETENTION_MS = CHAT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Calendar month in Bangkok time (no DST), e.g. "2026-12". */
export const replyMonth = (now: number) =>
  new Date(now + BANGKOK_OFFSET_MS).toISOString().slice(0, 7);
