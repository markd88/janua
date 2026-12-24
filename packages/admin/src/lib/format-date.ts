/** Date and time as the browser's language writes them. Text that is not a date is returned unchanged. */
export function formatDate(value: string | number): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}
