import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ConnectionStore } from '../../state/connection';
import { createPlayerStore, type PlayerStore } from '../../state/player';
import {
  createTestConnectionStore,
  makeChild,
  stubResizeObserver,
  type FakeResizeObserverController,
} from '../../test/fixtures';
import {
  createFakeAudioContextCtor,
  createFakeCanvasContext,
  createFakeThreeRendererFactory,
  createFakeThreeVisualizerPlugin,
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
let activeResizeCtrl: FakeResizeObserverController | null = null;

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

function createTestStores(options?: { authenticated?: boolean }): {
  connection: ConnectionStore;
  player: PlayerStore;
} {
  const connection = createTestConnectionStore({
    credentials: options?.authenticated === false ? null : undefined,
  });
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
  activeResizeCtrl?.restore();
  activeResizeCtrl = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('VisualizerPanel', () => {
  it('switches active plugin via select, canvas click, Enter, and Space while keeping toolbar decluttered and rendering 960x360 defaults', async () => {
    const raf = useManualRaf();
    const canvasHandle = stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: true });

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

    const panel = wrapper.get('section.vis-panel');
    expect(panel.attributes('aria-label')).toBe('Audio visualizer');
    expect(wrapper.find('.din-badge').exists()).toBe(false);

    const select = wrapper.get('select[aria-label="Visualizer mode"]');
    const canvas = wrapper.get('canvas.vis-canvas');

    expect(canvas.attributes('width')).toBe('960');
    expect(canvas.attributes('height')).toBe('360');
    expect(canvas.attributes('style')).toBeUndefined();
    expect((select.element as HTMLSelectElement).value).toBe('p1');
    expect(canvas.attributes('aria-label')).toBe('Audio visualizer: Plugin One (Idle)');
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
    const { connection, player } = createTestStores({ authenticated: true });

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
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].timestampMs).toBe(16);

    // Unregistering an inactive plugin keeps the active plugin animating uninterrupted.
    expect(registry.unregister('p3')).toBe(true);
    await nextTick();
    expect(wrapper.findAll('option').map((opt) => opt.attributes('value'))).toEqual([
      'p1',
      'p2',
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('p1');
    expect(p1.resetCount).toBe(0);
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(24)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].timestampMs).toBe(24);

    registry.register(p3.plugin);
    await nextTick();
    expect(raf.pendingCount()).toBe(1);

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
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(3);
    expect(p1.renderedFrames[2].timestampMs).toBe(32);

    registry.unregister('p1');
    registry.unregister('p3');
    await nextTick();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds.length).toBeGreaterThanOrEqual(1);
    expect(wrapper.find('select[aria-label="Visualizer mode"]').exists()).toBe(
      false,
    );
    expect(wrapper.find('canvas.vis-canvas').exists()).toBe(false);
    expect(wrapper.get('.vis-empty').text()).toBe('No visualizers available.');
  });

  it('hides selector and interaction affordances when <= 1 plugin is registered and activates them dynamically when a 2nd plugin joins', async () => {
    const raf = useManualRaf();
    const rendererFactory = createFakeThreeRendererFactory();
    const { connection, player } = createTestStores({ authenticated: true });

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          threeRendererFactory: rendererFactory.factory,
        },
      }),
    );

    // Default single built-in registry (Liquid Chrome) renders without mode picker or interactive cursor/tooltip.
    expect(wrapper.find('select[aria-label="Visualizer mode"]').exists()).toBe(
      false,
    );
    const defaultCanvas = wrapper.get('canvas.vis-canvas');
    expect(defaultCanvas.attributes('aria-label')).toBe(
      'Audio visualizer: Liquid Chrome (Idle)',
    );
    expect(defaultCanvas.attributes('title')).toBeUndefined();
    expect(defaultCanvas.attributes('tabindex')).toBeUndefined();
    expect(defaultCanvas.classes()).not.toContain('vis-canvas--interactive');
    expect(raf.flushNextFrame(16)).toBe(true);
    expect(rendererFactory.createdRenderers[0].renderCalls).toHaveLength(1);

    wrapper.unmount();

    // Explicit 1-plugin registry transitioning dynamically 1 -> 2 -> 1 -> 0.
    const p1 = createFakeThreeVisualizerPlugin({
      id: 'liquid-chrome',
      name: 'Liquid Chrome',
    });
    const p2 = createFakeThreeVisualizerPlugin({
      id: 'second-3d',
      name: 'Second Three',
    });
    const registry = createVisualizerRegistry([p1.plugin]);

    const dynamicWrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry,
          threeRendererFactory: rendererFactory.factory,
        },
      }),
    );

    expect(
      dynamicWrapper.find('select[aria-label="Visualizer mode"]').exists(),
    ).toBe(false);
    const singleCanvas = dynamicWrapper.get('canvas.vis-canvas');
    expect(singleCanvas.attributes('title')).toBeUndefined();
    expect(singleCanvas.attributes('tabindex')).toBeUndefined();
    expect(singleCanvas.classes()).not.toContain('vis-canvas--interactive');

    await singleCanvas.trigger('click');
    await singleCanvas.trigger('keydown', { key: 'Enter' });
    await singleCanvas.trigger('keydown', { key: ' ' });
    expect(p1.createSceneCalls).toBe(1);
    expect(p1.disposeCount).toBe(0);
    expect(p1.resetCount).toBe(0);

    // Registering a 2nd plugin reveals the selector, tooltip, tabindex, interactive class, and cycling.
    registry.register(p2.plugin);
    await nextTick();

    const select = dynamicWrapper.get('select[aria-label="Visualizer mode"]');
    expect(select.findAll('option').map((opt) => opt.attributes('value'))).toEqual([
      'liquid-chrome',
      'second-3d',
    ]);
    expect(singleCanvas.attributes('title')).toBe('Click to switch visualizer');
    expect(singleCanvas.attributes('tabindex')).toBe('0');
    expect(singleCanvas.classes()).toContain('vis-canvas--interactive');

    await singleCanvas.trigger('click');
    expect((select.element as HTMLSelectElement).value).toBe('second-3d');
    expect(p2.createSceneCalls).toBe(1);

    await singleCanvas.trigger('keydown', { key: 'Enter' });
    expect((select.element as HTMLSelectElement).value).toBe('liquid-chrome');

    await singleCanvas.trigger('keydown', { key: ' ' });
    expect((select.element as HTMLSelectElement).value).toBe('second-3d');

    // Unregistering back down to 1 plugin hides selector and interactive affordances again.
    expect(registry.unregister('liquid-chrome')).toBe(true);
    await nextTick();

    expect(
      dynamicWrapper.find('select[aria-label="Visualizer mode"]').exists(),
    ).toBe(false);
    expect(singleCanvas.attributes('title')).toBeUndefined();
    expect(singleCanvas.attributes('tabindex')).toBeUndefined();
    expect(singleCanvas.classes()).not.toContain('vis-canvas--interactive');
    expect(raf.pendingCount()).toBe(1);

    // Unregistering the final plugin renders empty state cleanly with stopped rAF.
    expect(registry.unregister('second-3d')).toBe(true);
    await nextTick();
    expect(
      dynamicWrapper.find('select[aria-label="Visualizer mode"]').exists(),
    ).toBe(false);
    expect(dynamicWrapper.find('canvas.vis-canvas').exists()).toBe(false);
    expect(dynamicWrapper.get('.vis-empty').text()).toBe(
      'No visualizers available.',
    );
    expect(raf.pendingCount()).toBe(0);
  });

  it('cancels rAF synchronously, emits collapsed-change, and removes stage on Hide, then restores stage and resumes rAF on Show', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: true });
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

    expect(wrapper.emitted('collapsed-change')).toEqual([[true]]);
    expect(wrapper.find('.vis-stage').exists()).toBe(false);
    expect(toggleButton.text()).toBe('Show');
    expect(toggleButton.attributes('aria-expanded')).toBe('false');

    await toggleButton.trigger('click');
    await flushPromises();

    expect(wrapper.emitted('collapsed-change')).toEqual([[true], [false]]);
    expect(wrapper.find('.vis-stage').exists()).toBe(true);
    expect(wrapper.find('canvas.vis-canvas').exists()).toBe(true);
    expect(toggleButton.text()).toBe('Hide');
    expect(toggleButton.attributes('aria-expanded')).toBe('true');
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(48)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].timestampMs).toBe(48);
  });

  it('reflects reduced motion in aria-label without badge clutter, schedules zero rAF callbacks, and renders one static frame on mount, expand, and plugin switch', async () => {
    stubMatchMedia(true);
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: true });

    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const p2 = createFakeVisualizerPlugin({ id: 'p2', name: 'Beta' });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    expect(wrapper.find('.din-badge').exists()).toBe(false);
    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Reduced motion)',
    );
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
    const { connection, player } = createTestStores({ authenticated: true });
    const p1 = createFakeVisualizerPlugin({ id: 'p1', name: 'Alpha' });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    expect(wrapper.find('.din-badge').exists()).toBe(false);
    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Idle)',
    );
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
    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Reduced motion)',
    );
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].isPlaying).toBe(false);
    expect(p1.renderedFrames[1].timestampMs).toBe(0);

    wrapper.unmount();
    expect(media.listenerCount()).toBe(0);
  });

  it('defers Web Audio attach during reduced-motion playback, attaches and streams live when toggled off, and resets back to static baseline when toggled on', async () => {
    const media = stubMatchMedia(true);
    const raf = useManualRaf();
    stubCanvas2dContext();
    const audioCtrl = createFakeAudioContextCtor({ initialState: 'suspended' });
    audioCtrl.setFrequencyData([220, 160, 80]);
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtrl.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ authenticated: true });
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

    const canvas = wrapper.get('canvas.vis-canvas');

    // 1. Reduced motion active during playback: bridge stays unattached, zero rAF, static idle frame.
    expect(bridge.isAttached()).toBe(false);
    expect(audioCtrl.createMediaElementSourceCalls).toBe(0);
    expect(canvas.attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Reduced motion)',
    );
    expect(raf.requestedCount()).toBe(0);
    expect(raf.pendingCount()).toBe(0);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].isPlaying).toBe(false);
    expect(p1.renderedFrames[0].timestampMs).toBe(0);

    // 2. Reduced motion toggles true -> false during playback: attaches, resumes, and renders live frames.
    media.setMatches(false);
    await nextTick();

    expect(bridge.isAttached()).toBe(true);
    expect(audioCtrl.createMediaElementSourceCalls).toBe(1);
    expect(audioCtrl.resumeCalls).toBeGreaterThanOrEqual(1);
    expect(canvas.attributes('aria-label')).toBe('Audio visualizer: Alpha (Live)');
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
    expect(canvas.attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Reduced motion)',
    );
    expect(p1.renderedFrames).toHaveLength(3);
    expect(p1.renderedFrames[2].isPlaying).toBe(false);
    expect(p1.renderedFrames[2].timestampMs).toBe(0);
    expect(
      p1.renderedFrames[2].frequencyData.every((byte) => byte === 0),
    ).toBe(true);
  });

  it('schedules zero rAF callbacks and paints one static idle frame when signed out', () => {
    const raf = useManualRaf();
    const canvasHandle = stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: false });
    const p1 = createFakeVisualizerPlugin({
      id: 'p1',
      name: 'Alpha',
      onRender(ctx) {
        ctx.clearRect(0, 0, 960, 360);
      },
    });
    const registry = createVisualizerRegistry([p1.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: { connection, player, registry },
      }),
    );

    expect(wrapper.find('.din-badge').exists()).toBe(false);
    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Idle)',
    );
    expect(raf.requestedCount()).toBe(0);
    expect(raf.pendingCount()).toBe(0);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].isPlaying).toBe(false);
    expect(p1.renderedFrames[0].timestampMs).toBe(0);
    expect(canvasHandle.calls.length).toBeGreaterThan(0);
  });

  it('cancels rAF synchronously, returns to idle, and detaches bridge non-destructively when signing out during live 2D playback', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const audioCtx = createFakeAudioContextCtor();
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtx.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ authenticated: true });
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

    const canvas = wrapper.get('canvas.vis-canvas');
    expect(canvas.attributes('aria-label')).toBe('Audio visualizer: Alpha (Live)');
    expect(bridge.isAttached()).toBe(true);
    expect(audioCtx.createMediaElementSourceCalls).toBe(1);
    expect(audioCtx.connectedToDestination).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.renderedFrames).toHaveLength(1);
    expect(p1.renderedFrames[0].isPlaying).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    connection.signOut();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledIds).toEqual([2]);
    expect(p1.resetCount).toBe(1);
    expect(bridge.isAttached()).toBe(false);
    expect(audioCtx.connectedToDestination).toBe(true);

    await nextTick();
    expect(canvas.attributes('aria-label')).toBe('Audio visualizer: Alpha (Idle)');
    expect(raf.flushNextFrame(32)).toBe(false);
    expect(p1.renderedFrames).toHaveLength(2);
    expect(p1.renderedFrames[1].isPlaying).toBe(false);
    expect(p1.renderedFrames[1].timestampMs).toBe(0);
  });

  it('cancels rAF synchronously, detaches bridge non-destructively, and stops further frames on unmount during live playback', () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const audioCtx = createFakeAudioContextCtor();
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtx.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ authenticated: true });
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

    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Alpha (Live)',
    );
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
    const { connection, player } = createTestStores({ authenticated: true });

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

  it('reuses one 3D renderer across select/click/Enter/Space switches, mounts at 960x360, disposes scenes on switch, and disposes renderer on Hide and unmount', async () => {
    const raf = useManualRaf();
    const rendererFactory = createFakeThreeRendererFactory();
    const { connection, player } = createTestStores({ authenticated: true });

    const p1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Scene One' });
    const p2 = createFakeThreeVisualizerPlugin({ id: 't2', name: 'Scene Two' });
    const p3 = createFakeThreeVisualizerPlugin({ id: 't3', name: 'Scene Three' });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin, p3.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry,
          threeRendererFactory: rendererFactory.factory,
        },
      }),
    );

    expect(rendererFactory.callCount).toBe(1);
    const firstRenderer = rendererFactory.createdRenderers[0];
    expect(p1.createSceneCalls).toBe(1);
    expect(p1.resizes).toEqual([{ width: 960, height: 360 }]);
    expect(raf.pendingCount()).toBe(1);

    expect(raf.flushNextFrame(16)).toBe(true);
    expect(p1.updatedFrames).toHaveLength(1);
    expect(firstRenderer.renderCalls).toHaveLength(1);

    const select = wrapper.get('select[aria-label="Visualizer mode"]');
    const canvas = wrapper.get('canvas.vis-canvas');

    await select.setValue('t2');
    expect(p1.disposeCount).toBe(1);
    expect(p2.createSceneCalls).toBe(1);
    expect(rendererFactory.callCount).toBe(1);
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(p2.updatedFrames).toHaveLength(1);

    await canvas.trigger('click');
    expect(p2.disposeCount).toBe(1);
    expect(p3.createSceneCalls).toBe(1);
    expect(rendererFactory.callCount).toBe(1);
    expect(raf.flushNextFrame(48)).toBe(true);
    expect(p3.updatedFrames).toHaveLength(1);

    await canvas.trigger('keydown', { key: 'Enter' });
    expect(p3.disposeCount).toBe(1);
    expect(p1.createSceneCalls).toBe(2);
    expect(rendererFactory.callCount).toBe(1);

    await canvas.trigger('keydown', { key: ' ' });
    expect(p1.disposeCount).toBe(2);
    expect(p2.createSceneCalls).toBe(2);
    expect(rendererFactory.callCount).toBe(1);

    // Hide cancels rAF and disposes both active scene and WebGLRenderer synchronously.
    const toggleBtn = wrapper.get(
      'button[aria-controls="headunit-visualizer-stage"]',
    );
    const hidePromise = toggleBtn.trigger('click');
    expect(raf.pendingCount()).toBe(0);
    expect(p2.disposeCount).toBe(2);
    expect(firstRenderer.disposeCalls).toBe(1);
    await hidePromise;

    // Show mounts a fresh renderer, creates scene cleanly, and resumes rAF.
    await toggleBtn.trigger('click');
    await flushPromises();

    expect(rendererFactory.callCount).toBe(2);
    const secondRenderer = rendererFactory.createdRenderers[1];
    expect(p2.createSceneCalls).toBe(3);
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(64)).toBe(true);
    expect(secondRenderer.renderCalls).toHaveLength(1);

    wrapper.unmount();
    expect(raf.pendingCount()).toBe(0);
    expect(p2.disposeCount).toBe(3);
    expect(secondRenderer.disposeCalls).toBe(1);
  });

  it('syncs clamped 4K-capable 3D and 2D viewport sizing via ResizeObserver without inline styles and disconnects/re-attaches across Hide/Show and unmount', async () => {
    activeResizeCtrl = stubResizeObserver();
    const raf = useManualRaf();
    const rendererFactory = createFakeThreeRendererFactory();
    const { connection, player } = createTestStores({ authenticated: true });

    const p1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Scene One' });
    const p2 = createFakeVisualizerPlugin({ id: 'd2', name: 'Two D' });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry,
          threeRendererFactory: rendererFactory.factory,
        },
      }),
    );

    const stageEl = wrapper.get('.vis-stage').element;
    const canvasEl = wrapper.get('canvas.vis-canvas');
    expect(activeResizeCtrl.observedElements).toContain(stageEl);

    const renderer = rendererFactory.createdRenderers[0];
    activeResizeCtrl.trigger(stageEl, { width: 3840, height: 1440 });
    expect(renderer.sizeCalls[renderer.sizeCalls.length - 1]).toEqual({
      width: 3840,
      height: 1440,
      updateStyle: false,
    });
    expect(p1.resizes[p1.resizes.length - 1]).toEqual({
      width: 3840,
      height: 1440,
    });
    expect(canvasEl.attributes('style')).toBeUndefined();

    // Dimensions clamp to [240..4096] x [120..2160].
    activeResizeCtrl.trigger(stageEl, { width: 100, height: 40 });
    expect(p1.resizes[p1.resizes.length - 1]).toEqual({
      width: 240,
      height: 120,
    });
    activeResizeCtrl.trigger(stageEl, { width: 5000, height: 3000 });
    expect(p1.resizes[p1.resizes.length - 1]).toEqual({
      width: 4096,
      height: 2160,
    });

    // Switching to 2D updates canvas pixel buffer on ResizeObserver without inline style.
    stubCanvas2dContext();
    await wrapper.get('select[aria-label="Visualizer mode"]').setValue('d2');
    const twoDCanvas = wrapper.get('canvas.vis-canvas');
    activeResizeCtrl.trigger(stageEl, { width: 1920, height: 720 });
    expect((twoDCanvas.element as HTMLCanvasElement).width).toBe(1920);
    expect((twoDCanvas.element as HTMLCanvasElement).height).toBe(720);
    expect(twoDCanvas.attributes('style')).toBeUndefined();

    const toggleBtn = wrapper.get(
      'button[aria-controls="headunit-visualizer-stage"]',
    );
    await toggleBtn.trigger('click');
    await nextTick();
    expect(activeResizeCtrl.disconnectCalls).toBe(1);

    await toggleBtn.trigger('click');
    await flushPromises();
    const newStageEl = wrapper.get('.vis-stage').element;
    expect(activeResizeCtrl.observedElements).toContain(newStageEl);
    expect(raf.pendingCount()).toBe(1);

    wrapper.unmount();
    expect(activeResizeCtrl.disconnectCalls).toBe(2);
  });

  it('handles webglcontextlost/restored, disposes 3D GPU state on signOut during live playback, remounts on signIn, and isolates faulty 3D plugins', async () => {
    const raf = useManualRaf();
    const rendererFactory = createFakeThreeRendererFactory();
    const audioCtrl = createFakeAudioContextCtor();
    const bridge = createAudioAnalyserBridge({
      audioContextCtor: audioCtrl.AudioContextCtor,
    });
    const audioElement = document.createElement('audio');

    const { connection, player } = createTestStores({ authenticated: true });
    player.playTrack(makeChild());

    const p1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Healthy One' });
    const faultyCreate = createFakeThreeVisualizerPlugin({
      id: 'bad-create',
      name: 'Bad Create',
      throwOnCreateScene: true,
    });
    const faultyUpdate = createFakeThreeVisualizerPlugin({
      id: 'bad-update',
      name: 'Bad Update',
      throwOnUpdate: true,
      throwOnDispose: true,
    });
    const registry = createVisualizerRegistry([
      p1.plugin,
      faultyCreate.plugin,
      faultyUpdate.plugin,
    ]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          audioElement,
          registry,
          analyserBridge: bridge,
          threeRendererFactory: rendererFactory.factory,
        },
      }),
    );

    const renderer = rendererFactory.createdRenderers[0];
    const canvasEl = wrapper.get('canvas.vis-canvas').element as HTMLCanvasElement;

    expect(raf.flushNextFrame(16)).toBe(true);
    expect(renderer.renderCalls).toHaveLength(1);
    expect(raf.pendingCount()).toBe(1);

    // WebGL context lost calls preventDefault() and pauses rendering until restored.
    const lostEvent = new Event('webglcontextlost', { cancelable: true });
    canvasEl.dispatchEvent(lostEvent);
    expect(lostEvent.defaultPrevented).toBe(true);
    expect(raf.pendingCount()).toBe(0);
    expect(renderer.renderCalls).toHaveLength(1);

    canvasEl.dispatchEvent(new Event('webglcontextrestored'));
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(renderer.renderCalls).toHaveLength(2);

    // Signing out during live 3D playback stops rAF, disposes scene & WebGLRenderer, and detaches bridge.
    connection.signOut();
    expect(raf.pendingCount()).toBe(0);
    expect(p1.disposeCount).toBe(1);
    expect(renderer.disposeCalls).toBe(1);
    expect(bridge.isAttached()).toBe(false);
    expect(audioCtrl.connectedToDestination).toBe(true);
    await nextTick();
    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Healthy One (Idle)',
    );

    // Signing back in remounts the 3D host and switching to faulty plugins isolates errors.
    connection.signIn({ username: 'alice', password: 'secret' });
    await nextTick();
    expect(rendererFactory.callCount).toBe(2);
    const select = wrapper.get('select[aria-label="Visualizer mode"]');
    await select.setValue('bad-create');
    expect(rendererFactory.callCount).toBe(2);

    await select.setValue('bad-update');
    expect(() => raf.flushNextFrame(48)).not.toThrow();

    await select.setValue('t1');
    expect(faultyUpdate.disposeCount).toBe(1);
    expect(raf.flushNextFrame(64)).toBe(true);
    expect(p1.updatedFrames[p1.updatedFrames.length - 1].frame.timestampMs).toBe(64);
    expect(rendererFactory.callCount).toBe(2);
  });

  it('swaps canvas surface key and disposes renderer synchronously across 3D <-> 2D switches', async () => {
    const raf = useManualRaf();
    stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: true });
    const three1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Three One' });
    const twoD = createFakeVisualizerPlugin({
      id: 'd2',
      name: 'Two D',
      onRender(ctx) {
        ctx.fillRect(0, 0, 10, 10);
      },
    });
    const three2 = createFakeThreeVisualizerPlugin({ id: 't2', name: 'Three Two' });

    const healthyFactory = createFakeThreeRendererFactory();
    const mixedRegistry = createVisualizerRegistry([
      three1.plugin,
      twoD.plugin,
      three2.plugin,
    ]);

    const mixedWrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry: mixedRegistry,
          threeRendererFactory: healthyFactory.factory,
        },
      }),
    );

    const firstCanvas = mixedWrapper.get('canvas.vis-canvas').element;
    expect(healthyFactory.callCount).toBe(1);
    expect(raf.flushNextFrame(16)).toBe(true);
    expect(three1.updatedFrames).toHaveLength(1);

    // 3D -> 2D synchronously disposes 3D scene & renderer, swaps canvas key, and renders 2D post-flush.
    const select = mixedWrapper.get('select[aria-label="Visualizer mode"]');
    const switchTo2D = select.setValue('d2');
    expect(three1.disposeCount).toBe(1);
    expect(healthyFactory.createdRenderers[0].disposeCalls).toBe(1);
    await switchTo2D;

    const secondCanvas = mixedWrapper.get('canvas.vis-canvas').element;
    expect(secondCanvas).not.toBe(firstCanvas);
    expect(raf.flushNextFrame(32)).toBe(true);
    expect(twoD.renderedFrames).toHaveLength(1);

    // 2D -> 3D swaps canvas again and creates new 3D renderer cleanly.
    await select.setValue('t2');
    const thirdCanvas = mixedWrapper.get('canvas.vis-canvas').element;
    expect(thirdCanvas).not.toBe(secondCanvas);
    expect(twoD.resetCount).toBe(1);
    expect(healthyFactory.callCount).toBe(2);
    expect(raf.flushNextFrame(48)).toBe(true);
    expect(three2.updatedFrames).toHaveLength(1);
  });

  it('latches 2D Technozen fallback when WebGL2 is unavailable without per-frame retries', async () => {
    const raf = useManualRaf();
    const canvas2dHandle = stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: true });
    const three1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Three One' });
    const three2 = createFakeThreeVisualizerPlugin({ id: 't2', name: 'Three Two' });

    const unavailableFactory = createFakeThreeRendererFactory({
      failOnCreate: true,
    });
    const fallbackRegistry = createVisualizerRegistry([three1.plugin, three2.plugin]);

    const fallbackWrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry: fallbackRegistry,
          threeRendererFactory: unavailableFactory.factory,
        },
      }),
    );
    await nextTick();

    expect(unavailableFactory.callCount).toBe(1);
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(16)).toBe(true);
    expect(canvas2dHandle.calls.length).toBeGreaterThan(0);
    expect(
      canvas2dHandle.calls.some(
        (call) => call.op === 'fillRect' && call.fillStyle === '#040c1a',
      ),
    ).toBe(true);

    expect(raf.flushNextFrame(32)).toBe(true);
    await fallbackWrapper.get('select[aria-label="Visualizer mode"]').setValue('t2');
    expect(raf.flushNextFrame(48)).toBe(true);
    expect(unavailableFactory.callCount).toBe(1);
  });

  it('keeps rAF running and continues 2D fallback rendering on live registry mutations while WebGL2 is unavailable', async () => {
    const raf = useManualRaf();
    const canvas2dHandle = stubCanvas2dContext();
    const { connection, player } = createTestStores({ authenticated: true });
    const three1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Three One' });
    const three2 = createFakeThreeVisualizerPlugin({ id: 't2', name: 'Three Two' });

    const unavailableFactory = createFakeThreeRendererFactory({
      failOnCreate: true,
    });
    const registry = createVisualizerRegistry([three1.plugin]);

    trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry,
          threeRendererFactory: unavailableFactory.factory,
        },
      }),
    );
    await nextTick();

    expect(unavailableFactory.callCount).toBe(1);
    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(16)).toBe(true);
    const callsAfterFirstFrame = canvas2dHandle.calls.length;
    expect(callsAfterFirstFrame).toBeGreaterThan(0);

    registry.register(three2.plugin);
    await nextTick();

    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(32)).toBe(true);
    const callsAfterRegisterFrame = canvas2dHandle.calls.length;
    expect(callsAfterRegisterFrame).toBeGreaterThan(callsAfterFirstFrame);
    expect(unavailableFactory.callCount).toBe(1);

    expect(registry.unregister('t2')).toBe(true);
    await nextTick();

    expect(raf.pendingCount()).toBe(1);
    expect(raf.flushNextFrame(48)).toBe(true);
    expect(canvas2dHandle.calls.length).toBeGreaterThan(callsAfterRegisterFrame);
    expect(unavailableFactory.callCount).toBe(1);
  });

  it('renders a single static 3D frame on mount, expand, and plugin switch with zero rAF under prefers-reduced-motion: reduce', async () => {
    stubMatchMedia(true);
    const raf = useManualRaf();
    const rendererFactory = createFakeThreeRendererFactory();
    const { connection, player } = createTestStores({ authenticated: true });

    const p1 = createFakeThreeVisualizerPlugin({ id: 't1', name: 'Scene One' });
    const p2 = createFakeThreeVisualizerPlugin({ id: 't2', name: 'Scene Two' });
    const registry = createVisualizerRegistry([p1.plugin, p2.plugin]);

    const wrapper = trackWrapper(
      mount(VisualizerPanel, {
        props: {
          connection,
          player,
          registry,
          threeRendererFactory: rendererFactory.factory,
        },
      }),
    );

    expect(wrapper.find('.din-badge').exists()).toBe(false);
    expect(wrapper.get('canvas.vis-canvas').attributes('aria-label')).toBe(
      'Audio visualizer: Scene One (Reduced motion)',
    );
    expect(raf.requestedCount()).toBe(0);
    expect(raf.pendingCount()).toBe(0);
    expect(p1.updatedFrames).toHaveLength(1);
    expect(p1.updatedFrames[0].frame.isPlaying).toBe(false);
    expect(p1.updatedFrames[0].frame.timestampMs).toBe(0);
    expect(p1.updatedFrames[0].frame.reducedMotion).toBe(true);
    expect(p1.updatedFrames[0].deltaSec).toBe(0);

    const toggleBtn = wrapper.get(
      'button[aria-controls="headunit-visualizer-stage"]',
    );
    await toggleBtn.trigger('click');
    expect(wrapper.find('.vis-stage').exists()).toBe(false);

    await toggleBtn.trigger('click');
    await flushPromises();
    expect(raf.requestedCount()).toBe(0);
    expect(p1.updatedFrames).toHaveLength(2);
    expect(p1.updatedFrames[1].frame.timestampMs).toBe(0);
    expect(p1.updatedFrames[1].frame.reducedMotion).toBe(true);
    expect(p1.updatedFrames[1].deltaSec).toBe(0);

    await wrapper.get('select[aria-label="Visualizer mode"]').setValue('t2');
    expect(p1.disposeCount).toBe(2);
    expect(raf.requestedCount()).toBe(0);
    expect(p2.updatedFrames).toHaveLength(1);
    expect(p2.updatedFrames[0].frame.isPlaying).toBe(false);
    expect(p2.updatedFrames[0].frame.timestampMs).toBe(0);
    expect(p2.updatedFrames[0].frame.reducedMotion).toBe(true);
    expect(p2.updatedFrames[0].deltaSec).toBe(0);
  });
});
