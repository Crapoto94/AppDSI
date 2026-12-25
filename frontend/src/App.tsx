import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import Admin from './pages/Admin';
import Budget from './pages/Budget';
import Profile from './pages/Profile';
import Certif from './pages/Certif';
import BoitesPartagees from './pages/BoitesPartagees';
import Documents from './pages/Documents';
import StatsTelephonie from './pages/StatsTelephonie';
import MesTaches from './pages/MesTaches';
import AdminMail from './pages/AdminMail';
import Tiers from './pages/Tiers';
import MagappAdmin from './pages/MagappAdmin';
import AdminSQL from './pages/AdminSQL';
import AdminSettings from './pages/AdminSettings';
import AdminInfra from './pages/AdminInfra';
import StudioIrsBrowser from './pages/Admin/StudioIrsBrowser';
import AdminFinance from './pages/AdminFinance';
import TelecomManagement from './pages/TelecomManagement';
import PlanSecurisation from './pages/PlanSecurisation';
import SupervisionCcd from './pages/SupervisionCcd';
import Cartographie from './pages/Cartographie';
import AdminMessages from './pages/AdminMessages';
import AdminIdeas from './pages/AdminIdeas';
import AccessRequestPage from './pages/AccessRequestPage';
import AdminAccessRequests from './pages/AdminAccessRequests';
import AccessRequestOverlay from './components/AccessRequestOverlay';
import AdminLayout from './components/AdminLayout';
import FrizbiSettings from './pages/FrizbiSettings';
import RencontresBudgetaires from './pages/RencontresBudgetaires';
import MesReunions from './pages/MesReunions';
import PortefeuilleProjets from './pages/PortefeuilleProjets';
import RevueDeProjets from './pages/RevueDeProjets';
import LogProjets from './pages/LogProjets';
import PlanningGeneral from './pages/PlanningGeneral';
import ProjetDetail from './pages/ProjetDetail';
import TranscriptManager from './pages/TranscriptManager';
import TranscriptMeetingDetail from './pages/TranscriptManager/MeetingDetail';
import TranscriptShare from './pages/TranscriptShare';
import TasksShare from './pages/TasksShare';
import NotesShare from './pages/NotesShare';
import ReunionsShare from './pages/ReunionsShare';
import Contrats from './pages/Contrats';
import ContratsAnalysesIA from './pages/ContratsAnalysesIA';
import Vols from './pages/Vols';
import Copieurs from './pages/Copieurs';
import CopieursKPI from './pages/CopieursKPI';
import CalendrierDSI from './pages/CalendrierDSI';
import AgentsDSI from './pages/AgentsDSI';
import ConsommablesManagement from './pages/ConsommablesManagement';
import PretsManagement from './pages/Prets/PretsManagement';
import Entretiens from './pages/Entretiens';
import RequestFeature from './pages/RequestFeature';
import AdminBacklogMerged from './pages/AdminBacklogMerged';
import AdminOrganisation from './pages/AdminOrganisation';
import AdminDatabases from './pages/AdminDatabases';
import AdminSync from './pages/AdminSync';
import WhatsNew from './pages/WhatsNew';
import Doctrines from './pages/Doctrines';
import VibeCoding from './pages/VibeCoding';
import BpmnEditor from './pages/BpmnEditor';
import Notes from './pages/Notes';
import TicketsDashboard from './pages/Tickets/TicketsDashboard';
import TicketDetail from './pages/Tickets/TicketDetail';
import RemoteSessionPage from './pages/Tickets/RemoteSessionPage';
import TicketCreate from './pages/Tickets/TicketCreate';
import TicketAdmin from './pages/Tickets/TicketAdmin';
import TicketAdminPage from './pages/Tickets/TicketAdminPage';
import TicketSatisfactionPage from './pages/Tickets/TicketSatisfactionPage';
import TicketsStats from './pages/Tickets/TicketsStats';
import TicketGuide from './pages/Tickets/TicketGuide';
import ProjetGuide from './pages/ProjetGuide';
import ChatEcole from './pages/Tickets/ChatEcole';
import AdminGED from './pages/AdminGED';
import PublicTicketReply from './pages/PublicTicketReply';
import PublicReopenTicket from './pages/PublicReopenTicket';
import ServiceFaitVerifier from './pages/ServiceFaitVerifier';
import ServiceFaitVisa from './pages/ServiceFaitVisa';
import ServiceFaitProcessus from './pages/ServiceFaitProcessus';
import ChatWidget from './components/LiveChat/ChatWidget';
import ParamVille from './pages/Admin/ParamVille';
import BoiteIdees from './pages/BoiteIdees';
import ParapheurCertificats from './pages/Admin/ParapheurCertificats';
import HubSettings from './pages/Admin/HubSettings';
import AidesAdmin from './pages/Admin/AidesAdmin';
import SecurityMenu from './pages/Admin/SecurityMenu';
import AutoResolution from './pages/Admin/AutoResolution';
import ApiKeysAdmin from './pages/Admin/ApiKeys';
import PortailsPublics from './pages/Admin/PortailsPublics';
import McpAdmin from './pages/Admin/McpAdmin';
import AdminNotes from './pages/Admin/AdminNotes';
import AutoResolutionConfirm from './pages/AutoResolutionConfirm';
import StocksDashboard from './pages/Stocks/StocksDashboard';
import ReseauDashboard from './pages/Reseau/ReseauDashboard';
import DsiDashboard from './pages/DsiDashboard';
import StocksAdmin from './pages/Stocks/StocksAdmin';
import StocksReception from './pages/Stocks/Reception';
import StocksSerialEntry from './pages/Stocks/SerialEntry';
import StocksSortie from './pages/Stocks/Sortie';
import StocksPrets from './pages/Stocks/Prets';
import ParcInformatique from './pages/ParcInformatique';
import RHPage from './pages/RH';
import FastActions from './pages/FastActions';
import ParapheurList from './pages/Parapheur/ParapheurList';
import ParapheurCreate from './pages/Parapheur/ParapheurCreate';
import ParapheurDetail from './pages/Parapheur/ParapheurDetail';
import SignatureSignataire from './pages/Parapheur/SignatureSignataire';
import ParapheurVerification from './pages/Parapheur/ParapheurVerification';
import ParapheurShare from './pages/Parapheur/ParapheurShare';
import ReunionsServiceIndex from './pages/ReunionsService';
import ReunionServiceTemplateEdit from './pages/ReunionsService/TemplateEdit';
import ReunionServiceMeetingView from './pages/ReunionsService/MeetingView';
import ReunionServiceStats from './pages/ReunionsService/Stats';

