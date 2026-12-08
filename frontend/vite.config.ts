import { defineConfig, searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Pré-bundle pdfjs-dist (sinon « Outdated Optimize Dep » au 1er import à chaud)
  optimizeDeps: {
    include: ['pdfjs-dist', 'bpmn-js', 'bpmn-auto-layout', 'diagram-js'],
  },
  worker: { format: 'es' },
  server: {
    host: true,
    port: 5173,
    hmr: false,
    // Le guide du support (/tickets/guide) importe ses Markdown depuis le dossier
    // « Process tickets » à la racine du dépôt : on n'ouvre que ce dossier, en plus du projet.
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd()), path.resolve(__dirname, '../Process tickets'), path.resolve(__dirname, '../Process projets')],
    },
    allowedHosts: ['po22038', 'PO22038', 'dsihub.ivry.local', 'magapp.ivry.local'],
    proxy: {
      // Lobby WebSocket du jeu Mario Kart 64 (doit précéder /api pour le ws).
      '/api/mk64': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        ws: true,
      },
      // Prise en main à distance (relais websocket vers Studio IRS, doit précéder /api pour le ws).
      '/api/tickets/auto-actions/remote-ws': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        ws: true,
      },
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/img': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/file_commandes': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/file_factures': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/file_certif': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/file_telecom': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/file_reunions': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/file_projets': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:3001',
        ws: true,
        changeOrigin: true,
      },
      '/storage': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      }
    }
  }
})
