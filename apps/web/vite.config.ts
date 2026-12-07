import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
    conditions: ['@foresight/source'],
  },
  server: {
    // FORESIGHT_API_URL lets the Playwright dev mode point the proxy at its own API port.
    proxy: {
      '/api': process.env.FORESIGHT_API_URL ?? 'http://localhost:8787',
    },
  },
})
