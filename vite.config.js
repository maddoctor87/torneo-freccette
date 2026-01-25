import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/freccette/',
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-socket': ['socket.io-client'],
          'vendor-form': ['react-hook-form'],
        }
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      // Keep installability stable on Android/Chrome.
      registerType: 'autoUpdate',
      // Serve SW and manifest under the same base scope.
      scope: '/freccette/',
      // Assets that already live in /public.
      includeAssets: [
        'favicon.ico',
        'robots.txt',
        'logo192.png',
        'logo512.png',
        'vittoria.png',
        'sconfitta.png',
      ],
      manifest: {
        name: 'Torneo Freccette',
        short_name: 'Freccette',
        description: 'Torneo Freccette – match singoli, tornei e allenamenti',
        start_url: '/freccette/',
        scope: '/freccette/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#000000',
        icons: [
          {
            src: 'logo192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'logo512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'logo512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
})
