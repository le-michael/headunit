import * as THREE from 'three';
import { sampleBandPeak, sampleWaveformOffset } from './audioBands';
import type {
  ThreeRendererFactory,
  ThreeRendererLike,
  ThreeVisualizerPlugin,
  ThreeVisualizerScene,
  VisualizerFrame,
} from './types';

const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 360;
const MAX_DELTA_SEC = 0.1;
const INITIAL_DELTA_SEC = 1 / 60;
const FALLBACK_BAR_COUNT = 24;
const FALLBACK_WAVE_SAMPLES = 48;

export interface ThreeVisualizerHostOptions {
  rendererFactory?: ThreeRendererFactory;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export interface ThreeVisualizerHost {
  mount(canvas: HTMLCanvasElement, width: number, height: number): boolean;
  setPlugin(plugin: ThreeVisualizerPlugin | null): boolean;
  resize(width: number, height: number): void;
  renderFrame(frame: VisualizerFrame): void;
  resetActiveScene(): void;
  isMounted(): boolean;
  isContextLost(): boolean;
  unmount(): void;
}

function sanitizeDim(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.max(1, Math.round(value));
}

function readSafePixelRatio(): number {
  if (
    typeof window === 'undefined' ||
    !Number.isFinite(window.devicePixelRatio) ||
    window.devicePixelRatio <= 0
  ) {
    return 1;
  }
  return Math.min(2, window.devicePixelRatio);
}

/**
 * Probes for a WebGL2 context before constructing `THREE.WebGLRenderer` so headless
 * and GPU-disabled environments degrade silently without console noise.
 */
export function createDefaultThreeRenderer(
  canvas: HTMLCanvasElement,
): ThreeRendererLike | null {
  const attrs: WebGLContextAttributes = {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  };

  let gl: RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', attrs);
  } catch {
    return null;
  }

  if (!gl) {
    return null;
  }

