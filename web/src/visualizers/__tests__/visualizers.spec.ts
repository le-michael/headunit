import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeAudioContextCtor,
  createFakeCanvasContext,
  createFakeThreeRendererFactory,
  createFakeThreeVisualizerPlugin,
  createFakeVisualizerPlugin,
  type CanvasDrawCall,
} from '../../test/visualizerFixtures';
import { createAudioAnalyserBridge } from '../audioAnalyser';
import {
  clampUnit,
  sampleBandAverage,
  sampleBandPeak,
  sampleEnergyProfile,
  sampleWaveformOffset,
} from '../audioBands';
import { createLiquidChromeVisualizer } from '../liquidChrome';
import { BUILTIN_VISUALIZERS, createVisualizerRegistry } from '../registry';
import {
  createDefaultThreeRenderer,
  createThreeVisualizerHost,
  renderTechnozenFallback2D,
} from '../threeHost';
import { isThreeVisualizerPlugin, type VisualizerFrame } from '../types';

function makeFrame(overrides?: Partial<VisualizerFrame>): VisualizerFrame {
  return {
    width: overrides?.width ?? 960,
    height: overrides?.height ?? 360,
    frequencyData: overrides?.frequencyData ?? new Uint8Array(128),
    timeDomainData: overrides?.timeDomainData ?? new Uint8Array(128).fill(128),
    isPlaying: overrides?.isPlaying ?? true,
    timestampMs: overrides?.timestampMs ?? 100,
    ...(overrides?.reducedMotion !== undefined
      ? { reducedMotion: overrides.reducedMotion }
      : {}),
  };
}

function hasNaNArg(calls: readonly CanvasDrawCall[]): boolean {
  return calls.some((call) => call.args.some((arg) => Number.isNaN(arg)));
}

