import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { redact } from '@tanstack/redact/vite'

// SPA mode: the build prerenders only the root shell (/_shell.html) and the
// app runs fully in the browser. No Node server is needed in production; any
// static host or the Rust server can serve dist/client.
// Redact swaps React DOM for TanStack's smaller synchronous runtime. It must
// come after the Start and React plugins, and ssr.noExternal lets it redirect
// the React imports used while prerendering the shell.
// Portals, Activity and fragment refs are unused here, so they are turned off.
export default defineConfig({
  server: { port: 3000 },
  // The build prerenders through this. Spelled out, since inside a container
  // `localhost` can be one address to listen on and another to call.
  preview: { host: '127.0.0.1' },
  ssr: { noExternal: true },
  resolve: { tsconfigPaths: true },
  plugins: [
    tanstackStart({ spa: { enabled: true } }),
    // react's vite plugin must come after start's vite plugin
    viteReact(),
    redact({
      features: { activity: false, fragmentRefs: false, portal: true },
    }),
    tailwindcss(),
  ],
})
