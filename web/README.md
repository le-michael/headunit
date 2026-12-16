# Headunit Web UI (`web/`)

The `web/` directory houses an isolated, self-contained **Technozen / Nintendo DS PictoChat Chrome**-inspired web player and testing workbench for **Headunit**. It has zero Go binary coupling and communicates directly with Headunit's CORS-enabled `/rest/*` OpenSubsonic REST API.

---

## 1. Architecture & Isolation

- **Pure Frontend Workspace:** Built with Vue 3, Vite, Vitest, Three.js, and TypeScript.
- **Direct REST Integration:** Connects to Headunit servers via OpenSubsonic REST API (supporting both Token/Salted MD5 authentication and API Key authentication).
- **Zero Go Source Coupling:** Maintained entirely within `web/`, completely decoupled from the Go backend binary.

---

## 2. Running via Docker Compose (Opt-In Profile)

By default, running `docker compose up` starts only the Headunit Go backend. To run the web UI alongside Headunit using the opt-in `web` profile:

```bash
docker compose --profile web up -d --build
```

- **Web UI URL:** `http://localhost:8080` (or configure via `WEB_PORT=8080` in `.env`).
- **Headunit Server URL:** `http://localhost:4533` (or configure via `HOST_PORT=4533` in `.env`).

---

## 3. Local Vite Development

For frontend development and testing without Docker:

```bash
cd web
npm ci
npm run dev
```

The Vite dev server runs on `http://localhost:5173`, and the browser connects directly to your CORS-enabled Headunit server URL (e.g., `http://localhost:4533`, configured in the Server Connection modal).

---

## 4. Creating a Headunit User & API Key

To connect to Headunit, you need a provisioned user (and optionally an API key for API Key authentication). With the Docker Compose stack running, use the `./scripts/headunit-ctl.sh` helper script from the repository root:

1. **Create an admin user:**
   ```bash
   ./scripts/headunit-ctl.sh user create --username admin --admin
   ```
   *(When run interactively in a TTY, you will be prompted for a password with echo disabled.)*

2. **Generate an API key (optional, for API Key auth):**
   ```bash
   ./scripts/headunit-ctl.sh apikey create --username admin --name web-workbench
   ```
   Save the returned `api_key` to paste into the Server Connection modal.

---

## 5. Feature Overview

- **Technozen Chrome Zero-Scroll Shell:** Brushed silver/liquid chrome bezels, clinical white & ice-blue LCD surfaces with high-contrast navy typography, and DS System Cobalt accents locked cleanly to a `100dvh` zero-outer-scroll viewport with bounded internal scrolling across every tab and drawer.
- **Server Connection Modal:** Supports unauthenticated server probing (`getOpenSubsonicExtensions`) plus API Key and Salted MD5 authentication, verifying credentials via OpenSubsonic before persisting session state in `sessionStorage`, and embeds the Server & Scan Status VFD readout below the connection form/summary.
- **Server & Scan Status VFD:** Read-only VFD readout inside the Server Connection modal that hydrates on modal open (reusing verified session info and probed extensions when available) to display server identity/version, OpenSubsonic extensions, authenticated user roles, indexed track count, and library scan status.
- **Pluggable Three.js 3D Audio Visualizer Bay:** Recessed midnight cyber-blue stage docked directly below the header and above the Library/Search/Queue mode bar, driven by Web Audio `AnalyserNode` sampling of `<audio>` playback through a single shared WebGL2 `WebGLRenderer`. Ships with three built-in procedural 3D presets (`Chrome Horizon`, `Cyber Core`, and `Holo Tunnel`), supports switching via the preset dropdown or clicking/pressing `Enter`/`Space` on the canvas, provides a `Hide`/`Show` collapse toggle with full GPU resource disposal, handles WebGL context loss/restore cleanly, automatically falls back to a 2D Technozen canvas renderer when WebGL2 is unavailable, and paints a single static frame when `prefers-reduced-motion: reduce` is active.
- **ID3 Library Browser:** Opens directly to a compact, clickable, paginated album list (`getAlbumList2`) with sort controls and `ResizeObserver`-powered `Size: Auto` pagination (plus explicit `8`/`10`/`20`/`50` options), album tracklists (`getAlbum`) with playback and queuing, `getSong` metadata inspection, and artist album drill-down via Search (`getArtist`). `getArtists` and `getMusicFolders` remain accessible via the API Inspector (cover art is intentionally omitted in Headunit MVP, where `getCoverArt` is a compatibility stub returning error `70`).
- **Search (`search3`) & Bulk Sync:** Multi-category OpenSubsonic search across artists, albums, and songs with editable count/offset pagination and a one-click `Bulk Sync (query="")` action.
- **Audio Deck & Queue:** Compact two-row Technozen audio deck featuring HTML5 `<audio>` playback against `/rest/stream`, a full-width standard playback scrubber (`elapsed` — cobalt `<progress>` + range slider — `duration`) and matching volume slider, browser byte-range seeking, playback queue management, and `Range: bytes=0-1023` probe diagnosis for Subsonic, codec, or HTTP stream errors.
- **Collapsible API Inspector:**
  - **Traffic Log:** Live `TelemetryStore` subscription displaying recent API requests, HTTP/Subsonic status badges, redacted URL/headers/body, pretty-printed JSON/XML responses (with byte summaries for binary payloads), `Clear Log`, and redacted `Copy curl`.
  - **Endpoint Prober:** Interactive prober covering all 14 implemented OpenSubsonic endpoints, 5 compatibility stubs, and 4 edge-case presets with editable parameters, format selection (`json`/`xml`/`none`), `.view` suffix and auth toggles, `Range` header support, and method selection (`GET`/`POST`/`HEAD`).

