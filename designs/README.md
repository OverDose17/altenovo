# Design archive

Standalone previews of the background designs explored for the GUI view. Each file is one
self-contained HTML page: open it in a browser (it needs internet, since three.js and the
fonts load from CDNs). Nothing in this folder is part of the site build or the Docker image.

| File                     | Design                                                             | Status   |
| ------------------------ | ------------------------------------------------------------------ | -------- |
| `cozy_background-1.html` | 2D spirit night market (canvas only)                               | archived |
| `cozy_background-2.html` | First 3D market sim that plays itself                              | archived |
| `cozy_background-3.html` | Festival river town: bridge, pagoda, shrine, plaza, fireworks      | archived |
| `cozy_background-4.html` | Design 3 with redesigned spirits, shopkeepers and a spotlight card | archived |
| `cozy_background-5.html` | Neo-Japan cyberpunk night market with a drone show                 | archived |

Preview flags for designs 4 and 5: add `?lineup` to the URL for the character sheet, or
`?ff=SECONDS` to fast-forward the simulation (e.g. `?ff=108` for the night finale).

The original versions are also kept as Claude artifacts:
[1](https://claude.ai/artifact/MwTrbZuJmhcbWQVkK7i3MZ) ·
[2](https://claude.ai/artifact/D87Xgvq9xBko5pHT9N9eS3) ·
[3](https://claude.ai/artifact/7jrvXVKj6JBDAfqDctUsy8) ·
[4](https://claude.ai/artifact/EhjdrZfoN524XSNQ5FVXXT) ·
[5](https://claude.ai/artifact/9ZrbjkSgfxmgSBUwBhFioD)

Designs 4 and 5 in this folder (and the live site) include a later fix for occasional white
bloom flashes: degenerate land triangles no longer produce NaN normals, the bridge light hangs
above head height, and the near-light boost of point lights is capped.

## How the live design is wired in

The site now runs **Altenovo Festival City**, the next step after design 4. It lives in
`web/src/lib/city/`:

- `map.json`: the layout, traced from the concept picture: roads, water, bridges, buildings,
  stalls, trees, lamps and the district links.
- `layout.js`: map geometry and the walking network (water test, bridge heights, routes).
- `engine.js`: the scene and the simulation, as `createCityScene(root)`. `destroy()` stops the
  render loop, removes listeners and frees the WebGL context.
- `CityHero.svelte`: the full-screen hero (district links, zoom buttons, HUD, spotlight card). It
  loads the engine lazily, so three.js arrives as a separate chunk after the page renders.
- `city.css`: the hero styles, all prefixed `cz-`.

`web/src/components/GuiView.svelte` renders `<CityHero>` with the title and tagline inside it.

## Changing the city

In `map.json` (1 tile = 1 unit):

- `houses[].style`: `machiya`, `gable`, `izakaya`, `ryokan`, `kura`, `thatch`, `estate`,
  `bathhouse`, `brewery` or `workshop`.
- `activities`: spots where someone does something (`pose`), `when` (`day`, `night` or `any`), and
  optionally in which `season`.
- `parade`: the stops of the nightly shrine parade.
- `lawns` and `props`: places for seasonal decoration, washing lines and the shogi table.

Day length (`CYCLE`) and season length (`DAYS_PER_SEASON`) are constants in `engine.js`. The city
starts in Japan's current season and moves on every 3 nights, about 10 minutes.

Preview flags: `?season=spring|summer|autumn|winter`, and `?ff=SECONDS` to skip ahead (`?ff=60` is
the middle of the night, `?ff=160` is midday).

After editing the map, run this from the repository root:

```bash
node designs/festival-city/draw-map.mjs
```

It checks the map (paths connected, no building on a path or in the water, every crossing has a
bridge) and redraws `festival-city/layout-plan.svg`.

## Switching to another design

- **Design 4, the previous background:** it was `web/src/lib/cozy/`; restore that folder and
  `GuiView.svelte` from git history (last in commit `447328c`).
- **No 3D background:** replace `<CityHero>` in `GuiView.svelte` and remove the `three` dependency.
