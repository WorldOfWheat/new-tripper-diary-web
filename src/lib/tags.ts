/** Tag normalization shared by the editor, filters, and bulk import. */

export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 50;

/** Visible tag name: NFKC-normalized, trimmed, whitespace collapsed. */
export function normalizeTag(raw: string): string {
  const name = raw.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (!name) return "";
  return name.slice(0, MAX_TAG_LENGTH).trim();
}

/** Comparison key: case-insensitive, dialect-independent. */
export function tagKey(raw: string): string {
  return normalizeTag(raw).toLowerCase();
}

/**
 * Parse a free-form tag string (comma / semicolon / ideographic comma
 * separated) into a normalized, de-duplicated list.
 */
export function parseTags(input: string): string[] {
  const parts = input.split(/[,，;；、]/);
  return mergeTags([], parts);
}

/**
 * Append tags to an existing list, preserving order and de-duplicating by
 * comparison key. Returns a new array; invalid/duplicate/overflow entries are
 * dropped.
 */
export function mergeTags(existing: string[], additions: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of [...existing, ...additions]) {
    const name = normalizeTag(raw);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
    if (result.length >= MAX_TAGS) break;
  }

  return result;
}

/** Add one tag. Returns the original array when nothing changes. */
export function addTag(existing: string[], raw: string): string[] {
  const next = mergeTags(existing, [raw]);
  return next.length === existing.length ? existing : next;
}

/** Remove a tag by comparison key. */
export function removeTag(existing: string[], raw: string): string[] {
  const key = tagKey(raw);
  return existing.filter((tag) => tagKey(tag) !== key);
}

/** True when two tag lists contain the same tags in the same order. */
export function sameTags(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return (
    left.length === right.length &&
    left.every((tag, index) => tagKey(tag) === tagKey(right[index]))
  );
}