### Custom Visualizer Plugins

Custom renderers implement the `VisualizerPlugin` discriminated union exported from `web/src/visualizers/types.ts`, supporting both Three.js 3D scenes (`ThreeVisualizerPlugin`) and backwards-compatible 2D canvas renderers (`Canvas2DVisualizerPlugin`):

```ts
export interface ThreeVisualizerScene {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  update(frame: VisualizerFrame, deltaSec: number): void;
  resize(width: number, height: number): void;
  reset?(): void;
  dispose(): void;
}

export interface ThreeVisualizerPlugin {
  readonly kind: '3d';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  createScene(): ThreeVisualizerScene;
  reset?(): void;
}

export interface Canvas2DVisualizerPlugin {
  readonly kind?: '2d';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void;
  reset?(): void;
}
```

Register a custom 3D or 2D plugin on a `createVisualizerRegistry()` instance from `web/src/visualizers/registry.ts` and pass it to `App.vue` via the `visualizerRegistry` prop:

```ts
import * as THREE from 'three';
import { createApp } from 'vue';
import App from './App.vue';
import { createVisualizerRegistry } from './visualizers/registry';

const visualizerRegistry = createVisualizerRegistry();

// Example custom 3D plugin (remember to dispose all geometries & materials in dispose())
visualizerRegistry.register({
  kind: '3d',
  id: 'cobalt-cube',
  name: 'Cobalt Cube',
  description: 'Minimal rotating chrome cube',
  createScene() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 640 / 148, 0.1, 50);
    camera.position.z = 4;
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial({ color: 0x3aa8ff, wireframe: true });
    const cube = new THREE.Mesh(geometry, material);
    scene.add(cube);

    return {
      scene,
      camera,
      update({ frequencyData, isPlaying }, deltaSec) {
        const energy = isPlaying && frequencyData.length > 0 ? frequencyData[0] / 255 : 0;
        cube.rotation.y += deltaSec * (0.8 + energy * 3);
        const s = 1 + energy * 0.4;
        cube.scale.set(s, s, s);
      },
      resize(width, height) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      },
      dispose() {
        geometry.dispose();
        material.dispose();
        scene.clear();
      },
    };
  },
});

// Example backwards-compatible 2D plugin (`kind` optional)
visualizerRegistry.register({
  id: 'pulse-bar',
  name: 'Pulse Bar',
  description: 'Minimal DS cobalt bass bar',
  render(ctx, { width, height, frequencyData, isPlaying }) {
    ctx.fillStyle = '#040c1a';
    ctx.fillRect(0, 0, width, height);
    const level = isPlaying && frequencyData.length > 0 ? frequencyData[0] / 255 : 0;
    ctx.fillStyle = '#3aa8ff';
    ctx.fillRect(0, height - 6, Math.round(width * level), 4);
  },
});

createApp(App, { visualizerRegistry }).mount('#app');
```

---

## 6. Verification Commands

Run the following checks from within the `web/` directory:

```bash
cd web
npm run typecheck
npm test
npm run build
```

To build the standalone web container image:
```bash
docker build -t headunit-web:test ./web
```