function collectSceneDisposables(scene: THREE.Scene): Array<{ dispose(): void }> {
  const seen = new Set<{ dispose(): void }>();
  scene.traverse((obj) => {
    const renderable = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (renderable.geometry) {
      seen.add(renderable.geometry);
    }
    if (Array.isArray(renderable.material)) {
      for (const mat of renderable.material) {
        seen.add(mat);
      }
    } else if (renderable.material) {
      seen.add(renderable.material);
    }
  });
  return Array.from(seen);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('audioBands', () => {
  it('clamps scalars, handles empty/out-of-range/non-finite inputs, and maps boundary bytes without NaN', () => {
    expect(clampUnit(Number.NaN)).toBe(0);
    expect(clampUnit(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampUnit(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampUnit(-0.25)).toBe(0);
    expect(clampUnit(0)).toBe(0);
    expect(clampUnit(0.45)).toBe(0.45);
    expect(clampUnit(1)).toBe(1);
    expect(clampUnit(2.5)).toBe(1);

    const empty = new Uint8Array(0);
    expect(sampleBandPeak(empty, 0, 8)).toBe(0);
    expect(sampleBandAverage(empty, 0, 1)).toBe(0);
    expect(sampleWaveformOffset(empty, 0, 16)).toBe(0);

    const freq = new Uint8Array([255, 0, 128, 64, 255, 10, 20, 30]);
    expect(sampleBandPeak(freq, -1, 4)).toBe(0);
    expect(sampleBandPeak(freq, 4, 4)).toBe(0);
    expect(sampleBandPeak(freq, 0, 0)).toBe(0);
    expect(sampleBandPeak(freq, Number.NaN, 4)).toBe(0);
    expect(sampleBandPeak(freq, 0, Number.NaN)).toBe(0);
    expect(sampleBandPeak(freq, 0, 4)).toBe(1);

    expect(sampleBandAverage(freq, 0.7, 0.2)).toBe(0);
    expect(sampleBandAverage(freq, -1, -0.2)).toBe(0);
    expect(sampleBandAverage(freq, 1.5, 2)).toBe(0);
    expect(sampleBandAverage(freq, Number.NaN, 0.5)).toBe(0);
    expect(sampleBandAverage(new Uint8Array(8).fill(255), 0, 1)).toBe(1);
    expect(sampleBandAverage(new Uint8Array(8).fill(0), 0, 1)).toBe(0);

    const wave = new Uint8Array([0, 128, 255]);
    expect(sampleWaveformOffset(wave, -1, 3)).toBe(0);
    expect(sampleWaveformOffset(wave, 3, 3)).toBe(0);
    expect(sampleWaveformOffset(wave, 0, 0)).toBe(0);
    expect(sampleWaveformOffset(wave, Number.NaN, 3)).toBe(0);
    expect(sampleWaveformOffset(wave, 0, 3)).toBe(-1);
    expect(sampleWaveformOffset(wave, 1, 3)).toBe(0);
    expect(sampleWaveformOffset(wave, 2, 3)).toBeCloseTo(127 / 128, 5);

    const idleEnergy = sampleEnergyProfile(
      makeFrame({
        frequencyData: new Uint8Array(64).fill(255),
        isPlaying: false,
      }),
    );
    expect(idleEnergy).toEqual({ bass: 0, mid: 0, treble: 0, overall: 0 });

    const target = { bass: 0, mid: 0, treble: 0, overall: 0 };
    const returned = sampleEnergyProfile(
      makeFrame({
        frequencyData: new Uint8Array(64).fill(255),
        isPlaying: true,
      }),
      target,
    );
    expect(returned).toBe(target);
    expect(returned).toEqual({ bass: 1, mid: 1, treble: 1, overall: 1 });
  });
});

describe('createVisualizerRegistry', () => {
  it('registers only Liquid Chrome by default, creates fresh instances per registry, and wraps getNextId', () => {
    const registry = createVisualizerRegistry();
    const secondRegistry = createVisualizerRegistry();

    const plugins = registry.list();
    expect(plugins.map((plugin) => plugin.id)).toEqual(['liquid-chrome']);
    expect(BUILTIN_VISUALIZERS).toHaveLength(1);
    expect(Object.isFrozen(BUILTIN_VISUALIZERS)).toBe(true);
    expect(BUILTIN_VISUALIZERS.map((plugin) => plugin.id)).toEqual([
      'liquid-chrome',
    ]);
    expect(plugins.every((plugin) => isThreeVisualizerPlugin(plugin))).toBe(true);
    expect(registry.get('liquid-chrome')?.name).toBe('Liquid Chrome');
    expect(registry.get('unknown-id')).toBeUndefined();

    // Each default registry creates fresh built-in plugin objects.
    expect(registry.get('liquid-chrome')).not.toBe(
      secondRegistry.get('liquid-chrome'),
    );

    expect(registry.getNextId(null)).toBe('liquid-chrome');
    expect(registry.getNextId('unknown-id')).toBe('liquid-chrome');
    expect(registry.getNextId('liquid-chrome')).toBe('liquid-chrome');

    const emptyRegistry = createVisualizerRegistry([]);
    expect(emptyRegistry.list()).toEqual([]);
    expect(emptyRegistry.getNextId(null)).toBeNull();
    expect(emptyRegistry.getNextId('liquid-chrome')).toBeNull();
  });

  it('registers custom 2D and 3D plugins, replaces IDs in place, unregisters, and notifies subscribers with exception isolation', () => {
    const registry = createVisualizerRegistry();
    const notifications: string[][] = [];

    const unsubscribe = registry.subscribe(() => {
      notifications.push(registry.list().map((plugin) => plugin.id));
    });
    registry.subscribe(() => {
      throw new Error('listener boom');
    });
    const survivingListener = vi.fn();
    registry.subscribe(survivingListener);

    const custom2D = createFakeVisualizerPlugin({
      id: 'neon-wave',
      name: 'Neon Wave',
    });
    const custom3D = createFakeThreeVisualizerPlugin({
      id: 'liquid-chrome',
      name: 'Liquid Chrome Custom',
    });
    registry.register(custom2D.plugin);

    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'liquid-chrome',
      'neon-wave',
    ]);
    expect(registry.get('neon-wave')).toBe(custom2D.plugin);
    expect(isThreeVisualizerPlugin(custom2D.plugin)).toBe(false);
    expect(registry.getNextId('liquid-chrome')).toBe('neon-wave');
    expect(registry.getNextId('neon-wave')).toBe('liquid-chrome');

    registry.register(custom3D.plugin);
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'liquid-chrome',
      'neon-wave',
    ]);
    expect(registry.get('liquid-chrome')?.name).toBe('Liquid Chrome Custom');
    expect(isThreeVisualizerPlugin(custom3D.plugin)).toBe(true);

    expect(registry.unregister('missing-plugin')).toBe(false);
    expect(registry.unregister('neon-wave')).toBe(true);
    expect(registry.get('neon-wave')).toBeUndefined();
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'liquid-chrome',
    ]);

    expect(notifications).toHaveLength(3);
    expect(survivingListener).toHaveBeenCalledTimes(3);

    unsubscribe();
    registry.unregister('liquid-chrome');
    expect(notifications).toHaveLength(3);
    expect(survivingListener).toHaveBeenCalledTimes(4);
  });

  it('rejects empty or whitespace-only plugin IDs without mutating the registry or notifying subscribers', () => {
    const registry = createVisualizerRegistry();
    const listener = vi.fn();
    registry.subscribe(listener);

    const emptyPlugin = createFakeVisualizerPlugin({ id: '' }).plugin;
    const whitespacePlugin = createFakeVisualizerPlugin({
      id: '   \t  ',
    }).plugin;

    expect(() => registry.register(emptyPlugin)).toThrow();
    expect(() => registry.register(whitespacePlugin)).toThrow();
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'liquid-chrome',
    ]);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('Liquid Chrome shader visualizer', () => {
  function stripGlslComments(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
  }

  function extractSmoothstepCalls(
    shader: string,
  ): Array<{ call: string; args: string[] }> {
    const calls: Array<{ call: string; args: string[] }> = [];
    for (const match of shader.matchAll(/\bsmoothstep\s*\(/g)) {
      const start = match.index;
      if (start === undefined) {
        continue;
      }
      const openParen = start + match[0].length - 1;
      let depth = 0;
      let argStart = openParen + 1;
      let closeParen = -1;
      const args: string[] = [];

      for (let i = openParen; i < shader.length; i++) {
        const ch = shader[i];
        if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          depth--;
          if (depth === 0) {
            args.push(shader.slice(argStart, i).trim());
            closeParen = i;
            break;
          }
        } else if (ch === ',' && depth === 1) {
          args.push(shader.slice(argStart, i).trim());
          argStart = i + 1;
        }
      }

      expect(
        closeParen,
        `unclosed smoothstep call at index ${start}`,
      ).toBeGreaterThan(openParen);
      calls.push({
        call: shader.slice(start, closeParen + 1),
        args,
      });
    }
    return calls;
  }

  function extractShaderMesh(scene: THREE.Scene): THREE.Mesh {
    expect(scene.children).toHaveLength(1);
    const child = scene.children[0];
    expect(child).toBeInstanceOf(THREE.Mesh);
    return child as THREE.Mesh;
  }

  it('uses an OrthographicCamera, a single fullscreen PlaneGeometry(2, 2) quad, and strict GLSL ES 1.00 invariants', () => {
    const plugin = createLiquidChromeVisualizer();
    expect(plugin.kind).toBe('3d');
    expect(plugin.id).toBe('liquid-chrome');
    expect(plugin.name).toBe('Liquid Chrome');

    const instance = plugin.createScene();
    expect(instance.scene).toBeInstanceOf(THREE.Scene);
    expect(instance.camera).toBeInstanceOf(THREE.OrthographicCamera);

    const cam = instance.camera as THREE.OrthographicCamera;
    expect(cam.left).toBe(-1);
    expect(cam.right).toBe(1);
    expect(cam.top).toBe(1);
    expect(cam.bottom).toBe(-1);
    expect(cam.near).toBe(0);
    expect(cam.far).toBe(1);

    const quad = extractShaderMesh(instance.scene);
    expect(quad.frustumCulled).toBe(false);
    expect(quad.geometry).toBeInstanceOf(THREE.PlaneGeometry);
    const planeParams = (quad.geometry as THREE.PlaneGeometry).parameters;
    expect(planeParams.width).toBe(2);
    expect(planeParams.height).toBe(2);

    expect(quad.material).toBeInstanceOf(THREE.ShaderMaterial);
    const mat = quad.material as THREE.ShaderMaterial;
    expect(mat.depthTest).toBe(false);
    expect(mat.depthWrite).toBe(false);
    expect(mat.toneMapped).toBe(false);

    const requiredUniforms = [
      'uTime',
      'uResolution',
      'uBass',
      'uMid',
      'uTreble',
      'uOverall',
      'uPlaying',
      'uReducedMotion',
      'uSpectrum',
      'uWave',
    ];
    for (const key of requiredUniforms) {
      expect(mat.uniforms[key]).toBeDefined();
    }
    expect(mat.uniforms.uResolution.value).toBeInstanceOf(THREE.Vector2);
    expect((mat.uniforms.uResolution.value as THREE.Vector2).x).toBe(960);
    expect((mat.uniforms.uResolution.value as THREE.Vector2).y).toBe(360);
    expect(mat.uniforms.uSpectrum.value).toHaveLength(8);
    expect(mat.uniforms.uWave.value).toHaveLength(8);

    const vs = stripGlslComments(mat.vertexShader);
    const fs = stripGlslComments(mat.fragmentShader);

    expect(fs.trimStart().startsWith('precision highp float;')).toBe(true);
    expect(fs).toContain('gl_FragColor');
    expect(vs).toContain('varying vec2 vUv;');
    expect(fs).toContain('varying vec2 vUv;');
    expect(vs).not.toContain('gl_FragCoord');
    expect(fs).not.toContain('gl_FragCoord');

    const fsMatches = { brackets: 0, smoothsteps: 0, loops: 0 };
    for (const shader of [vs, fs]) {
      // No GLSL 3.00-only syntax or forbidden constructs.
      expect(shader).not.toMatch(/^\s*(in|out)\s+/m);
      expect(shader).not.toMatch(/\buint\b/);
      expect(shader).not.toContain('%');
      expect(shader).not.toMatch(/\btanh\s*\(/);

      // Every array subscript must be a constant integer literal.
      const brackets = shader.match(/\[[^\]]*\]/g) ?? [];
      for (const bracket of brackets) {
        expect(bracket).toMatch(/^\[\s*\d+\s*\]$/);
      }

      // Every smoothstep(edge0, edge1, x) with numeric literals must satisfy edge0 < edge1.
      const smoothsteps = extractSmoothstepCalls(shader);
      for (const { call, args } of smoothsteps) {
        expect(args, call).toHaveLength(3);
        const edge0 = args[0].length > 0 ? Number(args[0]) : Number.NaN;
        const edge1 = args[1].length > 0 ? Number(args[1]) : Number.NaN;
        if (Number.isFinite(edge0) && Number.isFinite(edge1)) {
          expect(edge0, call).toBeLessThan(edge1);
        }
      }

      // Every for loop must use a compile-time constant bound.
      const loops = shader.match(/for\s*\([^)]*\)/g) ?? [];
      for (const loopHeader of loops) {
        expect(loopHeader).toMatch(
          /^for\s*\(\s*int\s+\w+\s*=\s*\d+\s*;\s*\w+\s*<\s*(?:\d+|[A-Z][A-Z0-9_]*)\s*;\s*\w+\+\+\s*\)$/,
        );
      }

      if (shader === fs) {
        fsMatches.brackets = brackets.length;
        fsMatches.smoothsteps = smoothsteps.length;
        fsMatches.loops = loops.length;
      }
    }

    expect(fsMatches.brackets).toBeGreaterThan(0);
    expect(fsMatches.smoothsteps).toBeGreaterThan(0);
    expect(fsMatches.loops).toBeGreaterThan(0);

    instance.dispose();
  });

  it('updates finite uniforms smoothly on loud/silent/idle/negative-delta/empty frames and preserves uResolution across reset', () => {
    const plugin = createLiquidChromeVisualizer();
    const instance = plugin.createScene();
    const quad = extractShaderMesh(instance.scene);
    const mat = quad.material as THREE.ShaderMaterial;
    const uniforms = mat.uniforms;

    instance.resize(800, 200);
    expect((uniforms.uResolution.value as THREE.Vector2).x).toBe(800);
    expect((uniforms.uResolution.value as THREE.Vector2).y).toBe(200);
    instance.resize(0, 0);
    instance.resize(Number.NaN, 120);
    expect((uniforms.uResolution.value as THREE.Vector2).x).toBe(800);
    expect((uniforms.uResolution.value as THREE.Vector2).y).toBe(200);

    const loudFreq = new Uint8Array(128).fill(255);
    const loudWave = new Uint8Array(128).map((_, idx) =>
      idx % 2 === 0 ? 12 : 244,
    );
    instance.update(
      makeFrame({
        frequencyData: loudFreq,
        timeDomainData: loudWave,
        isPlaying: true,
        timestampMs: 100,
      }),
      0.05,
    );

    expect(uniforms.uReducedMotion.value).toBe(0);
    expect(uniforms.uTime.value).toBeGreaterThan(0);
    expect(uniforms.uPlaying.value).toBeGreaterThan(0);
    expect(uniforms.uBass.value).toBeGreaterThan(0);
    expect(uniforms.uMid.value).toBeGreaterThan(0);
    expect(uniforms.uTreble.value).toBeGreaterThan(0);
    expect(uniforms.uOverall.value).toBeGreaterThan(0);

    const specVecs = uniforms.uSpectrum.value as THREE.Vector4[];
    const waveVecs = uniforms.uWave.value as THREE.Vector4[];
    let maxSpec = 0;
    let minWave = 0;
    let maxWave = 0;
    for (let i = 0; i < 8; i++) {
      for (const val of [specVecs[i].x, specVecs[i].y, specVecs[i].z, specVecs[i].w]) {
        expect(Number.isFinite(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(1);
        maxSpec = Math.max(maxSpec, val);
      }
      for (const val of [waveVecs[i].x, waveVecs[i].y, waveVecs[i].z, waveVecs[i].w]) {
        expect(Number.isFinite(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(-1);
        expect(val).toBeLessThanOrEqual(1);
        minWave = Math.min(minWave, val);
        maxWave = Math.max(maxWave, val);
      }
    }
    expect(maxSpec).toBeGreaterThan(0);
    expect(minWave).toBeLessThan(0);
    expect(maxWave).toBeGreaterThan(0);
    expect(Math.abs(minWave)).toBeCloseTo(maxWave, 5);

    const timeAfterLoud = uniforms.uTime.value as number;
    const bassAfterLoud = uniforms.uBass.value as number;

    // Silent playing frame decays energy while advancing uTime.
    instance.update(
      makeFrame({
        frequencyData: new Uint8Array(128).fill(0),
        timeDomainData: new Uint8Array(128).fill(128),
        isPlaying: true,
        timestampMs: 120,
      }),
      0.04,
    );
    expect(uniforms.uBass.value).toBeLessThan(bassAfterLoud);
    expect(uniforms.uTime.value).toBeGreaterThan(timeAfterLoud);

    // Idle animated frame still advances uTime gently.
    const timeBeforeIdle = uniforms.uTime.value as number;
    instance.update(
      makeFrame({
        frequencyData: new Uint8Array(128).fill(0),
        timeDomainData: new Uint8Array(128).fill(128),
        isPlaying: false,
        timestampMs: 160,
      }),
      0.05,
    );
    expect(uniforms.uTime.value).toBeGreaterThan(timeBeforeIdle);
    expect(uniforms.uReducedMotion.value).toBe(0);

    // Negative / NaN deltaSec and empty/zero-dim frames stay finite without rewinding time.
    const timeBeforeEdge = uniforms.uTime.value as number;
    instance.update(makeFrame({ frequencyData: loudFreq }), -0.5);
    instance.update(makeFrame({ frequencyData: loudFreq }), Number.NaN);
    instance.update(
      makeFrame({
        frequencyData: new Uint8Array(0),
        timeDomainData: new Uint8Array(0),
        isPlaying: false,
        width: 0,
        height: 0,
        timestampMs: 180,
      }),
      0,
    );
    expect(uniforms.uTime.value).toBe(timeBeforeEdge);
    for (const key of [
      'uTime',
      'uBass',
      'uMid',
      'uTreble',
      'uOverall',
      'uPlaying',
      'uReducedMotion',
    ]) {
      expect(Number.isFinite(uniforms[key].value)).toBe(true);
    }

    // reset() restores baseline uniforms while preserving uResolution.
    instance.reset?.();
    expect(uniforms.uTime.value).toBe(0);
    expect(uniforms.uBass.value).toBe(0);
    expect(uniforms.uMid.value).toBe(0);
    expect(uniforms.uTreble.value).toBe(0);
    expect(uniforms.uOverall.value).toBe(0);
    expect(uniforms.uPlaying.value).toBe(0);
    expect(uniforms.uReducedMotion.value).toBe(0);
    expect((uniforms.uResolution.value as THREE.Vector2).x).toBe(800);
    expect((uniforms.uResolution.value as THREE.Vector2).y).toBe(200);
    for (let i = 0; i < 8; i++) {
      expect(specVecs[i].toArray()).toEqual([0, 0, 0, 0]);
      expect(waveVecs[i].toArray()).toEqual([0, 0, 0, 0]);
    }

    instance.dispose();
  });

  it('freezes uTime and zeroes audio uniforms on reduced-motion or static frames, and disposes idempotently', () => {
    const plugin = createLiquidChromeVisualizer();
    const instance = plugin.createScene();
    const quad = extractShaderMesh(instance.scene);
    const mat = quad.material as THREE.ShaderMaterial;
    const uniforms = mat.uniforms;

    const disposables = collectSceneDisposables(instance.scene);
    expect(disposables).toHaveLength(2);
    const disposeSpies = disposables.map((item) => vi.spyOn(item, 'dispose'));

    const loudFreq = new Uint8Array(128).fill(255);
    const loudWave = new Uint8Array(128).fill(240);
    instance.update(
      makeFrame({
        frequencyData: loudFreq,
        timeDomainData: loudWave,
        isPlaying: true,
        timestampMs: 100,
      }),
      0.05,
    );
    const frozenTime = uniforms.uTime.value as number;
    expect(frozenTime).toBeGreaterThan(0);

    // Explicit reducedMotion: true freezes uTime and clears audio/playing buffers.
    instance.update(
      makeFrame({
        frequencyData: loudFreq,
        timeDomainData: loudWave,
        isPlaying: true,
        timestampMs: 150,
        reducedMotion: true,
      }),
      0.05,
    );
    expect(uniforms.uReducedMotion.value).toBe(1);
    expect(uniforms.uTime.value).toBe(frozenTime);
    expect(uniforms.uPlaying.value).toBe(0);
    expect(uniforms.uBass.value).toBe(0);
    expect(uniforms.uMid.value).toBe(0);
    expect(uniforms.uTreble.value).toBe(0);
    expect(uniforms.uOverall.value).toBe(0);

    const specVecs = uniforms.uSpectrum.value as THREE.Vector4[];
    const waveVecs = uniforms.uWave.value as THREE.Vector4[];
    for (let i = 0; i < 8; i++) {
      expect(specVecs[i].toArray()).toEqual([0, 0, 0, 0]);
      expect(waveVecs[i].toArray()).toEqual([0, 0, 0, 0]);
    }

    // Static idle frame (timestampMs: 0, deltaSec: 0) also activates frozen pose.
    instance.reset?.();
    instance.update(
      makeFrame({
        isPlaying: false,
        timestampMs: 0,
      }),
      0,
    );
    expect(uniforms.uReducedMotion.value).toBe(1);
    expect(uniforms.uTime.value).toBe(0);
    expect(uniforms.uPlaying.value).toBe(0);

    // Single dispose() cleans up geometry and shader material once; repeats & post-dispose calls are safe no-ops.
    instance.dispose();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    expect(() => {
      instance.dispose();
      instance.update(makeFrame({ frequencyData: loudFreq }), 0.016);
      instance.resize(960, 360);
      instance.reset?.();
    }).not.toThrow();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });
});

describe('threeHost and renderTechnozenFallback2D', () => {
  it('createDefaultThreeRenderer returns null silently in headless happy-dom and when getContext throws', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const canvas = document.createElement('canvas');

    expect(createDefaultThreeRenderer(canvas)).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();

    const throwingCanvas = {
      getContext(): RenderingContext | null {
        throw new Error('WebGL blocked');
      },
    } as unknown as HTMLCanvasElement;

    expect(createDefaultThreeRenderer(throwingCanvas)).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('reuses one renderer, skips redundant setPlugin, resizes immediately, clamps deltaSec, handles context loss/restore, and disposes on unmount', () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const factoryHandle = createFakeThreeRendererFactory();
    const onContextLost = vi.fn();
    const onContextRestored = vi.fn();

    const host = createThreeVisualizerHost({
      rendererFactory: factoryHandle.factory,
      onContextLost,
      onContextRestored,
    });

    const p1 = createFakeThreeVisualizerPlugin({ id: 'p1', name: 'One' });
    const p2 = createFakeThreeVisualizerPlugin({ id: 'p2', name: 'Two' });
    const canvas = document.createElement('canvas');

    expect(host.isMounted()).toBe(false);
    expect(host.mount(canvas, 0, -10)).toBe(true);
    expect(host.isMounted()).toBe(true);
    expect(factoryHandle.callCount).toBe(1);

    const renderer = factoryHandle.createdRenderers[0];
    expect(renderer.pixelRatios).toEqual([2]);
    expect(renderer.sizeCalls).toEqual([
      { width: 960, height: 360, updateStyle: false },
    ]);

    expect(host.setPlugin(p1.plugin)).toBe(true);
    expect(p1.createSceneCalls).toBe(1);
    expect(p1.resizes).toEqual([{ width: 960, height: 360 }]);

    // Redundant same-plugin call is a no-op.
    expect(host.setPlugin(p1.plugin)).toBe(true);
    expect(p1.createSceneCalls).toBe(1);
    expect(p1.disposeCount).toBe(0);

    // Static frame uses deltaSec = 0; animated frames clamp to [0, 0.1] with 1/60 initial.
    host.renderFrame(makeFrame({ timestampMs: 0, isPlaying: false }));
    host.renderFrame(makeFrame({ timestampMs: 100 }));
    host.renderFrame(makeFrame({ timestampMs: 120 }));
    host.renderFrame(makeFrame({ timestampMs: 10120 }));
    host.renderFrame(makeFrame({ timestampMs: 9000 }));
    expect(p1.updatedFrames.map((entry) => entry.deltaSec)).toEqual([
      0,
      1 / 60,
      0.02,
      0.1,
      0,
    ]);
    expect(renderer.renderCalls).toHaveLength(5);

    // Resize propagates with updateStyle = false and invokes active scene resize.
    host.resize(1920, 720);
    expect(renderer.sizeCalls[renderer.sizeCalls.length - 1]).toEqual({
      width: 1920,
      height: 720,
      updateStyle: false,
    });
    expect(p1.resizes).toEqual([
      { width: 960, height: 360 },
      { width: 1920, height: 720 },
    ]);

    // Switching plugins disposes outgoing scene, reuses renderer, and immediately resizes new scene.
    expect(host.setPlugin(p2.plugin)).toBe(true);
    expect(p1.disposeCount).toBe(1);
    expect(p2.createSceneCalls).toBe(1);
    expect(p2.resizes).toEqual([{ width: 1920, height: 720 }]);
    expect(factoryHandle.callCount).toBe(1);

    // WebGL context loss calls preventDefault() and pauses rendering until restored.
    const lostEvent = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    expect(lostEvent.defaultPrevented).toBe(true);
    expect(host.isContextLost()).toBe(true);
    expect(onContextLost).toHaveBeenCalledTimes(1);

    host.renderFrame(makeFrame({ timestampMs: 200 }));
    expect(p2.updatedFrames).toHaveLength(0);
    expect(renderer.renderCalls).toHaveLength(5);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(host.isContextLost()).toBe(false);
    expect(onContextRestored).toHaveBeenCalledTimes(1);
    expect(p2.resizes).toEqual([
      { width: 1920, height: 720 },
      { width: 1920, height: 720 },
    ]);

    host.renderFrame(makeFrame({ timestampMs: 220 }));
    expect(p2.updatedFrames).toHaveLength(1);
    expect(p2.updatedFrames[0].deltaSec).toBeCloseTo(1 / 60, 5);
    expect(renderer.renderCalls).toHaveLength(6);

    host.resetActiveScene();
    expect(p2.resetCount).toBe(1);

    host.unmount();
    expect(host.isMounted()).toBe(false);
    expect(p2.disposeCount).toBe(1);
    expect(renderer.disposeCalls).toBe(1);

    // Events after unmount do not trigger callbacks.
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(onContextLost).toHaveBeenCalledTimes(1);
  });

  it('isolates faulty 3D plugin errors in createScene, resize, update, reset, and dispose', () => {
    const factoryHandle = createFakeThreeRendererFactory();
    const host = createThreeVisualizerHost({
      rendererFactory: factoryHandle.factory,
    });
    const canvas = document.createElement('canvas');
    expect(host.mount(canvas, 960, 360)).toBe(true);

    const faultyCreate = createFakeThreeVisualizerPlugin({
      id: 'bad-create',
      throwOnCreateScene: true,
    });
    expect(host.setPlugin(faultyCreate.plugin)).toBe(false);

    const faultyResize = createFakeThreeVisualizerPlugin({
      id: 'bad-resize',
      throwOnResize: true,
    });
    expect(host.setPlugin(faultyResize.plugin)).toBe(false);
    expect(faultyResize.disposeCount).toBe(1);

    const faultyRuntime = createFakeThreeVisualizerPlugin({
      id: 'bad-runtime',
      throwOnUpdate: true,
      throwOnReset: true,
      throwOnDispose: true,
    });
    expect(host.setPlugin(faultyRuntime.plugin)).toBe(true);
    expect(() => {
      host.renderFrame(makeFrame({ timestampMs: 16 }));
      host.resetActiveScene();
    }).not.toThrow();

    const healthy = createFakeThreeVisualizerPlugin({ id: 'healthy' });
    expect(host.setPlugin(healthy.plugin)).toBe(true);
    expect(faultyRuntime.disposeCount).toBe(1);
    host.renderFrame(makeFrame({ timestampMs: 32 }));
    expect(healthy.updatedFrames).toHaveLength(1);

    host.unmount();
  });

  it('renderTechnozenFallback2D renders sapphire grid, cobalt bars, and cyan waveform safely', () => {
    const canvas = createFakeCanvasContext();

    renderTechnozenFallback2D(canvas.ctx, makeFrame({ width: 0, height: 360 }));
    renderTechnozenFallback2D(canvas.ctx, makeFrame({ width: 960, height: 0 }));
    expect(canvas.calls).toHaveLength(0);

    const loudFreq = new Uint8Array(128).fill(255);
    const wave = new Uint8Array([0, 64, 128, 192, 255]);
    renderTechnozenFallback2D(
      canvas.ctx,
      makeFrame({
        width: 320,
        height: 120,
        frequencyData: loudFreq,
        timeDomainData: wave,
        isPlaying: true,
      }),
    );

    expect(hasNaNArg(canvas.calls)).toBe(false);
    expect(
      canvas.calls.some(
        (call) => call.op === 'fillRect' && call.fillStyle === '#040c1a',
      ),
    ).toBe(true);
    expect(
      canvas.calls.some(
        (call) => call.op === 'fillRect' && call.fillStyle === '#3aa8ff',
      ),
    ).toBe(true);
    expect(
      canvas.calls.some(
        (call) => call.op === 'stroke' && call.strokeStyle === '#66d9ff',
      ),
    ).toBe(true);

    canvas.reset();
    renderTechnozenFallback2D(
      canvas.ctx,
      makeFrame({
        width: 320,
        height: 120,
        frequencyData: new Uint8Array(0),
        timeDomainData: new Uint8Array(0),
        isPlaying: false,
      }),
    );
    expect(hasNaNArg(canvas.calls)).toBe(false);
    expect(
      canvas.calls.filter(
        (call) =>
          (call.op === 'moveTo' || call.op === 'lineTo') &&
          call.strokeStyle === '#66d9ff',
      ),
    ).toHaveLength(2);
  });
});

describe('createAudioAnalyserBridge', () => {
  it('attaches once per HTMLMediaElement across bridges, keeps audio routed to destination, wakes suspended context, samples live vs silent buffers, and detaches non-destructively', () => {
    const audioCtrl = createFakeAudioContextCtor({ initialState: 'suspended' });
    audioCtrl.setFrequencyData([200, 140, 80]);
    audioCtrl.setTimeDomainData([20, 128, 240]);

    const audioEl = document.createElement('audio');
    const firstBridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtrl.AudioContextCtor,
    });
    const secondBridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtrl.AudioContextCtor,
    });

    expect(firstBridge.isSupported()).toBe(true);
    expect(firstBridge.isAttached()).toBe(false);

    expect(firstBridge.attach(audioEl)).toBe(true);
    expect(firstBridge.attach(audioEl)).toBe(true);
    expect(secondBridge.attach(audioEl)).toBe(true);

    expect(audioCtrl.instances).toBe(1);
    expect(audioCtrl.createMediaElementSourceCalls).toBe(1);
    expect(audioCtrl.connectedToDestination).toBe(true);
    expect(firstBridge.isAttached()).toBe(true);
    expect(secondBridge.isAttached()).toBe(true);

    // resume() wakes a suspended AudioContext and becomes a no-op once running.
    firstBridge.resume();
    expect(audioCtrl.resumeCalls).toBe(1);
    firstBridge.resume();
    expect(audioCtrl.resumeCalls).toBe(1);

    // sample(true) reads live data; sample(false) fills silent baseline buffers.
    const live = firstBridge.sample(true);
    expect(live.hasLiveSignal).toBe(true);
    expect(live.frequencyData.slice(0, 4)).toEqual(
      new Uint8Array([200, 140, 80, 0]),
    );
    expect(live.timeDomainData.slice(0, 4)).toEqual(
      new Uint8Array([20, 128, 240, 128]),
    );

    const paused = firstBridge.sample(false);
    expect(paused.hasLiveSignal).toBe(false);
    expect(paused.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(paused.timeDomainData.every((byte) => byte === 128)).toBe(true);

    // detach() clears only this bridge's local ref without muting destination routing.
    firstBridge.detach();
    expect(firstBridge.isAttached()).toBe(false);
    expect(audioCtrl.connectedToDestination).toBe(true);

    const detachedSample = firstBridge.sample(true);
    expect(detachedSample.hasLiveSignal).toBe(false);
    expect(detachedSample.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(detachedSample.timeDomainData.every((byte) => byte === 128)).toBe(
      true,
    );
  });

  it('degrades gracefully to silent baseline buffers when AudioContext is missing or throws on construction or source creation', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);

    const audioElMissing = document.createElement('audio');
    const missingBridge = createAudioAnalyserBridge();
    expect(missingBridge.isSupported()).toBe(false);
    expect(missingBridge.attach(audioElMissing)).toBe(false);
    expect(missingBridge.isAttached()).toBe(false);

    const missingSample = missingBridge.sample(true);
    expect(missingSample.hasLiveSignal).toBe(false);
    expect(missingSample.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(missingSample.timeDomainData.every((byte) => byte === 128)).toBe(
      true,
    );

    const constructThrowCtrl = createFakeAudioContextCtor({
      throwOnConstruct: true,
    });
    const audioElConstruct = document.createElement('audio');
    const constructThrowBridge = createAudioAnalyserBridge({
      audioContextCtor: constructThrowCtrl.AudioContextCtor,
    });
    expect(constructThrowBridge.attach(audioElConstruct)).toBe(false);
    expect(constructThrowBridge.isAttached()).toBe(false);

    const constructSample = constructThrowBridge.sample(true);
    expect(constructSample.hasLiveSignal).toBe(false);
    expect(constructSample.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(constructSample.timeDomainData.every((byte) => byte === 128)).toBe(
      true,
    );

    const sourceThrowCtrl = createFakeAudioContextCtor({
      throwOnCreateSource: true,
    });
    const audioElSource = document.createElement('audio');
    const sourceThrowBridge = createAudioAnalyserBridge({
      audioContextCtor: sourceThrowCtrl.AudioContextCtor,
    });
    expect(sourceThrowBridge.attach(audioElSource)).toBe(false);
    expect(sourceThrowBridge.isAttached()).toBe(false);
    expect(sourceThrowCtrl.closeCalls).toBe(1);

    const sourceSample = sourceThrowBridge.sample(true);
    expect(sourceSample.hasLiveSignal).toBe(false);
    expect(sourceSample.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(sourceSample.timeDomainData.every((byte) => byte === 128)).toBe(
      true,
    );
  });

  it('preserves direct passthrough to destination when createAnalyser throws after createMediaElementSource succeeds', () => {
    const analyserThrowCtrl = createFakeAudioContextCtor({
      throwOnCreateAnalyser: true,
    });
    const audioEl = document.createElement('audio');
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: analyserThrowCtrl.AudioContextCtor,
    });

    expect(bridge.attach(audioEl)).toBe(false);
    expect(bridge.isAttached()).toBe(false);
    expect(analyserThrowCtrl.createMediaElementSourceCalls).toBe(1);
    expect(analyserThrowCtrl.connectedToDestination).toBe(true);
    expect(analyserThrowCtrl.closeCalls).toBe(0);

    const sample = bridge.sample(true);
    expect(sample.hasLiveSignal).toBe(false);
    expect(sample.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(sample.timeDomainData.every((byte) => byte === 128)).toBe(true);
  });
});
