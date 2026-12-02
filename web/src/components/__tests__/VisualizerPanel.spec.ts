import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConnectionStore, type ConnectionStore } from '../../state/connection';
import { createPlayerStore, type PlayerStore } from '../../state/player';
import {
  createFakeFetch,
  createMemoryStorage,
  makeChild,
} from '../../test/fixtures';
import {
  createFakeAudioContextCtor,
  createFakeCanvasContext,
  createFakeVisualizerPlugin,
  createManualRafController,
  type FakeCanvasContextHandle,
  type ManualRafController,
} from '../../test/visualizerFixtures';
import { createAudioAnalyserBridge } from '../../visualizers/audioAnalyser';
import { createVisualizerRegistry } from '../../visualizers/registry';
import type { VisualizerPlugin } from '../../visualizers/types';
import VisualizerPanel from '../VisualizerPanel.vue';

interface MatchMediaStubController {
  setMatches(nextMatches: boolean): void;
  listenerCount(): number;
  restore(): void;
}

const mountedWrappers: Array<{ unmount(): void }> = [];
let activeRaf: ManualRafController | null = null;
let activeMatchMedia: MatchMediaStubController | null = null;

function trackWrapper<T extends { unmount(): void }>(wrapper: T): T {
  mountedWrappers.push(wrapper);
  return wrapper;
}

function useManualRaf(): ManualRafController {
  activeRaf = createManualRafController();
  return activeRaf;
}

function stubCanvas2dContext(): FakeCanvasContextHandle {
  const handle = createFakeCanvasContext();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
    contextId: string,
  ) =>
    contextId === '2d'
      ? handle.ctx
      : null) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  return handle;
}

function stubMatchMedia(initialMatches: boolean): MatchMediaStubController {
  const originalMatchMedia = window.matchMedia;
  let currentMatches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mediaQueryList = {
    get matches(): boolean {
      return currentMatches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject | null,
    ): void {
      if (type === 'change' && typeof listener === 'function') {
        listeners.add(listener as (event: MediaQueryListEvent) => void);
      }
    },
    removeEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject | null,
    ): void {
      if (type === 'change' && typeof listener === 'function') {
        listeners.delete(listener as (event: MediaQueryListEvent) => void);
      }
    },
    addListener(
      listener: ((this: MediaQueryList, ev: MediaQueryListEvent) => void) | null,
    ): void {
      if (listener) {
        listeners.add(listener as (event: MediaQueryListEvent) => void);
      }
    },
    removeListener(
      listener: ((this: MediaQueryList, ev: MediaQueryListEvent) => void) | null,
    ): void {
      if (listener) {
        listeners.delete(listener as (event: MediaQueryListEvent) => void);
      }
    },
    dispatchEvent(): boolean {
      return true;
    },
  } as unknown as MediaQueryList;

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (): MediaQueryList => mediaQueryList,
  });

  activeMatchMedia = {
    setMatches(nextMatches: boolean): void {
      currentMatches = nextMatches;
      const event = {
        matches: nextMatches,
        media: '(prefers-reduced-motion: reduce)',
      } as MediaQueryListEvent;
      for (const listener of Array.from(listeners)) {
        listener(event);
      }
    },
    listenerCount(): number {
      return listeners.size;
    },
    restore(): void {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    },
  };

  return activeMatchMedia;
}

function createTestStores(options?: { connected?: boolean }): {
  connection: ConnectionStore;
  player: PlayerStore;
} {
  const fake = createFakeFetch();
  const connection = createConnectionStore({
    storage: createMemoryStorage(),
    fetch: fake.fetch,
  });
  if (options?.connected !== false) {
    connection.connect({
      serverUrl: 'http://localhost:4533',
      auth: { mode: 'apiKey', apiKey: 'hu_test_key' },
    });
  }
  const player = createPlayerStore({ connection });
  return { connection, player };
}

afterEach(() => {
  while (mountedWrappers.length > 0) {
    mountedWrappers.pop()?.unmount();
  }
  activeRaf?.restore();
  activeRaf = null;
  activeMatchMedia?.restore();
  activeMatchMedia = null;
  vi.restoreAllMocks();
});

