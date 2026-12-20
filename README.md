# altenovo.com

My personal site, built as a browser terminal with a toggle to a conventional
GUI view. Self-hosted as a Docker container, built and published by GitHub
Actions.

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
| Styling   | Tailwind CSS v4 (via `@tailwindcss/vite`), Bootstrap 5 |
| Font      | Cascadia Code, self-hosted, chosen for box-drawing glyph coverage                   |
| Analytics | Umami, self-hosted, gated behind `VITE_TRACKING_ENABLED`                            |

## Repository layout

```
altenovo/
├── web/                 # the site: Svelte app, Dockerfile, nginx config
├── api/                 # the backend (Go), layout only so far
├── deploy/              # compose file for the server
├── designs/             # archived background design previews
├── docs/                # engineering write-ups
└── .github/workflows/   # CI and image builds
```

The backend will have its own Dockerfile and image. See [`api/README.md`](api/README.md).

## Site architecture

```
web/src/
├── App.svelte           # shell: top bar, CLI/GUI switch, screensaver mount
├── components/
│   ├── Input.svelte     # keyboard handling + command dispatch
│   ├── History.svelte   # renders the command/output log
│   ├── Ps1.svelte       # the prompt line
│   ├── GuiView.svelte   # non-terminal view
│   ├── BlogView.svelte  # /blog, reads posts from the API once it exists
│   └── MatrixRain.svelte
├── lib/city/            # 3D festival city behind the GUI view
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
in [`web/src/utils/commands.ts`](web/src/utils/commands.ts). Adding a command means
adding one entry — dispatch, history, autocomplete and analytics all pick it up
without further changes.

## Deployment

- **Pull request to `main`:** [`ci.yml`](.github/workflows/ci.yml) type-checks
  and builds the site.
- **Push to `main` that changes `web/`:**
  [`web-image.yml`](.github/workflows/web-image.yml) builds the Docker image and
  pushes it to `ghcr.io/overdose17/altenovo`, tagged `latest` and with the
  commit SHA.
- **On the server:** [`deploy/compose.yml`](deploy/compose.yml) describes the
  stack.

```bash
cd deploy
cp .env.example .env    # optional: port and image tag
docker compose pull && docker compose up -d
```

### Running locally

```bash
cd web
npm ci
npm run dev      # vite dev server
npm run check    # type-check, same gate CI runs
npm run build    # production bundle into web/dist/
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
- [ ] Unit tests for command parsing and history navigation, run as a CI gate
- [ ] Harden `localStorage` hydration — corrupt stored JSON currently throws on
      boot and leaves the visitor with a blank page until they clear site data

## Credits

Bootstrapped from [m4tt72/terminal](https://github.com/m4tt72/terminal)
(Svelte 4 + Tailwind v3), then rebuilt on Svelte 5 + Tailwind v4 with the GUI
view, screensaver, and deploy pipeline added.

## License

MIT — see [LICENSE](LICENSE).
