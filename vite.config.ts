import { defineConfig } from 'vite'

// GitHub Pages はサブパス配信なので、相対パスで出力する
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  worker: { format: 'es' },
})
