# Headunit Web UI (`web/`)

The `web/` directory houses the **Technozen / Nintendo DS PictoChat Chrome**-inspired Web UI for **Headunit**, built with Vue 3, Vite, Vitest, Three.js, and TypeScript. In production, the root `Dockerfile` compiles the static bundle and serves it directly from the Headunit Go server on the same origin (`/`, alongside `/rest/*` and `/healthz`).

---

## 1. Architecture & Serving Model

- **Unified Single-Container Serving:** The 3-stage root `Dockerfile` builds `web/dist` with Node 24 (`node:24-alpine`), compiles the static Go binary (`cmd/headunit`), and bundles both into one runtime image with `WEB_DIR=/usr/share/headunit/web`.
- **Same-Origin OpenSubsonic Client:** All API requests (`ping`, `getUser`, `getAlbumList2`, `getAlbum`, `stream`) use relative `/rest/*` URLs with OpenSubsonic salted MD5 token authentication (`u`, `t`, `s`).
- **Clean Go Separation:** Frontend source lives entirely under `web/`. When `WEB_DIR` is configured on the Go server, extensionless routes fall back to `index.html` while `/rest/*` and `/healthz` route directly to the OpenSubsonic backend.

---

## 2. Running via Docker Compose

Start both the OpenSubsonic API and the Web UI in a single container on port `4533`:

```bash
docker compose up -d --build
```

- **Web UI & API URL:** `http://localhost:4533` (configurable via `HOST_PORT` in `.env`).

### First-Time User Provisioning

Headunit enforces fail-closed authentication when zero users exist in the database. You have two options for creating an initial user:

1. **Optional one-time admin bootstrap (environment variables):** Set `BOOTSTRAP_ADMIN_USER` and `BOOTSTRAP_ADMIN_PASSWORD` together in `.env` before starting the stack. Headunit creates that admin account on startup only when the database has `0` users, and leaves existing users untouched on subsequent restarts. Both variables are unset by default so unconfigured deployments remain fail-closed.
2. **CLI user creation (recommended after startup):**
   ```bash
   ./scripts/headunit-ctl.sh user create --username admin --admin
   ```
   *(When run interactively in a TTY, you will be prompted for a password with echo disabled.)*

---

## 3. Local Vite Development

For frontend development against a running Headunit backend (Node 24 recommended, matching CI and the root `Dockerfile`):

```bash
cd web
npm ci
npm run dev
```

- The Vite dev server runs on `http://localhost:5173` and proxies `/rest/*` requests to `HEADUNIT_API_URL` (default `http://localhost:4533`).
- To point the proxy at a non-default backend during local development:
  ```bash
  HEADUNIT_API_URL=http://localhost:4533 npm run dev
  ```

---

## 4. Feature Overview

