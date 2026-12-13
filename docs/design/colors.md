# Colour guide

Every colour has one job. The tokens live in [globals.css](../../src/app/globals.css) with a light and a dark value, and [theme-contrast.test.ts](../../src/components/ui/theme-contrast.test.ts) checks their contrast in both modes. Components use the Tailwind utility (`bg-data-1`, `text-warning`, `fill-occupancy-2`) or, in SVG and inline styles, the variable (`var(--token-data-1)`). ESLint rejects raw colours in `src/**/*.{ts,tsx}`, and a test does the same for `src/**/*.module.css`.

## Which token for which job

| Job                    | Tokens                                                                                                            | Light / dark                                                                                          | Use for                                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interactive            | `bg-primary` + `text-primary-foreground`, `text-link`, `ring`, `border-primary-border`                            | `#1d4ed8` / `oklch(0.46 0.22 266)`                                                                    | The one primary action on a screen, links and focus.                                                                                                                                                                                  |
| Selected               | `border-link bg-selected text-link` (the `accent` tone of [StatusBadge](../../src/components/ui/StatusBadge.tsx)) | `#eff6ff` with accent ink, 6.2:1                                                                      | Every selected option that isn't the primary action: view toggles (Chart/Table), filter chips, period and map-mode options, the current row.                                                                                          |
| Status                 | `success`, `warning`, `danger`, `pending`, each with `-surface`; `badge-*` for badge ink                          | See `globals.css`                                                                                     | Good or on time, needs attention, late/full/failed, waiting. Always through [StatusBadge](../../src/components/ui/StatusBadge.tsx) or [Notice](../../src/components/ui/Notice.tsx), so an icon and a label come with the colour.      |
| Data                   | `data-1`                                                                                                          | `#2563eb` / `#6b8cff`                                                                                 | Any single-series mark: bars, meters, a single line, sparklines.                                                                                                                                                                      |
|                        | `data-2`                                                                                                          | `#0d9488` / `#0fa192`                                                                                 | A second series beside `data-1`.                                                                                                                                                                                                      |
|                        | `data-neutral`                                                                                                    | `#64748b` / `#94a3b8`                                                                                 | A mark with nothing to flag, such as a zone bar under 85 %.                                                                                                                                                                           |
| Ramp                   | `ramp-1…4`, each with `-contrast` for a label on it; `ramp-track` under a meter fill                              | Each step stronger: darker in light mode, lighter in dark mode                                        | Ordered buckets only: job age (0–7, 8–30, 31–90, ≥90 days), days late (1–7, >7).                                                                                                                                                      |
| Occupancy              | `occupancy-0…4`, each with `-contrast`                                                                            | `#ffffff` `#eef1f5` `#cbd2dc` `#f59e0b` `#b91c1c` / `#141619` `#262b33` `#3b4350` `#b45309` `#ff9a90` | Space, everywhere: map fills, the zone sheet's 30-day strip and zone bars. A bar can't use the pale greys, so a zone under 85 % takes `data-neutral`; nearly full and full take `occupancy-3` and `occupancy-4` with the map's icons. |
| Scene                  | `var(--scene-floor)`, `--scene-floor-side`, `--scene-grid`, `--scene-boundary`, `--scene-dimension`               | See `globals.css`                                                                                     | The floor and its edges, through [sceneColors](../../src/components/storageScene/sceneColors.ts).                                                                                                                                     |
|                        | `--scene-aisle` (`bg-scene-aisle`), `--scene-rack`, `--scene-rack-edge`, `--scene-rack-selected`                  | Same in both modes                                                                                    | Floor plan aisles, storage positions and their edges, through [planColors](../../src/components/storageLayouts/floorMapGeometry.ts). The selected position's edge is solid accent-hover blue, 3.4:1 on the rack.                      |
|                        | `--scene-area-edge`, `--scene-shade`, `--scene-unavailable`                                                       | Same in both modes                                                                                    | 3D area outlines, the shade on a reserved area's sides, and unavailable floor.                                                                                                                                                        |
|                        | `--scene-label-ink` on `--scene-label-halo`; `--scene-chip-ink` on a `--scene-label-ink` chip                     | Same in both modes                                                                                    | Labels on the plan: dark ink with a light halo over aisle and rack fills, or white text on a dark chip.                                                                                                                               |
| Floor plan workspace   | `var(--plan-*)`: surfaces, text, link, accent, wall, grid, empty, occupied and their edges                        | Own light and dark values                                                                             | The floor plan workspace's palette. [FloorMap.module.css](../../src/components/storageLayouts/FloorMap.module.css) points the app tokens and the four floor `scene-*` tokens at it inside the workspace.                              |
| User-picked categories | `cat-1…7`                                                                                                         | Tailwind's sky-600…slate-600, same in both modes                                                      | Labels a user picks a colour for (HR shifts). [ShiftsTable](../../src/features/hr/ShiftsTable.tsx) maps the saved names to `bg-cat-1…7`. A swatch sits beside its label, so `cat-4` (light) and `cat-7` (dark) may stay under 3:1.    |
| Camera                 | `bg-camera-surface`                                                                                               | `#0d1117` in both modes                                                                               | The full-screen scan dialog, behind the live camera and its forced dark theme.                                                                                                                                                        |

`white` and `black` (`bg-black/55`, `text-white`, `bg-white`) are for surfaces that must not follow the theme: scrims behind dialogs and sheets, overlays on camera video and the QR code's quiet zone. Everywhere else, use a token.

