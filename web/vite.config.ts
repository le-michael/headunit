import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'HEADUNIT_');

  return {
    plugins: [vue()],
    server: {
      port: 5173,
      proxy: {
        '/rest': {
          target: env.HEADUNIT_API_URL || 'http://localhost:4533',
          changeOrigin: true,
        },
      },
    },
    build: {
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id: string): string | undefined {
            if (
              id.includes('node_modules/three') ||
              id.includes('node_modules\\three')
            ) {
              return 'three-vendor';
            }
            return undefined;
          },
        },
      },
    },
    test: {
      environment: 'happy-dom',
      include: ['src/**/*.spec.ts'],
    },
  };
});
