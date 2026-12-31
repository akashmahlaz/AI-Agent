import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Pages are also written as files when it is built, so an app without
  // server functions can go on any static host. React's plugin comes last.
  plugins: [tailwindcss(), tanstackStart({ prerender: { enabled: true, crawlLinks: true } }), nitro(), viteReact()],
})
