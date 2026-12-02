import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeAudioContextCtor,
  createFakeCanvasContext,
  createFakeVisualizerPlugin,
  type CanvasDrawCall,
} from '../../test/visualizerFixtures';
import { createAudioAnalyserBridge } from '../audioAnalyser';
import { createMirrorBarsVisualizer } from '../mirrorBars';
import { createOscilloscopeVisualizer } from '../oscilloscope';
import { BUILTIN_VISUALIZERS, createVisualizerRegistry } from '../registry';
import { createSpectrumBarsVisualizer } from '../spectrumBars';
import type { VisualizerFrame } from '../types';

function makeFrame(overrides?: Partial<VisualizerFrame>): VisualizerFrame {
  return {
    width: overrides?.width ?? 320,
    height: overrides?.height ?? 84,
    frequencyData: overrides?.frequencyData ?? new Uint8Array(128),
    timeDomainData: overrides?.timeDomainData ?? new Uint8Array(128).fill(128),
    isPlaying: overrides?.isPlaying ?? true,
    timestampMs: overrides?.timestampMs ?? 100,
  };
}

function hasNaNArg(calls: readonly CanvasDrawCall[]): boolean {
  return calls.some((call) => call.args.some((arg) => Number.isNaN(arg)));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createVisualizerRegistry', () => {
  it('lists the 3 built-in Winamp plugins in order and wraps getNextId from last to first', () => {
    const registry = createVisualizerRegistry();

    const plugins = registry.list();
    expect(plugins.map((plugin) => plugin.id)).toEqual([
      'spectrum-bars',
      'oscilloscope',
      'mirror-bars',
    ]);
    expect(BUILTIN_VISUALIZERS.map((plugin) => plugin.id)).toEqual([
      'spectrum-bars',
      'oscilloscope',
      'mirror-bars',
    ]);
    expect(registry.get('spectrum-bars')?.name).toBe('Spectrum Bars');
    expect(registry.get('oscilloscope')?.name).toBe('Oscilloscope');
    expect(registry.get('mirror-bars')?.name).toBe('Mirror VU Bars');
    expect(registry.get('unknown-id')).toBeUndefined();

    expect(registry.getNextId(null)).toBe('spectrum-bars');
    expect(registry.getNextId('unknown-id')).toBe('spectrum-bars');
    expect(registry.getNextId('spectrum-bars')).toBe('oscilloscope');
    expect(registry.getNextId('oscilloscope')).toBe('mirror-bars');
    expect(registry.getNextId('mirror-bars')).toBe('spectrum-bars');

    const emptyRegistry = createVisualizerRegistry([]);
    expect(emptyRegistry.list()).toEqual([]);
    expect(emptyRegistry.getNextId(null)).toBeNull();
    expect(emptyRegistry.getNextId('spectrum-bars')).toBeNull();
  });

  it('registers custom plugins, replaces existing IDs in place, unregisters, and notifies subscribers with exception isolation', () => {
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

    const custom = createFakeVisualizerPlugin({
      id: 'neon-wave',
      name: 'Neon Wave',
    });
    registry.register(custom.plugin);

    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'spectrum-bars',
      'oscilloscope',
      'mirror-bars',
      'neon-wave',
    ]);
    expect(registry.get('neon-wave')).toBe(custom.plugin);

    const replacement = createFakeVisualizerPlugin({
      id: 'oscilloscope',
      name: 'Oscilloscope Pro',
    });
    registry.register(replacement.plugin);

    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'spectrum-bars',
      'oscilloscope',
      'mirror-bars',
      'neon-wave',
    ]);
    expect(registry.get('oscilloscope')?.name).toBe('Oscilloscope Pro');

    expect(registry.unregister('missing-plugin')).toBe(false);
    expect(registry.unregister('neon-wave')).toBe(true);
    expect(registry.get('neon-wave')).toBeUndefined();
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'spectrum-bars',
      'oscilloscope',
      'mirror-bars',
    ]);

    expect(notifications).toHaveLength(3);
    expect(survivingListener).toHaveBeenCalledTimes(3);

    unsubscribe();
    registry.unregister('mirror-bars');
    expect(notifications).toHaveLength(3);
    expect(survivingListener).toHaveBeenCalledTimes(4);
  });

  it('rejects empty or whitespace-only plugin IDs without mutating the registry or notifying subscribers', () => {
    const registry = createVisualizerRegistry();
    const listener = vi.fn();
    registry.subscribe(listener);

    const emptyPlugin = createFakeVisualizerPlugin({ id: '' }).plugin;
    const whitespacePlugin = createFakeVisualizerPlugin({ id: '   \t  ' }).plugin;

    expect(() => registry.register(emptyPlugin)).toThrow();
    expect(() => registry.register(whitespacePlugin)).toThrow();
    expect(registry.list().map((plugin) => plugin.id)).toEqual([
      'spectrum-bars',
      'oscilloscope',
      'mirror-bars',
    ]);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('createSpectrumBarsVisualizer', () => {
  it('draws green, amber, and red segmented bars with falling peak-hold caps and clears peaks on reset', () => {
    const plugin = createSpectrumBarsVisualizer();
    const canvas = createFakeCanvasContext();

    const loudFreq = new Uint8Array(128).fill(255);
    plugin.render(canvas.ctx, makeFrame({ frequencyData: loudFreq, isPlaying: true }));

    const fillCalls = canvas.calls.filter((call) => call.op === 'fillRect');
    expect(fillCalls[0]?.fillStyle).toBe('#000000');

    const greenCalls = fillCalls.filter((call) => call.fillStyle === '#00ff00');
    const amberCalls = fillCalls.filter((call) => call.fillStyle === '#ffcc00');
    const redCalls = fillCalls.filter((call) => call.fillStyle === '#ff2222');
    expect(greenCalls.length).toBeGreaterThan(0);
    expect(amberCalls.length).toBeGreaterThan(0);
    expect(redCalls.length).toBeGreaterThan(0);

    // Silent frame immediately after loud frame should draw falling red peak caps without lit bar segments.
    canvas.reset();
    const silentFreq = new Uint8Array(128).fill(0);
    plugin.render(canvas.ctx, makeFrame({ frequencyData: silentFreq, isPlaying: true }));

    const silentFrame1RedCaps = canvas.calls.filter(
      (call) => call.op === 'fillRect' && call.fillStyle === '#ff2222',
    );
    expect(silentFrame1RedCaps).toHaveLength(16);
    expect(
      canvas.calls.filter(
        (call) =>
          call.op === 'fillRect' &&
          (call.fillStyle === '#00ff00' || call.fillStyle === '#ffcc00'),
      ),
    ).toHaveLength(0);

    const initialPeakY = silentFrame1RedCaps[0].args[1];

    // Decay across 4 more silent frames so the peak cap visibly drops (larger Y coordinate).
    const silentFrame = makeFrame({ frequencyData: silentFreq, isPlaying: true });
    plugin.render(canvas.ctx, silentFrame);
    plugin.render(canvas.ctx, silentFrame);
    plugin.render(canvas.ctx, silentFrame);
    canvas.reset();
    plugin.render(canvas.ctx, silentFrame);
    const decayedRedCaps = canvas.calls.filter(
      (call) => call.op === 'fillRect' && call.fillStyle === '#ff2222',
    );
    expect(decayedRedCaps).toHaveLength(16);
    expect(decayedRedCaps[0].args[1]).toBeGreaterThan(initialPeakY);

    // reset() clears held peaks immediately.
    plugin.reset?.();
    canvas.reset();
    plugin.render(canvas.ctx, makeFrame({ frequencyData: silentFreq, isPlaying: true }));

    const postResetRects = canvas.calls.filter((call) => call.op === 'fillRect');
    expect(postResetRects).toHaveLength(1);
    expect(postResetRects[0].fillStyle).toBe('#000000');
  });

  it('guards zero dimensions and empty frequency buffers without NaN draw arguments', () => {
    const plugin = createSpectrumBarsVisualizer();
    const canvas = createFakeCanvasContext();

    plugin.render(canvas.ctx, makeFrame({ width: 0, height: 84 }));
    plugin.render(canvas.ctx, makeFrame({ width: 320, height: 0 }));
    expect(canvas.calls).toHaveLength(0);

    plugin.render(
      canvas.ctx,
      makeFrame({ frequencyData: new Uint8Array(0), isPlaying: true }),
    );
    expect(hasNaNArg(canvas.calls)).toBe(false);
    expect(canvas.calls.some((call) => call.op === 'fillRect' && call.fillStyle === '#000000')).toBe(
      true,
    );
  });
});

describe('createOscilloscopeVisualizer', () => {
  it('draws recessed reticle gridlines and a phosphor-green waveform while playing vs a flat center trace when idle', () => {
    const plugin = createOscilloscopeVisualizer();
    const canvas = createFakeCanvasContext();

    const waveform = new Uint8Array([0, 64, 128, 192, 255]);
    plugin.render(
      canvas.ctx,
      makeFrame({ width: 320, height: 80, timeDomainData: waveform, isPlaying: true }),
    );

    const reticleStrokes = canvas.calls.filter(
      (call) =>
        call.op === 'stroke' &&
        call.strokeStyle === '#0e3315' &&
        call.lineWidth === 1,
    );
    expect(reticleStrokes).toHaveLength(10);

    const waveStrokes = canvas.calls.filter(
      (call) =>
        call.op === 'stroke' &&
        call.strokeStyle === '#00ff00' &&
        call.lineWidth === 2,
    );
    expect(waveStrokes).toHaveLength(1);

    const waveVertices = canvas.calls.filter(
      (call) =>
        (call.op === 'moveTo' || call.op === 'lineTo') &&
        call.strokeStyle === '#00ff00',
    );
    expect(waveVertices).toHaveLength(5);
    const yValues = waveVertices.map((call) => call.args[1]);
    expect(Math.max(...yValues)).toBeGreaterThan(40);
    expect(Math.min(...yValues)).toBeLessThan(40);

    // Idle frame ignores sample excursions and renders a flat center trace.
    canvas.reset();
    plugin.render(
      canvas.ctx,
      makeFrame({ width: 320, height: 80, timeDomainData: waveform, isPlaying: false }),
    );

    const idleVertices = canvas.calls.filter(
      (call) =>
        (call.op === 'moveTo' || call.op === 'lineTo') &&
        call.strokeStyle === '#00ff00',
    );
    expect(idleVertices.map((call) => call.args)).toEqual([
      [0, 40],
      [320, 40],
    ]);
  });

  it('guards zero dimensions and empty time-domain buffers without NaN draw arguments', () => {
    const plugin = createOscilloscopeVisualizer();
    const canvas = createFakeCanvasContext();

    plugin.render(canvas.ctx, makeFrame({ width: 0, height: 80 }));
    plugin.render(canvas.ctx, makeFrame({ width: 320, height: 0 }));
    expect(canvas.calls).toHaveLength(0);

    plugin.render(
      canvas.ctx,
      makeFrame({ width: 320, height: 80, timeDomainData: new Uint8Array(0), isPlaying: true }),
    );
    expect(hasNaNArg(canvas.calls)).toBe(false);

    const emptyVertices = canvas.calls.filter(
      (call) =>
        (call.op === 'moveTo' || call.op === 'lineTo') &&
        call.strokeStyle === '#00ff00',
    );
    expect(emptyVertices.map((call) => call.args)).toEqual([
      [0, 40],
      [320, 40],
    ]);
  });
});

describe('createMirrorBarsVisualizer', () => {
  it('draws symmetric mirrored bars above and below the center horizon, decays across silent frames, and clears smoothed levels on reset', () => {
    const plugin = createMirrorBarsVisualizer();
    const canvas = createFakeCanvasContext();

    const loudFreq = new Uint8Array(128).fill(255);
    plugin.render(
      canvas.ctx,
      makeFrame({ width: 320, height: 84, frequencyData: loudFreq, isPlaying: true }),
    );

    const fillCalls = canvas.calls.filter((call) => call.op === 'fillRect');
    expect(fillCalls[0]?.fillStyle).toBe('#000000');
    expect(fillCalls[1]).toMatchObject({
      fillStyle: '#0e3315',
      args: [0, 42, 320, 1],
    });

    const centerY = 42;
    const barRects = fillCalls.slice(2);
    const aboveRects = barRects.filter((call) => call.args[1] < centerY);
    const belowRects = barRects.filter((call) => call.args[1] >= centerY);
    expect(aboveRects.length).toBeGreaterThan(0);
    expect(aboveRects).toHaveLength(belowRects.length);
    expect(barRects.some((call) => call.fillStyle === '#00ff00')).toBe(true);
    expect(barRects.some((call) => call.fillStyle === '#ffcc00')).toBe(true);
    expect(barRects.some((call) => call.fillStyle === '#ff2222')).toBe(true);

    // Every upper segment matches its lower mirrored counterpart in X, width, height, and color.
    expect(
      aboveRects.map((call) => ({
        x: call.args[0],
        w: call.args[2],
        h: call.args[3],
        fillStyle: call.fillStyle,
      })),
    ).toEqual(
      belowRects.map((call) => ({
        x: call.args[0],
        w: call.args[2],
        h: call.args[3],
        fillStyle: call.fillStyle,
      })),
    );

    // Silent frame decays smoothed levels rather than snapping straight to zero.
    canvas.reset();
    const silentFreq = new Uint8Array(128).fill(0);
    plugin.render(
      canvas.ctx,
      makeFrame({ width: 320, height: 84, frequencyData: silentFreq, isPlaying: true }),
    );
    const decayedBars = canvas.calls
      .filter((call) => call.op === 'fillRect')
      .slice(2);
    expect(decayedBars.length).toBeGreaterThan(0);
    expect(decayedBars.some((call) => call.fillStyle === '#ff2222')).toBe(false);

    // reset() wipes smoothed levels immediately.
    plugin.reset?.();
    canvas.reset();
    plugin.render(
      canvas.ctx,
      makeFrame({ width: 320, height: 84, frequencyData: silentFreq, isPlaying: true }),
    );
    const postResetRects = canvas.calls.filter((call) => call.op === 'fillRect');
    expect(postResetRects).toHaveLength(2);
    expect(postResetRects.map((call) => call.fillStyle)).toEqual(['#000000', '#0e3315']);
  });

  it('guards zero dimensions and empty frequency buffers without NaN draw arguments', () => {
    const plugin = createMirrorBarsVisualizer();
    const canvas = createFakeCanvasContext();

    plugin.render(canvas.ctx, makeFrame({ width: 0, height: 84 }));
    plugin.render(canvas.ctx, makeFrame({ width: 320, height: 0 }));
    expect(canvas.calls).toHaveLength(0);

    plugin.render(
      canvas.ctx,
      makeFrame({ frequencyData: new Uint8Array(0), isPlaying: true }),
    );
    expect(hasNaNArg(canvas.calls)).toBe(false);
    expect(
      canvas.calls
        .filter((call) => call.op === 'fillRect')
        .map((call) => call.fillStyle),
    ).toEqual(['#000000', '#0e3315']);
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
    expect(live.frequencyData.slice(0, 4)).toEqual(new Uint8Array([200, 140, 80, 0]));
    expect(live.timeDomainData.slice(0, 4)).toEqual(new Uint8Array([20, 128, 240, 128]));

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
    expect(detachedSample.timeDomainData.every((byte) => byte === 128)).toBe(true);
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
    expect(missingSample.timeDomainData.every((byte) => byte === 128)).toBe(true);

    const constructThrowCtrl = createFakeAudioContextCtor({ throwOnConstruct: true });
    const audioElConstruct = document.createElement('audio');
    const constructThrowBridge = createAudioAnalyserBridge({
      audioContextCtor: constructThrowCtrl.AudioContextCtor,
    });
    expect(constructThrowBridge.attach(audioElConstruct)).toBe(false);
    expect(constructThrowBridge.isAttached()).toBe(false);

    const constructSample = constructThrowBridge.sample(true);
    expect(constructSample.hasLiveSignal).toBe(false);
    expect(constructSample.frequencyData.every((byte) => byte === 0)).toBe(true);
    expect(constructSample.timeDomainData.every((byte) => byte === 128)).toBe(true);

    const sourceThrowCtrl = createFakeAudioContextCtor({ throwOnCreateSource: true });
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
    expect(sourceSample.timeDomainData.every((byte) => byte === 128)).toBe(true);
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
