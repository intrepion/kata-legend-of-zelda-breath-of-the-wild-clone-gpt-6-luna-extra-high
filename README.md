# The Wilds: Echoes of the First Light

## Play online

[Play The Wilds](https://intrepion.github.io/kata-legend-of-zelda-breath-of-the-wild-clone-gpt-6-luna-extra-high/) — free, playable in your browser.

A third-person 3D browser adventure. Explore a low-poly wilderness, orbit the camera around the wanderer, manage stamina, face creatures guarding three lost lights, and return them to the sleeping shrine.

## Play

Open `index.html` directly in a browser, or serve this directory with a static file server:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000> and choose **Begin the journey**. The checked-in `game.bundle.js` includes Three.js 0.186.0, so the game engine works from `file://` without a package install or server. Web fonts load from Google Fonts when online and fall back to system fonts otherwise.

When changing `game.ts`, rebuild the checked-in browser bundle with `npm install` followed by `npm run build`.

## Controls

| Action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Move | `W A S D` or arrow keys | Direction pad |
| Run | Hold `Shift` (uses stamina) | Hold `RUN` (uses stamina) |
| Look around | Drag the scene; scroll to zoom | Drag the scene |
| Strike | `Space` or click | Sword button |
| Gather / enter | `E` | Walk close, then tap `E` |
| Field map | `M` | Hidden on small screens |
| Pause | `Esc` | — |

Find three lost lights, then return to the shrine on the old road. Nearby wanderers can be defeated with a forward strike. If you fall in battle, you wake back in the meadow with your gathered lights intact.

## Project files

- `index.html` — game shell, HUD, intro, and ending screens
- `style.css` — responsive interface and overlays
- `game.ts` — source for the 3D terrain, scenery, characters, camera, movement, combat, audio, and game state
- `game.bundle.js` — standalone browser bundle for direct `file://` use

## Arcade metadata

See [docs/arcade-metadata.md](docs/arcade-metadata.md) for the game-owned manifest and screenshot provenance.

### TypeScript source

Edit game.ts, then run npm ci and npm run build. The build first checks strict TypeScript and then regenerates the game.bundle.js module served by the existing HTML entry point.
