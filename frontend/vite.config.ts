import { defineConfig, searchForWorkspaceRoot } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

// HTTPS en développement : certificat local dans frontend/.cert (non commité). Sans ces fichiers, le serveur reste en HTTP.
// Le générer (Git Bash, depuis frontend/) :
//   H=$(hostname | tr A-Z a-z); mkdir -p .cert; MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 825 \
//     -keyout .cert/dev-key.pem -out .cert/dev-cert.pem -subj "/CN=$H.ivry.local" \
//     -addext "subjectAltName=DNS:$H,DNS:$H.ivry.local,DNS:localhost,IP:127.0.0.1" -addext "extendedKeyUsage=serverAuth"
const certDir = path.resolve(__dirname, '.cert')
const https = fs.existsSync(path.join(certDir, 'dev-cert.pem')) && fs.existsSync(path.join(certDir, 'dev-key.pem'))
  ? { cert: fs.readFileSync(path.join(certDir, 'dev-cert.pem')), key: fs.readFileSync(path.join(certDir, 'dev-key.pem')) }
  : undefined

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
    https,
    hmr: false,
    // Le guide du support (/tickets/guide) importe ses Markdown depuis le dossier
    // « Process tickets » à la racine du dépôt : on n'ouvre que ce dossier, en plus du projet.
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd()), path.resolve(__dirname, '../Process tickets'), path.resolve(__dirname, '../Process projets')],
    },
    // Accès par le nom du poste de développement (ex. http://po25201:5173 ou http://po25201.ivry.local:5173) :
    // le nom de la machine courante est ajouté automatiquement, « .ivry.local » couvre tous les noms du domaine.
    allowedHosts: [...new Set(['po22038', os.hostname().toLowerCase(), '.ivry.local'])],
    proxy: {
      // Lobby WebSocket du jeu Mario Kart 64 (doit précéder /api pour le ws).
      '/api/mk64': {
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
