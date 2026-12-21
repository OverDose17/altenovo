# altenovo.com

My personal site, built as a browser terminal with a toggle to a GUI view whose
home page is a live 3D festival city. Self-hosted as a Docker container, built
and published by GitHub Actions.

**Live:** [altenovo.com](https://altenovo.com)

> Status: in progress. The shell, the city and the deploy pipeline work; the
> Projects, Services, About and Blog pages are placeholders until the backend
> serves their content. See [Roadmap](#roadmap).

---

## What it does

### CLI view

Type into the page as you would a terminal. The input layer supports:

- **Command dispatch** — `help`, `about`, `projects`, `stack`, `contact`,
  `banner`, `clear`
- **Persistent history** — scroll with `ArrowUp` / `ArrowDown`, survives reload
  via `localStorage`
- **Tab completion** on command names
- **`Ctrl+L`** to clear, as in a real shell
- **Themes** — 200+ colorschemes from `themes.json`, persisted per visitor
- **Idle screensaver** — a Matrix rain effect after 60s of no interaction
- **CLI / GUI toggle** — switch in the top bar, for visitors who would rather
  not type

### GUI view

- **Home: a 3D festival city** that plays itself: spirits shop, dance, float
  lanterns and ride the ferry by night; townsfolk work by day. Ten building
  styles, a nightly shrine parade, and four seasons that follow Japan's
  calendar. Labels in the city link to the pages below.
- **Pages:** `/projects`, `/services`, `/about`, `/blog` (placeholders until the
  backend serves content) and `/contact`.
- **Any screen:** the overlays sit on the screen edges and scale up on large
  monitors; phones get a closer crop and fewer spirits.

The city's map, preview flags (`?season=`, `?ff=`) and how to change it are in
[`designs/README.md`](designs/README.md).

## Stack

| Layer     | Choice                                                            |
| --------- | ----------------------------------------------------------------- |
| Framework | Svelte 5 (runes-era, no SvelteKit — client-only, no SSR needed)   |
| Language  | TypeScript, strict                                                |
| Build     | Vite 8                                                            |
| Styling   | Tailwind CSS v4 (via `@tailwindcss/vite`), Bootstrap 5            |
| 3D        | three.js, loaded as a separate chunk after the page renders       |
| Font      | Cascadia Code, self-hosted, chosen for box-drawing glyph coverage |
| Analytics | Umami, self-hosted, gated behind `VITE_TRACKING_ENABLED`          |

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
├── App.svelte           # shell: top bar, CLI/GUI switch, page table, screensaver mount
├── components/
│   ├── Input.svelte     # keyboard handling + command dispatch
│   ├── History.svelte   # renders the command/output log
│   ├── Ps1.svelte       # the prompt line
│   ├── GuiView.svelte   # GUI home page: the city
│   ├── SectionPage.svelte  # shared layout of the pages below
│   ├── ProjectsView.svelte, ServicesView.svelte, AboutView.svelte  # placeholders
│   ├── ContactView.svelte  # /contact
│   ├── BlogView.svelte  # /blog, reads posts from the API once it exists
│   └── MatrixRain.svelte
├── lib/city/            # the 3D festival city: engine, map, hero overlay
├── stores/              # svelte stores, all localStorage-backed
│   ├── history.ts       # command log
│   ├── theme.ts         # active colorscheme
│   └── matrix.ts        # idle timer -> screensaver
├── utils/
│   ├── commands.ts      # the command registry (add commands here)
│   └── tracking.ts      # analytics wrapper, no-op when disabled
└── interfaces/          # shared types
```

Pages are listed in one table in [`web/src/App.svelte`](web/src/App.svelte):
adding a page means a component, an entry there, and the link in the top bar
(and in `lib/city/map.json` if a city district points to it).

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

- [ ] Content for the Projects, Services, About and Blog pages, served by the Go
      backend in `api/`
- [ ] Unit tests for command parsing and history navigation, run as a CI gate
- [ ] Harden `localStorage` hydration — corrupt stored JSON currently throws on
      boot and leaves the visitor with a blank page until they clear site data

## Credits

Bootstrapped from [m4tt72/terminal](https://github.com/m4tt72/terminal)
(Svelte 4 + Tailwind v3), then rebuilt on Svelte 5 + Tailwind v4 with the GUI
view, screensaver, and deploy pipeline added.

## License

MIT — see [LICENSE](LICENSE).
