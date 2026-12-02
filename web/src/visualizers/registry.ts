import { createMirrorBarsVisualizer } from './mirrorBars';
import { createOscilloscopeVisualizer } from './oscilloscope';
import { createSpectrumBarsVisualizer } from './spectrumBars';
import type { VisualizerPlugin, VisualizerRegistry } from './types';

function createBuiltinPlugins(): VisualizerPlugin[] {
  return [
    createSpectrumBarsVisualizer(),
    createOscilloscopeVisualizer(),
    createMirrorBarsVisualizer(),
  ];
}

/**
 * Frozen list of the default built-in Winamp visualizer plugin instances.
 */
export const BUILTIN_VISUALIZERS: readonly VisualizerPlugin[] = Object.freeze(
  createBuiltinPlugins(),
);

function assertValidPluginId(id: string): void {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('VisualizerPlugin id must be a non-empty string');
  }
}

/**
 * Creates a mutable, subscribable registry of visualizer plugins.
 * Initializes with fresh built-in instances when initialPlugins is omitted.
 */
export function createVisualizerRegistry(
  initialPlugins?: readonly VisualizerPlugin[],
): VisualizerRegistry {
  const plugins: VisualizerPlugin[] = [];
  const listeners = new Set<() => void>();

  function upsertPlugin(plugin: VisualizerPlugin): void {
    assertValidPluginId(plugin.id);
    const existingIndex = plugins.findIndex((item) => item.id === plugin.id);
    if (existingIndex >= 0) {
      plugins[existingIndex] = plugin;
    } else {
      plugins.push(plugin);
    }
  }

  function notify(): void {
    for (const listener of Array.from(listeners)) {
      try {
        listener();
      } catch {
        // Isolate subscriber failures so registry mutations never throw.
      }
    }
  }

  const seed = initialPlugins === undefined ? createBuiltinPlugins() : initialPlugins;
  for (const plugin of seed) {
    upsertPlugin(plugin);
  }

  return {
    list(): readonly VisualizerPlugin[] {
      return [...plugins];
    },

    get(id: string): VisualizerPlugin | undefined {
      return plugins.find((item) => item.id === id);
    },

    register(plugin: VisualizerPlugin): void {
      upsertPlugin(plugin);
      notify();
    },

    unregister(id: string): boolean {
      const index = plugins.findIndex((item) => item.id === id);
      if (index < 0) {
        return false;
      }
      plugins.splice(index, 1);
      notify();
      return true;
    },

    getNextId(currentId: string | null): string | null {
      if (plugins.length === 0) {
        return null;
      }
      if (currentId === null) {
        return plugins[0].id;
      }
      const index = plugins.findIndex((item) => item.id === currentId);
      if (index < 0) {
        return plugins[0].id;
      }
      return plugins[(index + 1) % plugins.length].id;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
