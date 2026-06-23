import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

const useHttps = process.env.VITE_HTTPS === '1';

export default defineConfig({
  plugins: [
    react(),
    ...(useHttps ? [basicSsl()] : []),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['pwa-icon.png'],
      manifest: {
        name: 'Mpix Controller',
        short_name: 'Mpix',
        description:
          'Mpix — wireless BLE control for LED signage with playlists, border lighting, and saved effects.',
        theme_color: '#0c0f14',
        background_color: '#0c0f14',
        display: 'standalone',
        orientation: 'any',
        start_url: '/app',
        scope: '/',
        categories: ['utilities', 'productivity'],
        icons: [
          {
            src: 'pwa-icon.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-icon.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-icon.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
      devOptions: {
        enabled: useHttps,
      },
    }),
  ],
  preview: { port: 4173, host: true, https: useHttps },
  server: { port: 5173, host: true, open: true, https: useHttps },
});
