/** "2026-12-25" as "Dec 25", in UTC, with the year if it is not this one. English, because it stands in sentences. */
export function formatDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  return date.toLocaleDateString("en-US", {
    timeZone: "UTC",
    year: date.getUTCFullYear() === new Date().getUTCFullYear() ? undefined : "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * "Days are in UTC: a new day begins at 4:00 PM your time." Without the second half where that is midnight. `now` counts
 * because the hour can change with summer time.
 */
export function utcNote(now = new Date()): string {
  const nextDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  if (nextDay.getHours() === 0 && nextDay.getMinutes() === 0) return "Days are in UTC.";
  const time = nextDay.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `Days are in UTC: a new day begins at ${time} your time.`;
}
