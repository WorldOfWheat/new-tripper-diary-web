/**
 * Pure text-search helpers for the local (browser-side) diary index.
 *
 * The index stores decrypted content in IndexedDB, so search never involves
 * the server. These functions are dependency-free and unit-testable in Node.
 */

export interface SearchableEntry {
  entryId: string;
  title: string;
  tags: string[];
  content: string;
  occurredOn: string;
  wordCount: number;
  starred?: boolean;
}

export interface SearchHit extends SearchableEntry {
  score: number;
  snippet: string;
}

/** Unicode-normalized, case-insensitive comparison form. */
export function normalizeForSearch(input: string): string {
  return input.normalize("NFKC").toLowerCase();
}

/**
 * Split a query into tokens. Whitespace separates tokens; a run of CJK
 * characters without spaces stays a single token and is matched by substring.
 */
export function tokenizeQuery(query: string): string[] {
  return normalizeForSearch(query)
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

function scoreFor(
  entry: SearchableEntry,
  tokens: string[],
): { score: number; matched: boolean } {
  const title = normalizeForSearch(entry.title);
  const tags = normalizeForSearch(entry.tags.join(" "));
  const content = normalizeForSearch(entry.content);

  let score = 0;
  for (const token of tokens) {
    const titleHits = countOccurrences(title, token);
    const tagHits = countOccurrences(tags, token);
    const contentHits = countOccurrences(content, token);

    if (titleHits + tagHits + contentHits === 0) {
      return { score: 0, matched: false };
    }

    score += titleHits * 12 + tagHits * 8 + contentHits * 2;
    if (token.length >= 2) score += 2;
  }

  return { score, matched: true };
}

/**
 * Build a short plain-text excerpt around the first matching token.
 * The caller must render it as text (never as HTML).
 */
export function buildSnippet(
  content: string,
  tokens: string[],
  radius = 90,
): string {
  const collapsed = content.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";

  const normalized = normalizeForSearch(collapsed);
  let matchIndex = -1;
  for (const token of tokens) {
    const index = normalized.indexOf(token);
    if (index !== -1 && (matchIndex === -1 || index < matchIndex)) {
      matchIndex = index;
    }
  }

  if (matchIndex === -1) {
    return collapsed.length <= radius * 2
      ? collapsed
      : `${collapsed.slice(0, radius * 2)}…`;
  }

  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(collapsed.length, matchIndex + radius);
  return `${start > 0 ? "…" : ""}${collapsed.slice(start, end)}${
    end < collapsed.length ? "…" : ""
  }`;
}

/**
 * Search indexed entries. Every query token must appear somewhere in the
 * entry (AND semantics); results are ranked by title > tags > content.
 */
export function searchEntries(
  entries: SearchableEntry[],
  query: string,
  limit = 100,
): SearchHit[] {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return [];

  const hits: SearchHit[] = [];
  for (const entry of entries) {
    const { score, matched } = scoreFor(entry, tokens);
    if (!matched) continue;
    hits.push({
      ...entry,
      score,
      snippet: buildSnippet(entry.content, tokens),
    });
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.occurredOn.localeCompare(a.occurredOn);
  });

  return hits.slice(0, limit);
}
