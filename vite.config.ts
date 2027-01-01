import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const BUILD_VERSION = `1.0.2-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 12)}`;

function injectBuildMetaPlugin(version: string): Plugin {
  return {
    name: 'hambak-inject-build-meta',
    transformIndexHtml(html) {
      return html.replace(/__HAMBAK_BUILD_VERSION__/g, version);
    },
  };
}

export default defineConfig(() => {
  return {
    define: {
      __HAMBAK_BUILD_VERSION__: JSON.stringify(BUILD_VERSION),
    },
    plugins: [
      react(),
      tailwindcss(),
      injectBuildMetaPlugin(BUILD_VERSION),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'autoUpdate',
        injectRegister: false,
        includeManifestIcons: false,
        manifest: {
          id: '/',
          name: 'HAMBAK TECH & SERVICES',
          short_name: 'HAMBAKTECH',
          description:
            'Official HAMBAKTECH App — NIN/BVN verification, Telecom VTU, utility payments, printing services, and Digital Training Academy.',
          theme_color: '#1d4ed8',
          background_color: '#020617',
          display: 'standalone',
          orientation: 'portrait-primary',
          scope: '/',
          start_url: '/',
          categories: ['business', 'finance', 'utilities'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        injectManifest: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          // Precache lightweight shell, core HTML/CSS/icons, manifest & critical entry JS chunks;
          // lazy feature chunks & heavy demo media are cached on demand via runtime routes.
          globPatterns: [
            'index.html',
            'offline.html',
            'logo.png',
            'pwa-*.png',
            'apple-touch-icon.png',
            'assets/index-*.{js,css}',
            'assets/rolldown-runtime-*.js',
            'assets/vendor-react-*.js',
            'assets/vendor-icons-*.js',
            'assets/api-*.js',
            'assets/startupDiagnostics-*.js',
            'assets/telecom/*.svg',
          ],
          globIgnores: ['**/downloads/**', '**/*.apk', '**/backups*/**', '**/assets/aistudio/**'],
        },
        integration: {
          configureOptions(viteConfig, options) {
            if (viteConfig.server?.hmr === false || process.env.DISABLE_HMR === 'true') {
              options.devOptions = {
                ...options.devOptions,
                enabled: false,
              };
            }
          },
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
    ],
    build: {
      chunkSizeWarningLimit: 900,
      rolldownOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('preload-helper')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules')) {
              if (
                id.includes('/react/') ||
                id.includes('/react-dom/') ||
                id.includes('/scheduler/')
              ) {
                return 'vendor-react';
              }
              if (id.includes('/lucide-react/')) {
                return 'vendor-icons';
              }
              if (id.includes('/motion/')) {
                return 'vendor-motion';
              }
            }
            if (id.includes('/src/data/nigeriaGeoData') || id.includes('/src/data/nigeriaStatesZones')) {
              return 'data-geo';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'scheduler'],
      alias: {
        '@': path.resolve(import.meta.dirname ?? '.', '.'),
      },
    },
    optimizeDeps: {
      entries: ['index.html', 'src/**/*.{ts,tsx}'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'jspdf',
        'qrcode',
        'canvas-confetti',
        '@mlc-ai/web-llm',
        'workbox-cacheable-response',
        'workbox-core',
        'workbox-expiration',
        'workbox-precaching',
        'workbox-routing',
        'workbox-strategies',
      ],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
