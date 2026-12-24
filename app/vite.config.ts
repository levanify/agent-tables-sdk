import babel from '@rolldown/plugin-babel'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), babel({ exclude: [/node_modules/], presets: [reactCompilerPreset()] })],
  build: { target: 'es2023', chunkSizeWarningLimit: 2_000 },
})
