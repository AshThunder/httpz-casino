import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const coiHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  optimizeDeps: {
    exclude: ['@zama-fhe/sdk', '@zama-fhe/react-sdk'],
  },
  server: {
    headers: coiHeaders,
  },
  preview: {
    headers: coiHeaders,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
            return 'react-vendor'
          }
          if (id.includes('node_modules/gsap/')) {
            return 'gsap-vendor'
          }
          if (
            id.includes('node_modules/viem/') ||
            id.includes('node_modules/wagmi/') ||
            id.includes('node_modules/@wagmi/') ||
            id.includes('node_modules/@tanstack/') ||
            id.includes('node_modules/ox/') ||
            id.includes('node_modules/@noble/') ||
            id.includes('node_modules/abitype/')
          ) {
            return 'web3-vendor'
          }
        },
      },
    },
  },
})
