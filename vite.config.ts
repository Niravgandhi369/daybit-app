import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const disableHmr = process.env.DAYBIT_DISABLE_HMR === '1'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: Number(process.env.DAYBIT_DEV_PORT || 5173),
    strictPort: true,
    host: true,
    hmr: disableHmr ? false : undefined,
    watch: disableHmr
      ? null
      : {
          ignored: ['**/src-tauri/**'],
        },
  },
})
