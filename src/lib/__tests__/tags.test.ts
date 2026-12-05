import { describe, expect, it } from "vitest";
import {
  MAX_TAGS,
  addTag,
  mergeTags,
  normalizeTag,
  parseTags,
  removeTag,
  sameTags,
  tagKey,
} from "../tags";

describe("tags", () => {
  it("normalizes unicode, trims, and collapses whitespace", () => {
    expect(normalizeTag("  ＴＲＡＶＥＬ   diary  ")).toBe("TRAVEL diary");
    expect(normalizeTag("   ")).toBe("");
    expect(normalizeTag("x".repeat(80))).toHaveLength(50);
  });

  it("parses comma, semicolon, and ideographic separators", () => {
    expect(parseTags("Travel, travel; FOOD，旅行、work")).toEqual([
      "Travel",
      "FOOD",
      "旅行",
      "work",
    ]);
  });

  it("dedupes case-insensitively and caps the tag count", () => {
    const many = Array.from({ length: MAX_TAGS + 5 }, (_, index) => `tag-${index}`);
    expect(mergeTags(["Food"], ["food", ...many])).toHaveLength(MAX_TAGS);
  });

  it("adds and removes tags by comparison key", () => {
    const initial = ["Travel"];
    expect(addTag(initial, "travel")).toBe(initial);
    expect(addTag(initial, "Food")).toEqual(["Travel", "Food"]);
    expect(removeTag(["Travel", "Food"], "TRAVEL")).toEqual(["Food"]);
  });

  it("compares tag lists case-insensitively", () => {
    expect(sameTags(["Travel"], ["travel"])).toBe(true);
    expect(sameTags(["Travel"], ["travel", "food"])).toBe(false);
    expect(tagKey(" Food ")).toBe("food");
  });
});
