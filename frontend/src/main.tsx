import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AuthProvider } from './contexts/AuthContext.tsx'
import { ThemeProvider } from './contexts/ThemeContext.tsx'
import { AttachmentViewerProvider } from './components/AttachmentViewer.tsx'
import MentionAutocomplete from './components/MentionAutocomplete.tsx'
import MaintenanceGate from './components/MaintenanceGate.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Hors de AuthProvider : si le backend est injoignable, on affiche la maintenance sans lancer l'appli ni ses appels API */}
    <MaintenanceGate>
      <AuthProvider>
        <ThemeProvider>
          <AttachmentViewerProvider>
            <App />
            <MentionAutocomplete />
          </AttachmentViewerProvider>
        </ThemeProvider>
      </AuthProvider>
    </MaintenanceGate>
  </StrictMode>,
)