`heat-*` and `series-1/2` are the former ramp and line names. `heat-*` aliases `ramp-*`; C2 moves their callers to `ramp-*` and `data-1/2`, then deletes the old names. shadcn's `--chart-1…5` point at `data-1`, `data-2`, `data-neutral`, `ramp-3` and `ramp-4`.

## Rules

1. **Blue means "you can act".** Solid accent is only for the one primary action on a screen. Anything else that is selected uses the light selected look.
2. **Warm colours mean "needs attention".** Amber, orange and red are only for warning and danger, never for a data series.
3. **Status is never colour alone.** It always comes with its icon and a label.
4. **One data blue.** A ranked list (customers, zones by name) uses one colour and the bar length shows the amount. Never shade a bar by its own value.
5. **Shade steps only for ordered buckets** (age bands, days late), light to dark.
6. **Space always uses the occupancy scale:** map, bars and strips alike.
7. **Text stays in text colours.** Values and labels never take the series colour; a coloured mark beside them shows which series.
8. **No raw colours in components.** No hex, no `bg-blue-600`-style classes, no `bg-[#…]`. Use a token. ESLint enforces it, with a short list of reviewed exceptions.

## Don't

| Don't                                                                   | Do                                                                                                           |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Shade a ranked bar by its own value: `STEPS[Math.floor(share * 4)]`     | `bg-data-1` on every bar; the length shows the amount.                                                       |
| Draw a series in orange: `stroke-orange-600`, `#c2410c`                 | `stroke-data-2` (teal) for the second series.                                                                |
| Fill a view toggle solid blue: `aria-pressed:bg-primary`                | `aria-pressed:border-link aria-pressed:bg-selected aria-pressed:text-link`.                                  |
| Print a value in its series colour: `text-data-1 font-semibold`         | `text-text`, with a `bg-data-1` swatch beside it.                                                            |
| Write a raw colour: `fill="#83a8b1"`, `bg-[#0d1117]`, `text-amber-950`  | A token or shared component: `fill="var(--scene-floor)"`, `<Notice tone="warning">`, or a new token (below). |
| Tint a token through `rgb()`: `rgb(var(--x) / .5)` (flagged on purpose) | `bg-data-1/20`, or `color-mix(in oklab, var(--token-data-1) 20%, transparent)` in SVG and inline styles.     |

## The lint rule

`colour/no-raw` in [eslint.config.mjs](../../eslint.config.mjs) is the core `no-restricted-syntax` rule under its own name, so the per-file overrides of the select, table and pager bans can't drop it, and disabling one rule leaves the other on. It rejects, in `src/**/*.{ts,tsx}`:

- Tailwind palette classes (`bg-blue-600`, `dark:text-red-500/80`, `border-l-rose-600`) in strings and template literals;
- arbitrary colours (`bg-[#0d1117]`, `shadow-[0_0_0_1px_#fff]`, `text-[rgb(0_0_0)]`);
- a string that is only a colour (`"#1d4ed8"`, `"rgb(0 0 0)"`), which covers `fill`, `stroke`, `color` and `stopColor` in JSX;
- a colour in inline CSS (`` `--canvas: #f3f5f7;` ``, `style={{ color: "#fff" }}`).

Tests are exempt, and previews live in `scripts/`, outside `src`. Token names (`bg-data-neutral`), URL fragments (`#main`), issue numbers (`See #310`) and arbitrary sizes (`text-[0.8rem]`) pass. A string made only of `#` and three, four, six or eight hex digits reads as a colour, so `"#123"` and `"#cafe"` are flagged; build such a label with `` `#${n}` ``. [ui-reuse-lint.integration.test.ts](../../tests/integration/ui-reuse-lint.integration.test.ts) covers both sides and fails while an allowlist entry no longer has a raw colour.

CSS isn't linted. [css-module-colours.test.ts](../../src/components/ui/css-module-colours.test.ts) fails on hex or `rgb()`/`hsl()`/`oklch()` values in `src/**/*.module.css` instead.

### Exceptions

`rawColourExceptions` lists the files that keep raw colours for good:

| File                                                                | Reason                                                                                                                                                                                                                      |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [global-error.tsx](../../src/app/global-error.tsx)                  | It renders without the app stylesheet, so it carries its own values. They copy the light and dark tokens, and `theme-contrast.test.ts` fails if they drift.                                                                 |
| [CameraFrame.tsx](../../src/features/finishedGoods/CameraFrame.tsx) | Its overlay controls draw on live camera video, which looks the same in every theme.                                                                                                                                        |
| [areaColors.ts](../../src/lib/storageLayouts/areaColors.ts)         | Area colour presets are user data, saved as hex, and `areaColorText` reads them as numbers. The default and aisle colours copy `--scene-unavailable` and `--scene-aisle`, and `theme-contrast.test.ts` fails if they drift. |

There is no baseline: every other file in `src` uses tokens. A new exception needs a review and a reason here.

## Adding a colour

Add the token to both `:root` and `.dark` in `globals.css`; a literal that looks the same in both modes (`cat-*`, `camera-surface`, the floor plan `scene-*` marks) is declared once in `:root`. A custom property resolves `var()` where it is declared, so `.dark` restates every alias (`--token-heat-1: var(--token-ramp-1)`) and a nested `.dark` (the scan dialog, the camera frame) resolves the dark value; `theme-contrast.test.ts` fails if one is missing. Map it in `@theme inline` (`--color-data-1: var(--token-data-1)`), add its contrast check to `theme-contrast.test.ts` (3:1 for marks, 4.5:1 for text), and add its row here.