  try {
    return new THREE.WebGLRenderer({
      canvas,
      context: gl as unknown as WebGLRenderingContext,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch {
    return null;
  }
}

/**
 * Creates a host managing a single shared `WebGLRenderer`, active 3D scene lifecycle,
 * WebGL context loss recovery, clamped frame deltas, and guaranteed GPU disposal.
 */
export function createThreeVisualizerHost(
  options?: ThreeVisualizerHostOptions,
): ThreeVisualizerHost {
  const rendererFactory =
    options?.rendererFactory ?? createDefaultThreeRenderer;

  let mountedCanvas: HTMLCanvasElement | null = null;
  let renderer: ThreeRendererLike | null = null;
  let activePlugin: ThreeVisualizerPlugin | null = null;
  let activeScene: ThreeVisualizerScene | null = null;
  let lastWidth = DEFAULT_WIDTH;
  let lastHeight = DEFAULT_HEIGHT;
  let contextLost = false;
  let lastTimestampMs: number | null = null;

  function applyRendererSizing(): void {
    if (renderer === null) {
      return;
    }
    try {
      renderer.setPixelRatio(readSafePixelRatio());
      renderer.setSize(lastWidth, lastHeight, false);
    } catch {
      // Ignore sizing errors from unstable or disposed renderer doubles.
    }
  }

  function disposeActiveScene(): void {
    const sceneToDispose = activeScene;
    activeScene = null;
    activePlugin = null;
    lastTimestampMs = null;
    if (sceneToDispose !== null) {
      try {
        sceneToDispose.dispose();
      } catch {
        // Isolate faulty scene disposal errors.
      }
    }
  }

  function handleContextLost(event: Event): void {
    event.preventDefault();
    contextLost = true;
    lastTimestampMs = null;
    try {
      options?.onContextLost?.();
    } catch {
      // Isolate context-lost callback errors.
    }
  }

  function handleContextRestored(): void {
    contextLost = false;
    lastTimestampMs = null;
    applyRendererSizing();
    if (activeScene !== null) {
      try {
        activeScene.resize(lastWidth, lastHeight);
      } catch {
        // Isolate faulty scene resize errors during restore.
      }
    }
    try {
      options?.onContextRestored?.();
    } catch {
      // Isolate context-restored callback errors.
    }
  }

  function unmount(): void {
    disposeActiveScene();
    if (mountedCanvas !== null) {
      mountedCanvas.removeEventListener('webglcontextlost', handleContextLost);
      mountedCanvas.removeEventListener(
        'webglcontextrestored',
        handleContextRestored,
      );
      mountedCanvas = null;
    }
    if (renderer !== null) {
      try {
        renderer.dispose();
      } catch {
        // Ignore renderer disposal errors.
      }
      renderer = null;
    }
    contextLost = false;
    lastTimestampMs = null;
  }

  return {
    mount(canvas: HTMLCanvasElement, width: number, height: number): boolean {
      if (renderer !== null && mountedCanvas === canvas) {
        this.resize(width, height);
        return true;
      }
      if (renderer !== null) {
        unmount();
      }

      let nextRenderer: ThreeRendererLike | null = null;
      try {
        nextRenderer = rendererFactory(canvas);
      } catch {
        return false;
      }

      if (!nextRenderer) {
        return false;
      }

      mountedCanvas = canvas;
      renderer = nextRenderer;
      contextLost = false;
      lastWidth = sanitizeDim(width, DEFAULT_WIDTH);
      lastHeight = sanitizeDim(height, DEFAULT_HEIGHT);

      canvas.addEventListener('webglcontextlost', handleContextLost);
      canvas.addEventListener('webglcontextrestored', handleContextRestored);
      applyRendererSizing();
      return true;
    },

    setPlugin(plugin: ThreeVisualizerPlugin | null): boolean {
      if (plugin === null) {
        disposeActiveScene();
        return true;
      }

      if (plugin === activePlugin && activeScene !== null) {
        return true;
      }

      disposeActiveScene();

      if (renderer === null) {
        return false;
      }

      let createdScene: ThreeVisualizerScene | null = null;
      try {
        createdScene = plugin.createScene();
        createdScene.resize(lastWidth, lastHeight);
        activePlugin = plugin;
        activeScene = createdScene;
        lastTimestampMs = null;
        return true;
      } catch {
        if (createdScene !== null) {
          try {
            createdScene.dispose();
          } catch {
            // Isolate cleanup errors from faulty plugins.
          }
        }
        activePlugin = null;
        activeScene = null;
        lastTimestampMs = null;
        return false;
      }
    },

    resize(width: number, height: number): void {
      if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width <= 0 ||
        height <= 0
      ) {
        return;
      }
      lastWidth = Math.max(1, Math.round(width));
      lastHeight = Math.max(1, Math.round(height));
      applyRendererSizing();
      if (activeScene !== null) {
        try {
          activeScene.resize(lastWidth, lastHeight);
        } catch {
          // Isolate faulty scene resize errors.
        }
      }
    },

    renderFrame(frame: VisualizerFrame): void {
      if (renderer === null || activeScene === null || contextLost) {
        return;
      }

      let deltaSec = 0;
      if (Number.isFinite(frame.timestampMs) && frame.timestampMs !== 0) {
        if (lastTimestampMs === null) {
          deltaSec = INITIAL_DELTA_SEC;
        } else {
          deltaSec = Math.min(
            MAX_DELTA_SEC,
            Math.max(0, (frame.timestampMs - lastTimestampMs) / 1000),
          );
        }
        lastTimestampMs = frame.timestampMs;
      } else {
        lastTimestampMs = null;
      }

      try {
        activeScene.update(frame, deltaSec);
        renderer.render(activeScene.scene, activeScene.camera);
      } catch {
        // Isolate faulty 3D plugin update or render exceptions.
      }
    },

    resetActiveScene(): void {
      lastTimestampMs = null;
      if (activeScene?.reset) {
        try {
          activeScene.reset();
        } catch {
          // Isolate faulty scene reset errors.
        }
      }
      if (activePlugin?.reset) {
        try {
          activePlugin.reset();
        } catch {
          // Isolate faulty plugin reset errors.
        }
      }
    },

    isMounted(): boolean {
      return renderer !== null && mountedCanvas !== null;
    },

    isContextLost(): boolean {
      return contextLost;
    },

    unmount,
  };
}

/**
 * Renders a crisp Technozen blue-white-chrome 2D fallback frame when WebGL2 is
 * unavailable or blocked, using basic Canvas2D primitives safe across all environments.
 */
export function renderTechnozenFallback2D(
  ctx: CanvasRenderingContext2D,
  frame: VisualizerFrame,
): void {
  if (
    !Number.isFinite(frame.width) ||
    !Number.isFinite(frame.height) ||
    frame.width <= 0 ||
    frame.height <= 0
  ) {
    return;
  }

  const width = Math.round(frame.width);
  const height = Math.round(frame.height);

  // Recessed deep midnight sapphire background
  ctx.fillStyle = '#040c1a';
  ctx.fillRect(0, 0, width, height);

  const lowerStartY = Math.round(height * 0.56);
  ctx.fillStyle = '#081936';
  ctx.fillRect(0, lowerStartY, width, height - lowerStartY);

  // Perspective-style sapphire gridlines
  ctx.strokeStyle = '#13315c';
  ctx.lineWidth = 1;
  const rows = 4;
  for (let r = 1; r < rows; r++) {
    const y = Math.round((r / rows) * height) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  const cols = 8;
  for (let c = 1; c < cols; c++) {
    const x = Math.round((c / cols) * width) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }

  // Horizon chrome baseline
  const baselineY = Math.round(height * 0.78);
  ctx.strokeStyle = '#6d96c9';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, baselineY + 0.5);
  ctx.lineTo(width, baselineY + 0.5);
  ctx.stroke();

  // Cobalt / sky / ice-white frequency bars
  const padX = width > 24 ? 8 : 2;
  const innerWidth = Math.max(1, width - padX * 2);
  const gap = innerWidth >= FALLBACK_BAR_COUNT * 5 ? 2 : 1;
  const barWidth = Math.max(
    1,
    Math.floor(
      (innerWidth - gap * (FALLBACK_BAR_COUNT - 1)) / FALLBACK_BAR_COUNT,
    ),
  );
  const totalWidth =
    barWidth * FALLBACK_BAR_COUNT + gap * (FALLBACK_BAR_COUNT - 1);
  const startX = padX + Math.max(0, Math.floor((innerWidth - totalWidth) / 2));
  const maxBarHeight = Math.max(8, baselineY - 10);

  for (let i = 0; i < FALLBACK_BAR_COUNT; i++) {
    const level = frame.isPlaying
      ? sampleBandPeak(frame.frequencyData, i, FALLBACK_BAR_COUNT)
      : 0;
    const barHeight = Math.max(2, Math.round(level * maxBarHeight));
    const x = startX + i * (barWidth + gap);
    const topY = baselineY - barHeight;

    ctx.fillStyle = level > 0.65 ? '#3aa8ff' : '#1b72e8';
    ctx.fillRect(x, topY, barWidth, barHeight);

    ctx.fillStyle = '#eef6ff';
    ctx.fillRect(x, topY, barWidth, Math.min(2, barHeight));
  }

  // Ice-cyan time-domain waveform overlay
  const waveCenterY = Math.round(height * 0.34);
  const waveAmp = Math.max(4, Math.round(height * 0.22));
  ctx.strokeStyle = '#66d9ff';
  ctx.lineWidth = 2;
  ctx.beginPath();

  if (!frame.isPlaying || frame.timeDomainData.length === 0) {
    ctx.moveTo(padX, waveCenterY);
    ctx.lineTo(width - padX, waveCenterY);
  } else {
    for (let i = 0; i < FALLBACK_WAVE_SAMPLES; i++) {
      const ratio = i / (FALLBACK_WAVE_SAMPLES - 1);
      const x = padX + ratio * innerWidth;
      const offset = sampleWaveformOffset(
        frame.timeDomainData,
        i,
        FALLBACK_WAVE_SAMPLES,
      );
      const y = waveCenterY - offset * waveAmp;
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
  }
  ctx.stroke();

  // Recessed border highlight
  ctx.strokeStyle = '#244b82';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, Math.max(1, width - 1), Math.max(1, height - 1));
}