const ChatWidgetWrapper = () => {
  const location = useLocation();
  if (location.pathname === '/fast') return null;
  // Page publique de vérification (QR des PDF signés, éventuellement servie en
  // DMZ) : on n'y affiche pas le widget de chat interne.
  if (location.pathname.startsWith('/parapheur/verification')) return null;
  if (location.search.includes('nomenu') || localStorage.getItem('restrictedPath')) return null;
  return <ChatWidget />;
};

// Protected Route Component
const PrivateRoute = ({ children, allowedRoles, allowPmo, path }: { children: React.ReactNode, allowedRoles?: string[], allowPmo?: boolean, path?: string }) => {
  const token = localStorage.getItem('token');
  const restrictedPath = localStorage.getItem('restrictedPath');
  let user: any = {};
  try {
    const userStr = localStorage.getItem('user');
    user = JSON.parse(userStr || '{}');
  } catch (e) {
    console.error('Erreur lors du parsing du user en localStorage', e);
  }

  if (!token) {
    // Store the intended path for redirect after login
    const hasNomenu = window.location.search.includes('nomenu');
    if (hasNomenu) {
      localStorage.setItem('restrictedPath', window.location.pathname + window.location.search);
      return <Navigate to="/login" />;
    }
    // Cas général (ex. lien d'amendement de compte rendu reçu par mail) : on
    // conserve la destination via ?redirect= plutôt que de la perdre — Login.tsx
    // sait déjà la lire et y renvoyer après connexion, sans restreindre le
    // compte à cette seule page (contrairement à restrictedPath, réservé aux
    // liens de partage invité).
    const target = window.location.pathname + window.location.search;
    return <Navigate to={`/login?redirect=${encodeURIComponent(target)}`} />;
  }

  // Si un restrictedPath est en cours, on bloque l'accès au dashboard et aux autres pages
  if (restrictedPath) {
    if (path === '/') {
      return <Navigate to={restrictedPath} />;
    }
    if (path && path !== restrictedPath && path !== '/login') {
      const isSamePath = path === restrictedPath || (restrictedPath && path && restrictedPath.startsWith(path));
      if (!isSamePath) {
        return <Navigate to={restrictedPath} />;
      }
    }
  }

  if (allowedRoles && !allowedRoles.includes(user.role) && !(allowPmo && user.est_pmo)) return <Navigate to="/" />;
  
  if (path && user.authorized_urls && !user.authorized_urls.includes('*')) {
    // Basic prefix matching or exact matching
    const isAuthorized = user.authorized_urls.some((url: string) => path === url || path.startsWith(url + '/'));
    if (!isAuthorized && path !== '/' && path !== '/profile' && path !== '/request-access' && path !== '/request-feature' && path !== '/boite-a-idees') {
       return <Navigate to="/" />;
    }
  }

  return <>{children}</>;
};

