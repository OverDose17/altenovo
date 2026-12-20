# Root Cause Analysis: Banner Not Displaying

## Summary

The `banner` command, which is supposed to run automatically on first load and
print the ALTENOVO ASCII logo, appeared broken. Investigation surfaced three
independent bugs stacked on top of each other — each one hid behind the
previous fix, so the symptom changed shape at every step instead of
disappearing outright. None of the three threw a build error or a console
error; all three are "silently ignored" failure modes.

Context: this project was bootstrapped from
[m4tt72/terminal](https://github.com/m4tt72/terminal) (Svelte 4 + Tailwind
v3), then upgraded to Svelte 5 + Tailwind v4 without updating the CSS syntax
that changed between those majors, and a couple of Svelte-only idioms leaked
into a file where they don't apply.

---

## Bug 1 — `History` component was never rendered

**Symptom:** the banner command appeared to do nothing on load.

**Root cause:** [`web/src/components/Input.svelte`](../web/src/components/Input.svelte)
correctly detects an empty `history` store on mount and pushes the banner's
output into it. But [`web/src/App.svelte`](../web/src/App.svelte) only rendered
`<Ps1 />` and `<Input />` — it never imported or rendered
`<History />`, the component that reads `$history` and displays past
commands/output. The data was being written to the store (and persisted to
`localStorage`) correctly; nothing was ever mounted to display it.

**Fix:** import and render `History` in `App.svelte`, above `Ps1`/`Input`:

```svelte
import History from "./components/History.svelte"; ...
<History />
<Ps1 />
<Input />
```

---

## Bug 2 — Tailwind CSS was never compiled

**Symptom:** once the banner became visible, its ASCII art was collapsed
and jumbled instead of preserving its line breaks and indentation. Other
layout (flex rows, responsive `md:` variants, spacing) was silently broken
for the same reason.

**Root cause:** [`package.json`](../package.json) declares Tailwind **v4**
(`^4.3.3`), but:

- [`web/src/app.css`](../web/src/app.css) used Tailwind **v3**'s directive syntax
  (`@tailwind base; @tailwind components; @tailwind utilities;`), which v4
  does not use.
- [`vite.config.ts`](../vite.config.ts) had no Tailwind plugin wired in at
  all — no `@tailwindcss/vite`, no PostCSS config.

As a result, Tailwind was never actually processed, and every utility class
in the app (`whitespace-pre`, `flex`, `flex-col`, `md:flex-row`, `px-2`,
etc.) was inert. `whitespace-pre` on the banner's `<p>` in
[`History.svelte`](../web/src/components/History.svelte) is what preserves the
ASCII art's spacing; without it the browser collapsed the whitespace using
normal HTML rules.

**Fix:**

1. Install the official Vite plugin: `npm install @tailwindcss/vite`
2. Wire it into `vite.config.ts`:
    ```ts
    import tailwindcss from "@tailwindcss/vite";
    export default defineConfig({
    	plugins: [tailwindcss(), svelte()],
    });
    ```
3. Switch `app.css` to the v4 import syntax:
    ```css
    @import "tailwindcss";
    ```

---

## Bug 3 — Invalid `:global()` selectors in a plain CSS file

**Symptom:** even with Tailwind compiling and correct alignment, the
banner's box-drawing characters (`█ ═ ║ ╔ ╗ ╚ ╝`) rendered as broken,
disconnected shapes instead of clean terminal-style lines.

**Root cause:** `:global(...)` is a **Svelte-only** syntax, meaningful only
inside a component's _scoped_ `<style>` block, where it tells the compiler
"don't scope this selector." [`web/src/app.css`](../web/src/app.css) is a plain,
standalone CSS file imported via `main.ts` — Svelte's compiler never touches
it. `:global(html)` and `:global(body)` were therefore passed straight
through as literal, invalid CSS. Per the CSS spec, an unrecognized
pseudo-class invalidates the entire selector list it's part of, so browsers
silently dropped the whole rule — including the `font-family` reset.

This meant `body` was falling through to Bootstrap's default proportional
sans-serif font stack, which lacks reliable glyph coverage for Unicode
box-drawing characters, instead of the intended bundled **Cascadia Code**
font (which the original reference repo ships specifically for this
purpose, but which this project never copied over either).

**Fix:**

1. Remove the `:global()` wrapper — plain `html`, `body` selectors are
   already global in a standalone CSS file:
    ```css
    html,
    body {
    	margin: 0;
    	padding: 0;
    	width: 100%;
    	min-height: 100%;
    	background: #111;
    }

    body {
    	font-family: "Cascadia Code", monospace;
    }
    ```
2. Copy the bundled font from the reference repo into
   `web/public/fonts/CascadiaCode.ttf` and declare it:
    ```css
    @font-face {
    	font-family: "Cascadia Code";
    	src: url("/fonts/CascadiaCode.ttf");
    }
    ```

Verified via `fonttools` that the font file contains glyphs for every
box-drawing codepoint used in the banner (`U+2588`, `U+2550`, `U+2551`,
`U+2554`, `U+2557`, `U+255A`, `U+255D`).

---

## Lessons

- **A dependency major bump (Tailwind v3 → v4) isn't just a version
  number** — the directive syntax and Vite integration changed, and neither
  was migrated when `package.json` was updated.
- **`:global()` outside a Svelte `<style>` block is a silent no-op**, not an
  error. Watch for Svelte-specific idioms copied into plain `.css` files.
- All three bugs failed **silently** — no console errors, no failed builds.
  Diagnosing them required rendering the app in an actual browser and
  inspecting computed styles / served CSS output, not just reading source.
