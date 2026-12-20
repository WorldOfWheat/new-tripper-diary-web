# Icon rules — Psychedelic Rounded Duo

**Origin.** Custom set replaces `lucide-react` across the Tripper Diary UI. It takes its rounded, friendly geometry from the app's 2px `psychedelic-border` cards (`rounded-xl` / `rounded-2xl`), medium weight from its sans-serif labels, and duotone depth from the purple → pink → orange glow palette (`--psychedelic-start/mid/end`, `#7c3aed` / `#ec4899` / `#f97316`, with lightened dark-theme variants). Icons inherit text color so the same set works on glass cards, gradient headers, colored alerts, and dark mode.

## Rules

- **Canvas:** `0 0 24 24`; live area sits inside `2 → 22` (small optical overshoot to `21.5`).
- **View:** straight-on front/side elevation; no isometric projection.
- **Construction:** stroked paths plus inset secondary fills; no masks, clip paths, filters, or gradients.
- **Weight:** uniform `2` unit stroke, `stroke-linecap="round"`, `stroke-linejoin="round"`.
- **Corners:** rounded keyshapes, radius ≈ `2.5–3` units on rectangles; circles stay true.
- **Tones:** primary = `currentColor` stroke. Secondary = `fill="currentColor"` at opacity `0.14`, inset inside the enclosing stroke with a visible gap so outline and tint never merge into one solid mass.
- **Negative space:** detail is made with open strokes or cut-out shapes; small dots use solid `currentColor` circles.
- **Details:** thin ticks and text lines are kept to 2–3 per icon; dense toolbar sizes prefer fewer strokes.
- **Modifiers:** check / plus / cross badges sit at the right of user and document shapes at roughly `10–12 × 10–12` units, with the base shape shortened to leave room.
- **Signature:** every enclosed body carries a soft inner tint, giving the set its "glow inside a rounded outline" character; open-line icons (arrows, checks, crosses, plus, loader) carry none.

## Sizes

- Master drawings are shown at `16px` and `20px` (`h-4 w-4`, `h-5 w-5`) for UI controls, with `24px–32px` action glyphs and `40px–64px` empty-state / header illustrations.
- One `24px` master drawing is used for all sizes. At `16px` the 2-unit stroke renders at ≈ `1.33px`; at `64px` it scales to ≈ `5.3px`, matching the app's existing heavy empty-state line graphics.
- The filled `Star` state relies on Tailwind `fill-current`; the `<svg>` root carries `fill="none"` so the body path inherits fill only when the product requests it.

## Shared parts

- **Circle glyphs** (`AlertCircle`, `CheckCircle`, `Clock`, `Compass`, `Globe`, `HelpCircle`, `Info`, `Search`): outer `r=9` (Search `r=6.8`), inner tint disc `r=6.4` (Search `r=4.4`).
- **User family** (`User`, `UserCheck`, `UserPlus`, `UserX`, `Users`): head `r=3.3–3.6`, shoulder dome arc from `y=20–20.5`, tinted closed dome inside.
- **Sheet family** (`FileText`, `ScrollText`): folded/curled top-right corner, vertical text strokes centered around `x=12`.
- **Bin pair** (`Trash`, `Trash2`): identical tapered body and lid; `Trash2` adds two vertical interior strokes.
- **Arrows** (`ArrowLeft`, `ArrowRight`, `ArrowUpDown`, `ChevronLeft`, `ChevronRight`, `LogIn`, `LogOut`, `Download`, `Upload`): same `2`-unit shaft and `45°` chevron heads with round caps.

## Decisions

- **Single master size instead of separate large drawings.** Large instances are mostly 32–64px empty-state illustrations, not dense toolbars; a single drawing keeps the set coherent and avoids mismatched silhouettes between page cards and buttons.
- **Inner tint instead of 0.4 duotone fill.** Full-body 0.4 secondary fills read muddy against the app's saturated purple/pink/orange surfaces and glass cards; a 0.14 inset tint preserves the glow mood without competing with text.
- **No gradient fills in icons.** Gradients on icon strokes would need IDs that repeat when icons are inlined multiple times; `currentColor` also lets each button/alert tint its icon. The `PsychedelicLogo` and `PsychedelicSpinner` remain the only branded gradient SVG illustrations.
- **Brand marks untouched.** The custom logo/spinner and public static assets were not redrawn; only UI icons were replaced.
- **Letters in `Languages` only.** `A` and a simplified `文` are the meaning of the icon; every other icon uses objects/conventions, not glyphs.

## Neighbors

Render new icons beside the existing neighbors for their family: `AlertCircle` / `CheckCircle` / `Info` for circular status icons; `Users` / `UserPlus` / `UserCheck` for people; `FileText` / `ScrollText` / `BookOpen` for documents; `Trash` / `Trash2` / `Pencil` for object actions.
