import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { buildCsp } from './src/shared/csp'

const shared = resolve(import.meta.dirname, 'src/shared')

/** Substitui o marcador __CSP__ do index.html pela politica (mais frouxa so no servidor de dev). */
function cspPlugin(): Plugin {
  return {
    name: 'feroz-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        return html.replace('__CSP__', buildCsp(Boolean(ctx.server)))
      },
    },
  }
}

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
  },
  renderer: {
    resolve: { alias: { '@shared': shared } },
    plugins: [react(), cspPlugin()],
  },
})
