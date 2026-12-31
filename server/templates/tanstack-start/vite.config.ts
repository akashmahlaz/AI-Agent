import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact, { reactCompilerPreset } from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

export default defineConfig(({ command, isPreview }) => ({
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    // Built pages are also written as files, so an app without server
    // functions can go on any static host.
    tanstackStart({ prerender: { enabled: true, crawlLinks: true } }),
    // Packs the app for its host. `vite dev` doesn't need it.
    (command === 'build' || isPreview) && nitro(),
    viteReact(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
}))