function App() {
  return (
    <BrowserRouter>
      <AccessRequestOverlay />
      <ChatWidgetWrapper />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/request-access" element={<AccessRequestPage />} />
        {/* Enquête de satisfaction du mail de résolution : publique (jeton), sans connexion */}
        <Route path="/satisfaction/:token" element={<TicketSatisfactionPage />} />
        <Route path="/repondre/:token" element={<PublicTicketReply />} />
        <Route path="/reouvrir/:token" element={<PublicReopenTicket />} />
        <Route path="/service-fait-verifier/:token" element={<ServiceFaitVerifier />} />
        <Route path="/service-fait-visa/:token" element={<ServiceFaitVisa />} />
        <Route path="/service-fait/processus/:id" element={<PrivateRoute path="/budget"><ServiceFaitProcessus /></PrivateRoute>} />
        <Route path="/transcript/:token" element={<TranscriptShare />} />
        <Route path="/mes-taches/:token" element={<TasksShare />} />
        <Route path="/notes/:token" element={<NotesShare />} />
        <Route path="/mes-reunions/:token" element={<ReunionsShare />} />
        <Route path="/auto-resolution/keep-alive/:token" element={<AutoResolutionConfirm />} />
        <Route path="/signature/:token" element={<SignatureSignataire />} />
        <Route path="/parapheur/verification/:token" element={<ParapheurVerification />} />
        <Route path="/parapheur/partage/:token" element={<ParapheurShare />} />
        <Route path="/request-feature" element={<PrivateRoute path="/request-feature"><RequestFeature /></PrivateRoute>} />
        <Route path="/boite-a-idees" element={<PrivateRoute path="/boite-a-idees"><BoiteIdees /></PrivateRoute>} />
        <Route path="/whats-new" element={<PrivateRoute path="/whats-new"><WhatsNew /></PrivateRoute>} />
        <Route path="/doctrines" element={<PrivateRoute path="/doctrines"><Doctrines /></PrivateRoute>} />
        <Route path="/vibecoding" element={<PrivateRoute path="/vibecoding"><VibeCoding /></PrivateRoute>} />
        <Route path="/bpmn" element={<PrivateRoute path="/bpmn"><BpmnEditor /></PrivateRoute>} />
        <Route path="/notes" element={<PrivateRoute path="/notes"><Notes /></PrivateRoute>} />
        <Route path="/stats-telephone" element={<PrivateRoute path="/stats-telephone"><StatsTelephonie /></PrivateRoute>} />
        <Route path="/reunions-service" element={<PrivateRoute path="/reunions-service"><ReunionsServiceIndex /></PrivateRoute>} />
        <Route path="/reunions-service/templates/:id" element={<PrivateRoute path="/reunions-service"><ReunionServiceTemplateEdit /></PrivateRoute>} />
        <Route path="/reunions-service/meetings/:id" element={<PrivateRoute path="/reunions-service"><ReunionServiceMeetingView /></PrivateRoute>} />
        <Route path="/reunions-service/statistiques" element={<PrivateRoute path="/reunions-service"><ReunionServiceStats /></PrivateRoute>} />

        <Route path="/" element={<PrivateRoute path="/"><Dashboard /></PrivateRoute>} />
        <Route path="/budget" element={<PrivateRoute path="/budget"><Budget /></PrivateRoute>} />
        <Route path="/budget/:section" element={<PrivateRoute path="/budget"><Budget /></PrivateRoute>} />
        <Route path="/tiers" element={<PrivateRoute path="/tiers"><Tiers /></PrivateRoute>} />
        <Route path="/profile" element={<PrivateRoute path="/profile"><Profile /></PrivateRoute>} />
        <Route path="/certif" element={<PrivateRoute path="/certif"><Certif /></PrivateRoute>} />
        <Route path="/boites-partagees" element={<PrivateRoute path="/boites-partagees"><BoitesPartagees /></PrivateRoute>} />
        <Route path="/documents" element={<PrivateRoute path="/documents"><Documents /></PrivateRoute>} />
        <Route path="/mes-taches" element={<PrivateRoute path="/mes-taches"><MesTaches /></PrivateRoute>} />
        <Route path="/plan-securisation" element={<PrivateRoute path="/plan-securisation"><PlanSecurisation /></PrivateRoute>} />
        <Route path="/supervision-ccd" element={<PrivateRoute path="/supervision-ccd"><SupervisionCcd /></PrivateRoute>} />
        {/* Cartographie du SI : sans contrôle de tuile côté front, l'API ouvre aussi la lecture aux chefs de projet MagApp */}
        <Route path="/cartographie" element={<PrivateRoute><Cartographie /></PrivateRoute>} />
        <Route path="/telecom" element={<PrivateRoute path="/telecom"><TelecomManagement /></PrivateRoute>} />
        <Route path="/rencontres-budgetaires" element={<PrivateRoute path="/rencontres-budgetaires"><RencontresBudgetaires /></PrivateRoute>} />
        <Route path="/mes-reunions" element={<PrivateRoute path="/mes-reunions"><MesReunions /></PrivateRoute>} />
        <Route path="/portefeuille-projets" element={<PrivateRoute path="/portefeuille-projets"><PortefeuilleProjets /></PrivateRoute>} />
        <Route path="/revue-de-projets" element={<PrivateRoute path="/revue-de-projets"><RevueDeProjets /></PrivateRoute>} />
        <Route path="/projets-log" element={<PrivateRoute path="/portefeuille-projets"><LogProjets /></PrivateRoute>} />
        <Route path="/planning-general" element={<PrivateRoute path="/portefeuille-projets"><PlanningGeneral /></PrivateRoute>} />
        <Route path="/projets" element={<Navigate to="/portefeuille-projets" replace />} />
        <Route path="/projets/guide" element={<PrivateRoute path="/portefeuille-projets"><ProjetGuide /></PrivateRoute>} />
        <Route path="/projets/guide/note-dg" element={<PrivateRoute path="/portefeuille-projets"><ProjetGuide /></PrivateRoute>} />
        <Route path="/projets/guide/trames" element={<PrivateRoute path="/portefeuille-projets"><ProjetGuide /></PrivateRoute>} />
        <Route path="/projets/:id" element={<PrivateRoute path="/portefeuille-projets"><ProjetDetail /></PrivateRoute>} />
        <Route path="/projets/nouveau" element={<PrivateRoute path="/portefeuille-projets"><PortefeuilleProjets /></PrivateRoute>} />
        
        <Route path="/transcriptmanager" element={<PrivateRoute path="/transcriptmanager"><TranscriptManager /></PrivateRoute>} />
        <Route path="/transcriptmanager/meeting/:id" element={<PrivateRoute path="/transcriptmanager"><TranscriptMeetingDetail /></PrivateRoute>} />
        <Route path="/contrats" element={<PrivateRoute path="/contrats"><Contrats /></PrivateRoute>} />
        <Route path="/contrats/analyses-ia" element={<PrivateRoute path="/contrats"><ContratsAnalysesIA /></PrivateRoute>} />
        <Route path="/vols" element={<PrivateRoute path="/vols"><Vols /></PrivateRoute>} />
        <Route path="/copieurs/kpi" element={<PrivateRoute path="/copieurs"><CopieursKPI /></PrivateRoute>} />
        <Route path="/copieurs" element={<PrivateRoute path="/copieurs"><Copieurs /></PrivateRoute>} />
        <Route path="/consommables" element={<PrivateRoute path="/consommables"><ConsommablesManagement /></PrivateRoute>} />
        <Route path="/prets" element={<PrivateRoute path="/prets"><PretsManagement /></PrivateRoute>} />
        <Route path="/reseau" element={<PrivateRoute path="/reseau"><ReseauDashboard /></PrivateRoute>} />
        <Route path="/parc" element={<PrivateRoute path="/parc"><ParcInformatique /></PrivateRoute>} />
        <Route path="/rh" element={<PrivateRoute path="/rh"><RHPage /></PrivateRoute>} />
        <Route path="/parapheur" element={<PrivateRoute path="/parapheur"><ParapheurList /></PrivateRoute>} />
        <Route path="/parapheur/nouveau" element={<PrivateRoute path="/parapheur"><ParapheurCreate /></PrivateRoute>} />
        <Route path="/parapheur/:id" element={<PrivateRoute path="/parapheur"><ParapheurDetail /></PrivateRoute>} />
        <Route path="/fast" element={<PrivateRoute path="/fast"><FastActions /></PrivateRoute>} />
        <Route path="/entretiens" element={<PrivateRoute path="/entretiens"><Entretiens /></PrivateRoute>} />
        <Route path="/calendrier-dsi" element={<PrivateRoute path="/calendrier-dsi"><CalendrierDSI /></PrivateRoute>} />
        <Route path="/calendrier-dsi/agents" element={<PrivateRoute path="/calendrier-dsi"><AgentsDSI /></PrivateRoute>} />

        {/* Stocks Routes */}
        <Route path="/stocks" element={<PrivateRoute path="/stocks"><StocksDashboard /></PrivateRoute>} />
        <Route path="/stocks/admin" element={<PrivateRoute path="/stocks"><StocksAdmin /></PrivateRoute>} />
        <Route path="/stocks/reception" element={<PrivateRoute path="/stocks"><StocksReception /></PrivateRoute>} />
        <Route path="/stocks/series" element={<PrivateRoute path="/stocks"><StocksSerialEntry /></PrivateRoute>} />
        <Route path="/stocks/sortie" element={<PrivateRoute path="/stocks"><StocksSortie /></PrivateRoute>} />
        <Route path="/stocks/prets" element={<PrivateRoute path="/stocks"><StocksPrets /></PrivateRoute>} />

        {/* Tickets Routes */}
        <Route path="/tickets" element={<PrivateRoute path="/tickets"><TicketsDashboard /></PrivateRoute>} />
        <Route path="/tickets/stats" element={<PrivateRoute path="/tickets"><TicketsStats /></PrivateRoute>} />
        <Route path="/tickets/admin" element={<PrivateRoute path="/tickets"><TicketAdminPage /></PrivateRoute>} />
        <Route path="/tickets/guide" element={<PrivateRoute path="/tickets"><TicketGuide /></PrivateRoute>} />
        <Route path="/tickets/guide/arbitrages" element={<PrivateRoute path="/tickets"><TicketGuide /></PrivateRoute>} />
        <Route path="/tickets/guide/itil" element={<PrivateRoute path="/tickets"><TicketGuide /></PrivateRoute>} />
        <Route path="/tickets/new" element={<PrivateRoute path="/tickets"><TicketCreate /></PrivateRoute>} />
        <Route path="/tickets/prise-en-main" element={<PrivateRoute path="/tickets"><RemoteSessionPage /></PrivateRoute>} />
        <Route path="/tickets/:id" element={<PrivateRoute path="/tickets"><TicketDetail /></PrivateRoute>} />
        <Route path="/chatecole" element={<PrivateRoute path="/tickets"><ChatEcole /></PrivateRoute>} />
        {/* Admin Routes with Sidebar Layout */}
        <Route 
          path="/admin" 
          element={
            <PrivateRoute allowedRoles={['admin', 'superadmin']}>
              <AdminLayout />
            </PrivateRoute>
          }
        >
          <Route index element={<Admin section="main" />} />
          <Route path="hub" element={<HubSettings />} />
          <Route path="aides" element={<AidesAdmin />} />
          <Route path="users" element={<Admin section="users" />} />
          <Route path="tiles" element={<Admin section="tiles" />} />
          <Route path="ad" element={<AdminSync />} />
          <Route path="databases" element={<AdminDatabases />} />
          <Route path="oracle" element={<AdminDatabases />} />
          <Route path="mariadb" element={<AdminDatabases />} />
          <Route path="messages" element={<AdminMessages />} />
          <Route path="access-requests" element={<AdminAccessRequests />} />
          <Route path="mail" element={<AdminMail />} />
          <Route path="email-templates" element={<AdminMail />} />
          <Route path="sql" element={<AdminSQL />} />
          <Route path="settings" element={<AdminSettings />} />
          <Route path="ideas" element={<AdminBacklogMerged />} />
          <Route path="frizbi" element={<FrizbiSettings />} />
          <Route path="transcript" element={<Admin section="transcript" />} />
          <Route path="notes" element={<AdminNotes />} />
          <Route path="finance" element={<AdminDatabases />} />
          <Route path="email-automation" element={<AdminMail />} />
          <Route path="backlog" element={<AdminBacklogMerged />} />
          <Route path="o365-mail" element={<AdminMail />} />
          {/* param-ville déplacé hors du parent admin → cf. route standalone ci-dessous */}
          <Route path="organisation" element={<AdminOrganisation />} />
          <Route path="parapheur-certificats" element={<ParapheurCertificats />} />
          <Route path="tickets" element={<TicketAdmin />} />
          <Route path="ged" element={<AdminGED />} />
          {/* Ancien écran « Inventaire IRS » (API retirée) fusionné dans Studio IRS : même source de données. */}
          <Route path="inventaire" element={<Navigate to="/admin/studio-irs" replace />} />
          <Route path="infra" element={<AdminInfra />} />
          <Route path="studio-irs" element={<StudioIrsBrowser />} />
          <Route path="security" element={<SecurityMenu />} />
          <Route path="api-keys" element={<ApiKeysAdmin />} />
          <Route path="mcp" element={<McpAdmin />} />
          <Route path="portails-publics" element={<PortailsPublics />} />
        </Route>

        <Route path="/admin/magapp" element={<PrivateRoute path="/admin/magapp"><MagappAdmin /></PrivateRoute>} />
        <Route path="/admin/param-ville" element={<PrivateRoute path="/admin/param-ville"><ParamVille /></PrivateRoute>} />
        <Route path="/dsi-dashboard" element={<PrivateRoute allowedRoles={['admin', 'superadmin', 'dsi_kiosk']} allowPmo><DsiDashboard /></PrivateRoute>} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