describe('VisualizerPanel', () => {
  it('switches active plugin via select, canvas click, Enter, and Space while resetting previous plugin and rendering new frames', async () => {
    const raf = useManualRaf();
    const canvasHandle = stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: true });

    const p1 = createFakeVisualizerPlugin({
      id: 'p1',
      name: 'Plugin One',
      onRender(ctx) {
        ctx.fillRect(0, 0, 10, 10);
      },
    });
    const p2 = createFakeVisualizerPlugin({
      id: 'p2',
      name: 'Plugin Two',
      onRender(ctx) {
        ctx.fillRect(10, 0, 10, 10);
      },
    });
    const p3 = createFakeVisualizerPlugin({
      id: 'p3',
      name: 'Plugin Three',
      onRender(ctx) {
        ctx.fillRect(20, 0, 10, 10);
      },
    });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin, p3.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    const select = wrapper.get('select[aria-label="Visualizer mode"]');
    const canvas = wrapper.get('canvas.vis-canvas');

    expect((select.element as HTMLSelectElement).value).toBe('p1');
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].timestampMs).toBe(16);
    expect(canvasHandle.calls.length).toBeGreaterThan(0);

    await select.setValue('p2');
    expect(p1.resetCount).toBe(1);
    expect((select.element as HTMLSelectElement).value).toBe('p2');
    expect(canvas.attributes('aria-label')).toContain('Plugin Two');
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(p2.renderedFrames).toHaveLength(1);
    expect(p2.renderedFrames[0].timestampMs).toBe(32);
    expect(p1.renderedFrames).toHaveLength(1);

    await canvas.trigger('click');
    expect(p2.resetCount).toBe(1);
    expect((select.element as HTMLSelectElement).value).toBe('p3');
    expect(raf.flushNextFrame(48)).toBe(true);
    expect(p3.renderedFrames).toHaveLength(1);
    expect(p3.renderedFrames[0].timestampMs).toBe(48);

    await canvas.trigger('keydown', { key: 'Enter' });
    expect(p3.resetCount).toBe(1);
    expect((select.element as HTMLSelectElement).value).toBe('p1');
    expect(raf.flushNextFrame(64)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].timestampMs).toBe(64);

    await canvas.trigger('keydown', { key: ' ' });
    expect(p1.resetCount).toBe(2);
    expect((select.element as HTMLSelectElement).value).toBe('p2');
    expect(raf.flushNextFrame(80)).toBe(true);
    expect(p2.renderedFrames).toHaveLength(2);
    expect(p2.renderedFrames[1].timestampMs).toBe(80);
  });

  it('updates select options on live register/unregister, falls back to first remaining plugin, and renders empty state with stopped rAF when empty', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: true });

    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const p2 = createFakeVisualizerPlugin({ id: 'p2', name: 'Beta' });
    const p3 = createFakeVisualizerPlugin({ id: 'p3', name: 'Gamma' });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    const select = wrapper.get('select[aria-label="Visualizer mode"]');
    expect(wrapper.findAll('option').map((opt) => opt.attributes('value'))).toEqual([
      'p1',
      'p2',
    ]);
    expect(raf.pendingCount()).toBe(1);

    registry.register(p3.plugin);
    await nextTick();
    expect(wrapper.findAll('option').map((opt) => opt.attributes('value'))).toEqual([
      'p1',
      'p2',
      'p3',
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('p1');
    expect(p1.resetCount).toBe(0);

    await select.setValue('p2');
    expect(p1.resetCount).toBe(1);
    expect((select.element as HTMLSelectElement).value).toBe('p2');

    expect(registry.unregister('p2')).toBe(true);
    await nextTick();
    expect(p2.resetCount).toBe(1);
    expect(wrapper.findAll('option').map((opt) => opt.attributes('value'))).toEqual([
      'p1',
      'p3',
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('p1');
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);

    registry.unregister('p1');
    registry.unregister('p3');
    await nextTick();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds.length).toBeGreaterThanOrEqual(1);
    expect((select.element as HTMLSelectElement).disabled).toBe(true);
    expect(wrapper.find('canvas.vis-canvas').exists()).toBe(false);
    expect(wrapper.get('.vis-empty').text()).toBe(
      'NO VISUALIZER PLUGINS REGISTERED',
    );
  });

  it('cancels rAF synchronously and removes stage on Hide, and restores stage and resumes rAF on Show', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: true });
    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    const toggleButton = wrapper.get(
      'button[aria-controls="headunit-visualizer-stage"]',
    );
    expect(wrapper.find('.vis-stage').exists()).toBe(true);
    expect(toggleButton.text()).toBe('Hide');
    expect(toggleButton.attributes('aria-expanded')).toBe('true');
    expect(raf.pendingCount()).toBe(1);

    const hidePromise = toggleButton.trigger('click');
    expect(raf.cancelledIds).toEqual([1]);
    expect(raf.pendingCount()).toBe(0);
    await hidePromise;

    expect(wrapper.find('.vis-stage').exists()).toBe(false);
    expect(toggleButton.text()).toBe('Show');
    expect(toggleButton.attributes('aria-expanded')).toBe('false');

    await toggleButton.trigger('click');
    await flushPromises();

    expect(wrapper.find('.vis-stage').exists()).toBe(true);
    expect(wrapper.find('canvas.vis-canvas').exists()).toBe(true);
    expect(toggleButton.text()).toBe('Hide');
    expect(toggleButton.attributes('aria-expanded')).toBe('true');
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(48)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].timestampMs).toBe(48);
  });

  it('shows REDUCED MOTION badge, schedules zero rAF callbacks, and renders one static frame on mount, expand, and plugin switch', async () => {
    stubMatchMedia(true);
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: true });

    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const p2 = createFakeVisualizerPlugin({ id: 'p2', name: 'Beta' });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    const badge = wrapper.get('.din-badge');
    expect(badge.text()).toBe('REDUCED MOTION');
    expect(badge.classes()).toContain('din-badge--amber');
    expect(raf.requestedCount()).toBe(0);
    expect(raf.pendingCount()).toBe(0);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].timestampMs).toBe(0);

    const toggleButton = wrapper.get(
      'button[aria-controls="headunit-visualizer-stage"]',
    );
    await toggleButton.trigger('click');
    expect(wrapper.find('.vis-stage').exists()).toBe(false);

    await toggleButton.trigger('click');
    await flushPromises();
    expect(raf.requestedCount()).toBe(0);
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].timestampMs).toBe(0);

    await wrapper.get('select[aria-label="Visualizer mode"]').setValue('p2');
    expect(p1.resetCount).toBe(1);
    expect(raf.requestedCount()).toBe(0);
    expect(p2.renderedFrames).toHaveLength(1);
    expect(p2.renderedFrames[0].timestampMs).toBe(0);
  });

  it('stops active rAF and paints one static frame when prefers-reduced-motion dynamically changes to true', async () => {
    const media = stubMatchMedia(false);
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: true });
    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    expect(wrapper.get('.din-badge').text()).toBe('IDLE');
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(raf.pendingCount()).toBe(1);
    expect(media.listenerCount()).toBe(1);

    media.setMatches(true);
    await nextTick();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds).toEqual([2]);
    expect(p1.resetCount).toBe(1);
    expect(wrapper.get('.din-badge').text()).toBe('REDUCED MOTION');
    expect(wrapper.get('.din-badge').classes()).toContain('din-badge--amber');
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].isPlaying).toBe(false);
    expect(p1.renderedFrames[1].timestampMs).toBe(0);

    wrapper.unmount();
    expect(media.listenerCount()).toBe(0);
  });

  it('defers Web Audio attach during reduced-motion playback, attaches and streams LIVE when toggled off, and resets back to static baseline when toggled on', async () => {
    const media = stubMatchMedia(true);
    const raf = useManualRaf();
    stubCanvas2dContext();
    const audioCtrl = createFakeAudioContextCtor({ initialState: 'suspended' });
    audioCtrl.setFrequencyData([220, 160, 80]);
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtrl.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ connected: true });
    player.playTrack(makeChild());

    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          audioElement,
          registry,
          analyserBridge: bridge,
        },
      }),
    );

    const badge = wrapper.get('.din-badge');

    // 1. Reduced motion active during playback: bridge stays unattached, zero rAF, static idle frame.
    expect(bridge.isAttached()).toBe(false);
    expect(audioCtrl.createMediaElementSourceCalls).toBe(0);
    expect(badge.text()).toBe('REDUCED MOTION');
    expect(badge.classes()).toContain('din-badge--amber');
    expect(raf.requestedCount()).toBe(0);
    expect(raf.pendingCount()).toBe(0);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].isPlaying).toBe(false);
    expect(p1.renderedFrames[0].timestampMs).toBe(0);

    // 2. Reduced motion toggles true -> false during playback: attaches, resumes, and renders LIVE frames.
    media.setMatches(false);
    await nextTick();

    expect(bridge.isAttached()).toBe(true);
    expect(audioCtrl.createMediaElementSourceCalls).toBe(1);
    expect(audioCtrl.resumeCalls).toBeGreaterThanOrEqual(1);
    expect(badge.text()).toBe('LIVE');
    expect(badge.classes()).toContain('din-badge--green');
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].isPlaying).toBe(true);
    expect(p1.renderedFrames[1].frequencyData.slice(0, 4)).toEqual(
      new Uint8Array([220, 160, 80, 0]),
    );
    expect(raf.pendingCount()).toBe(1);

    // 3. Reduced motion toggles false -> true during playback: cancels rAF, resets plugin, paints static baseline.
    media.setMatches(true);
    await nextTick();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds).toEqual([2]);
    expect(p1.resetCount).toBe(1);
    expect(badge.text()).toBe('REDUCED MOTION');
    expect(badge.classes()).toContain('din-badge--amber');
    expect(p1.renderedFrames).toHaveLength(3);
    expect(p1.renderedFrames[2].isPlaying).toBe(false);
    expect(p1.renderedFrames[2].timestampMs).toBe(0);
    expect(
      p1.renderedFrames[2].frequencyData.every((byte) => byte === 0),
    ).toBe(true);
  });

  it('renders IDLE badge, schedules zero rAF callbacks, and paints one static idle frame when disconnected', () => {
    const raf = useManualRaf();
    const canvasHandle = stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: false });
    const p1 = createFakeVisualizerPlugin({
      id: 'p1',
      name: 'Alpha',
      onRender(ctx) {
        ctx.clearRect(0, 0, 640, 84);
      },
    });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    const badge = wrapper.get('.din-badge');
    expect(badge.text()).toBe('IDLE');
    expect(badge.classes()).toContain('din-badge--muted');
    expect(raf.requestedCount()).toBe(0);
    expect(raf.pendingCount()).toBe(0);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].isPlaying).toBe(false);
    expect(p1.renderedFrames[0].timestampMs).toBe(0);
    expect(canvasHandle.calls.length).toBeGreaterThan(0);
  });

  it('cancels rAF synchronously, returns to IDLE, and detaches bridge non-destructively when disconnecting during LIVE playback', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const audioCtx = createFakeAudioContextCtor();
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtx.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ connected: true });
    player.playTrack(makeChild());

    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          audioElement,
          registry,
          analyserBridge: bridge,
        },
      }),
    );

    const badge = wrapper.get('.din-badge');
    expect(badge.text()).toBe('LIVE');
    expect(badge.classes()).toContain('din-badge--green');
    expect(bridge.isAttached()).toBe(true);
    expect(audioCtx.createMediaElementSourceCalls).toBe(1);
    expect(audioCtx.connectedToDestination).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].isPlaying).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    connection.disconnect();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds).toEqual([2]);
    expect(p1.resetCount).toBe(1);
    expect(bridge.isAttached()).toBe(false);
    expect(audioCtx.connectedToDestination).toBe(true);

    await nextTick();
    expect(badge.text()).toBe('IDLE');
    expect(badge.classes()).toContain('din-badge--muted');
    expect(raf.flushNextFrame(32)).toBe(false);
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].isPlaying).toBe(false);
    expect(p1.renderedFrames[1].timestampMs).toBe(0);
  });

  it('cancels rAF synchronously, detaches bridge non-destructively, and stops further frames on unmount during LIVE playback', () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const audioCtx = createFakeAudioContextCtor();
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtx.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ connected: true });
    player.playTrack(makeChild());

    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          audioElement,
          registry,
          analyserBridge: bridge,
        },
      }),
    );

    expect(wrapper.get('.din-badge').text()).toBe('LIVE');
    expect(bridge.isAttached()).toBe(true);
    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(raf.pendingCount()).toBe(1);

    wrapper.unmount();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds).toEqual([2]);
    expect(bridge.isAttached()).toBe(false);
    expect(audioCtx.connectedToDestination).toBe(true);
    expect(raf.flushNextFrame(32)).toBe(false);
    expect(p1.renderedFrames).toHaveLength(1);
  });

  it('catches errors thrown by faulty custom plugins in render() and reset() without crashing', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ connected: true });

    const faultyPlugin: VisualizerPlugin = {
      id: 'faulty',
      name: 'Faulty Plugin',
      description: 'Throws in render and reset',
      render(): void {
        throw new Error('render boom');
      },
      reset(): void {
        throw new Error('reset boom');
      },
    };
    const healthy = createFakeVisualizerPlugin({ id: 'healthy', name: 'Healthy' });
    const registry = createVisualizerRegistry([faultyPlugin, healthy.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    expect(() => raf.flushNextFrame(16)).not.toThrow();
    expect(raf.pendingCount()).toBe(1);

    await wrapper.get('select[aria-label="Visualizer mode"]').setValue('healthy');
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(healthy.renderedFrames).toHaveLength(1);
  });
});
