# Storage map bench

The map engine (`src/features/storageMap/engine`) alone: all seven buildings, made-up stock and every control. No Convex and no sign-in.

```sh
pnpm exec vite --config scripts/storage-map-preview/vite.config.mjs
```

Open <http://127.0.0.1:3191>. `STORAGE_MAP_PREVIEW_PORT` picks another port.

| In the address                     | Meaning                                          |
| ---------------------------------- | ------------------------------------------------ |
| `building=hall`                    | `hall`, `fg1`, `pd`, `sb`, `racks`, `odd`, `big` |
| `view=2d`, `floor=1`, `theme=dark` | How it starts                                    |
| `soft=1`                           | Paint without the graphics card                  |
| `arrows=1`                         | One move under way and one being planned         |
| `bare=1`                           | Only the map                                     |

`capture.mjs` starts its own server and a headless browser, and stops both:

```sh
node scripts/storage-map-preview/capture.mjs actions            # pointer, touch, keys, lost graphics
node scripts/storage-map-preview/capture.mjs speed              # frame and start times
node scripts/storage-map-preview/capture.mjs pictures /tmp/map  # every building, size and theme
```

Goal on a desk computer: under 8.3 ms for a frame while the map turns, and about 130 ms until `big` (10,080 spots) is on the screen. Close other heavy work before you measure.
