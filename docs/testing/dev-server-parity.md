# Dev-server preview parity

The dev-server preview is the browser port of the device renderer
(`packages/pos-ui/src/android-runtime` + `apps/dev-server/client/src/android/AndroidCard.tsx`).
A card must draw in the preview the way it draws on a handset: same viewport, same fonts, same
icons, same chrome. Parity is checked as pictures, not as a description.

## The bare route

```
http://127.0.0.1:3000/#/workspace?ws=owner-pos&bare=1
```

`bare=1` drops the playground chrome, the device frame and the inspector, and renders the card at
exactly the viewport size (the hash is parsed in `App.tsx` and `WorkspaceView.tsx`). It is the only
surface a screenshot comparison should use — everything else is playground, not device.

## The harness

`tools/ui_parity/devserver.py` drives a headless Chromium at that route and lays each capture beside
the committed Android frame, plus a diff heatmap:

```bash
python3 -m tools.ui_parity.devserver capture --ws owner-pos    # one card
python3 -m tools.ui_parity.devserver compare --label 04-hub-owner --ws owner-pos
python3 -m tools.ui_parity.devserver sweep                     # every bundled workspace
```

Output lands in `.agent_tmp/ui_parity/devserver/`: `devserver-<label>.png` (the capture),
`side-<label>.png` (Android | preview), `diff-<label>.png` and `report.json`.

- The Pixel-6 frames in `baseline/android` are 1080x2400 at 2.625x with the card between a 126 px
  status bar and the system navigation bar, so the harness renders at `411x815` CSS px and crops
  the baseline with the same constants. Change one, change both.
- `sweep` deletes each target before capturing and fails when Chromium writes nothing: a stale PNG
  from an earlier run otherwise compares as if it were this run's frame.
- The dev-server must be running (`pnpm dev:dev-server`) and the SPA must be rebuilt after a
  renderer change (`npx vite build` in `apps/dev-server`) — the playground serves the built bundle.
- The score is the share of pixels that moved by more than a JPEG-ish tolerance. It is a smoke
  signal, not a budget: data differences (the memory DB's seed rows) move real pixels, so read the
  side-by-side before chasing a number.

## Rules the preview has to keep

Each of these was a visible gap against a device screenshot:

- **The card owns the viewport.** No host padding, no host scroll — only a gallery the card
  declares scrolls, exactly like `Div2View`. A host scroller hid the pinned footer and let a card
  run past the frame.
- **A photo is a bitmap; only `icons://` is a glyph.** `image` resolves `image_url`/`icon` and
  draws an `<img>` (with `scale`, `placeholder_color` and the node's corner radius) unless the
  source is an icon reference.
- **An unresolved icon is a bolt.** The device answers `Icons.Default.FlashOn` for a name the
  catalog does not know, so the preview must never draw a labelled chip the device would not show.
- **The tab bar is part of the card.** `sdui_nav` takes the page's own surface (looked for in its
  children, `SduiCustomBlocks.pageSurfaceColor`) unless the card authors chrome, and picks its
  selected/unselected/indicator colours from that surface's luminance — a light page must not get
  a dark strip pinned to it.
- **`overlap` stacks.** The root of most hubs is an `overlap` container (page + sheet); rendering
  it as a column put the sheet below the fold. A child's own `alignment_*` positions it in the
  stack.
- **`match_parent` in a row shares the row.** It is "take what is left" (a flex basis), not a
  100% width, which pushed a sibling title's chip off the card instead of wrapping the title.
- **Roboto is bundled.** The device draws cards in Roboto; `@fontsource/roboto` is imported by the
  SPA so the preview's metrics do not depend on what the viewing machine has installed.
- **`line_height` is a text prop.** The default is the font's own metrics, not a fixed multiplier:
  a taller default grew every row of every card.
- **A separator draws `delimiter_style`** (colour, thickness, orientation), not a fixed hairline.
