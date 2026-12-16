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
import { createChromeGridVisualizer } from '../chromeGrid';
import { createCyberOrbVisualizer } from '../cyberOrb';
import { createHoloTunnelVisualizer } from '../holoTunnel';
import { BUILTIN_VISUALIZERS, createVisualizerRegistry } from '../registry';
import {
  createDefaultThreeRenderer,
  createThreeVisualizerHost,
  renderTechnozenFallback2D,
} from '../threeHost';
import {
  isThreeVisualizerPlugin,
  type ThreeVisualizerPlugin,
  type VisualizerFrame,
} from '../types';

function makeFrame(overrides?: Partial<VisualizerFrame>): VisualizerFrame {
  return {
    width: overrides?.width ?? 960,
    height: overrides?.height ?? 360,
    frequencyData: overrides?.frequencyData ?? new Uint8Array(128),
    timeDomainData: overrides?.timeDomainData ?? new Uint8Array(128).fill(128),
    isPlaying: overrides?.isPlaying ?? true,
    timestampMs: overrides?.timestampMs ?? 100,
  };
}

function hasNaNArg(calls: readonly CanvasDrawCall[]): boolean {
  return calls.some((call) => call.args.some((arg) => Number.isNaN(arg)));
}

function assertAllSceneTransformsFinite(scene: THREE.Scene): void {
  scene.traverse((obj) => {
    expect(Number.isFinite(obj.position.x)).toBe(true);
    expect(Number.isFinite(obj.position.y)).toBe(true);
    expect(Number.isFinite(obj.position.z)).toBe(true);
    expect(Number.isFinite(obj.rotation.x)).toBe(true);
    expect(Number.isFinite(obj.rotation.y)).toBe(true);
    expect(Number.isFinite(obj.rotation.z)).toBe(true);
    expect(Number.isFinite(obj.scale.x)).toBe(true);
    expect(Number.isFinite(obj.scale.y)).toBe(true);
    expect(Number.isFinite(obj.scale.z)).toBe(true);

    const meshOrLine = obj as THREE.Mesh | THREE.Line;
    if (meshOrLine.geometry) {
      const pos = meshOrLine.geometry.getAttribute('position');
      if (pos) {
        const arr = pos.array;
        for (let i = 0; i < arr.length; i++) {
          expect(Number.isFinite(arr[i])).toBe(true);
        }
      }
    }
  });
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
  it('lists the 3 built-in Technozen 3D plugins in order and wraps getNextId from last to first', () => {
    const registry = createVisualizerRegistry();
    const secondRegistry = createVisualizerRegistry();

    const plugins = registry.list();
    expect(plugins.map((plugin) => plugin.id)).toEqual([
      'chrome-grid',
      'cyber-orb',
      'holo-tunnel',
    ]);
    expect(BUILTIN_VISUALIZERS.map((plugin) => plugin.id)).toEqual([
      'chrome-grid',
      'cyber-orb',
      'holo-tunnel',
    ]);
    expect(plugins.every((plugin) => isThreeVisualizerPlugin(plugin))).toBe(true);
    expect(registry.get('chrome-grid')?.name).toBe('Chrome Horizon');
    expect(registry.get('cyber-orb')?.name).toBe('Cyber Core');
    expect(registry.get('holo-tunnel')?.name).toBe('Holo Tunnel');
    expect(registry.get('unknown-id')).toBeUndefined();

    // Each default registry creates fresh built-in plugin objects.
    expect(registry.get('chrome-grid')).not.toBe(
      secondRegistry.get('chrome-grid'),
    );

    expect(registry.getNextId(null)).toBe('chrome-grid');
    expect(registry.getNextId('unknown-id')).toBe('chrome-grid');
    expect(registry.getNextId('chrome-grid')).toBe('cyber-orb');
    expect(registry.getNextId('cyber-orb')).toBe('holo-tunnel');
    expect(registry.getNextId('holo-tunnel')).toBe('chrome-grid');

    const emptyRegistry = createVisualizerRegistry([]);
    expect(emptyRegistry.list()).toEqual([]);
    expect(emptyRegistry.getNextId(null)).toBeNull();
    expect(emptyRegistry.getNextId('chrome-grid')).toBeNull();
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
      id: 'cyber-orb',
      name: 'Cyber Core Custom',
    });
    registry.register(custom2D.plugin);

    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'chrome-grid',
      'cyber-orb',
      'holo-tunnel',
      'neon-wave',
    ]);
    expect(registry.get('neon-wave')).toBe(custom2D.plugin);
    expect(isThreeVisualizerPlugin(custom2D.plugin)).toBe(false);

    registry.register(custom3D.plugin);
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'chrome-grid',
      'cyber-orb',
      'holo-tunnel',
      'neon-wave',
    ]);
    expect(registry.get('cyber-orb')?.name).toBe('Cyber Core Custom');
    expect(isThreeVisualizerPlugin(custom3D.plugin)).toBe(true);

    expect(registry.unregister('missing-plugin')).toBe(false);
    expect(registry.unregister('neon-wave')).toBe(true);
    expect(registry.get('neon-wave')).toBeUndefined();
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'chrome-grid',
      'cyber-orb',
      'holo-tunnel',
    ]);

    expect(notifications).toHaveLength(3);
    expect(survivingListener).toHaveBeenCalledTimes(3);

    unsubscribe();
    registry.unregister('holo-tunnel');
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
      'chrome-grid',
      'cyber-orb',
      'holo-tunnel',
    ]);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('built-in 3D visualizers', () => {
  function snapshotSceneSignatures(scene: THREE.Scene): number[] {
    const values: number[] = [];
    scene.traverse((obj) => {
      values.push(
        obj.position.x,
        obj.position.y,
        obj.position.z,
        obj.rotation.x,
        obj.rotation.y,
        obj.rotation.z,
        obj.scale.x,
        obj.scale.y,
        obj.scale.z,
      );
      const meshOrLine = obj as THREE.Mesh | THREE.Line;
      if (meshOrLine.geometry) {
        const pos = meshOrLine.geometry.getAttribute('position');
        if (pos) {
          const arr = pos.array;
          for (let i = 0; i < Math.min(24, arr.length); i++) {
            values.push(arr[i]);
          }
        }
      }
    });
    return values;
  }

  it.each<{
    label: string;
    create: () => ThreeVisualizerPlugin;
  }>([
    { label: 'chrome-grid', create: createChromeGridVisualizer },
    { label: 'cyber-orb', create: createCyberOrbVisualizer },
    { label: 'holo-tunnel', create: createHoloTunnelVisualizer },
  ])(
    '$label updates finite transforms on loud/silent/idle/empty/zero-dim frames, resets, and disposes idempotently',
    ({ create }) => {
      const plugin = create();
      expect(plugin.kind).toBe('3d');

      const instance = plugin.createScene();
      expect(instance.scene).toBeInstanceOf(THREE.Scene);
      expect(instance.camera).toBeInstanceOf(THREE.PerspectiveCamera);

      const disposables = collectSceneDisposables(instance.scene);
      expect(disposables.length).toBeGreaterThan(0);
      const disposeSpies = disposables.map((item) => vi.spyOn(item, 'dispose'));

      instance.resize(800, 200);
      expect((instance.camera as THREE.PerspectiveCamera).aspect).toBeCloseTo(
        4,
        4,
      );
      instance.resize(0, 0);
      instance.resize(Number.NaN, 120);
      expect((instance.camera as THREE.PerspectiveCamera).aspect).toBeCloseTo(
        4,
        4,
      );

      const baseline = snapshotSceneSignatures(instance.scene);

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
      assertAllSceneTransformsFinite(instance.scene);

      const afterLoud = snapshotSceneSignatures(instance.scene);
      expect(afterLoud).not.toEqual(baseline);

      instance.update(
        makeFrame({
          frequencyData: new Uint8Array(128).fill(0),
          timeDomainData: new Uint8Array(128).fill(128),
          isPlaying: true,
          timestampMs: 120,
        }),
        0.02,
      );
      instance.update(
        makeFrame({
          frequencyData: new Uint8Array(0),
          timeDomainData: new Uint8Array(0),
          isPlaying: false,
          width: 0,
          height: 0,
          timestampMs: 0,
        }),
        0,
      );
      assertAllSceneTransformsFinite(instance.scene);

      instance.reset?.();
      assertAllSceneTransformsFinite(instance.scene);
      const afterReset = snapshotSceneSignatures(instance.scene);
      expect(afterReset).toEqual(baseline);

      instance.dispose();
      for (const spy of disposeSpies) {
        expect(spy).toHaveBeenCalledTimes(1);
      }

      // Second dispose() and post-dispose calls are idempotent and safe.
      expect(() => {
        instance.dispose();
        instance.update(makeFrame({ frequencyData: loudFreq }), 0.016);
        instance.resize(960, 360);
        instance.reset?.();
      }).not.toThrow();
      for (const spy of disposeSpies) {
        expect(spy).toHaveBeenCalledTimes(1);
      }
    },
  );

  it('configures hero 960/360 aspect ratio and tuned camera framing on built-in 3D scenes', () => {
    const chromeScene = createChromeGridVisualizer().createScene();
    const chromeCam = chromeScene.camera as THREE.PerspectiveCamera;
    expect(chromeCam.aspect).toBeCloseTo(960 / 360, 5);
    expect(chromeCam.fov).toBe(50);
    expect(chromeCam.position.x).toBe(0);
    expect(chromeCam.position.y).toBeCloseTo(2.8, 5);
    expect(chromeCam.position.z).toBeCloseTo(9.2, 5);
    chromeScene.dispose();

    const orbScene = createCyberOrbVisualizer().createScene();
    const orbCam = orbScene.camera as THREE.PerspectiveCamera;
    expect(orbCam.aspect).toBeCloseTo(960 / 360, 5);
    expect(orbCam.fov).toBe(46);
    expect(orbCam.position.x).toBe(0);
    expect(orbCam.position.y).toBeCloseTo(1.55, 5);
    expect(orbCam.position.z).toBeCloseTo(8.2, 5);
    orbScene.dispose();

    const tunnelScene = createHoloTunnelVisualizer().createScene();
    const tunnelCam = tunnelScene.camera as THREE.PerspectiveCamera;
    expect(tunnelCam.aspect).toBeCloseTo(960 / 360, 5);
    tunnelScene.dispose();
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
