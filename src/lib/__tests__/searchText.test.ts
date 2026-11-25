import { describe, expect, it } from "vitest";
import {
  buildSnippet,
  normalizeForSearch,
  searchEntries,
  tokenizeQuery,
  type SearchableEntry,
} from "../searchText";

function entry(overrides: Partial<SearchableEntry>): SearchableEntry {
  return {
    entryId: overrides.entryId ?? "entry-1",
    title: overrides.title ?? "Untitled",
    tags: overrides.tags ?? [],
    content: overrides.content ?? "",
    occurredOn: overrides.occurredOn ?? "2026-01-01",
    wordCount: overrides.wordCount ?? 0,
  };
}

describe("searchText", () => {
  it("normalizes width and case", () => {
    expect(normalizeForSearch("ＴＲＡＶＥＬ Diary")).toBe("travel diary");
  });

  it("tokenizes whitespace and keeps CJK runs intact", () => {
    expect(tokenizeQuery("  Travel   日本 ")).toEqual(["travel", "日本"]);
    expect(tokenizeQuery("   ")).toEqual([]);
  });

  it("requires every token and ranks title matches first", () => {
    const entries = [
      entry({
        entryId: "content-only",
        title: "Day one",
        content: "We ate ramen in Tokyo.",
      }),
      entry({
        entryId: "title-match",
        title: "Tokyo travel",
        content: "Ramen was good.",
      }),
    ];

    const hits = searchEntries(entries, "tokyo ramen");
    expect(hits.map((hit) => hit.entryId)).toEqual([
      "title-match",
      "content-only",
    ]);
  });

  it("matches Chinese substrings without tokenization", () => {
    const entries = [
      entry({ entryId: "cn", content: "今天去了東京鐵塔，晚上吃拉麵。" }),
      entry({ entryId: "other", content: "Nothing relevant." }),
    ];
    expect(searchEntries(entries, "東京").map((hit) => hit.entryId)).toEqual([
      "cn",
    ]);
  });

  it("matches tags", () => {
    const entries = [entry({ entryId: "tagged", tags: ["Japan"] })];
    expect(searchEntries(entries, "japan")).toHaveLength(1);
  });

  it("builds a bounded snippet with ellipses", () => {
    const content = `${"a".repeat(200)} needle ${"b".repeat(200)}`;
    const snippet = buildSnippet(content, ["needle"], 10);
    expect(snippet).toContain("needle");
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
  });

  it("returns no hits for an empty query", () => {
    expect(searchEntries([entry({ content: "anything" })], "   ")).toEqual([]);
  });
});
