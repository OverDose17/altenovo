# altenovo.com

My personal site, built as a browser terminal with a toggle to a conventional
GUI view. Self-hosted on a Raspberry Pi 3B+ behind nginx and Cloudflare, and
deployed by a two-stage GitHub Actions pipeline that builds in the cloud and
publishes through a self-hosted runner on the Pi itself.

**Live:** [altenovo.com](https://altenovo.com)

> Status: in progress. The shell, history, theming and deploy pipeline work;
> several commands are still stubs. See [Roadmap](#roadmap).

---

## What it does

Type into the page as you would a terminal. The input layer supports:

- **Command dispatch** — `help`, `about`, `projects`, `banner`, `clear`
- **Persistent history** — scroll with `ArrowUp` / `ArrowDown`, survives reload
  via `localStorage`
- **Tab completion** on command names
- **`Ctrl+L`** to clear, as in a real shell
- **Themes** — 200+ colorschemes from `themes.json`, persisted per visitor
- **Idle screensaver** — a Matrix rain effect after 60s of no interaction
- **CLI / GUI toggle** — the same site rendered as a conventional page for
  visitors who would rather not type

## Stack

| Layer     | Choice                                                                              |
| --------- | ----------------------------------------------------------------------------------- |
| Framework | Svelte 5 (runes-era, no SvelteKit — client-only, no SSR needed)                     |
| Language  | TypeScript, strict                                                                  |
| Build     | Vite 8                                                                              |
| Styling   | Tailwind CSS v4 (via `@tailwindcss/vite`), Bootstrap 5 + sveltestrap for the navbar |
| Font      | Cascadia Code, self-hosted, chosen for box-drawing glyph coverage                   |
| Analytics | Umami, self-hosted, gated behind `VITE_TRACKING_ENABLED`                            |

## Architecture

```
src/
├── App.svelte           # shell: sidebar, CLI/GUI switch, screensaver mount
├── components/
│   ├── Input.svelte     # keyboard handling + command dispatch
│   ├── History.svelte   # renders the command/output log
│   ├── Ps1.svelte       # the prompt line
│   ├── GuiView.svelte   # non-terminal view
│   └── MatrixRain.svelte
├── stores/              # svelte stores, all localStorage-backed
│   ├── history.ts       # command log
│   ├── theme.ts         # active colorscheme
│   └── matrix.ts        # idle timer -> screensaver
├── utils/
│   ├── commands.ts      # the command registry (add commands here)
│   └── tracking.ts      # analytics wrapper, no-op when disabled
└── interfaces/          # shared types
```

Commands are a flat `Record<string, (args: string[]) => string | Promise<string>>`
in [`src/utils/commands.ts`](src/utils/commands.ts). Adding a command means
adding one entry — dispatch, history, autocomplete and analytics all pick it up
without further changes.

## Deployment

I own the hardware, so there is no platform to push to. The pipeline
([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)) splits into two
jobs:

**`build`** on GitHub's `ubuntu-latest`

1. `npm ci`
2. `npm run check` — `svelte-check` + `tsc`. This is the CI gate; a type error
   stops the deploy before the Pi is ever touched.
3. `npm run build`
4. Upload `dist/` as a workflow artifact

**`deploy`** on a self-hosted runner on the Pi (`[self-hosted, pi]`)

1. Remove the previous `dist/` — stale hashed assets would otherwise be rsynced
   into the web root and accumulate
2. Download the artifact from `build`
3. `rsync -rlt --delete dist/ /var/www/altenovo.com/`
4. Smoke test: `curl -fsS` against `127.0.0.1` with a `Host: altenovo.com`
   header, so a broken deploy fails the run instead of silently serving a blank
   page

Building off-device matters: an RPi 3B+ has 1 GB of RAM and a 32-bit userland,
and a Vite build on it is slow enough to be impractical. The Pi only ever
receives finished static files.

`concurrency.group` serialises deploys so two pushes can't rsync into the web
root at once.

### Running locally

```bash
npm ci
npm run dev      # vite dev server
npm run check    # type-check, same gate CI runs
npm run build    # production bundle into dist/
```

## Engineering notes

- **[Root cause analysis: the banner that wouldn't render](docs/banner-bug-rca.md)** —
  three independent silent failures stacked behind one symptom: a component that
  was never mounted, a Tailwind v3→v4 migration that left the directive syntax
  and Vite plugin unmigrated, and Svelte's `:global()` used in a plain `.css`
  file, where it is an invalid selector that silently voids the whole rule. None
  of the three produced a build error or a console warning. Worth reading if you
  are upgrading Tailwind across a major version.

## Roadmap

- [ ] Real content behind `about` and `projects` (currently placeholders)
- [ ] Wire the sidebar navigation to actual routes
- [ ] Unit tests for command parsing and history navigation, run as a CI gate
- [ ] Harden `localStorage` hydration — corrupt stored JSON currently throws on
      boot and leaves the visitor with a blank page until they clear site data

## Credits

Bootstrapped from [m4tt72/terminal](https://github.com/m4tt72/terminal)
(Svelte 4 + Tailwind v3), then rebuilt on Svelte 5 + Tailwind v4 with the GUI
view, screensaver, and deploy pipeline added.

## License

MIT — see [LICENSE](LICENSE).
