export function ftsQuery(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => `"${term.replaceAll('"', '""')}"`)
    .join(' AND ');
}

export function canUseFts(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /[%_]/.test(trimmed)) return false;
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return false;
  const terms = trimmed.split(/\s+/).filter(Boolean);
  return terms.length > 0 && terms.every((term) => [...term].length >= 3);
}
