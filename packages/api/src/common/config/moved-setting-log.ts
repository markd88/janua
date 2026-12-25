/**
 * Says that a setting is still in its old place, though Janua now keeps it in the database. `place` is where it was
 * found. The line never holds the value, which can be a secret.
 */
export function logMovedSetting(place: string, result: "copied" | "ignored" | "invalid"): void {
  console.warn(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "warn",
      event: "config.moved_to_admin",
      setting: place,
      result,
    }),
  );
}
