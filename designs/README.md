# Design archive

Standalone previews of the background designs explored for the GUI view. Each file is one
self-contained HTML page: open it in a browser (it needs internet, since three.js and the
fonts load from CDNs). Nothing in this folder is part of the site build or the Docker image.

| File                     | Design                                                             | Status               |
| ------------------------ | ------------------------------------------------------------------ | -------------------- |
| `cozy_background-1.html` | 2D spirit night market (canvas only)                               | archived             |
| `cozy_background-2.html` | First 3D market sim that plays itself                              | archived             |
| `cozy_background-3.html` | Festival river town: bridge, pagoda, shrine, plaza, fireworks      | archived             |
| `cozy_background-4.html` | Design 3 with redesigned spirits, shopkeepers and a spotlight card | **live on the site** |
| `cozy_background-5.html` | Neo-Japan cyberpunk night market with a drone show                 | archived             |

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

Design 4 lives in `web/src/lib/cozy/`:

- `engine.js`: the scene. It is the preview's page script wrapped in
  `createCozyScene(root)`, with its DOM lookups scoped to the component and a `destroy()`
  that stops the render loop, removes listeners and frees the WebGL context.
- `CozyHero.svelte`: the full-screen hero (HUD, spotlight card, autoplay cursor). It loads
  the engine lazily, so three.js arrives as a separate chunk after the page renders.
- `cozy.css`: the hero styles, all prefixed `cz-`.

`web/src/components/GuiView.svelte` renders `<CozyHero>` with the title and tagline inside it.

## Switching to another design

- **Another archived design:** port its page script the same way into its own folder (for
  example `web/src/lib/cozy5/`) and point `GuiView.svelte` at that component. The rest of the
  page stays as it is.
- **No 3D background:** restore the previous `GuiView.svelte` and `.gui-view` styles from
  git history and remove the `three` dependency.
