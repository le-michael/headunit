# Headunit Web UI (`web/`)

The `web/` directory houses an isolated, self-contained Classic Winamp 2.x-inspired web testing workbench for **Headunit**. It has zero Go binary coupling and communicates directly with Headunit's CORS-enabled `/rest/*` OpenSubsonic REST API.

---

## 1. Architecture & Isolation

- **Pure Frontend Workspace:** Built with Vue 3, Vite, Vitest, and TypeScript.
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

- **Server Connection Modal:** Supports unauthenticated server probing (`getOpenSubsonicExtensions`) plus API Key and Salted MD5 authentication, verifying credentials via OpenSubsonic before persisting session state in `sessionStorage`, and embeds the Server & Scan Status VFD readout below the connection form/summary.
- **Server & Scan Status VFD:** Read-only VFD readout inside the Server Connection modal that hydrates on modal open (reusing verified session info and probed extensions when available) to display server identity/version, OpenSubsonic extensions, authenticated user roles, indexed track count, and library scan status.
- **Pluggable Audio Visualizer Panel:** Compact Winamp 2.x canvas bay docked directly below the Winamp titlebar and above the Library/Search/Queue mode bar, driven by Web Audio `AnalyserNode` sampling of `<audio>` playback. Ships with three built-in Winamp presets (`Spectrum Bars`, `Oscilloscope`, and `Mirror VU Bars`), supports switching via the preset dropdown or clicking/pressing `Enter`/`Space` on the canvas, provides a `Hide`/`Show` collapse toggle, and falls back to static baseline rendering when `prefers-reduced-motion: reduce` is active.
- **ID3 Library Browser:** Opens directly to a clickable, paginated album list (`getAlbumList2`) with sort and page-size controls, album tracklists (`getAlbum`) with playback and queuing, `getSong` metadata inspection, and artist album drill-down via Search (`getArtist`). `getArtists` and `getMusicFolders` remain accessible via the API Inspector (cover art is intentionally omitted in Headunit MVP, where `getCoverArt` is a compatibility stub returning error `70`).
- **Search (`search3`) & Bulk Sync:** Multi-category OpenSubsonic search across artists, albums, and songs with editable count/offset pagination and a one-click `Bulk Sync (query="")` action.
- **Audio Deck & Queue:** Retro Winamp 2.x audio deck with HTML5 `<audio>` playback against `/rest/stream`, browser byte-range seeking, playback queue management, and `Range: bytes=0-1023` probe diagnosis for Subsonic, codec, or HTTP stream errors.
- **Collapsible API Inspector:**
  - **Traffic Log:** Live `TelemetryStore` subscription displaying recent API requests, HTTP/Subsonic status badges, redacted URL/headers/body, pretty-printed JSON/XML responses (with byte summaries for binary payloads), `Clear Log`, and redacted `Copy curl`.
  - **Endpoint Prober:** Interactive prober covering all 14 implemented OpenSubsonic endpoints, 5 compatibility stubs, and 4 edge-case presets with editable parameters, format selection (`json`/`xml`/`none`), `.view` suffix and auth toggles, `Range` header support, and method selection (`GET`/`POST`/`HEAD`).

### Custom Visualizer Plugins

Custom renderers implement the `VisualizerPlugin` interface exported from `web/src/visualizers/types.ts`:

```ts
export interface VisualizerPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  render(ctx: CanvasRenderingContext2D, frame: VisualizerFrame): void;
  reset?(): void;
}
```

Register a custom plugin on a `createVisualizerRegistry()` instance from `web/src/visualizers/registry.ts` and pass it to `App.vue` via the `visualizerRegistry` prop:

```ts
import { createApp } from 'vue';
import App from './App.vue';
import { createVisualizerRegistry } from './visualizers/registry';

const visualizerRegistry = createVisualizerRegistry();
visualizerRegistry.register({
  id: 'pulse-bar',
  name: 'Pulse Bar',
  description: 'Minimal Winamp-green bass bar',
  render(ctx, { width, height, frequencyData, isPlaying }) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    const level = isPlaying && frequencyData.length > 0 ? frequencyData[0] / 255 : 0;
    ctx.fillStyle = '#00ff00';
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
