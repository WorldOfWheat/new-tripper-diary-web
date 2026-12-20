"use client";

import { useId, useState } from "react";
import { Tag as TagIcon, X } from "@/components/ui/icons";
import { useTranslation } from "@/lib/i18n";
import { MAX_TAGS, addTag, removeTag } from "@/lib/tags";

interface TagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  disabled?: boolean;
  label?: string;
}

export function TagInput({
  value,
  onChange,
  suggestions = [],
  disabled = false,
  label,
}: TagInputProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [input, setInput] = useState("");

  const commit = () => {
    if (!input.trim()) return;
    const next = addTag(value, input);
    if (next !== value) onChange(next);
    setInput("");
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === "," || event.key === "，") {
      event.preventDefault();
      commit();
      return;
    }
    if (event.key === "Backspace" && input === "" && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  const atLimit = value.length >= MAX_TAGS;

  return (
    <div data-testid="tag-input">
      <h3 className="text-sm font-medium text-zinc-500 dark:text-zinc-400 mb-3">
        {label ?? t("diary.tags.label")}
      </h3>

      {value.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {value.map((tag) => (
            <span
              key={tag}
              data-testid={`tag-input-chip-${tag}`}
              className="inline-flex items-center gap-1 rounded-full bg-purple-100 dark:bg-purple-900/40 px-3 py-1 text-sm text-purple-700 dark:text-purple-300"
            >
              <TagIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {tag}
              <button
                type="button"
                data-testid={`tag-input-remove-${tag}`}
                onClick={() => onChange(removeTag(value, tag))}
                disabled={disabled}
                className="ml-0.5 rounded-full p-0.5 hover:bg-purple-200 dark:hover:bg-purple-800 disabled:opacity-50"
                aria-label={t("diary.tags.remove", { tag })}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      <input
        type="text"
        data-testid="tag-input-field"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commit}
        list={suggestions.length > 0 ? listId : undefined}
        disabled={disabled || atLimit}
        placeholder={
          atLimit
            ? t("diary.tags.limit", { count: MAX_TAGS })
            : t("diary.tags.placeholder")
        }
        aria-label={t("diary.tags.label")}
        className="w-full rounded-xl border border-purple-200 bg-white px-4 py-3 text-zinc-900 focus:outline-none focus:ring-2 focus:ring-purple-400 disabled:opacity-60 dark:border-purple-800 dark:bg-zinc-900 dark:text-zinc-100"
      />

      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      )}
    </div>
  );
}
