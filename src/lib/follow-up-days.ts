// The "days without contact" rule, shared by the dashboard (input hints and
// server check), contacts.ts and, later, the AI agent.
// No server-only code here, so both the browser and the server can import it.

export const DEFAULT_DAYS = 14;
export const MIN_DAYS = 1;
// One year. Huge numbers would also make Postgres fail with "date out of range".
export const MAX_DAYS = 365;

export const DAYS_ERROR = `Enter a whole number of days from ${MIN_DAYS} to ${MAX_DAYS}.`;

export function isValidDays(days: number): boolean {
  return Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS;
}

// Text from a form or the URL → number of days, or null if invalid.
// Only digits are accepted, so "2.5", "-3", "1e3" and "abc" are rejected
// (Number() alone would accept some of them, e.g. "1e3" → 1000).
export function parseDays(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const days = Number(text);
  return isValidDays(days) ? days : null;
}
