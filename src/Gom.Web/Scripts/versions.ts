/** "3.4.0" as numbers, or null for anything that is not exactly three numbers joined by dots (a hint is never given from a guess). */
const parts = (version: string): number[] | null => {
  const found = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(version.trim());
  return found === null ? null : [Number(found[1]), Number(found[2]), Number(found[3])];
};

/** Whether `app` is an older release than `server`; false when either is not a plain `MAJOR.MINOR.PATCH`. */
export function olderThan(app: string, server: string): boolean {
  const a = parts(app);
  const b = parts(server);
  if (a === null || b === null) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}