- **Technozen Chrome Zero-Scroll Shell:** Brushed silver/chrome bezels, clinical white and ice-blue LCD surfaces, and DS System Cobalt accents locked to a `100dvh` viewport with bounded internal scrolling.
- **Sign In (`LoginScreen`):** Same-origin username and password sign-in using OpenSubsonic salted MD5 authentication. Credentials are verified via `ping` and `getUser` before persisting session state in `sessionStorage` (`headunit.session.v1`).
- **User Profile Modal (`UserProfileModal`):** Accessible dialog triggered from the header avatar badge showing the active user's monogram, username, and **Log out** action (which clears session state, stops playback, and resets visualizer state).
- **Album Library & Tracklist:** Opens directly to a paginated album browser (`getAlbumList2`) with four sort modes (`Alphabetical`, `By Artist`, `Newest`, `Random`), `ResizeObserver`-powered `Size: Auto` pagination (plus explicit `8`/`10`/`20`/`50` page sizes), and album tracklists (`getAlbum`) with `Play Album` and click-to-play track rows.
- **Audio Deck (`AudioDeck`):** Compact playback deck backed by HTML5 `<audio>` against `/rest/stream`, featuring a full-width playback scrubber, volume/mute controls, HTTP byte-range seeking, and lightweight stream probe diagnostics for playback errors.
- **Hero Resolution-Scaled 3D Visualizer (`VisualizerPanel`):** Recessed midnight cyber-blue stage anchored above the library and driven by Web Audio `AnalyserNode` sampling through a shared WebGL2 `WebGLRenderer`:
  - Ships with the signature pure-GLSL **Liquid Chrome** (`liquid-chrome`) fragment shader visualizer featuring raymarched organic liquid-mercury metaballs, twisted sculptural tendrils, ferrofluid gyroid ripples, studio softbox chrome reflections, thin-film Fresnel iridescence, and a domain-warped acoustic silk backdrop.
  - Scales dynamically with the viewport (`240..4096 × 120..2160`, `960×360` default, `devicePixelRatio` capped at `2`) via `ResizeObserver`.
  - Automatically activates the mode dropdown and click / `Enter` / `Space` stage switching whenever custom plugins are registered alongside the built-in visualizer, and includes a `Hide`/`Show` collapse toggle with full GPU resource disposal, WebGL context loss/restore recovery, automatic 2D Technozen canvas fallback when WebGL2 is unavailable, and a single static frame when `prefers-reduced-motion: reduce` is active.

---

## 5. Custom Visualizer Plugins

Custom visualizers implement the `VisualizerPlugin` discriminated union exported from `web/src/visualizers/types.ts`, supporting both Three.js 3D scenes (`ThreeVisualizerPlugin`) and 2D canvas renderers (`Canvas2DVisualizerPlugin`):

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

Use `createVisualizerRegistry()` from `web/src/visualizers/registry.ts` to register custom 3D or 2D plugins (`registry.register(plugin)`) or swap out built-in presets (`registry.unregister(id)`), then pass `visualizerRegistry` to `App.vue`:

```ts
import * as THREE from 'three';
import { createApp } from 'vue';
import App from './App.vue';
import { createVisualizerRegistry } from './visualizers/registry';

const visualizerRegistry = createVisualizerRegistry();

// Optional: replace or remove the built-in preset by ID ('liquid-chrome')
// visualizerRegistry.unregister('liquid-chrome');

// Register a custom 3D plugin (dispose all owned geometries & materials in dispose())
visualizerRegistry.register({
  kind: '3d',
  id: 'cobalt-cube',
  name: 'Cobalt Cube',
  description: 'Minimal rotating chrome cube',
  createScene() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 960 / 360, 0.1, 50);
    camera.position.z = 4;
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial({
      color: 0x3aa8ff,
      wireframe: true,
    });
    const cube = new THREE.Mesh(geometry, material);
    scene.add(cube);

    return {
      scene,
      camera,
      update({ frequencyData, isPlaying }, deltaSec) {
        const energy =
          isPlaying && frequencyData.length > 0 ? frequencyData[0] / 255 : 0;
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

// Register a custom 2D plugin (`kind` defaults to '2d')
visualizerRegistry.register({
  id: 'pulse-bar',
  name: 'Pulse Bar',
  description: 'Minimal DS cobalt bass bar',
  render(ctx, { width, height, frequencyData, isPlaying }) {
    ctx.fillStyle = '#040c1a';
    ctx.fillRect(0, 0, width, height);
    const level =
      isPlaying && frequencyData.length > 0 ? frequencyData[0] / 255 : 0;
    ctx.fillStyle = '#3aa8ff';
    ctx.fillRect(0, height - 6, Math.round(width * level), 4);
  },
});

createApp(App, { visualizerRegistry }).mount('#app');
```

*(Note: `createVisualizerRegistry(initialPlugins)` also accepts an explicit array of plugins if you want to replace the default set completely.)*

---

## 6. Verification Commands

Run the frontend checks from within `web/` using Node 24:

```bash
cd web
npm run typecheck
npm test
npm run build
```

To build and run the unified backend + Web UI container from the repository root:

```bash
docker compose up -d --build
```
