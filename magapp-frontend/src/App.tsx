import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Search, Loader2, Clock, Bell, User, Heart, X, LogOut, LifeBuoy, AlertTriangle, Activity, CheckCircle2, XCircle, Tag, Lightbulb, Paperclip, Eye, BarChart3, Briefcase, FileText, GraduationCap, Star, ShoppingCart, FlaskConical, Send, MessageCircle, Plus, Ticket, HelpCircle, FileSignature, Wrench, ChevronRight, ListTodo, NotebookPen, Calendar, Sun, Moon, UserSearch } from 'lucide-react';
import './index.css';
import logoDsiHub from './assets/DSI.png';
import Login from './Login';
import ConfirmationModal from './components/ConfirmationModal';
import ConsumableRequestModal from './components/ConsumableRequestModal';
import PretRequestModal from './components/PretRequestModal';
import ChatWidget from './components/ChatWidget';
import RequestFormFieldRenderer from './components/RequestFormFieldRenderer';
import type { FormFieldDef, ServiceDirectionDef } from './components/requestFormTypes';
import DynamicIcon from './components/DynamicIcon';
import PdfToolsHub from './components/PdfTools/PdfToolsHub';
import AgentSearch from './components/AgentSearch';
import VirementCredits from './components/VirementCredits';
import MesFactures from './components/MesFactures';
import AssistantFinances from './components/AssistantFinances';
import DataGouvChat from './components/DataGouvChat';
import DelIvry from './components/DelIvry/DelIvry';
import DelIvryVeille from './components/DelIvry/Veille';
import NotificationBell from './components/NotificationBell';
import { HelpButton } from './components/HelpButton';
import { ArrowLeftRight, Receipt, ClipboardCheck, Sparkles, Container, CalendarDays, Github, GitBranch, Lock, Compass, ExternalLink, Database } from 'lucide-react';
import MesConges from './components/MesConges';
import EpVille from './ep/EpVille';
import { clearActAs, getActAs } from './ep/actAs';
import CrisisForum, { FORUM_PIN_WIDTH, FORUM_OVERLAY_WIDTH } from './components/CrisisForum';
import { useTheme } from './contexts/ThemeContext';
import { oublierSession, sessionRefusee } from './utils/session';

interface RequestForm {
  id: number;
  name: string;
  description: string;
  fields_config: FormFieldDef[];
  icon: string | null;
  columns: number;
  kind?: 'dynamic' | 'external_module';
  module_target?: string | null;
}

interface Category {
  id: number;
  name: string;
  icon: string | null;
  display_order: number;
}

interface AppItem {
  id: number;
  category_id: number;
  name: string;
  description: string;
  url: string;
  icon: string;
  display_order: number;
  is_maintenance: number;
  maintenance_start: string | null;
  maintenance_end: string | null;
  next_maintenance?: {
    id: number; name: string; description: string | null;
    severity: 'mineure' | 'majeure'; has_interruption: boolean;
    start_date: string; end_date: string;
  } | null;
  app_type: string;
  present_magapp: string;
  present_onboard: string;
  email_createur: string;
  lien_mercator: string;
  url_test?: string;
  // Rubriques supplémentaires (ex. VibeCoding pour une application vibecodée, vue par la DSI seulement)
  extra_category_ids?: number[];
  vibecode?: boolean;
  vibecodeurs?: string;
  depot?: string;
  prive?: boolean;
  // Application privée que l'agent connecté ne peut pas ouvrir (il n'en est pas vibecodeur) : pas d'adresse reçue
  prive_bloque?: boolean;
  doc_count?: number;
}

interface AppDoc {
  id: number;
  app_id: number;
  title: string;
  doc_type: 'pdf' | 'youtube' | 'link';
  url: string;
  description?: string;
  is_obsolete: boolean;
  is_favorite: boolean;
  is_technical: boolean;
  created_at: string;
}

interface Ticket {
  id: number;
  title: string;
  content: string | null;
  solution: string | null;
  status: { id: number; label: string };
  type: string;
  date_creation: string | null;
  source?: string | null;
  requester_name?: string | null;
}

// Le contenu collé depuis Word dans l'éditeur (ReactQuill) remplace les espaces
// normaux par des espaces insécables (&nbsp;), ce qui empêche le navigateur de
// couper la ligne entre les mots et le force (via overflow-wrap) à couper en
// plein milieu d'un mot. On les reconvertit en espaces normaux avant affichage.
function normalizeReleaseNotesHtml(html: string): string {
  return html ? html.replace(/&nbsp;/gi, ' ') : html;
}

/** Identifiant Windows de l'agent connecté, renseigné par App, pour le suivi d'usage. */
let toolUsageLogin = '';

/** Session ouverte avec le mot de passe universel : ce n'est pas l'agent, rien n'est tracé. */
function isUniversalSession(): boolean {
  try {
    const u = JSON.parse(sessionStorage.getItem('magapp_user') || localStorage.getItem('magapp_user') || 'null');
    return !!u?.universal;
  } catch { return false; }
}

/** En-tête d'authentification (le serveur ignore aussi les sessions universelles). */
function trackingHeaders() {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

/** Trace l'ouverture de « Mes outils DSI » ou d'un de ses outils (sans bloquer l'interface). */
function trackToolUsage(tool: string) {
  if (isUniversalSession()) return;
  axios.post('/api/magapp/tool-usage', { tool, username: toolUsageLogin || undefined }, {
    headers: trackingHeaders()
  }).catch(() => { /* suivi best-effort */ });
}

/** Carte d'outil de la modale « Mes outils DSI ». */
function ToolCard({ icon, bg, title, description, beta, onClick, wide }: { icon: React.ReactNode; bg: string; title: string; description: string; beta?: boolean; onClick: () => void; wide?: boolean }) {
  return (
    <button
      onClick={() => { trackToolUsage(title); onClick(); }}
      style={{ gridColumn: wide ? '1 / -1' : undefined, display: 'flex', alignItems: 'center', gap: '14px', textAlign: 'left', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px', cursor: 'pointer', transition: 'all 0.2s', position: 'relative' }}
      onMouseOver={(e) => { e.currentTarget.style.borderColor = '#0078a455'; e.currentTarget.style.boxShadow = '0 6px 16px -6px rgba(0,120,164,0.25)'; }}
      onMouseOut={(e) => { e.currentTarget.style.borderColor = '#e2e8f0'; e.currentTarget.style.boxShadow = 'none'; }}
    >
      <div style={{ width: 44, height: 44, minWidth: 44, borderRadius: '12px', background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: 6 }}>
          {title}
          {beta && <span style={{ background: '#f59e0b', color: '#1e293b', fontSize: '0.55rem', fontWeight: 800, padding: '1px 5px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
        </div>
        <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 2 }}>{description}</div>
      </div>
      <ChevronRight size={18} color="#cbd5e1" style={{ marginLeft: 'auto', flexShrink: 0 }} />
    </button>
  );
}

// Dernière entrée du suivi (« [date - user] ancien → nouveau : texte »), en 2 lignes : en-tête puis texte.
const lastSuivi = (suivi?: string | null): { header: string; text: string } | null => {
  const entries = String(suivi || '').split(/\n(?=\[\d{2}\/\d{2}\/\d{4})/).map(e => e.trim()).filter(Boolean);
  if (entries.length === 0) return null;
  const e = entries[entries.length - 1];
  const m = e.match(/^(\[[^\]]+\]\s*(?:[^\n:]*→[^\n:]*)?)(?::\s*|\s+)?([\s\S]*)$/);
  return m ? { header: m[1].trim(), text: m[2].trim() } : { header: '', text: e };
};


/** Durée pendant laquelle une connexion Windows est gardée sur le poste avant d'être revérifiée. */
const SSO_KEEP_MS = 7 * 24 * 3600 * 1000;

/** Connexion Windows (NTLM) à tenter ? Poste Windows, pas encore tentée dans cet onglet, pas de déconnexion volontaire. */
function shouldTryWindowsLogin(): boolean {
  try {
    if (!/Windows/i.test(navigator.userAgent)) return false;
    if (sessionStorage.getItem('magapp_sso_tried')) return false;
    if (localStorage.getItem('magapp_sso_off')) return false;
    return true;
  } catch { return false; }
}

function App() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [apps, setApps] = useState<AppItem[]>([]);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [subscriptions, setSubscriptions] = useState<number[]>([]);
  const [ticketCount, setTicketCount] = useState<number>(0);
  const [userTickets, setUserTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAutoLogging, setIsAutoLogging] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [windowLogin, setWindowLogin] = useState<string>('');
  const [sessionExpiree, setSessionExpiree] = useState(false);
  toolUsageLogin = windowLogin;
  const [displayName, setDisplayName] = useState<string>('bel.le inconnu.e');
  // Forme de l'annuaire (« MASSON Martin »). `displayName` est reconstruit en
  // « Nom Prénom » par /api/agents/me pour les écrans internes ; c'est celle-ci qu'il
  // faut envoyer quand le nom est enregistré quelque part (demandeur d'un ticket).
  const [displayNameAd, setDisplayNameAd] = useState<string>('');
  const [userEmail, setUserEmail] = useState<string>('');
  const [showSubs, setShowSubs] = useState(false);
  const [mySubs, setMySubs] = useState<{ is_admin: boolean; email: string; subscriptions: { app_id: number; app_name: string; icon?: string; is_maintenance?: boolean; email_alerts: boolean; forced: boolean }[] }>({ is_admin: false, email: '', subscriptions: [] });
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [showTickets, setShowTickets] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [helpContentHtml, setHelpContentHtml] = useState<string | null>(null);
  const [helpLoading, setHelpLoading] = useState(false);
  const [showClosedIncidents, setShowClosedIncidents] = useState(false);
  const [showClosedDemandes, setShowClosedDemandes] = useState(false);
  const [showClosedOthers, setShowClosedOthers] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [healthResults, setHealthResults] = useState<Record<number, 'ok' | 'fail'>>({});
  const [isTesting, setIsTesting] = useState(false);
  const [settings, setSettings] = useState({ show_tickets: true, show_subscriptions: true, show_health_check: true, show_create_buttons: true, show_ideas: true, show_rencontres: true, show_library: false, is_beta_user: false, show_tickets_original: true, show_subscriptions_original: true, show_health_check_original: true, show_create_buttons_original: true, show_ideas_original: true, show_library_original: false, show_rencontres_original: false, show_consommables: true, show_consommables_original: true, show_chat_live: false, show_transcript_manager: false, show_transcript_manager_original: false, show_parapheur: false, show_parapheur_original: false, show_pdf_tools: false, show_pdf_tools_original: false, show_tool_incident: true, show_tool_incident_original: true, show_tool_demande: true, show_tool_demande_original: true, show_tasks: false, show_tasks_original: false, show_notes: false, show_notes_original: false, show_reunions: false, show_reunions_original: false, show_agent_search: false, show_agent_search_original: false, show_virement_credits: false, show_virement_credits_original: false, show_mes_factures: false, show_assistant_finances: false, show_mes_factures_original: false, show_assistant_finances_original: false, show_entretiens_pro: false, show_entretiens_pro_original: false, show_del_ivry: false, show_del_ivry_original: false, show_mes_conges: false, show_mes_conges_original: false, show_sdsi: false, show_sdsi_original: false, show_datagouv: false, show_datagouv_original: false });
  const [hasRencontresAccess, setHasRencontresAccess] = useState(false);
  const [hasConsommablesAccess, setHasConsommablesAccess] = useState(false);
  const [activeVersion, setActiveVersion] = useState<{ id: number; version_number: string; release_notes_html: string; release_date: string } | null>(null);
  const [allVersions, setAllVersions] = useState<{ id: number; version_number: string; release_notes_html: string; release_date: string; is_active: boolean }[]>([]);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [showCreateTicket, setShowCreateTicket] = useState(false);
  const [ticketType, setTicketType] = useState<'incident' | 'demande'>('incident');
  const [publishedForms, setPublishedForms] = useState<RequestForm[]>([]);
  const [showFormChooser, setShowFormChooser] = useState(false);
  const [activeForm, setActiveForm] = useState<RequestForm | null>(null);
  const [formAnswers, setFormAnswers] = useState<Record<string, any>>({});
  const [submittingForm, setSubmittingForm] = useState(false);
  const [requestFormServiceTree, setRequestFormServiceTree] = useState<ServiceDirectionDef[]>([]);
  const [ticketTitle, setTicketTitle] = useState('');
  const [ticketDescription, setTicketDescription] = useState('');
  const [ticketPhone, setTicketPhone] = useState('');
  const [isCreatingTicket, setIsCreatingTicket] = useState(false);
  const [showCreateIdea, setShowCreateIdea] = useState(false);
  const [showMyIdeas, setShowMyIdeas] = useState(false);
  const [showObservedTickets, setShowObservedTickets] = useState(false);
  const [observedTickets, setObservedTickets] = useState<{glpi_id: number, title: string, status_label: string, date_creation: string, type: string, status: string, solution: string, content: string, requester_name: string, requester_email: string, source: string}[]>([]);
  const [showClosedObserved, setShowClosedObserved] = useState(false);
  const [showRencontres, setShowRencontres] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [showPdfTools, setShowPdfTools] = useState(false);
  const [showAgentSearch, setShowAgentSearch] = useState(false);
  // BETA « Virement de crédits » : réservé aux agents ayant un compte SEDIT Finances (droit de modification)
  const [showVirement, setShowVirement] = useState(false);
  const [virementAllowed, setVirementAllowed] = useState(false);
  const [virementFinances, setVirementFinances] = useState(false); // agent des finances ou administrateur de l'espace de traitement
  // Entretiens professionnels de la Ville : administrateurs (désignation des valideurs) et valideurs désignés
  const [showEp, setShowEp] = useState(false);
  const [epAllowed, setEpAllowed] = useState(false);
  // Lien d'un mail des entretiens professionnels : /?ep=moi | evaluations | auto (mémorisé : le login recharge la page)
  // Adresse dédiée : /ep ou /ep/<vue> (moi | evaluations | equipe | pilotage | backlog…) ouvre directement le module, en plein écran.
  const epDedicated = /^\/ep(\/|$)/i.test(window.location.pathname);
  const [epPending, setEpPending] = useState<string | null>(() => {
    try {
      const m = window.location.pathname.match(/^\/ep(?:\/([\w-]+))?\/?$/i);
      if (m) { const v = m[1] || 'auto'; sessionStorage.setItem('magapp_pending_ep', v); return v; }
      const fromUrl = new URLSearchParams(window.location.search).get('ep');
      if (fromUrl !== null) { sessionStorage.setItem('magapp_pending_ep', fromUrl || 'auto'); return fromUrl || 'auto'; }
      return sessionStorage.getItem('magapp_pending_ep');
    } catch { return null; }
  });
  // BETA « Mes factures » : agents ayant des droits SEDIT (ou un accès partagé)
  const [showMesFactures, setShowMesFactures] = useState(false);
  const [mesFacturesAllowed, setMesFacturesAllowed] = useState(false);
  // BETA « Del-Ivry » : ménage et RGPD de la boîte mail, du poste et du lecteur I: (agents BETA et admins)
  // Lien de notification « /?delivry=<écran> » : ouvre Del-Ivry sur cet écran (analyse terminée).
  const [delIvryVue, setDelIvryVue] = useState<string | null>(() => new URLSearchParams(window.location.search).get('delivry'));
  const [showDelIvry, setShowDelIvry] = useState(() => !!new URLSearchParams(window.location.search).get('delivry'));
  const [delIvryAllowed, setDelIvryAllowed] = useState(false);
  // BETA « Mes congés » (VibeCongés) : seulement les agents qui ont une fiche de congés, même BETA (/api/mes-conges/acces)
  const [showMesConges, setShowMesConges] = useState(false);
  const [mesCongesAllowed, setMesCongesAllowed] = useState(false);
  // « SDSI » (application externe) : publiée → tous ; BETA → agents BETA ou désignés ET membres d'une équipe SDSI (/api/sdsi/acces)
  const [sdsiAllowed, setSdsiAllowed] = useState(false);
  const [sdsiOuverture, setSdsiOuverture] = useState(false);
  // Adresse de SDSI affichée dans la fenêtre du MagApp (null : fenêtre fermée)
  const [sdsiUrl, setSdsiUrl] = useState<string | null>(null);
  // Assistant finances (IA locale) : mêmes droits que « Mes factures »
  const [showAssistantFinances, setShowAssistantFinances] = useState(false);
  // Chatbot data.gouv (BETA) : open data de l'État analysé par l'IA locale
  const [showDataGouv, setShowDataGouv] = useState(false);
  const [assistantFinancesAllowed, setAssistantFinancesAllowed] = useState(false);
  // Lien de notification : /?virement=ID ouvre directement la demande
  const [virementDeepLink, setVirementDeepLink] = useState<number | null>(() => { const v = parseInt(new URLSearchParams(window.location.search).get('virement') || '', 10); return Number.isFinite(v) ? v : null; });
  const [rencontres] = useState<any[]>([]);
  const [myDemandes, setMyDemandes] = useState<any[]>([]);
  const [rencontreSuiviIdx, setRencontreSuiviIdx] = useState<number | null>(null);
  const [suiviList, setSuiviList] = useState<any[]>([]);
  const [_tiles, setTiles] = useState<any[]>([]);
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaDescription, setIdeaDescription] = useState('');
  const [ideaAttachments, setIdeaAttachments] = useState<File[]>([]);
  const [ticketAttachments, setTicketAttachments] = useState<File[]>([]);
  const [isIncidentGeneral, setIsIncidentGeneral] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [showIncidentSelector, setShowIncidentSelector] = useState(false);
  const [highPriorityIncidents, setHighPriorityIncidents] = useState<{glpi_id: number, title: string, status_label: string, date_creation: string}[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<number | null>(null);
  const [isCreatingIdea, setIsCreatingIdea] = useState(false);
  const [showConsumables, setShowConsumables] = useState(false);
  const [showPretRequest, setShowPretRequest] = useState(false);
  
  // Library states
  const [showLibrary, setShowLibrary] = useState(false);
  const [libraryTab, setLibraryTab] = useState<'public' | 'technical'>('public');
  const [selectedAppDocs, setSelectedAppDocs] = useState<AppDoc[]>([]);
  const [selectedAppForDocs, setSelectedAppForDocs] = useState<AppItem | null>(null);
  const [activeDoc, setActiveDoc] = useState<AppDoc | null>(null);
  const [showDocViewer, setShowDocViewer] = useState(false);
  const [docRating, setDocRating] = useState<number>(0);
  const [isRecordingInteraction, setIsRecordingInteraction] = useState(false);
  const [userIdeas, setUserIdeas] = useState<{id: number, title: string, description: string, status: string, admin_response: string, created_at: string}[]>([]);
  const [modalConfig, setModalConfig] = useState<{
    isOpen: boolean,
    type: 'info' | 'confirm' | 'prompt' | 'error' | 'success',
    title: string,
    message: string,
    onConfirm: (val?: string) => void,
    defaultValue?: string,
    placeholder?: string,
    confirmLabel?: string,
    cancelLabel?: string
  }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: '',
    onConfirm: () => {}
  });

  const [showTicketDetail, setShowTicketDetail] = useState(false);
  const [selectedTicketData, setSelectedTicketData] = useState<any>(null);
  const [ticketComments, setTicketComments] = useState<any[]>([]);
  const [newComment, setNewComment] = useState('');
  const [isAddingComment, setIsAddingComment] = useState(false);
  const [isClosingTicket, setIsClosingTicket] = useState(false);
  // Clôture par le demandeur : commentaire de clôture facultatif, saisi avant de confirmer.
  const [closeForm, setCloseForm] = useState<{ open: boolean; text: string }>({ open: false, text: '' });

  const { isDark, toggleTheme } = useTheme();
  const apiBase = `/api`; // Utiliser le proxy Vite pour les données
  // Application mise en avant (bannière), configurée dans DSI Hub /admin/magapp > Paramètres
  const [promo, setPromo] = useState<{ enabled: boolean; url: string; badge: string; title: string; text: string; cta: string; logo_url: string } | null>(null);
  // Bandeau d'actualité permanent, configuré dans DSI Hub /admin/magapp > Paramètres
  const [newsBanner, setNewsBanner] = useState<{ message: string; link_url: string; link_label: string; level: string; scrolling: boolean; height?: number; forum_enabled?: boolean; forum_title?: string; forum_count?: number } | null>(null);
  // Forum de crise : ouvert/fermé et épinglé/flottant mémorisés par navigateur (bonus de confort, jamais bloquant)
  const lsGet = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
  const lsSet = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* ignore */ } };
  const [showForum, setShowForumState] = useState(() => lsGet('magapp_forum_open'));
  const [forumPinned, setForumPinnedState] = useState(() => lsGet('magapp_forum_pinned'));
  const setShowForum = (v: boolean) => { setShowForumState(v); lsSet('magapp_forum_open', v); };
  const setForumPinned = (v: boolean) => { setForumPinnedState(v); lsSet('magapp_forum_pinned', v); };
  const [viewportW, setViewportW] = useState(() => window.innerWidth);
  useEffect(() => {
    if (!windowLogin) { setMesFacturesAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    axios.get('/api/magapp/mes-factures/access', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setMesFacturesAllowed(!!r.data?.allowed))
      .catch(() => setMesFacturesAllowed(false));
  }, [windowLogin]);

  useEffect(() => {
    if (!windowLogin) { setDelIvryAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    axios.get('/api/del-ivry/access', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setDelIvryAllowed(!!r.data?.allowed))
      .catch(() => setDelIvryAllowed(false));
  }, [windowLogin]);

  useEffect(() => {
    if (!windowLogin) { setSdsiAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    axios.get('/api/sdsi/acces', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setSdsiAllowed(!!r.data?.allowed))
      .catch(() => setSdsiAllowed(false));
  }, [windowLogin]);

  // Ouvre SDSI dans une fenêtre du MagApp, avec un jeton court (2 minutes) : SDSI est servi sous /sdsi/
  // du domaine du MagApp, donc en HTTPS et sans nouvelle connexion.
  const ouvrirSdsi = async (chemin?: string) => {
    if (sdsiOuverture) return;
    setSdsiOuverture(true);
    try {
      const token = localStorage.getItem('token') || '';
      const r = await axios.get('/api/sdsi/session', { headers: { Authorization: `Bearer ${token}` }, params: chemin ? { chemin } : {} });
      setSdsiUrl(r.data.url);
    } catch (e) {
      const message = axios.isAxiosError(e) ? (e.response?.data as { message?: string } | undefined)?.message : undefined;
      alert(message || 'Impossible d’ouvrir SDSI pour le moment.');
    } finally {
      setSdsiOuverture(false);
    }
  };

  // Lien direct vers une page SDSI (`/?sdsi=/sdsi/campagnes/2`, renvoyé par le nginx du MagApp) : la fenêtre
  // SDSI s'ouvre sur cette page dès que l'agent est connecté et autorisé. Numéro mémorisé pendant la connexion.
  const [sdsiDeepLink, setSdsiDeepLink] = useState<string | null>(() => {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('sdsi');
      if (fromUrl && fromUrl.startsWith('/')) {
        sessionStorage.setItem('magapp_pending_sdsi', fromUrl);
        window.history.replaceState(null, '', window.location.pathname);
        return fromUrl;
      }
      return sessionStorage.getItem('magapp_pending_sdsi');
    } catch { return null; }
  });
  useEffect(() => {
    if (!sdsiDeepLink || !windowLogin || !sdsiAllowed) return;
    try { sessionStorage.removeItem('magapp_pending_sdsi'); } catch { /* ignore */ }
    const chemin = sdsiDeepLink;
    setSdsiDeepLink(null);
    ouvrirSdsi(chemin);
  }, [sdsiDeepLink, windowLogin, sdsiAllowed]);

  // Échap ferme la fenêtre SDSI
  useEffect(() => {
    if (!sdsiUrl) return;
    const surTouche = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setSdsiUrl(null); };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [sdsiUrl]);

  useEffect(() => {
    if (!windowLogin) { setMesCongesAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    axios.get('/api/mes-conges/acces', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setMesCongesAllowed(!!r.data?.allowed))
      .catch(() => setMesCongesAllowed(false));
  }, [windowLogin]);

  useEffect(() => {
    if (!windowLogin) { setAssistantFinancesAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    axios.get('/api/assistant-finances/access', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setAssistantFinancesAllowed(!!r.data?.allowed))
      .catch(() => setAssistantFinancesAllowed(false));
  }, [windowLogin]);

  useEffect(() => {
    if (!windowLogin) { setEpAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    const headers = { Authorization: `Bearer ${token}` };
    // Administrateur / valideur (Ville), ou agent / évaluateur d'un entretien existant (module DSI : mêmes tables)
    Promise.all([
      axios.get('/api/ep-ville/me', { headers }).then(r => !!(r.data?.isAdmin || r.data?.isPilotage || r.data?.isValideur)).catch(() => false),
      axios.get('/api/entretiens/me', { headers }).then(r => !!(r.data?.entretien || r.data?.isEvaluator)).catch(() => false),
      // Valideur d'agents dans la base des agents à évaluer (classeur RH) : il a des entretiens à conduire
      axios.get('/api/ep-base/me', { headers }).then(r => !!r.data?.isValideur).catch(() => false),
    ]).then(([ville, dsi, base]) => { setEpAllowed(ville || dsi || base); if ((ville || dsi || base || getActAs()) && epPending) setShowEp(true); });
  }, [windowLogin]);

  // « Virement de crédits » : proposé seulement aux agents ayant un droit de modification budgétaire dans SEDIT
  useEffect(() => {
    if (!windowLogin) { setVirementAllowed(false); return; }
    const token = localStorage.getItem('token') || '';
    axios.get('/api/magapp/virement-credits/access', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { setVirementAllowed(!!r.data?.allowed); setVirementFinances(!!r.data?.traitement?.canManage); if (r.data?.allowed && virementDeepLink) setShowVirement(true); })
      .catch(() => setVirementAllowed(false));
  }, [windowLogin]);

  // Lien d'un mail de validation de service fait : `/?sf=<id>` (aucun token dans le lien). On mémorise l'id (le login recharge la page, le SSO peut
  // rediriger) ; une fois identifié par MagApp, le backend vérifie que l'agent est bien le vérificateur désigné et renvoie la page de validation.
  const [sfPending, setSfPending] = useState<number | null>(() => {
    try {
      const fromUrl = parseInt(new URLSearchParams(window.location.search).get('sf') || '', 10);
      if (Number.isFinite(fromUrl)) { sessionStorage.setItem('magapp_pending_sf', String(fromUrl)); return fromUrl; }
      const stored = parseInt(sessionStorage.getItem('magapp_pending_sf') || '', 10);
      return Number.isFinite(stored) ? stored : null;
    } catch { return null; }
  });
  const [sfError, setSfError] = useState('');
  useEffect(() => {
    if (!sfPending || !windowLogin) return;
    const token = localStorage.getItem('token') || '';
    axios.post(`/api/magapp/service-fait/${sfPending}/open`, {}, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => {
        sessionStorage.removeItem('magapp_pending_sf');
        if (r.data?.url) window.location.replace(r.data.url);
      })
      .catch(e => setSfError(e.response?.data?.message || 'Impossible d’ouvrir cette demande de validation.'));
  }, [sfPending, windowLogin]);
  const leaveSf = () => { sessionStorage.removeItem('magapp_pending_sf'); setSfPending(null); setSfError(''); window.history.replaceState(null, '', window.location.pathname); };

  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const bannerHeight = Math.min(150, Math.max(28, newsBanner?.height || 56));
  // Panneau forum : épinglé = collé à droite et le contenu de la page est poussé ; flottant = fenêtre au-dessus.
  // Sur petit écran il est toujours flottant, et le bouton du chat ne peut pas être décalé.
  const forumNarrow = viewportW < 900;
  const forumOpen = showForum && !!newsBanner?.forum_enabled;
  const forumDocked = forumOpen && forumPinned && !forumNarrow;
  const forumChatOffset = !forumOpen || forumNarrow ? 0 : (forumDocked ? FORUM_PIN_WIDTH : FORUM_OVERLAY_WIDTH);
  useEffect(() => {
    const load = () => fetch('/api/magapp/news-banner').then(r => r.ok ? r.json() : null).then(d => setNewsBanner(d && d.enabled ? d : null)).catch(() => {});
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    fetch('/api/magapp/promotion').then(r => r.ok ? r.json() : null).then(d => setPromo(d && d.enabled ? d : null)).catch(() => setPromo(null));
  }, []);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        // Retour de la connexion Windows (NTLM) : ?sso=<code à usage unique> ou ?sso=echec.
        const ssoParam = new URLSearchParams(window.location.search).get('sso');
        if (ssoParam) {
          const params = new URLSearchParams(window.location.search);
          params.delete('sso');
          const rest = params.toString();
          window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
        }
        if (ssoParam && ssoParam !== 'echec') {
          try {
            const r = await axios.post('/api/auth/magapp-sso', { code: ssoParam });
            const { user, accessToken } = r.data;
            const resolvedEmail = user.email && user.email.trim() !== '' ? user.email : `${user.username}@ivry94.fr`;
            const stored = JSON.stringify({ username: user.username, displayName: user.displayName || user.username, email: resolvedEmail, sso: true, sso_at: Date.now() });
            // Session gardée sur le poste (le stockage du navigateur est propre à chaque session Windows) :
            // les visites suivantes ne repassent pas par NTLM pendant SSO_KEEP_MS. Pas de rechargement de page.
            sessionStorage.setItem('magapp_user', stored);
            localStorage.setItem('magapp_user', stored);
            localStorage.setItem('token', accessToken);
            localStorage.setItem('user', JSON.stringify(user));
          } catch { /* code expiré ou refusé : mire de connexion */ }
        }
        // Session Windows gardée trop ancienne : on revérifie auprès de l'AD (NTLM, sans rien demander).
        try {
          const kept = JSON.parse(localStorage.getItem('magapp_user') || 'null');
          if (kept?.sso && (!kept.sso_at || Date.now() - kept.sso_at > SSO_KEEP_MS) && !sessionStorage.getItem('magapp_user')) {
            localStorage.removeItem('magapp_user');
          }
        } catch { /* ignore */ }

        // Vérifier la session temporaire
        let sessionUser = sessionStorage.getItem('magapp_user');
        // Session mémorisée ("Se souvenir de moi") : user conservé dans
        // localStorage entre deux ouvertures du navigateur
        if (!sessionUser) {
          sessionUser = localStorage.getItem('magapp_user');
        }
        // Session refusée par le serveur : on l'oublie, puis connexion Windows ou mire de connexion (ci-dessous).
        if (sessionUser && await sessionRefusee()) {
          clearActAs();
          oublierSession();
          setSessionExpiree(true);
          sessionUser = null;
        }
        if (sessionUser) {
          const user = JSON.parse(sessionUser);
          const resolvedEmail = user.email && user.email.trim() !== '' ? user.email : `${user.username}@ivry94.fr`;
          setWindowLogin(user.username);
          setDisplayName(user.displayName);
          setDisplayNameAd(user.displayNameAd || user.displayName || '');
          setUserEmail(resolvedEmail);
          setIsLoggedIn(true);
          setIsAutoLogging(false);
          // Ancienne session (ou profil sans nom) : on résout le vrai nom
          // (prénom nom) via AD / RH Studio pour l'en-tête « Bienvenue, … ».
          if (!user.displayName || user.displayName === user.username) {
            try {
              const token = localStorage.getItem('token') || '';
              const r = await axios.get('/api/agents/me', { headers: { Authorization: `Bearer ${token}` } });
              if (r.data?.displayName) {
                setDisplayName(r.data.displayName);
                user.displayName = r.data.displayName;
                const formeAnnuaire = r.data.displayNameAd || r.data.displayName;
                setDisplayNameAd(formeAnnuaire);
                user.displayNameAd = formeAnnuaire;
                sessionStorage.setItem('magapp_user', JSON.stringify(user));
                if (localStorage.getItem('magapp_user')) localStorage.setItem('magapp_user', JSON.stringify(user));
              }
            } catch { /* on garde le login */ }
          }
          await loadAppData(user.username, resolvedEmail);
          await checkVersions();
          return;
        }

        // Pas de session : connexion Windows automatique (NTLM), sauf retour d'échec ou après « Se déconnecter ».
        if (!ssoParam && shouldTryWindowsLogin()) {
          try {
            const cfg = await axios.get('/api/auth/magapp-sso-config');
            if (cfg.data?.enabled && cfg.data?.url) {
              localStorage.setItem('magapp_sso_url', cfg.data.url); // lu par index.html aux visites suivantes
              sessionStorage.setItem('magapp_sso_tried', '1');
              window.location.href = `${cfg.data.url}/api/auth/magapp-ntlm?retour=${encodeURIComponent(window.location.origin + '/')}`;
              return;
            }
          } catch { /* pas de connexion Windows : mire de connexion */ }
        }

        // Sinon, on demande la connexion (Login.tsx)
        setIsAutoLogging(false);
        setIsLoggedIn(false);
        setLoading(false);
      } catch (error) {
        console.error("Erreur d'authentification", error);
        setIsAutoLogging(false);
        setLoading(false);
      }
    };

    checkAuth();
  }, []);

  // Formulaires de demande paramétrables (Admin Tickets -> "Formulaires de
  // demande" côté DSI Hub) disponibles pour le bouton "Faire une demande".
  useEffect(() => {
    if (!isLoggedIn) return;
    const token = localStorage.getItem('token');
    axios.get('/api/request-forms/published', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => setPublishedForms(res.data || []))
      .catch(() => setPublishedForms([]));
    axios.get('/api/admin/rh/services-tree', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => setRequestFormServiceTree(res.data || []))
      .catch(() => setRequestFormServiceTree([]));
  }, [isLoggedIn]);

  const submitRequestForm = async () => {
    if (!activeForm) return;
    setSubmittingForm(true);
    try {
      const token = localStorage.getItem('token');
      // Les champs "Pièce jointe" contiennent de vrais File côté client — non
      // sérialisables tels quels (et le fichier ne doit pas transiter dans le
      // JSON `answers`). On envoie un résumé {name, size} pour le contenu du
      // ticket, puis on joint les vrais fichiers ci-dessous une fois le
      // ticket créé (même flux que la création manuelle de ticket).
      const serializableAnswers: Record<string, any> = { ...formAnswers };
      for (const f of activeForm.fields_config) {
        if (f.type === 'attachment' && Array.isArray(serializableAnswers[f.key])) {
          serializableAnswers[f.key] = serializableAnswers[f.key].map((file: File) => ({ name: file.name, size: file.size }));
        }
      }
      const res = await axios.post(`/api/request-forms/${activeForm.id}/submit`, { answers: serializableAnswers }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const createdTicketId = res.data.ticket_id;
      if (createdTicketId) {
        for (const f of activeForm.fields_config) {
          if (f.type !== 'attachment') continue;
          const files: File[] = Array.isArray(formAnswers[f.key]) ? formAnswers[f.key] : [];
          for (const file of files) {
            try {
              const fd = new FormData();
              fd.append('file', file);
              await axios.post(`/api/tickets/${createdTicketId}/attachments`, fd, {
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' }
              });
            } catch (uploadErr) {
              console.error('Erreur upload pièce jointe:', uploadErr);
            }
          }
        }
      }
      setActiveForm(null);
      setFormAnswers({});
      setModalConfig({
        isOpen: true,
        type: 'success',
        title: 'Demande envoyée',
        message: `Votre demande a été créée avec succès.\nNuméro : ${res.data.ticket_id}`,
        onConfirm: () => setModalConfig((prev) => ({ ...prev, isOpen: false }))
      });
    } catch (e) {
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: (axios.isAxiosError(e) && e.response?.data?.message) || 'Impossible d\'envoyer la demande.',
        onConfirm: () => setModalConfig((prev) => ({ ...prev, isOpen: false }))
      });
    } finally {
      setSubmittingForm(false);
    }
  };

  const openLibrary = async (app: AppItem) => {
    setSelectedAppForDocs(app);
    setLibraryTab('public');
    try {
      const token = localStorage.getItem('token');
      const response = await axios.get(`/api/magapp/apps/${app.id}/docs`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      setSelectedAppDocs(response.data);
      setShowLibrary(true);
    } catch (error) {
      console.error('Error fetching docs:', error);
    }
  };

  const openDoc = async (doc: AppDoc) => {
    setActiveDoc(doc);
    setShowDocViewer(true);
    setDocRating(0);
    // Record view
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
      await axios.post(`/api/magapp/docs/${doc.id}/interaction`, { type: 'view' }, { headers });
    } catch (error) {
      console.error('Error recording view:', error);
    }
  };

  const submitRating = async (rating: number) => {
    if (!activeDoc) return;
    setIsRecordingInteraction(true);
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
      await axios.post(`/api/magapp/docs/${activeDoc.id}/interaction`, { type: 'rating', rating }, { headers });
      setDocRating(rating);
      setTimeout(() => {
        setIsRecordingInteraction(false);
      }, 2000);
    } catch (error) {
      console.error('Error recording rating:', error);
      setIsRecordingInteraction(false);
    }
  };

  const loadAppData = async (username: string, email: string) => {
    try {
      setLoading(true);
      
      // timeout 15s : une requête lente ne doit jamais figer la page indéfiniment
      const fetchSafe = async (url: string, defaultValue: any) => {
        try {
          const token = localStorage.getItem('token');
          const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
          const res = await axios.get(url, { headers, timeout: 15000 });
          return res.data;
        } catch (e) {
          console.error(`Erreur lors du fetch de ${url}:`, e);
          return defaultValue;
        }
      };

      // 1) Données ESSENTIELLES (bloquantes) : on affiche dès qu'elles sont là
      const [cats, appsData, favs, settingsData, tilesData] = await Promise.all([
        fetchSafe(`${apiBase}/magapp/categories`, []),
        fetchSafe(`${apiBase}/magapp/apps`, []),
        fetchSafe(`${apiBase}/magapp/favorites?username=${username}`, []),
        fetchSafe(`${apiBase}/magapp/settings?username=${encodeURIComponent(username)}${email ? '&email=' + encodeURIComponent(email) : ''}`, { show_tickets: true, show_subscriptions: true, show_health_check: true, show_create_buttons: true, show_ideas: true, show_rencontres: true, is_beta_user: false, show_tickets_original: true, show_subscriptions_original: true, show_health_check_original: true, show_create_buttons_original: true, show_ideas_original: true, show_chat_live: false, show_transcript_manager: false, show_transcript_manager_original: false, show_parapheur: false, show_parapheur_original: false, show_pdf_tools: false, show_pdf_tools_original: false, show_tool_incident: true, show_tool_incident_original: true, show_tool_demande: true, show_tool_demande_original: true, show_tasks: false, show_tasks_original: false, show_notes: false, show_notes_original: false, show_reunions: false, show_reunions_original: false, show_agent_search: false, show_agent_search_original: false, show_virement_credits: false, show_virement_credits_original: false, show_mes_factures: false, show_assistant_finances: false, show_mes_factures_original: false, show_assistant_finances_original: false, show_entretiens_pro: false, show_entretiens_pro_original: false, show_mes_conges: false, show_mes_conges_original: false, show_sdsi: false, show_sdsi_original: false, show_datagouv: false, show_datagouv_original: false }),
        fetchSafe(`${apiBase}/tiles`, [])
      ]);

      setCategories((cats || []).sort((a: Category, b: Category) => (a.display_order || 0) - (b.display_order || 0)));
      setApps((appsData || []).sort((a: AppItem, b: AppItem) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })));
      setFavorites(favs);
      setSettings({...settingsData, is_beta_user: settingsData.is_beta_user || false, show_tickets_original: settingsData.show_tickets_original ?? settingsData.show_tickets, show_subscriptions_original: settingsData.show_subscriptions_original ?? settingsData.show_subscriptions, show_health_check_original: settingsData.show_health_check_original ?? settingsData.show_health_check, show_create_buttons_original: settingsData.show_create_buttons_original ?? settingsData.show_create_buttons, show_ideas_original: settingsData.show_ideas_original ?? settingsData.show_ideas, show_rencontres_original: settingsData.show_rencontres_original ?? settingsData.show_rencontres, show_consommables_original: settingsData.show_consommables_original ?? settingsData.show_consommables ?? true, show_chat_live: settingsData.show_chat_live ?? false, show_transcript_manager: settingsData.show_transcript_manager ?? false, show_transcript_manager_original: settingsData.show_transcript_manager_original ?? false, show_parapheur: settingsData.show_parapheur ?? false, show_parapheur_original: settingsData.show_parapheur_original ?? false, show_pdf_tools: settingsData.show_pdf_tools ?? false, show_pdf_tools_original: settingsData.show_pdf_tools_original ?? false, show_tool_incident: settingsData.show_tool_incident ?? true, show_tool_incident_original: settingsData.show_tool_incident_original ?? true, show_tool_demande: settingsData.show_tool_demande ?? true, show_tool_demande_original: settingsData.show_tool_demande_original ?? true, show_tasks: settingsData.show_tasks ?? false, show_tasks_original: settingsData.show_tasks_original ?? false, show_notes: settingsData.show_notes ?? false, show_notes_original: settingsData.show_notes_original ?? false, show_reunions: settingsData.show_reunions ?? false, show_reunions_original: settingsData.show_reunions_original ?? false, show_agent_search: settingsData.show_agent_search ?? false, show_agent_search_original: settingsData.show_agent_search_original ?? false, show_virement_credits: settingsData.show_virement_credits ?? false, show_virement_credits_original: settingsData.show_virement_credits_original ?? false, show_mes_factures: settingsData.show_mes_factures ?? false, show_assistant_finances: settingsData.show_assistant_finances ?? false, show_mes_factures_original: settingsData.show_mes_factures_original ?? false, show_assistant_finances_original: settingsData.show_assistant_finances_original ?? false, show_entretiens_pro: settingsData.show_entretiens_pro ?? false, show_entretiens_pro_original: settingsData.show_entretiens_pro_original ?? false, show_del_ivry: settingsData.show_del_ivry ?? false, show_del_ivry_original: settingsData.show_del_ivry_original ?? false, show_mes_conges: settingsData.show_mes_conges ?? false, show_mes_conges_original: settingsData.show_mes_conges_original ?? false, show_sdsi: settingsData.show_sdsi ?? false, show_sdsi_original: settingsData.show_sdsi_original ?? false, show_datagouv: settingsData.show_datagouv ?? false, show_datagouv_original: settingsData.show_datagouv_original ?? false});
      setHasRencontresAccess(settingsData.has_rencontres_access || false);
      setHasConsommablesAccess(settingsData.has_consumables_access || false);
      setTiles((tilesData || []).sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0)));

      // 2) Données SECONDAIRES (tickets, abonnements) : en arrière-plan, sans bloquer l'affichage
      if (email) {
        fetchSafe(`${apiBase}/tickets/?requester_email=${encodeURIComponent(email)}&limit=200`, [])
          .then((tickets: any) => {
            setTicketCount(tickets?.data?.filter((t: Ticket) => !['6','7','8'].includes(String(t.status.id)))?.length || 0);
            setUserTickets(tickets?.data || []);
          });
        fetchSafe(`${apiBase}/magapp/user-subscriptions?email=${email}`, [])
          .then((subs: any) => setSubscriptions(subs || []));
      }
    } catch (error) {
      console.error("Erreur globale de chargement des données", error);
    } finally {
      setLoading(false);
    }
  };

  // Fetch versions and check if user has seen the active one
  const checkVersions = async () => {
    try {
      const versionsRes = await axios.get(`${apiBase}/magapp/versions`);
      const versions = versionsRes.data;
      setAllVersions(versions);
      const active = versions.find((v: any) => v.is_active);
      if (active) {
        setActiveVersion(active);
        // Check if user has seen this version
        const token = localStorage.getItem('token');
        if (token) {
          try {
            const prefRes = await axios.get(`${apiBase}/magapp/user-version`, {
              headers: { 'Authorization': `Bearer ${token}` }
            });
            const pref = prefRes.data;
            if (!pref.last_seen_version_id || pref.last_seen_version_id !== active.id) {
              setShowWhatsNew(true);
            }
          } catch {
            // If API fails (no token etc), show the modal anyway
            setShowWhatsNew(true);
          }
        }
      }
    } catch (e) {
      console.error('Erreur chargement versions', e);
    }
  };

  const handleWhatsNewDismiss = async (markAsSeen: boolean) => {
    setShowWhatsNew(false);
    if (markAsSeen && activeVersion) {
      const token = localStorage.getItem('token');
      if (token) {
        try {
          await axios.post(`${apiBase}/magapp/user-version`, { version_id: activeVersion.id }, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
        } catch (e) {
          console.error('Erreur enregistrement version vue', e);
        }
      }
    }
  };

  // Load my demandes when modal opens
  useEffect(() => {
    if (showRencontres && userEmail) {
      const loadMyDemandes = async () => {
        try {
          const res = await axios.get(`${apiBase}/magapp/my-demandes?email=${encodeURIComponent(userEmail)}`);
          setMyDemandes(res.data || []);
        } catch (e) {
          console.error('Erreur chargement mes demandes:', e);
          setMyDemandes([]);
        }
      };
      loadMyDemandes();
    } else if (showRencontres) {
      setMyDemandes([]);
    }
  }, [showRencontres]);

  // Load suivi when clicking on suivi button
  useEffect(() => {
    if (rencontreSuiviIdx !== null && rencontres[rencontreSuiviIdx]) {
      const loadSuivi = async () => {
        try {
          const token = localStorage.getItem('token');
          const rencontreId = rencontres[rencontreSuiviIdx].id;
          const res = await axios.get(`${apiBase}/rencontres-budgetaires/${rencontreId}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          setSuiviList(res.data?.suivi || []);
        } catch (e) {
          console.error('Erreur chargement suivi:', e);
          setSuiviList([]);
        }
      };
      loadSuivi();
    } else {
      setSuiviList([]);
    }
  }, [rencontreSuiviIdx]);

  // Chargement des abonnements détaillés à l'ouverture de « Mes abonnements »
  // (déclaré AVANT les retours anticipés pour respecter les règles des hooks).
  useEffect(() => {
    if (!showSubs) return;
    const load = async () => {
      setLoadingSubs(true);
      try {
        const token = localStorage.getItem('token') || '';
        const res = await axios.get(`${apiBase}/magapp/my-subscriptions?email=${encodeURIComponent(userEmail || '')}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        setMySubs(res.data || { is_admin: false, email: '', subscriptions: [] });
      } catch (e) {
        console.error('Erreur chargement abonnements', e);
        setMySubs({ is_admin: false, email: userEmail, subscriptions: [] });
      } finally { setLoadingSubs(false); }
    };
    load();
  }, [showSubs, userEmail]);

  const toggleFavorite = async (e: React.MouseEvent, appId: number) => {
    e.preventDefault();
    e.stopPropagation();
    const isFav = favorites.includes(appId);
    try {
      if (isFav) {
        await axios.delete(`${apiBase}/magapp/favorites?username=${windowLogin}&app_id=${appId}`);
        setFavorites(prev => prev.filter(id => id !== appId));
      } else {
        await axios.post(`${apiBase}/magapp/favorites`, { username: windowLogin, app_id: appId });
        setFavorites(prev => [...prev, appId]);
      }
    } catch (err) {
      console.error("Erreur favoris", err);
    }
  };

  const handleLogout = () => {
    clearActAs();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('magapp_user');
    sessionStorage.removeItem('magapp_user');
    sessionStorage.removeItem('sso_attempted');
    // Après une déconnexion volontaire : mire de connexion, plus de connexion Windows automatique
    // (jusqu'à la prochaine connexion réussie depuis la mire).
    localStorage.setItem('magapp_sso_off', '1');
    setIsLoggedIn(false);
    setWindowLogin('');
    setDisplayName('bel.le inconnu.e');
    setDisplayNameAd('');
  };

  // Lien des mails de tickets : `/?ticket=<n°>` ouvre directement la fiche du ticket. On mémorise
  // le numéro (la connexion peut recharger la page ou passer par le SSO) et on l'ouvre une fois identifié.
  // Hooks déclarés AVANT les `return` anticipés ci-dessous (règle des hooks React) ; la fonction
  // d'ouverture, définie plus bas, est transmise par une ref.
  const openTicketRef = React.useRef<((id: number) => void) | null>(null);
  const [ticketDeepLink, setTicketDeepLink] = useState<number | null>(() => {
    try {
      const fromUrl = parseInt(new URLSearchParams(window.location.search).get('ticket') || '', 10);
      if (Number.isFinite(fromUrl) && fromUrl > 0) { sessionStorage.setItem('magapp_pending_ticket', String(fromUrl)); return fromUrl; }
      const stored = parseInt(sessionStorage.getItem('magapp_pending_ticket') || '', 10);
      return Number.isFinite(stored) && stored > 0 ? stored : null;
    } catch { return null; }
  });
  useEffect(() => {
    const open = openTicketRef.current;
    if (!ticketDeepLink || !windowLogin || !isLoggedIn || loading || !open) return;
    try { sessionStorage.removeItem('magapp_pending_ticket'); } catch { /* ignore */ }
    if (window.location.search.includes('ticket=')) {
      try { window.history.replaceState(null, '', window.location.pathname); } catch { /* ignore */ }
    }
    const id = ticketDeepLink;
    setTicketDeepLink(null);
    open(id);
  }, [ticketDeepLink, windowLogin, isLoggedIn, loading]);

  if (!isLoggedIn) {
    return <Login isAutoLogging={isAutoLogging} sessionExpiree={sessionExpiree} />;
  }

  if (sfPending) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f1f5f9', padding: 20 }}>
        <div style={{ background: '#fff', borderRadius: 16, padding: '28px 32px', maxWidth: 460, width: '100%', boxShadow: '0 10px 30px rgba(0,0,0,.08)', textAlign: 'center' }}>
          <img src={logoDsiHub} alt="DSI" style={{ height: 50, marginBottom: 12 }} />
          <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem', color: '#1e293b' }}>Validation du service fait</h2>
          {sfError ? (
            <>
              <p style={{ color: '#b91c1c', fontSize: '0.92rem', lineHeight: 1.5 }}>{sfError}</p>
              <button onClick={leaveSf} style={{ marginTop: 8, padding: '10px 18px', border: 'none', borderRadius: 10, background: '#0078a4', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Aller au Magasin d'Applications</button>
            </>
          ) : <p style={{ color: '#64748b', fontSize: '0.92rem' }}>Ouverture de votre demande de validation…</p>}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: '#0078a4' }}>
        <Loader2 className="loading-spinner" size={48} />
      </div>
    );
  }

  const appsVisible = apps.filter(app => app.present_magapp === 'oui');

  const filteredApps = appsVisible.filter(app => 
    app.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (app.description && app.description.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const favoriteApps = appsVisible.filter(app => favorites.includes(app.id));

  const appsByCategory: Record<number, AppItem[]> = {};
  filteredApps.forEach(app => {
    for (const cat of new Set([app.category_id, ...(app.extra_category_ids || [])])) {
      if (!appsByCategory[cat]) {
        appsByCategory[cat] = [];
      }
      appsByCategory[cat].push(app);
    }
  });

  const handleAppClick = async (app: AppItem) => {
    if (isUniversalSession()) return;
    try {
      await axios.post(`${apiBase}/magapp/clicks`, {
        app_id: app.id,
        username: windowLogin || 'Anonyme'
      }, { headers: trackingHeaders() });
    } catch (error) {
      console.error("Erreur de tracking", error);
    }
  };

  const handleOpenTranscript = async () => {
    try {
      const token = localStorage.getItem('token') || '';
      const res = await axios.post('/api/auth/magapp-transcript-access', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const url = res.data?.url;
      if (!url) throw new Error('URL manquante');
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      console.error("Erreur d'ouverture du Transcript Manager", error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Transcript Manager',
        message: "Impossible d'ouvrir votre Transcript Manager. Vérifiez votre session.",
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  const handleOpenParapheur = async () => {
    try {
      const token = localStorage.getItem('token') || '';
      const res = await axios.post('/api/auth/magapp-parapheur-access', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const url = res.data?.url;
      if (!url) throw new Error('URL manquante');
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      console.error("Erreur d'ouverture du Parapheur", error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Parapheur',
        message: "Impossible d'ouvrir le parapheur électronique. Vérifiez votre session.",
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  const handleOpenTasks = async () => {
    try {
      const token = localStorage.getItem('token') || '';
      const res = await axios.post('/api/auth/magapp-tasks-access', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const url = res.data?.url;
      if (!url) throw new Error('URL manquante');
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      console.error("Erreur d'ouverture de Mes tâches", error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Mes tâches',
        message: "Impossible d'ouvrir vos tâches. Vérifiez votre session.",
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  const handleOpenNotes = async () => {
    try {
      const token = localStorage.getItem('token') || '';
      const res = await axios.post('/api/auth/magapp-notes-access', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const url = res.data?.url;
      if (!url) throw new Error('URL manquante');
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      console.error("Erreur d'ouverture de Mes notes IA", error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Mes notes IA',
        message: "Impossible d'ouvrir vos notes IA. Vérifiez votre session.",
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  const handleOpenReunions = async () => {
    try {
      const token = localStorage.getItem('token') || '';
      const res = await axios.post('/api/auth/magapp-reunions-access', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const url = res.data?.url;
      if (!url) throw new Error('URL manquante');
      window.open(url, '_blank', 'noopener');
    } catch (error) {
      console.error("Erreur d'ouverture de Mes réunions", error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Mes réunions',
        message: "Impossible d'ouvrir vos réunions. Vérifiez votre session.",
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  const handleOpenHelp = async () => {
    setShowHelp(true);
    if (helpContentHtml !== null || helpLoading) return;
    setHelpLoading(true);
    try {
      const res = await axios.get('/api/page-help', { params: { page: '/magapp' } });
      setHelpContentHtml(res.data?.content_html || "<p>Aucune aide disponible pour l'instant.</p>");
    } catch (error) {
      console.error("Erreur de chargement de l'aide", error);
      setHelpContentHtml("<p>Aide momentanément indisponible. Réessayez plus tard.</p>");
    } finally {
      setHelpLoading(false);
    }
  };

  const handleHealthCheck = async () => {
    setIsTesting(true);
    try {
      const res = await axios.post(`${apiBase}/magapp/health-check`);
      setHealthResults(res.data.results || {});
    } catch (error) {
      console.error("Erreur lors du test des applications", error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur de test',
        message: 'Erreur lors du test de connectivité des applications.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleCreateTicket = async () => {
    if (!ticketTitle.trim() || !ticketDescription.trim()) return;
    
    setIsCreatingTicket(true);
    try {
      const token = localStorage.getItem('token');
      const isGeneral = ticketType === 'incident' && isIncidentGeneral;
      const blocked = isBlocked;

      let urgency = ticketType === 'incident' ? 3 : 2;
      let impact = ticketType === 'incident' ? 2 : 2;
      let priority = 3;
      if (blocked) { urgency = 4; priority = 4; }
      if (isGeneral) { impact = 4; priority = Math.max(priority, 4); }

      // Le champ "content" est affiché en HTML dans la vue ticket (et dans les
      // emails {{ticket_content}}) : chaque champ est placé sur sa propre ligne,
      // son intitulé en gras (mêmes conventions que les formulaires de demande).
      const escHtml = (s: string | null | undefined) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c] ?? c);
      const metaRows: [string, string][] = [];
      if (ticketPhone) metaRows.push(['Numéro de téléphone pour contact', escHtml(ticketPhone)]);
      metaRows.push(['Demandeur', escHtml(userEmail)]);
      metaRows.push(['Date', escHtml(new Date().toLocaleString('fr-FR'))]);
      const content = (isGeneral ? '<p><strong>[INCIDENT GENERAL]</strong></p>' : '')
        + `<p>${escHtml(ticketDescription).replace(/\n/g, '<br>')}</p>`
        + (metaRows.length > 0
          ? `<div style="margin-top:10px;">${metaRows.map(([label, value]) =>
              `<div style="padding:6px 0;border-bottom:1px solid #e2e8f0;"><strong>${label} :</strong> ${value}</div>`
            ).join('')}</div>`
          : '');

      const response = await axios.post('/api/tickets/', {
        title: ticketTitle,
        content,
        type: ticketType === 'incident' ? 1 : 2,
        urgency,
        impact,
        priority,
        source: 'magapp',
        requester_email: userEmail,
        // Le nom de l'annuaire, pas celui remis en forme pour l'en-tête : c'est lui qui
        // sera le demandeur du ticket (et ce que verra le support).
        requester_name: displayNameAd || displayName,
        requester_phone: ticketPhone || ''
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      const ticketId = response.data.id;
      
      // Upload des pièces jointes (une par une via le module tickets)
      if (ticketId && ticketAttachments.length > 0) {
        for (const file of ticketAttachments) {
          const fd = new FormData();
          fd.append('file', file);
          try {
            await axios.post(`/api/tickets/${ticketId}/attachments`, fd, {
              headers: { Authorization: `Bearer ${token}` }
            });
          } catch (uploadError: any) {
            console.error('[Upload] Erreur upload PJ:', uploadError.response?.data || uploadError.message);
          }
        }
      }
      
      setTicketTitle('');
      setTicketDescription('');
      setTicketPhone('');
      setTicketAttachments([]);
      setIsIncidentGeneral(false);
      setIsBlocked(false);
      setShowCreateTicket(false);
      
      if (ticketId) {
        setModalConfig({
          isOpen: true,
          type: 'success',
          title: ticketType === 'incident' ? 'Incident créé' : 'Demande créée',
          message: `${ticketType === 'incident' ? 'Votre incident' : 'Votre demande'} a été créé avec succès.\nNuméro: ${ticketId}`,
          onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
        });
        
        // Récupérer immédiatement le ticket créé et l'ajouter à la liste
        try {
          const newTicketRes = await axios.get(`/api/tickets/${ticketId}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (newTicketRes.data) {
            setUserTickets(prev => [newTicketRes.data, ...prev]);
          }
        } catch (e) {
          console.error('Erreur fetch nouveau ticket:', e);
        }
        
        const listRes = await axios.get(`${apiBase}/tickets/?requester_email=${encodeURIComponent(userEmail)}&limit=200`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        setTicketCount(listRes.data?.pagination?.total || 0);
      }
    } catch (error: any) {
      console.error('Erreur création ticket:', error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: error.response?.data?.message || 'Erreur lors de la création du ticket.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } finally {
      setIsCreatingTicket(false);
    }
  };

  const handleCreateIdea = async () => {
    if (!ideaTitle.trim()) return;
    
    setIsCreatingIdea(true);
    try {
      // Créer d'abord l'idée
      const response = await axios.post('/api/magapp/ideas', {
        title: ideaTitle,
        description: ideaDescription,
        author_email: userEmail,
        author_name: displayName
      });
      
      const ideaId = response.data?.id;
      
      // Upload des fichiers si présents
      if (ideaId && ideaAttachments.length > 0) {
        const formData = new FormData();
        formData.append('idea_id', ideaId);
        ideaAttachments.forEach(file => {
          formData.append('files', file);
        });
        await axios.post('/api/magapp/ideas/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      }
      
      setIdeaTitle('');
      setIdeaDescription('');
      setIdeaAttachments([]);
      setShowCreateIdea(false);
      
      setModalConfig({
        isOpen: true,
        type: 'success',
        title: 'Idée créée',
        message: 'Votre idée a été soumise avec succès. Elle sera étudiée par notre équipe.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } catch (error: any) {
      console.error('Erreur création idée:', error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: error.response?.data?.message || 'Erreur lors de la création de l\'idée.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } finally {
      setIsCreatingIdea(false);
    }
  };

  const fetchUserIdeas = async () => {
    try {
      const response = await axios.get(`/api/magapp/ideas/user?email=${userEmail}`);
      setUserIdeas(response.data);
    } catch (error) {
      console.error('Erreur chargement idées:', error);
    }
  };

  const fetchObservedTickets = async (includeClosed = false) => {
    try {
      const response = await axios.get(`/api/magapp/observed-tickets?email=${userEmail}&showClosed=${includeClosed}`);
      setObservedTickets(response.data);
    } catch (error) {
      console.error('Erreur chargement tickets observés:', error);
    }
  };

  const handleIncidentClick = async () => {
    try {
      const response = await axios.get('/api/magapp/high-priority-incidents');
      if (response.data && response.data.length > 0) {
        setHighPriorityIncidents(response.data);
        setShowIncidentSelector(true);
      } else {
        setTicketType('incident');
        setShowCreateTicket(true);
      }
    } catch (error) {
      console.error('Erreur chargement incidents haute priorité:', error);
      setTicketType('incident');
      setShowCreateTicket(true);
    }
  };

  const handleSelectExistingIncident = async () => {
    if (!selectedIncidentId) return;
    
    try {
      const token = localStorage.getItem('token');
      const content = `Signalé par ${displayName || userEmail}`;
      await axios.post(`/api/tickets/${selectedIncidentId}/comments`, { content, is_private: 0 }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      setShowIncidentSelector(false);
      setSelectedIncidentId(null);
      
      setModalConfig({
        isOpen: true,
        type: 'success',
        title: 'Signalement enregistré',
        message: `Votre signalement a été ajouté à l'incident #${selectedIncidentId}.`,
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } catch (error: any) {
      console.error('Erreur signalement:', error);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: error.response?.data?.message || 'Erreur lors du signalement.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  const openTicketDetail = async (ticket: any) => {
    setCloseForm({ open: false, text: '' });
    setSelectedTicketData(ticket);
    setShowTicketDetail(true);
    setNewComment('');
    setTicketComments([]);
    const ticketId = ticket.id || ticket.glpi_id;
    if (!ticketId) return;
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/tickets/${ticketId}/comments`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setTicketComments((res.data || []).filter((c: any) => !c.is_private));
    } catch (e) {
      console.error('Erreur chargement commentaires:', e);
      setTicketComments([]);
    }
  };

  // Ouvre le détail d'un ticket lié à une demande de rencontre budgétaire : on n'a
  // que son numéro (r.ticket_glpi), pas d'objet ticket déjà chargé comme pour
  // userTickets/observedTickets, donc on va le chercher d'abord. Accessible même si
  // l'utilisateur n'est ni demandeur ni observateur du ticket (API tickets ouverte à
  // tout utilisateur authentifié) : c'est justement ce qui est demandé ici.
  const openTicketFromDemande = async (ticketId: number | string) => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`${apiBase}/tickets/${ticketId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const t = res.data;
      openTicketDetail({
        ...t,
        requester_name: t.requester?.name,
        requester_email: t.requester?.email,
        status_label: t.status?.label,
      });
    } catch (e) {
      console.error('Erreur chargement ticket:', e);
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: `Impossible de charger le ticket #${ticketId}.`,
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    }
  };

  // Ouverture du ticket demandé par le lien d'un mail (cf. ticketDeepLink, déclaré avant les `return` anticipés).
  openTicketRef.current = openTicketFromDemande;

  const handleCloseTicketFromDetail = async () => {
    const ticketId = selectedTicketData?.id || selectedTicketData?.glpi_id;
    if (!ticketId) return;
    setIsClosingTicket(true);
    try {
      const token = localStorage.getItem('token');
      // Commentaire de clôture du demandeur (facultatif), ajouté avant le changement de statut.
      const closingText = closeForm.text.trim();
      if (closingText) {
        const esc = closingText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
        await axios.post(`/api/tickets/${ticketId}/comments`, {
          content: `<p><strong>Commentaire de clôture :</strong><br>${esc}</p>`, is_private: 0
        }, { headers: { Authorization: `Bearer ${token}` } });
      }
      await axios.post(`/api/tickets/${ticketId}/status`, { status: 6 }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setShowTicketDetail(false);
      setSelectedTicketData(null);
      setCloseForm({ open: false, text: '' });
      setModalConfig({
        isOpen: true,
        type: 'success',
        title: 'Ticket clos',
        message: `Le ticket #${ticketId} a été clos avec succès.`,
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } catch (error) {
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: (error as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Impossible de clore le ticket.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
      setIsClosingTicket(false);
      return;
    }
    try {
      const ticketsRes = await axios.get(`${apiBase}/tickets/?requester_email=${encodeURIComponent(userEmail)}&limit=200`);
      const refreshed = ticketsRes.data?.data || [];
      setUserTickets(refreshed);
      setTicketCount(refreshed.filter((t: Ticket) => !['6','7','8'].includes(String(t.status.id))).length);
    } catch (e) {
      console.error('Erreur rafraîchissement liste tickets:', e);
    } finally {
      setIsClosingTicket(false);
    }
  };

  const handleAddComment = async () => {
    if (!newComment.trim()) return;
    const ticketId = selectedTicketData?.id || selectedTicketData?.glpi_id;
    if (!ticketId) return;
    setIsAddingComment(true);
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/${ticketId}/comments`, {
        content: newComment,
        is_private: 0
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setNewComment('');
      const res = await axios.get(`/api/tickets/${ticketId}/comments`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setTicketComments((res.data || []).filter((c: any) => !c.is_private));
    } catch (error: any) {
      setModalConfig({
        isOpen: true,
        type: 'error',
        title: 'Erreur',
        message: error.response?.data?.message || 'Impossible d\'ajouter le commentaire.',
        onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
      });
    } finally {
      setIsAddingComment(false);
    }
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString('fr-FR');
  };

  const htmlDecode = (str: string | null | undefined): string => {
    if (!str) return '';
    const decoded = str
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#039;/g, "'")
      .replace(/&nbsp;/g, '\u00A0')
      .replace(/&amp;/g, '&');
    // S\u00E9curit\u00E9 : ce contenu (description/solution/commentaires de ticket) vient
    // d'emails import\u00E9s tels quels (Outlook/Word ajoutent souvent <base href="...">).
    // Inject\u00E9 via dangerouslySetInnerHTML, un <base> prend effet sur TOUTE la page
    // (pas seulement le fragment) et d\u00E9tourne la r\u00E9solution des liens/appels relatifs.
    // Les images collées dans un ticket (pièces jointes) sont servies par une route
    // authentifiée : comme dans le DSI Hub, on ajoute le jeton de l'agent à leur adresse,
    // sinon le navigateur affiche une image cassée (ex. logo d'une signature de mail).
    const token = localStorage.getItem('token') || '';
    return decoded
      .replace(/<base\b[^>]*>/gi, '')
      .replace(/<meta\b(?=[^>]*http-equiv\s*=\s*["']?refresh)[^>]*>/gi, '')
      .replace(/(src\s*=\s*["'])((?:https?:\/\/[^"'\/]+)?\/api\/tickets\/\d+\/attachments\/\d+)((?:\?[^"']*)?)(["'])/gi,
        (m, p1, url, qs, p4) => (/[?&]token=/.test(qs) || !token) ? m
          : `${p1}${url.replace(/^https?:\/\/[^/]+/, '')}${qs}${qs ? '&' : '?'}token=${encodeURIComponent(token)}${p4}`)
      .replace(/(?:https?:\/\/[^"'\s)]*?)?\/glpi\/front\/document\.send\.php\?([^"'\s)]*)/gi, (m, qs) => {
        const docid = new URLSearchParams(String(qs).replace(/&amp;/g, '&')).get('docid');
        return docid ? `/api/glpi/document/${docid}?token=${encodeURIComponent(token)}` : m;
      });
  };

  const handleToggleSubAlert = async (appId: number, emailAlerts: boolean) => {
    try {
      const token = localStorage.getItem('token') || '';
      await axios.put(`${apiBase}/magapp/subscriptions/${appId}/preferences`, { email: userEmail, email_alerts: emailAlerts }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setMySubs(prev => ({ ...prev, subscriptions: prev.subscriptions.map(s => s.app_id === appId ? { ...s, email_alerts: emailAlerts } : s) }));
    } catch (e) {
      const msg = (axios.isAxiosError(e) && e.response?.data?.message) || "Impossible d'enregistrer la préférence.";
      setModalConfig({ isOpen: true, type: 'error', title: 'Erreur', message: msg, onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false })) });
    }
  };

  const handleSubscribe = async (e: React.MouseEvent, app: AppItem) => {
    e.preventDefault();
    e.stopPropagation();
    
    const isSubscribed = subscriptions.includes(app.id);

    if (isSubscribed) {
      setModalConfig({
        isOpen: true,
        type: 'confirm',
        title: 'Désabonnement',
        message: `Voulez-vous vous désabonner des alertes pour "${app.name}" ?`,
        confirmLabel: 'Se désabonner',
        cancelLabel: 'Rester abonné',
        onConfirm: async () => {
          setModalConfig(prev => ({ ...prev, isOpen: false }));
          try {
            await axios.delete(`${apiBase}/magapp/user-subscriptions?email=${userEmail}&app_id=${app.id}`);
            setSubscriptions(prev => prev.filter(id => id !== app.id));
          } catch (error) {
            setModalConfig({
              isOpen: true,
              type: 'error',
              title: 'Erreur',
              message: 'Erreur lors du désabonnement.',
              onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
            });
          }
        }
      });
      return;
    }

    if (!userEmail) {
      setModalConfig({
        isOpen: true,
        type: 'prompt',
        title: 'Saisir votre email',
        message: `Nous n'avons pas trouvé votre email. Entrez votre adresse pour être informé des maintenances de ${app.name} :`,
        placeholder: 'nom@villedivry.fr',
        onConfirm: async (email) => {
          if (!email) return;
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            setModalConfig({
              isOpen: true,
              type: 'error',
              title: 'Email invalide',
              message: 'Veuillez entrer une adresse email valide.',
              onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
            });
            return;
          }
          setModalConfig(prev => ({ ...prev, isOpen: false }));
          try {
            const res = await axios.post(`${apiBase}/magapp/subscribe`, { app_id: app.id, email });
            setSubscriptions(prev => [...prev, app.id]);
            setModalConfig({
              isOpen: true,
              type: 'success',
              title: 'Abonnement réussi',
              message: res.data.message,
              onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
            });
          } catch (error) {
            setModalConfig({
              isOpen: true,
              type: 'error',
              title: 'Erreur',
              message: "Une erreur est survenue lors de l'abonnement.",
              onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
            });
          }
        }
      });
      return;
    }

    setModalConfig({
      isOpen: true,
      type: 'confirm',
      title: 'Confirmation d\'abonnement',
      message: `Voulez-vous vous abonner aux alertes de maintenance pour "${app.name}" via votre adresse : ${userEmail} ?`,
      onConfirm: async () => {
        setModalConfig(prev => ({ ...prev, isOpen: false }));
        try {
          const res = await axios.post(`${apiBase}/magapp/subscribe`, { app_id: app.id, email: userEmail });
          setSubscriptions(prev => [...prev, app.id]);
          setModalConfig({
            isOpen: true,
            type: 'success',
            title: 'Abonnement réussi',
            message: res.data.message,
            onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
          });
        } catch (error) {
          setModalConfig({
            isOpen: true,
            type: 'error',
            title: 'Erreur',
            message: "Une erreur est survenue lors de l'abonnement.",
            onConfirm: () => setModalConfig(prev => ({ ...prev, isOpen: false }))
          });
        }
      }
    });
  };

  const renderTicketsList = (tickets: Ticket[], title: string, icon: React.ReactNode, accentColor: string, showClosed: boolean, setShowClosed: (v: boolean) => void) => {
    const closedStatuses = ['6', '7', '8'];
    const openTickets = tickets.filter(t => !closedStatuses.includes(String(t.status.id)));
    const closedTickets = tickets.filter(t => closedStatuses.includes(String(t.status.id)));

    if (tickets.length === 0) return null;

    return (
      <div style={{ marginBottom: '25px' }}>
        <h3 style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: '10px', 
          fontSize: '1.1rem', 
          fontWeight: 800, 
          color: accentColor,
          marginBottom: '15px',
          borderBottom: `2px solid ${accentColor}20`,
          paddingBottom: '8px'
        }}>
          {icon}
          {title} ({openTickets.length})
        </h3>
        
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {openTickets.map(ticket => (
            <TicketItem key={ticket.id} ticket={ticket} />
          ))}
          
          {closedTickets.length > 0 && (
            <>
              <button 
                onClick={() => setShowClosed(!showClosed)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#64748b',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: '5px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  marginTop: '5px',
                  alignSelf: 'flex-start'
                }}
              >
                {showClosed ? <X size={14} /> : <Clock size={14} />}
                {showClosed ? "Masquer les tickets clos" : `Afficher les tickets clos (${closedTickets.length})`}
              </button>
              
              {showClosed && closedTickets.map(ticket => (
                <TicketItem key={ticket.id} ticket={ticket} isClosed={true} />
              ))}
            </>
          )}
        </div>
      </div>
    );
  };

  const TicketItem = ({ ticket, isClosed = false }: { ticket: Ticket, isClosed?: boolean }) => (
    <div style={{ 
      padding: '10px 14px', 
      background: isClosed ? '#f8fafc80' : '#f8fafc', 
      borderRadius: '8px', 
      border: '1px solid #e2e8f0', 
      display: 'flex', 
      justifyContent: 'space-between', 
      alignItems: 'center',
      gap: '15px',
      opacity: isClosed ? 0.7 : 1,
      cursor: isClosed ? 'default' : 'pointer'
    }}

    onClick={() => {
      if (!isClosed && !['6', '7', '8'].includes(String(ticket.status.id))) {
        openTicketDetail(ticket);
      }
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexGrow: 1, minWidth: 0 }}>
        <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 700, fontFamily: 'monospace', background: '#f1f5f9', padding: '2px 6px', borderRadius: '4px' }}>
          #{ticket.id}
        </span>
        <div style={{ 
          fontSize: '0.9rem', 
          fontWeight: 600, 
          color: '#1e293b', 
          whiteSpace: 'nowrap', 
          overflow: 'hidden', 
          textOverflow: 'ellipsis',
          textDecoration: isClosed ? 'line-through' : 'none'
        }}>
          {ticket.title}
        </div>
      </div>
      
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
        {ticket.requester_name && (
          <div style={{ fontSize: '0.75rem', color: '#64748b', maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ticket.requester_name}
          </div>
        )}
        {ticket.source && (
          <div style={{
            fontSize: '0.7rem', padding: '2px 6px', borderRadius: '4px', fontWeight: 600,
            color: ticket.source === 'magapp' ? '#d946ef' : ticket.source === 'email' || ticket.source === 'mail' ? '#16a34a' : ticket.source === 'glpi' ? '#6366f1' : '#64748b',
            background: ticket.source === 'magapp' ? '#fdf4ff' : ticket.source === 'email' || ticket.source === 'mail' ? '#f0fdf4' : ticket.source === 'glpi' ? '#f0f0ff' : '#f1f5f9'
          }}>
            {ticket.source === 'magapp' ? 'Magapp' : ticket.source === 'email' || ticket.source === 'mail' ? 'Email' : ticket.source === 'glpi' ? 'GLPI' : ticket.source}
          </div>
        )}
        <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
          {ticket.date_creation ? formatDate(ticket.date_creation) : ''}
        </div>
        {ticket.status?.label && (
          <div style={{ 
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            padding: '2px 10px', 
            borderRadius: '12px', 
            fontSize: '0.7rem', 
            fontWeight: 700, 
            background: isClosed ? '#f1f5f9' : '#e2e8f0', 
            color: isClosed ? '#94a3b8' : '#475569',
            whiteSpace: 'nowrap',
            cursor: 'pointer'
          }}>
            {ticket.status.label}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="magapp-container" style={{ paddingTop: newsBanner ? `${100 + bannerHeight + 8}px` : '100px', paddingRight: forumDocked ? FORUM_PIN_WIDTH : undefined }}>
      {/* Bandeau d'actualité permanent */}
      {newsBanner && (() => {
        const palette: Record<string, { bg: string; fg: string }> = {
          info: { bg: '#0078a4', fg: '#fff' },
          success: { bg: '#059669', fg: '#fff' },
          warning: { bg: '#f59e0b', fg: '#1e293b' },
          alert: { bg: '#dc2626', fg: '#fff' }
        };
        const c = palette[newsBanner.level] || palette.info;
        const content = (
          <>
            <span>{newsBanner.message}</span>
            {newsBanner.link_url && (
              <a href={newsBanner.link_url} target="_blank" rel="noopener noreferrer" style={{ color: c.fg, fontWeight: 800, textDecoration: 'underline', marginLeft: 12 }}>
                {newsBanner.link_label || 'En savoir plus'}
              </a>
            )}
          </>
        );
        return (
          <div role="status" style={{ position: 'fixed', top: 80, left: 0, right: 0, height: bannerHeight, background: c.bg, color: c.fg, zIndex: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 20px', fontSize: Math.round(bannerHeight * 0.45), fontWeight: 800, overflow: 'hidden', whiteSpace: 'nowrap' }}>
            {newsBanner.scrolling ? (
              <div style={{ display: 'inline-block', paddingLeft: '100%', animation: 'magapp-news-scroll 25s linear infinite' }}>{content}</div>
            ) : (
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{content}</div>
            )}
            {newsBanner.forum_enabled && (
              <button
                onClick={() => setShowForum(!showForum)}
                style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.95)', color: '#0f172a', border: 'none', borderRadius: 999, padding: `${Math.round(bannerHeight * 0.1)}px ${Math.round(bannerHeight * 0.3)}px`, fontSize: Math.max(12, Math.round(bannerHeight * 0.3)), fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', boxShadow: '0 2px 6px rgba(0,0,0,0.25)' }}
              >
                💬 {newsBanner.forum_title || 'Forum de crise'}{newsBanner.forum_count ? ` (${newsBanner.forum_count})` : ''}
              </button>
            )}
            <style>{`@keyframes magapp-news-scroll { from { transform: translateX(0); } to { transform: translateX(-100%); } }`}</style>
          </div>
        );
      })()}
      {forumOpen && (
        <CrisisForum
          displayName={displayName}
          pinned={forumDocked}
          narrow={forumNarrow}
          topOffset={80 + bannerHeight}
          defaultName={newsBanner?.forum_title || 'Forum de crise'}
          onTogglePin={() => setForumPinned(!forumPinned)}
          onClose={() => setShowForum(false)}
        />
      )}
      {/* Header Fixe */}
      <header style={{ 
        position: 'fixed', 
        top: 0, 
        left: 0, 
        right: 0, 
        height: '80px', 
        background: 'white', 
        borderBottom: '1px solid #e2e8f0', 
        boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '0 20px'
      }}>
        <div style={{ maxWidth: '1400px', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
            <img src={logoDsiHub} alt="Logo" style={{ height: '50px' }} />
            <div style={{ width: '2px', height: '30px', background: '#0078a4', opacity: 0.3 }}></div>
            <h1 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: '#0078a4', letterSpacing: '-0.025em' }}>Magasin d'Applications</h1>
            {activeVersion && (
              <span
                onClick={() => setShowVersionHistory(true)}
                style={{ 
                  fontSize: '0.7rem', 
                  fontWeight: 700, 
                  color: '#7c3aed', 
                  background: '#f5f3ff', 
                  padding: '2px 10px', 
                  borderRadius: '20px', 
                  cursor: 'pointer',
                  border: '1px solid #e9d5ff',
                  transition: 'all 0.2s',
                  userSelect: 'none'
                }}
                title="Voir l'historique des versions"
              >
                {activeVersion.version_number}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '25px' }}>
            <div 
              onClick={() => setShowEmail(!showEmail)}
              style={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: '12px', 
                background: '#f8fafc', 
                padding: '8px 16px', 
                borderRadius: '12px', 
                border: '1px solid #f1f5f9',
                cursor: 'pointer',
                transition: 'all 0.2s',
                userSelect: 'none'
              }}
              className="identity-block"
              onMouseOver={(e) => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.borderColor = '#0078a430'; }}
              onMouseOut={(e) => { e.currentTarget.style.background = '#f8fafc'; e.currentTarget.style.borderColor = '#f1f5f9'; }}
            >
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e293b' }}>Bienvenue,</div>
                <div style={{ fontSize: '0.85rem', color: '#0078a4', fontWeight: 700 }}>
                  {showEmail ? (userEmail || 'Email non trouvé') : (windowLogin ? (displayName || windowLogin) : 'Utilisateur invité')}
                </div>
              </div>
              <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'linear-gradient(135deg, #0078a4 0%, #00a0db 100%)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 6px -1px rgba(0,120,164,0.2)' }}>
                <User size={22} color="white" />
              </div>
            </div>

            <button
              onClick={() => { trackToolUsage('Mes outils DSI'); setShowTools(true); }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                background: 'white',
                border: '1px solid #cbd5e1',
                padding: '10px 18px',
                borderRadius: '10px',
                fontSize: '0.9rem',
                fontWeight: 600,
                color: '#475569',
                cursor: 'pointer',
                transition: 'all 0.2s',
                boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
              }}
              title="Mes outils DSI (rencontres, transcript, parapheur, tâches, notes IA, réunions, demandes, incidents)"
            >
              <Wrench size={18} />
              Mes outils DSI
            </button>

            {(settings.show_tickets || settings.is_beta_user) && (
              <button
                onClick={() => setShowTickets(true)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: 'white',
                  border: '1px solid #cbd5e1',
                  padding: '10px 18px',
                  borderRadius: '10px',
                  fontSize: '0.9rem',
                  fontWeight: 600,
                  color: '#475569',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                  position: 'relative'
                }}
              >
                <LifeBuoy size={18} />
                Mes tickets ({ticketCount})
                {settings.show_tickets && !settings.show_tickets_original && <span style={{ position: 'absolute', top: '-4px', right: '-4px', background: '#f59e0b', color: '#1e293b', fontSize: '0.55rem', fontWeight: 800, padding: '1px 4px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
              </button>
            )}

            {windowLogin && <NotificationBell ouvrirLien={(lien) => {
              const v = new URL(lien, window.location.origin).searchParams.get('delivry');
              if (!v) return false;
              setDelIvryVue(v); setShowDelIvry(true); return true;
            }} />}

            <button
              onClick={toggleTheme}
              className="theme-toggle-btn"
              title={isDark ? 'Passer en mode clair' : 'Passer en mode sombre'}
              aria-label={isDark ? 'Activer le mode clair' : 'Activer le mode sombre'}
              aria-pressed={isDark}
            >
              {isDark ? <Sun size={20} /> : <Moon size={20} />}
            </button>

            <HelpButton onClick={handleOpenHelp} title="Aide" />

            <button
              onClick={handleLogout}
              style={{
                background: '#fff1f2',
                border: '1px solid #fecdd3',
                padding: '10px',
                borderRadius: '10px',
                color: '#e11d48',
                cursor: 'pointer',
                transition: 'all 0.2s',
              }}
              title="Déconnexion"
            >
              <LogOut size={20} />
            </button>
          </div>
        </div>
      </header>

      {/* Modal « Mes outils DSI » */}
      {showTools && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div className="tools-modal" style={{ background: 'white', maxWidth: '1000px', width: '100%', borderRadius: '24px', padding: '32px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', position: 'relative', maxHeight: '90vh', overflowY: 'auto' }}>
            <button
              onClick={() => setShowTools(false)}
              style={{ position: 'absolute', top: '20px', right: '20px', background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
            </button>

            <div style={{ textAlign: 'center', marginBottom: '24px' }}>
              <div style={{ width: '60px', height: '60px', background: '#e0f2fe', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <Wrench size={30} color="#0369a1" />
              </div>
              <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800, color: '#1e293b' }}>Mes outils DSI</h2>
              <p style={{ color: '#64748b', fontSize: '0.95rem', marginTop: '8px' }}>Accédez rapidement à vos services et outils DSI</p>
            </div>

            <style>{`
              .tools-modal { scrollbar-width: thin; scrollbar-color: #cbd5e1 transparent; }
              .tools-modal::-webkit-scrollbar { width: 8px; }
              .tools-modal::-webkit-scrollbar-track { background: transparent; margin: 18px 0; }
              .tools-modal::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 8px; }
              .tools-modal::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
            `}</style>
            {/* 3 colonnes sur grand écran (2 puis 1 quand la fenêtre se rétrécit) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: '12px' }}>
              {((settings.show_rencontres && (hasRencontresAccess || !settings.show_rencontres_original)) || settings.is_beta_user) && (
                <ToolCard
                  icon={<BarChart3 size={22} color="#0284c7" />}
                  bg="#dbeafe"
                  title="Rencontres annuelles"
                  description="Réunions et demandes budgétaires"
                  beta={settings.show_rencontres && !settings.show_rencontres_original}
                  onClick={() => { setShowTools(false); setShowRencontres(true); }}
                />
              )}

              {windowLogin && (settings.show_transcript_manager || settings.is_beta_user) && (
                <ToolCard
                  icon={<FileText size={22} color="#7c3aed" />}
                  bg="#ede9fe"
                  title="Transcript manager"
                  description="Réunions, comptes rendus et résumés IA"
                  beta={settings.show_transcript_manager && !settings.show_transcript_manager_original}
                  onClick={() => { setShowTools(false); handleOpenTranscript(); }}
                />
              )}

              {(settings.show_parapheur || settings.is_beta_user) && (
                <ToolCard
                  icon={<FileSignature size={22} color="#0e7490" />}
                  bg="#cffafe"
                  title="Parapheur"
                  description="Signer et suivre vos documents"
                  beta={settings.show_parapheur && !settings.show_parapheur_original}
                  onClick={() => { setShowTools(false); handleOpenParapheur(); }}
                />
              )}

              {(settings.show_tasks || settings.is_beta_user) && (
                <ToolCard
                  icon={<ListTodo size={22} color="#2563eb" />}
                  bg="#dbeafe"
                  title="Mes tâches"
                  description="Suivre et organiser vos tâches"
                  beta={settings.show_tasks && !settings.show_tasks_original}
                  onClick={() => { setShowTools(false); handleOpenTasks(); }}
                />
              )}

              {(settings.show_notes || settings.is_beta_user) && (
                <ToolCard
                  icon={<NotebookPen size={22} color="#059669" />}
                  bg="#d1fae5"
                  title="Mes notes IA"
                  description="Notes personnelles assistées par IA"
                  beta={settings.show_notes && !settings.show_notes_original}
                  onClick={() => { setShowTools(false); handleOpenNotes(); }}
                />
              )}

              {(settings.show_reunions || settings.is_beta_user) && (
                <ToolCard
                  icon={<Calendar size={22} color="#0369a1" />}
                  bg="#e0f2fe"
                  title="Mes réunions"
                  description="Vos réunions et comptes-rendus"
                  beta={settings.show_reunions && !settings.show_reunions_original}
                  onClick={() => { setShowTools(false); handleOpenReunions(); }}
                />
              )}

              {(settings.show_pdf_tools || settings.is_beta_user) && (
                <ToolCard
                  icon={<FileText size={22} color="#0369a1" />}
                  bg="#dbeafe"
                  title="Outils PDF"
                  description="Fusionner, découper, compresser vos PDF"
                  beta={settings.show_pdf_tools && !settings.show_pdf_tools_original}
                  onClick={() => { setShowTools(false); setShowPdfTools(true); }}
                />
              )}

              {windowLogin && mesFacturesAllowed && (settings.show_mes_factures || settings.is_beta_user) && (
                <ToolCard
                  icon={<Receipt size={22} color="#0f766e" />}
                  bg="#ccfbf1"
                  title="Mes factures"
                  description="Factures SEDIT de votre périmètre, service fait et DGP"
                  beta={settings.show_mes_factures && !settings.show_mes_factures_original}
                  onClick={() => { setShowTools(false); setShowMesFactures(true); }}
                />
              )}

              {windowLogin && assistantFinancesAllowed && (settings.show_assistant_finances || settings.is_beta_user) && (
                <ToolCard
                  icon={<Sparkles size={22} color="#7c3aed" />}
                  bg="#ede9fe"
                  title="Assistant finances"
                  description="Interrogez Sedit en français : budget, engagements, mandats, factures…"
                  beta={settings.show_assistant_finances && !settings.show_assistant_finances_original}
                  onClick={() => { setShowTools(false); setShowAssistantFinances(true); }}
                />
              )}

              {windowLogin && mesCongesAllowed && (settings.show_mes_conges || settings.is_beta_user) && (
                <ToolCard
                  icon={<CalendarDays size={22} color="#0f2a66" />}
                  bg="#dbe1ff"
                  title="Mes congés"
                  description="Mes soldes et mon calendrier, faire une demande, historique de mes demandes"
                  beta={settings.show_mes_conges && !settings.show_mes_conges_original}
                  onClick={() => { setShowTools(false); setShowMesConges(true); }}
                />
              )}

              {windowLogin && delIvryAllowed && (settings.show_del_ivry || settings.is_beta_user) && (
                <ToolCard
                  icon={<Container size={22} color="#0f3d56" />}
                  bg="#e0f2fe"
                  title="Del-Ivry"
                  description="Ménage et RGPD : ma boîte mail, mon ordinateur, mon lecteur I:"
                  beta={settings.show_del_ivry && !settings.show_del_ivry_original}
                  onClick={() => { setShowTools(false); setShowDelIvry(true); }}
                />
              )}

              {windowLogin && virementAllowed && (settings.show_virement_credits || settings.is_beta_user || virementFinances) && (
                <ToolCard
                  icon={<ArrowLeftRight size={22} color="#2563eb" />}
                  bg="#dbeafe"
                  title="Virement de crédits"
                  description="Demande de modification budgétaire, signée par votre responsable et votre directeur"
                  beta={settings.show_virement_credits && !settings.show_virement_credits_original}
                  onClick={() => { setShowTools(false); setShowVirement(true); }}
                />
              )}

              {(settings.show_datagouv || settings.is_beta_user) && (
                <ToolCard
                  icon={<Database size={22} color="#000091" />}
                  bg="#e3e3fd"
                  title="Chatbot data.gouv"
                  description="Interrogez l'open data de l'État en français : tableaux, graphiques et export Excel"
                  beta={settings.show_datagouv && !settings.show_datagouv_original}
                  onClick={() => { setShowTools(false); setShowDataGouv(true); }}
                />
              )}

              {windowLogin && sdsiAllowed && (settings.show_sdsi || settings.is_beta_user) && (
                <ToolCard
                  icon={<Compass size={22} color="#1e4e8c" />}
                  bg="#dbeafe"
                  title="SDSI"
                  beta={settings.show_sdsi && !settings.show_sdsi_original}
                  description="Schéma Directeur des SI : réservez l'atelier de votre direction et retrouvez votre équipe et ses documents"
                  onClick={() => ouvrirSdsi()}
                />
              )}

              {windowLogin && epAllowed && (settings.show_entretiens_pro || settings.is_beta_user) && (
                <ToolCard
                  icon={<ClipboardCheck size={22} color="#4f46e5" />}
                  bg="#e0e7ff"
                  title="Entretiens professionnels"
                  beta={settings.show_entretiens_pro && !settings.show_entretiens_pro_original}
                  description="Votre entretien, ceux que vous conduisez, et les agents dont vous êtes valideur"
                  onClick={() => { setShowTools(false); setShowEp(true); }}
                />
              )}

              {windowLogin && (settings.show_agent_search || settings.is_beta_user) && (
                <ToolCard
                  icon={<UserSearch size={22} color="#b45309" />}
                  bg="#fef3c7"
                  title="Recherche d'agent"
                  description="Service, direction, matricule, mail et téléphone"
                  beta={settings.show_agent_search && !settings.show_agent_search_original}
                  onClick={() => { setShowTools(false); setShowAgentSearch(true); }}
                />
              )}

              {(settings.show_subscriptions || settings.is_beta_user) && (
                <ToolCard
                  icon={<Heart size={22} color="#4f46e5" />}
                  bg="#e0e7ff"
                  title="Mes abonnements"
                  description="Suivre l'état des services"
                  beta={settings.show_subscriptions && !settings.show_subscriptions_original}
                  onClick={() => { setShowTools(false); setShowSubs(true); }}
                />
              )}

              {(settings.show_tool_incident || settings.is_beta_user) && (
                <ToolCard
                  icon={<AlertTriangle size={22} color="#dc2626" />}
                  bg="#fee2e2"
                  title="Déclarer un incident"
                  description="Signaler un problème à la DSI"
                  beta={settings.show_tool_incident && !settings.show_tool_incident_original}
                  onClick={() => { setShowTools(false); handleIncidentClick(); }}
                />
              )}

              {(settings.show_tool_demande || settings.is_beta_user) && (
                <ToolCard
                  icon={<Clock size={22} color="#2563eb" />}
                  bg="#dbeafe"
                  title="Faire une demande"
                  description="Demander un service à la DSI"
                  beta={settings.show_tool_demande && !settings.show_tool_demande_original}
                  onClick={() => {
                    setShowTools(false);
                    if (publishedForms.length > 0 || hasConsommablesAccess) { setShowFormChooser(true); } else { setTicketType('demande'); setShowCreateTicket(true); }
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {showPdfTools && <PdfToolsHub onClose={() => setShowPdfTools(false)} author={displayName !== 'bel.le inconnu.e' ? displayName : undefined} />}
      {showMesConges && mesCongesAllowed && <MesConges beta={settings.show_mes_conges && !settings.show_mes_conges_original} onClose={() => setShowMesConges(false)} />}
      {showMesFactures && <MesFactures beta={settings.show_mes_factures && !settings.show_mes_factures_original} onClose={() => setShowMesFactures(false)} />}
      {windowLogin && delIvryAllowed && <DelIvryVeille />}
      {showDelIvry && delIvryAllowed && <DelIvry vueInitiale={delIvryVue} onClose={() => { setShowDelIvry(false); setDelIvryVue(null); if (window.location.search.includes('delivry=')) window.history.replaceState(null, '', window.location.pathname); }} />}
      {showDataGouv && <DataGouvChat beta={settings.show_datagouv && !settings.show_datagouv_original} onClose={() => setShowDataGouv(false)} />}
      {showAssistantFinances && <AssistantFinances beta={settings.show_assistant_finances && !settings.show_assistant_finances_original} onClose={() => setShowAssistantFinances(false)} />}
      {showEp && <EpVille initialTab={epPending} dedicated={epDedicated} onClose={() => {
        setShowEp(false); setEpPending(null);
        // Fermer le module met fin au « Afficher en tant que » (et recharge les droits réels)
        if (getActAs()) { clearActAs(); window.location.assign('/'); return; }
        try { sessionStorage.removeItem('magapp_pending_ep'); } catch { /* ignore */ }
        // Ouvert par l'adresse dédiée : on revient au portail ; sinon on garde la page en cours
        if (epDedicated) { window.location.assign('/'); return; }
        try { window.history.replaceState(null, '', window.location.pathname); } catch { /* ignore */ }
      }} />}
      {showVirement && <VirementCredits initialOpenId={virementDeepLink} beta={settings.show_virement_credits && !settings.show_virement_credits_original} userName={displayName || windowLogin} onClose={() => { setShowVirement(false); setVirementDeepLink(null); }} />}
      {showAgentSearch && <AgentSearch beta={settings.show_agent_search && !settings.show_agent_search_original} onClose={() => setShowAgentSearch(false)} />}

      {/* Modal Rencontres */}
      {showRencontres && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', maxWidth: '900px', width: '100%', borderRadius: '24px', padding: '40px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', position: 'relative', maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <button
              onClick={() => setShowRencontres(false)}
              style={{ position: 'absolute', top: '25px', right: '25px', background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
            </button>

            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <div style={{ width: '60px', height: '60px', background: '#dbeafe', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <BarChart3 size={32} color="#0284c7" />
              </div>
              <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800, color: '#1e293b' }}>Rencontres Budgétaires</h2>
              <p style={{ color: '#64748b', fontSize: '1rem', marginTop: '8px', marginBottom: '8px' }}>
                Réunions et demandes par direction / service
              </p>

            </div>

            <div style={{ flex: 1, overflowY: 'auto', borderTop: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', paddingTop: '16px', paddingBottom: '20px' }}>
              <div>
                {!myDemandes || myDemandes.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>
                      <p>Aucune demande liée à vos participations aux réunions</p>
                    </div>
                  ) : (() => {
                    const byDir: Record<string, Record<string, any[]>> = {};
                    for (const r of myDemandes) {
                      const dir = r.direction || '—';
                      const svc = r.service || '—';
                      if (!byDir[dir]) byDir[dir] = {};
                      if (!byDir[dir][svc]) byDir[dir][svc] = [];
                      byDir[dir][svc].push(r);
                    }
                    return (
                      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                          <tr style={{ background: '#f1f5f9' }}>
                            <th style={{ padding: '8px 10px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Demande</th>
                            <th style={{ padding: '8px 10px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Statut</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(byDir).map(([dir, services]) => (
                            <React.Fragment key={`my-dir-${dir}`}>
                              <tr>
                                <td colSpan={2} style={{ padding: '7px 10px 5px', background: '#334155', color: '#e2e8f0', fontWeight: 800, fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                                  {dir}
                                </td>
                              </tr>
                              {Object.entries(services).map(([svc, items]) => (
                                <React.Fragment key={`my-svc-${dir}-${svc}`}>
                                  {svc !== '—' && (
                                    <tr>
                                      <td colSpan={2} style={{ padding: '4px 18px 3px', background: '#f1f5f9', fontWeight: 700, color: '#0284c7', fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                        {svc}
                                      </td>
                                    </tr>
                                  )}
                                  {items.map((r: any) => (
                                    <React.Fragment key={`my-${r.id}`}>
                                    <tr style={{ borderBottom: r.suivi ? 'none' : '1px solid #f1f5f9', background: r.statut === 'effectuée' ? '#f0fdf4' : 'white' }}>
                                      <td style={{ padding: '8px 10px', color: '#1e293b' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                          {r.statut === 'effectuée'
                                            ? <CheckCircle2 size={14} color="#16a34a" />
                                            : r.type?.toLowerCase() === 'projet' ? <Briefcase size={13} color="#7c3aed" /> : r.type?.toLowerCase() === 'incident' ? <AlertTriangle size={13} color="#dc2626" /> : <FileText size={13} color="#0284c7" />}
                                          <span style={{ color: r.statut === 'effectuée' ? '#15803d' : '#1e293b' }}>{r.titre || r.description}</span>
                                          {r.ticket_glpi && (
                                            <button
                                              onClick={() => openTicketFromDemande(r.ticket_glpi)}
                                              title={`Voir le ticket #${r.ticket_glpi}`}
                                              style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', marginLeft: '2px', padding: '1px 7px', borderRadius: '10px', background: '#ede9fe', color: '#7c3aed', fontSize: '0.68rem', fontWeight: 700, border: 'none', cursor: 'pointer' }}
                                            >
                                              <Ticket size={11} /> #{r.ticket_glpi}
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                      <td style={{ padding: '8px 10px' }}>
                                        {r.statut ? (
                                          <span style={{
                                            display: 'inline-block', padding: '2px 8px', borderRadius: '10px', fontSize: '0.72rem', fontWeight: 700,
                                            background: r.statut === 'Validé' || r.statut === 'effectuée' || r.statut === 'terminé' ? '#dcfce7' : r.statut === 'Refusé' ? '#fef2f2' : r.statut === 'A arbitrer' ? '#e0f2fe' : r.statut === 'planifiée' ? '#fef3c7' : '#ede9fe',
                                            color: r.statut === 'Validé' || r.statut === 'effectuée' || r.statut === 'terminé' ? '#166534' : r.statut === 'Refusé' ? '#991b1b' : r.statut === 'A arbitrer' ? '#0369a1' : r.statut === 'planifiée' ? '#92400e' : '#6d28d9'
                                          }}>
                                            {r.statut}{r.statut === 'Validé' && r.annee_validation ? ` ${r.annee_validation}` : ''}
                                          </span>
                                        ) : '—'}
                                      </td>
                                    </tr>
                                    {lastSuivi(r.suivi)?.text && (
                                      <tr style={{ borderBottom: '1px solid #f1f5f9', background: r.statut === 'effectuée' ? '#f0fdf4' : 'white' }}>
                                        <td colSpan={2} style={{ padding: '0 10px 8px 30px', color: '#475569', fontSize: '0.78rem', wordBreak: 'break-word' }}>
                                          <div style={{ whiteSpace: 'pre-wrap' }}>{lastSuivi(r.suivi)!.text}</div>
                                        </td>
                                      </tr>
                                    )}
                                    </React.Fragment>
                                  ))}
                                </React.Fragment>
                              ))}
                            </React.Fragment>
                          ))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '20px' }}>
              <button
                onClick={() => setShowRencontres(false)}
                style={{ padding: '10px 20px', background: '#e2e8f0', border: 'none', borderRadius: '12px', cursor: 'pointer', fontWeight: 600, color: '#475569' }}
              >
                Fermer
              </button>
            </div>

            {rencontreSuiviIdx !== null && (
              <div style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                background: 'white',
                borderRadius: '16px',
                padding: '24px',
                boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
                zIndex: 2100,
                maxWidth: '500px',
                width: '90%',
                maxHeight: '60vh',
                overflowY: 'auto'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: '#1e293b' }}>Suivi - {rencontres[rencontreSuiviIdx]?.direction}</h3>
                  <button
                    onClick={() => setRencontreSuiviIdx(null)}
                    style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '28px', height: '28px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <X size={16} />
                  </button>
                </div>
                <p style={{ margin: '0 0 16px', fontSize: '0.9rem', color: '#64748b' }}>{rencontres[rencontreSuiviIdx]?.titre || rencontres[rencontreSuiviIdx]?.description}</p>
                {suiviList.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {suiviList.map((s: any) => (
                      <div key={s.id} style={{ padding: '12px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                        <div style={{ fontWeight: 600, color: '#1e293b', marginBottom: '4px' }}>{s.action_item}</div>
                        <div style={{ fontSize: '0.8rem', color: '#64748b', display: 'flex', gap: '12px', alignItems: 'center' }}>
                          <span>Responsable: {s.responsable || '-'}</span>
                          <span>Échéance: {s.date_echeance ? new Date(s.date_echeance).toLocaleDateString('fr-FR') : '-'}</span>
                          {s.statut === 'terminé'
                            ? <CheckCircle2 size={16} color="#16a34a" />
                            : <Clock size={16} color="#0284c7" />}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ color: '#64748b', fontSize: '0.9rem' }}>Aucun suivi enregistré</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal What's New */}
      {showWhatsNew && activeVersion && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(6px)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', maxWidth: '560px', width: '100%', borderRadius: '24px', padding: '0', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
            {/* Header violet */}
            <div style={{ background: 'linear-gradient(135deg, #7c3aed 0%, #a855f7 100%)', padding: '30px 40px', color: 'white' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' }}>
                <Tag size={24} />
                <span style={{ fontSize: '0.85rem', fontWeight: 700, background: 'rgba(255,255,255,0.2)', padding: '3px 12px', borderRadius: '20px' }}>{activeVersion.version_number}</span>
              </div>
              <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800 }}>Nouveautés !</h2>
              <p style={{ margin: '6px 0 0', fontSize: '0.85rem', opacity: 0.85 }}>
                {new Date(activeVersion.release_date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
              </p>
            </div>
            {/* Contenu */}
            <div style={{ padding: '30px 40px', maxHeight: '40vh', overflowY: 'auto' }}>
              <div
                className="whatsnew-content"
                dangerouslySetInnerHTML={{ __html: normalizeReleaseNotesHtml(activeVersion.release_notes_html) }}
                style={{ fontSize: '0.95rem', lineHeight: 1.7, color: '#334155', overflowWrap: 'break-word' }}
              />
            </div>
            {/* Actions */}
            <div style={{ padding: '20px 40px 30px', display: 'flex', gap: '12px', justifyContent: 'flex-end', borderTop: '1px solid #f1f5f9' }}>
              <button
                onClick={() => handleWhatsNewDismiss(false)}
                style={{ padding: '10px 20px', borderRadius: '10px', border: '1px solid #e2e8f0', background: 'white', color: '#64748b', fontWeight: 600, cursor: 'pointer', fontSize: '0.9rem' }}
              >
                Afficher à ma prochaine connexion
              </button>
              <button
                onClick={() => handleWhatsNewDismiss(true)}
                style={{ padding: '10px 24px', borderRadius: '10px', border: 'none', background: '#7c3aed', color: 'white', fontWeight: 700, cursor: 'pointer', fontSize: '0.9rem', boxShadow: '0 4px 6px -1px rgba(124,58,237,0.3)' }}
              >
                J'ai compris ✓
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Historique des versions */}
      {showVersionHistory && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', maxWidth: '600px', width: '100%', borderRadius: '24px', maxHeight: '80vh', display: 'flex', flexDirection: 'column', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
            <div style={{ padding: '30px 40px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #f1f5f9' }}>
              <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Tag size={22} color="#7c3aed" /> Historique des versions
              </h2>
              <button
                onClick={() => setShowVersionHistory(false)}
                style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={20} />
              </button>
            </div>
            <div style={{ padding: '20px 40px 30px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
              {allVersions.map(v => (
                <div key={v.id} style={{ borderLeft: v.is_active ? '3px solid #7c3aed' : '3px solid #e2e8f0', paddingLeft: '20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                    <span style={{ fontWeight: 800, fontSize: '1.05rem', color: v.is_active ? '#7c3aed' : '#475569' }}>{v.version_number}</span>
                    {v.is_active && <span style={{ background: '#7c3aed', color: 'white', padding: '1px 8px', borderRadius: '20px', fontSize: '0.65rem', fontWeight: 700 }}>ACTUELLE</span>}
                    <span style={{ fontSize: '0.8rem', color: '#94a3b8', marginLeft: 'auto' }}>
                      {new Date(v.release_date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                    </span>
                  </div>
                  <div
                    className="whatsnew-content"
                    dangerouslySetInnerHTML={{ __html: normalizeReleaseNotesHtml(v.release_notes_html) }}
                    style={{ fontSize: '0.85rem', lineHeight: 1.6, color: '#64748b' }}
                  />
                </div>
              ))}
              {allVersions.length === 0 && <p style={{ textAlign: 'center', color: '#94a3b8' }}>Aucune version publiée</p>}
            </div>
          </div>
        </div>
      )}

      {/* Modal Abonnements */}
      {showSubs && (settings.show_subscriptions || settings.is_beta_user) && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', maxWidth: '500px', width: '100%', borderRadius: '24px', padding: '40px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', position: 'relative' }}>
            <button 
              onClick={() => setShowSubs(false)} 
              style={{ position: 'absolute', top: '25px', right: '25px', background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
            </button>

            <div style={{ textAlign: 'center', marginBottom: '24px' }}>
              <div style={{ width: '60px', height: '60px', background: '#fff1f2', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
                <Heart size={32} color="#e11d48" fill="#e11d48" />
              </div>
              <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800, color: '#1e293b' }}>Mes abonnements</h2>
              <p style={{ color: '#64748b', fontSize: '1rem', marginTop: '10px', lineHeight: '1.5' }}>
                Alertes de maintenance et de nouveautés pour vos applications.
              </p>
              <p style={{ color: '#94a3b8', fontSize: '0.85rem', marginTop: '6px' }}>
                {mySubs.email || userEmail ? `Alertes envoyées à : ${mySubs.email || userEmail}` : 'Aucun email configuré.'}
              </p>
            </div>

            {mySubs.is_admin && (
              <div style={{ marginBottom: '16px', padding: '10px 14px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', fontSize: '0.85rem', color: '#1d4ed8', fontWeight: 600 }}>
                En tant qu'administrateur du Magasin d'applications, vous êtes abonné d'office à toutes les applications.
              </div>
            )}

            {loadingSubs ? (
              <div style={{ padding: '30px', textAlign: 'center', color: '#94a3b8', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
                <Loader2 size={20} className="spinner-small" /> Chargement...
              </div>
            ) : mySubs.subscriptions.length === 0 ? (
              <div style={{ padding: '30px', background: '#f8fafc', borderRadius: '20px', textAlign: 'center', border: '1px dashed #cbd5e1' }}>
                <Bell size={40} color="#94a3b8" style={{ marginBottom: '15px', opacity: 0.5 }} />
                <div style={{ fontSize: '1rem', color: '#64748b', fontWeight: 500 }}>Aucun abonnement pour l'instant.</div>
                <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '8px' }}>
                  Cliquez sur l'icône <Bell size={14} style={{ display: 'inline', verticalAlign: 'middle' }} /> d'une application pour vous abonner.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '45vh', overflowY: 'auto' }}>
                {mySubs.subscriptions.map(s => (
                  <div key={s.app_id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '12px 14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {s.app_name}
                        {s.is_maintenance ? <span style={{ fontSize: '0.65rem', fontWeight: 800, background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: '6px' }}>MAINTENANCE</span> : null}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{s.forced ? "Abonné d'office (administrateur)" : 'Alerte mail en cas de maintenance et de nouveauté'}</div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: s.forced ? 'not-allowed' : 'pointer', flexShrink: 0 }}>
                      <input
                        type="checkbox"
                        checked={s.email_alerts}
                        disabled={s.forced}
                        onChange={e => handleToggleSubAlert(s.app_id, e.target.checked)}
                        style={{ width: '18px', height: '18px', accentColor: '#0078a4', cursor: s.forced ? 'not-allowed' : 'pointer' }}
                      />
                      <span style={{ fontSize: '0.8rem', fontWeight: 600, color: s.email_alerts ? '#0078a4' : '#94a3b8' }}>Mail</span>
                    </label>
                  </div>
                ))}
              </div>
            )}

            <button 
              onClick={() => setShowSubs(false)} 
              style={{ width: '100%', marginTop: '24px', padding: '14px', background: '#0078a4', color: 'white', border: 'none', borderRadius: '12px', fontSize: '1rem', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(0,120,164,0.2)' }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {/* Modal Aide */}
      {showHelp && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', maxWidth: '700px', width: '100%', borderRadius: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', position: 'relative', maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ padding: '24px 32px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9' }}>
              <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '10px' }}>
                <HelpCircle size={22} color="#0078a4" /> Aide
              </h2>
              <button
                onClick={() => setShowHelp(false)}
                style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={20} />
              </button>
            </div>
            <div style={{ padding: '24px 32px 32px', overflowY: 'auto' }}>
              {helpLoading ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#64748b', padding: '20px 0' }}>
                  <Loader2 size={18} /> Chargement de l'aide...
                </div>
              ) : (
                <div
                  className="help-content"
                  dangerouslySetInnerHTML={{ __html: normalizeReleaseNotesHtml(helpContentHtml || '') }}
                  style={{ fontSize: '0.92rem', lineHeight: 1.7, color: '#334155', overflowWrap: 'break-word' }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Tickets */}
      {showTickets && (settings.show_tickets || settings.is_beta_user) && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', maxWidth: '800px', width: '100%', borderRadius: '24px', padding: '40px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', position: 'relative', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <button 
              onClick={() => setShowTickets(false)} 
              style={{ position: 'absolute', top: '25px', right: '25px', background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
            </button>

            <div style={{ textAlign: 'center', marginBottom: '30px' }}>
              <div style={{ width: '60px', height: '60px', background: '#e0f2fe', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
                <LifeBuoy size={32} color="#0369a1" />
              </div>
              <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800, color: '#1e293b' }}>Mes tickets</h2>
              <p style={{ color: '#64748b', fontSize: '1rem', marginTop: '10px' }}>
                Liste des tickets associés à l'adresse : {userEmail}
              </p>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
              {(settings.show_create_buttons || settings.is_beta_user) && (
                <>
                  <button
                    onClick={handleIncidentClick}
                    style={{ flex: 1, padding: '12px', background: '#dc2626', color: 'white', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', position: 'relative' }}
                  >
                    <AlertTriangle size={18} />
                    Déclarer un incident
                    {settings.show_create_buttons && !settings.show_create_buttons_original && <span style={{ position: 'absolute', top: '-4px', right: '6px', baselineShift: '2mm', background: '#f59e0b', color: '#1e293b', fontSize: '0.6rem', fontWeight: 800, padding: '1px 5px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
                  </button>
                  <button
                    onClick={() => {
                      if (publishedForms.length > 0 || hasConsommablesAccess) { setShowFormChooser(true); } else { setTicketType('demande'); setShowCreateTicket(true); }
                    }}
                    style={{ flex: 1, padding: '12px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', position: 'relative' }}
                  >
                    <Clock size={18} />
                    Faire une demande
                    {settings.show_create_buttons && !settings.show_create_buttons_original && <span style={{ position: 'absolute', top: '-4px', right: '6px', background: '#f59e0b', color: '#1e293b', fontSize: '0.6rem', fontWeight: 800, padding: '1px 5px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
                  </button>
                </>
              )}
              {(settings.show_ideas || settings.is_beta_user) && (
                <button
                  onClick={() => { setShowCreateIdea(true); setShowMyIdeas(false); }}
                  style={{ flex: 1, padding: '12px', background: '#7c3aed', color: 'white', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', position: 'relative' }}
                >
                  <Lightbulb size={18} />
                  J'ai une idée !
                  {settings.show_ideas && !settings.show_ideas_original && <span style={{ position: 'absolute', top: '-4px', right: '6px', background: '#f59e0b', color: '#1e293b', fontSize: '0.6rem', fontWeight: 800, padding: '1px 5px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
                </button>
              )}
              {(settings.show_ideas || settings.is_beta_user) && (
                <button
                  onClick={() => { setShowMyIdeas(true); fetchUserIdeas(); }}
                  style={{ flex: 1, padding: '12px', background: showMyIdeas ? '#7c3aed' : '#6b7280', color: 'white', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', position: 'relative' }}
                >
                  <Lightbulb size={18} />
                  Mes Idées
                  {settings.show_ideas && !settings.show_ideas_original && <span style={{ position: 'absolute', top: '-4px', right: '6px', background: '#f59e0b', color: '#1e293b', fontSize: '0.6rem', fontWeight: 800, padding: '1px 5px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
                </button>
              )}
{(settings.show_tickets || settings.is_beta_user) && (
                <button
                  onClick={() => { setShowObservedTickets(true); fetchObservedTickets(); setShowMyIdeas(false); }}
                  style={{ flex: 1, padding: '12px', background: showObservedTickets ? '#0891b2' : '#0e7490', color: 'white', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', position: 'relative' }}
                >
                  <Eye size={18} />
                  Tickets observés
                  {settings.show_tickets && !settings.show_tickets_original && <span style={{ position: 'absolute', top: '-4px', right: '6px', background: '#f59e0b', color: '#1e293b', fontSize: '0.6rem', fontWeight: 800, padding: '1px 5px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
                </button>
              )}
            </div>

            <div style={{ flexGrow: 1, overflowY: 'auto', paddingRight: '10px', marginBottom: '15px' }} className="custom-scrollbar">
              {showMyIdeas ? (
                <>
                  <div style={{ marginBottom: '20px', padding: '15px', background: '#f3e8ff', borderRadius: '12px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <Lightbulb size={24} color="#7c3aed" />
                    <div>
                      <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: '#1e293b' }}>Mes Idées soumises</h3>
                      <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>Suggestions proposées à la DSI</p>
                    </div>
                    <button
                      onClick={() => setShowMyIdeas(false)}
                      style={{ marginLeft: 'auto', background: '#7c3aed', color: 'white', border: 'none', borderRadius: '8px', padding: '8px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
                    >
                      Revenir à mes tickets
                    </button>
                  </div>
                  {userIdeas.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>
                      <Lightbulb size={40} style={{ marginBottom: '10px', opacity: 0.5 }} />
                      <p>Aucune idée soumise pour le moment.</p>
                      <p style={{ fontSize: '0.85rem' }}>Cliquez sur "J'ai une idée !" pour en soumettre une !</p>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {userIdeas.map(idea => (
                        <div key={idea.id} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px' }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '8px' }}>
                            <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1e293b' }}>{idea.title}</h4>
                            <span style={{
                              padding: '4px 10px',
                              borderRadius: '6px',
                              fontSize: '0.7rem',
                              fontWeight: 600,
                              background: idea.status === 'new' ? '#fef3c7' : idea.status === 'in_progress' ? '#dbeafe' : idea.status === 'accepted' ? '#dcfce7' : '#fee2e2',
                              color: idea.status === 'new' ? '#92400e' : idea.status === 'in_progress' ? '#1e40af' : idea.status === 'accepted' ? '#166534' : '#991b1b',
                              whiteSpace: 'nowrap'
                            }}>
                              {idea.status === 'new' ? 'Nouvelle' : idea.status === 'in_progress' ? 'En cours' : idea.status === 'accepted' ? 'Acceptée' : idea.status === 'rejected' ? 'Refusée' : idea.status}
                            </span>
                          </div>
                          <p style={{ margin: '0 0 10px 0', color: '#475569', fontSize: '0.9rem' }}>{idea.description}</p>
                          <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: idea.admin_response ? '10px' : '0' }}>
                            Soumise le {new Date(idea.created_at).toLocaleDateString('fr-FR')}
                          </div>
                          {idea.admin_response && (
                            <div style={{ marginTop: '12px', padding: '12px', background: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
                              <strong style={{ fontSize: '0.8rem', color: '#166534' }}>Réponse de la DSI :</strong>
                              <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#15803d' }}>{idea.admin_response}</p>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : showObservedTickets ? (
                <>
                  <div style={{ marginBottom: '20px', padding: '15px', background: '#ecfeff', borderRadius: '12px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <Eye size={24} color="#0891b2" />
                    <div style={{ flex: 1 }}>
                      <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: '#1e293b' }}>Tickets en observation</h3>
                      <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                        {observedTickets.length} ticket{observedTickets.length > 1 ? 's' : ''} ouvert{observedTickets.length > 1 ? 's' : ''}
                        {!showClosedObserved && ' (sans les clos)'}
                      </p>
                    </div>
                    <button
                      onClick={async () => {
                        const newValue = !showClosedObserved;
                        setShowClosedObserved(newValue);
                        try {
                          const response = await axios.get(`/api/magapp/observed-tickets?email=${userEmail}&showClosed=${newValue}`);
                          setObservedTickets(response.data);
                        } catch (error) {
                          console.error('Erreur:', error);
                        }
                      }}
                      style={{ background: showClosedObserved ? '#0891b2' : '#e0f2fe', color: showClosedObserved ? 'white' : '#0891b2', border: 'none', borderRadius: '8px', padding: '8px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
                    >
                      {showClosedObserved ? 'Masquer clos' : 'Afficher clos'}
                    </button>
                    <button
                      onClick={() => { setShowObservedTickets(false); setShowMyIdeas(false); }}
                      style={{ background: '#0891b2', color: 'white', border: 'none', borderRadius: '8px', padding: '8px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
                    >
                      Revenir à mes tickets
                    </button>
                  </div>
{observedTickets.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>
                      <Eye size={40} style={{ marginBottom: '10px', opacity: 0.5 }} />
                      <p>Aucun ticket{showClosedObserved ? '' : ' ouvert'} en observation.</p>
                      <p style={{ fontSize: '0.85rem' }}>Vous n'observez aucun ticket pour le moment.</p>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      {(() => {
                        const incidents = observedTickets.filter(t => String(t.type) === '1');
                        const demandes = observedTickets.filter(t => String(t.type) !== '1');
                        const groupByRequester = (tickets: typeof observedTickets) => {
                          const groups: Record<string, typeof observedTickets> = {};
                          tickets.forEach(t => {
                            const key = t.requester_name || 'Inconnu';
                            if (!groups[key]) groups[key] = [];
                            groups[key].push(t);
                          });
                          return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
                        };
                        const renderGroup = (tickets: typeof observedTickets) => {
                          const groups = groupByRequester(tickets);
                          return groups.map(([requester, groupTickets]) => (
                            <div key={requester}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 0 6px 4px' }}>
                                <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: '#e0f2fe', color: '#0891b2', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700, flexShrink: 0 }}>
                                  {requester.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase()}
                                </div>
                                <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155' }}>{requester}</span>
                                <span style={{ fontSize: '0.75rem', color: '#94a3b8', fontWeight: 600 }}>{groupTickets.length} ticket{groupTickets.length > 1 ? 's' : ''}</span>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginLeft: '40px' }}>
                                {groupTickets.map(ticket => (
                                  <div key={ticket.glpi_id} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', cursor: 'pointer' }}
                                    onClick={() => openTicketDetail(ticket)}>
                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '8px' }}>
                                      <div style={{ flex: 1 }}>
                                        <h4
                                          style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1e293b' }}
                                        >
                                          {ticket.title}
                                        </h4>
                                        <p style={{ margin: '4px 0 0 0', fontSize: '0.8rem', color: '#64748b' }}>Ticket #{ticket.glpi_id}</p>
                                      </div>
                                      <span style={{
                                        padding: '4px 10px',
                                        borderRadius: '6px',
                                        fontSize: '0.7rem',
                                        fontWeight: 600,
                                        whiteSpace: 'nowrap',
                                        background: String(ticket.status) === '1' ? '#fef3c7' : String(ticket.status) === '2' ? '#dbeafe' : String(ticket.status) === '3' ? '#dbeafe' : String(ticket.status) === '4' ? '#fef3c7' : String(ticket.status) === '5' ? '#dcfce7' : String(ticket.status) === '6' ? '#e8f5e9' : String(ticket.status) === '7' ? '#f3f4f6' : String(ticket.status) === '8' ? '#fce4ec' : '#f3f4f6',
                                        color: String(ticket.status) === '1' ? '#92400e' : String(ticket.status) === '2' ? '#1e40af' : String(ticket.status) === '3' ? '#1e40af' : String(ticket.status) === '4' ? '#92400e' : String(ticket.status) === '5' ? '#166534' : String(ticket.status) === '6' ? '#2e7d32' : String(ticket.status) === '7' ? '#374151' : String(ticket.status) === '8' ? '#c62828' : '#374151'
                                      }}>
                                        {ticket.status_label || 'Inconnu'}
                                      </span>
                                    </div>
                                    <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                      {ticket.source && (
                                        <span style={{ fontSize: '0.7rem', color: '#64748b', background: '#f1f5f9', padding: '2px 6px', borderRadius: '4px', fontWeight: 600 }}>{ticket.source}</span>
                                      )}
                                      <span>Créé le {formatDate(ticket.date_creation)}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ));
                        };
                        return (
                          <>
                            {incidents.length > 0 && (
                              <div style={{ marginBottom: '8px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', padding: '8px 12px', background: '#fff1f2', borderRadius: '10px', border: '1px solid #fecdd3' }}>
                                  <AlertTriangle size={18} color='#e11d48' />
                                  <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#9f1239' }}>Incidents</span>
                                  <span style={{ fontSize: '0.75rem', color: '#f43f5e', fontWeight: 600, background: '#fff1f2', padding: '2px 8px', borderRadius: '12px', border: '1px solid #fecdd3' }}>{incidents.length}</span>
                                </div>
                                {renderGroup(incidents)}
                              </div>
                            )}
                            {demandes.length > 0 && (
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', padding: '8px 12px', background: '#f0f9ff', borderRadius: '10px', border: '1px solid #bae6fd' }}>
                                  <Clock size={18} color='#0891b2' />
                                  <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#0c4a6e' }}>Demandes</span>
                                  <span style={{ fontSize: '0.75rem', color: '#0891b2', fontWeight: 600, background: '#f0f9ff', padding: '2px 8px', borderRadius: '12px', border: '1px solid #bae6fd' }}>{demandes.length}</span>
                                </div>
                                {renderGroup(demandes)}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </>
              ) : (
                userTickets.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '30px', color: '#94a3b8' }}>
                    Aucun ticket trouvé.
                  </div>
                ) : (
                  <>
                    {renderTicketsList(
                      userTickets.filter(t => String(t.type) === '1'), 
                      "Incidents", 
                      <AlertTriangle size={20} />, 
                      "#e11d48",
                      showClosedIncidents,
                      setShowClosedIncidents
                    )}
                    {renderTicketsList(
                      userTickets.filter(t => String(t.type) === '2'), 
                      "Demandes", 
                      <Clock size={20} />, 
                      "#0078a4",
                      showClosedDemandes,
                      setShowClosedDemandes
                    )}
                    {userTickets.filter(t => String(t.type) !== '1' && String(t.type) !== '2').length > 0 && renderTicketsList(
                      userTickets.filter(t => String(t.type) !== '1' && String(t.type) !== '2'),
                      "Autres",
                      <LifeBuoy size={20} />,
                      "#64748b",
                      showClosedOthers,
                      setShowClosedOthers
                    )}
                  </>
                )
              )}
            </div>

            <button 
              onClick={() => setShowTickets(false)} 
              style={{ width: '100%', padding: '14px', background: '#0078a4', color: 'white', border: 'none', borderRadius: '12px', fontSize: '1rem', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(0,120,164,0.2)' }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      <div className="search-container">
        <Search className="search-icon" size={20} />
        <input 
          type="text" 
          className="search-input" 
          placeholder="Entrez le nom de l'application pour la trouver"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        
        {(settings.show_health_check || settings.is_beta_user) && (
          <button 
            onClick={handleHealthCheck}
            disabled={isTesting}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: isTesting ? '#f1f5f9' : '#0078a4',
              color: isTesting ? '#94a3b8' : 'white',
              border: 'none',
              padding: '12px 24px',
              borderRadius: '12px',
              fontSize: '0.95rem',
              fontWeight: 700,
              cursor: isTesting ? 'wait' : 'pointer',
              transition: 'all 0.2s',
              boxShadow: isTesting ? 'none' : '0 4px 6px -1px rgba(0,120,164,0.2)',
              marginLeft: '15px',
              whiteSpace: 'nowrap',
              position: 'relative'
            }}
          >
            {isTesting ? <Loader2 className="loading-spinner" size={18} /> : <Activity size={18} />}
            {isTesting ? "Test en cours..." : "Tester les applis"}
            {settings.show_health_check && !settings.show_health_check_original && <span style={{ position: 'absolute', top: '-4px', right: '-4px', background: '#f59e0b', color: '#1e293b', fontSize: '0.55rem', fontWeight: 800, padding: '1px 4px', borderRadius: '6px', letterSpacing: '0.05em' }}>BETA</span>}
          </button>
        )}
      </div>

      {/* Application mise en avant (promotion) : configurée dans DSI Hub /admin/magapp > Paramètres */}
      {!searchTerm && promo && promo.url && (
        <section className="category-section">
          <a
            href={promo.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'flex', alignItems: 'center', gap: '22px', textDecoration: 'none', color: '#fff', borderRadius: '16px', padding: '18px 26px', background: 'linear-gradient(110deg, #b91c1c 0%, #7e22ce 55%, #1d4ed8 100%)', boxShadow: '0 10px 25px -8px rgba(76,29,149,0.45)', transition: 'transform 0.2s' }}
            onMouseOver={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; }}
            onMouseOut={(e) => { e.currentTarget.style.transform = 'none'; }}
          >
            {promo.logo_url && <img src={promo.logo_url} alt="" style={{ width: 96, height: 96, objectFit: 'contain', flexShrink: 0, background: '#fff', borderRadius: '20px', padding: 6 }} />}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.12em', opacity: 0.85 }}>{promo.badge}</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800, margin: '2px 0 6px' }}>{promo.title}</div>
              <div style={{ fontSize: '0.92rem', lineHeight: 1.5, opacity: 0.95 }}>{promo.text}</div>
            </div>
            <span style={{ background: '#fff', color: '#6d28d9', fontWeight: 800, fontSize: '0.95rem', padding: '12px 22px', borderRadius: '12px', whiteSpace: 'nowrap', flexShrink: 0 }}>
              {promo.cta} →
            </span>
          </a>
        </section>
      )}

      {/* Mes Favoris Section Dynamique */}
      {favoriteApps.length > 0 && (
        <section className="category-section">
          <h2 className="category-title" style={{ color: '#e11d48', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Heart size={24} fill="#e11d48" color="#e11d48" />
            Mes applications ({favoriteApps.length})
          </h2>
          <div className="apps-grid">
            {favoriteApps.map(app => (
              <AppCard 
                key={`fav-${app.id}`} 
                app={app} 
                isFavorite={true}
                isSubscribed={subscriptions.includes(app.id)}
                showSubscriptions={settings.show_subscriptions}
                toggleFavorite={toggleFavorite}
                handleSubscribe={handleSubscribe}
                handleAppClick={handleAppClick}
                formatDate={formatDate}
                healthStatus={healthResults[app.id]}
                openLibrary={openLibrary}
                showLibraryFeature={settings.show_library}
              />
            ))}
          </div>
        </section>
      )}

      {categories.map(category => {
        const catApps = appsByCategory[category.id] || [];
        if (catApps.length === 0) return null;

        return (
          <section key={category.id} className="category-section">
            <h2 className="category-title">
              {category.name} ({catApps.length})
            </h2>
            
            <div className="apps-grid">
              {catApps.map(app => (
                <AppCard 
                  key={app.id} 
                  app={app} 
                  isFavorite={favorites.includes(app.id)}
                  isSubscribed={subscriptions.includes(app.id)}
                  showSubscriptions={settings.show_subscriptions}
                  toggleFavorite={toggleFavorite}
                  handleSubscribe={handleSubscribe}
                  handleAppClick={handleAppClick}
                  formatDate={formatDate}
                  healthStatus={healthResults[app.id]}
                  openLibrary={openLibrary}
                  showLibraryFeature={settings.show_library}
                />
              ))}
            </div>
          </section>
        );
      })}

      {/* Modale détail ticket */}
      {showTicketDetail && selectedTicketData && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(4px)',
          zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px'
        }}>
          <div className="magapp-ticket-modal" style={{
            background: 'white', maxWidth: '1280px', width: '100%', borderRadius: '24px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', position: 'relative',
            maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden'
          }}>
            {/* Images des mails (logos, captures) : jamais plus larges que leur colonne */}
            <style>{'.magapp-ticket-modal img{max-width:100%;height:auto}'}</style>
            <button
              onClick={() => { setShowTicketDetail(false); setSelectedTicketData(null); }}
              style={{ position: 'absolute', top: '20px', right: '20px', background: '#f1f5f9', border: 'none', cursor: 'pointer', color: '#64748b', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10 }}
            >
              <X size={20} />
            </button>

            <div style={{ padding: '30px 35px 20px', borderBottom: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{
                  width: '48px', height: '48px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: String(selectedTicketData.type) === '1' ? '#fef2f2' : '#e0f2fe',
                  color: String(selectedTicketData.type) === '1' ? '#dc2626' : '#0369a1'
                }}>
                  {String(selectedTicketData.type) === '1' ? <AlertTriangle size={24} /> : <Clock size={24} />}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {selectedTicketData.title}
                  </h2>
                  <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                    #{selectedTicketData.id || selectedTicketData.glpi_id}
                    {selectedTicketData.date_creation && <> · Créé le {formatDate(selectedTicketData.date_creation)}</>}
                    {selectedTicketData.source && <> · Source: {selectedTicketData.source}</>}
                    {selectedTicketData.requester_name && <> · {selectedTicketData.requester_name}</>}
                  </p>
                </div>
                <span style={{
                  padding: '6px 14px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: 700, whiteSpace: 'nowrap',
                  background: String(selectedTicketData.type) === '1' ? '#fef2f2' : '#f0f9ff',
                  color: String(selectedTicketData.type) === '1' ? '#dc2626' : '#0369a1'
                }}>
                  {String(selectedTicketData.type) === '1' ? 'Incident' : 'Demande'}
                </span>
                <span style={{
                  padding: '6px 14px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: 700, whiteSpace: 'nowrap',
                  background: selectedTicketData.status_label ? (
                    ['6','7','8'].includes(String(selectedTicketData.status?.id ?? selectedTicketData.status))
                      ? '#f1f5f9' : '#dbeafe'
                  ) : '#f1f5f9',
                  color: selectedTicketData.status_label ? (
                    ['6','7','8'].includes(String(selectedTicketData.status?.id ?? selectedTicketData.status))
                      ? '#94a3b8' : '#1e40af'
                  ) : '#94a3b8'
                }}>
                  {selectedTicketData.status_label || (selectedTicketData.status?.label) || 'Inconnu'}
                </span>
              </div>
            </div>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'row', overflow: 'hidden' }}>
              {/* Colonne gauche : Détail du ticket */}
              <div style={{ flex: '1 1 50%', overflowY: 'auto', padding: '25px 30px', borderRight: '1px solid #e2e8f0' }}>
                <h3 style={{ margin: '0 0 15px 0', fontSize: '1rem', fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FileText size={18} /> Description
                </h3>
                <div style={{
                  background: '#f8fafc', borderRadius: '12px', padding: '16px',
                  fontSize: '0.9rem', lineHeight: 1.7, color: '#334155', overflowWrap: 'break-word'
                }}
                  dangerouslySetInnerHTML={{ __html: htmlDecode(selectedTicketData.content) || 'Aucune description' }}
                />

                {selectedTicketData.solution && (
                  <>
                    <h3 style={{ margin: '20px 0 15px 0', fontSize: '1rem', fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <CheckCircle2 size={18} color="#16a34a" /> Solution
                    </h3>
                    <div style={{
                      background: '#f0fdf4', borderRadius: '12px', padding: '16px', border: '1px solid #bbf7d0',
                      fontSize: '0.9rem', lineHeight: 1.7, color: '#166534', overflowWrap: 'break-word'
                    }}
                      dangerouslySetInnerHTML={{ __html: htmlDecode(selectedTicketData.solution) }}
                    />
                  </>
                )}
              </div>

              {/* Colonne droite : Commentaires */}
              <div style={{ flex: '1 1 50%', overflowY: 'auto', padding: '25px 30px', display: 'flex', flexDirection: 'column' }}>
                <h3 style={{ margin: '0 0 15px 0', fontSize: '1rem', fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <MessageCircle size={18} /> Commentaires ({ticketComments.length})
                </h3>
                <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '15px' }}>
                  {ticketComments.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '30px 10px', color: '#94a3b8', fontSize: '0.9rem' }}>
                      <MessageCircle size={36} style={{ opacity: 0.3, marginBottom: '10px' }} />
                      <p>Aucun commentaire</p>
                    </div>
                  ) : (
                    ticketComments.map((c: any, idx: number) => (
                      <div key={c.id || idx} style={{
                        padding: '12px 16px', background: '#f8fafc', borderRadius: '12px',
                        border: '1px solid #e2e8f0', fontSize: '0.88rem', lineHeight: 1.6, color: '#334155'
                      }}>
                        <div style={{ overflowWrap: 'break-word' }} dangerouslySetInnerHTML={{ __html: htmlDecode(c.content) }} />
                        <div style={{ marginTop: '8px', fontSize: '0.75rem', color: '#94a3b8', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span>{c.author_name || c.author_email || 'Inconnu'}</span>
                          <span>{c.date_creation ? formatDate(c.date_creation) : ''}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Ajouter un commentaire */}
                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '15px' }}>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end' }}>
                    <textarea
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      placeholder="Ajouter un commentaire..."
                      rows={2}
                      style={{
                        flex: 1, padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: '10px',
                        fontSize: '0.9rem', fontFamily: 'inherit', resize: 'none'
                      }}
                    />
                    <button
                      onClick={handleAddComment}
                      disabled={!newComment.trim() || isAddingComment}
                      style={{
                        padding: '10px 16px', background: newComment.trim() && !isAddingComment ? '#0078a4' : '#e2e8f0',
                        color: newComment.trim() && !isAddingComment ? 'white' : '#94a3b8',
                        border: 'none', borderRadius: '10px', cursor: newComment.trim() && !isAddingComment ? 'pointer' : 'default',
                        display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '0.85rem',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {isAddingComment ? <Loader2 size={16} className="loading-spinner" /> : <Send size={16} />}
                      Envoyer
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Commentaire de clôture (facultatif) — affiché après « Clore le ticket » */}
            {closeForm.open && (
              <div style={{ padding: '14px 30px 0', borderTop: '1px solid #e2e8f0' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                  Un commentaire de clôture ? <span style={{ fontWeight: 400, color: '#94a3b8' }}>(facultatif — visible par le technicien)</span>
                </label>
                <textarea
                  autoFocus
                  value={closeForm.text}
                  onChange={e => setCloseForm(f => ({ ...f, text: e.target.value }))}
                  rows={3}
                  maxLength={4000}
                  placeholder="Ex. : problème résolu, merci ! / Je n'en ai plus besoin…"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10, fontSize: '0.9rem', fontFamily: 'inherit', resize: 'vertical' }}
                />
              </div>
            )}
            {/* Boutons d'action */}
            <div style={{ padding: '15px 30px', borderTop: closeForm.open ? 'none' : '1px solid #e2e8f0', display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
              <button
                onClick={() => {
                  if (closeForm.open) { setCloseForm({ open: false, text: '' }); return; }
                  setShowTicketDetail(false); setSelectedTicketData(null);
                }}
                style={{ padding: '10px 20px', background: '#f1f5f9', border: 'none', borderRadius: '10px', fontSize: '0.9rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}
              >
                {closeForm.open ? 'Annuler' : 'Fermer'}
              </button>
              {selectedTicketData.id !== undefined && (selectedTicketData.status?.id !== undefined
                ? !['6','7','8'].includes(String(selectedTicketData.status.id))
                : !['6','7','8'].includes(String(selectedTicketData.status))
              ) && (
                <button
                  onClick={() => { if (!closeForm.open) setCloseForm({ open: true, text: '' }); else handleCloseTicketFromDetail(); }}
                  disabled={isClosingTicket}
                  style={{
                    padding: '10px 24px', background: isClosingTicket ? '#fca5a5' : '#dc2626',
                    color: 'white', border: 'none', borderRadius: '10px', fontSize: '0.9rem',
                    fontWeight: 700, cursor: isClosingTicket ? 'not-allowed' : 'pointer',
                    display: 'flex', alignItems: 'center', gap: '8px',
                    boxShadow: isClosingTicket ? 'none' : '0 4px 6px -1px rgba(220,38,38,0.2)'
                  }}
                >
                  {isClosingTicket ? <Loader2 size={16} className="loading-spinner" /> : <CheckCircle2 size={16} />}
                  {isClosingTicket ? 'Fermeture...' : closeForm.open ? 'Confirmer la clôture' : 'Clore le ticket'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={modalConfig.isOpen}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        defaultValue={modalConfig.defaultValue}
        placeholder={modalConfig.placeholder}
        confirmLabel={modalConfig.confirmLabel}
        cancelLabel={modalConfig.cancelLabel}
        onConfirm={modalConfig.onConfirm}
        onCancel={() => setModalConfig(prev => ({ ...prev, isOpen: false }))}
      />

      <ConsumableRequestModal
        isOpen={showConsumables}
        onClose={() => setShowConsumables(false)}
        token={localStorage.getItem('token') || ''}
        displayName={displayName}
        username={windowLogin}
      />

      <PretRequestModal
        isOpen={showPretRequest}
        onClose={() => setShowPretRequest(false)}
        token={localStorage.getItem('token') || ''}
        displayName={displayName}
        username={windowLogin}
      />

      {showFormChooser && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: '20px' }}
        >
          <div style={{ background: 'white', borderRadius: '16px', padding: '30px', width: '100%', maxWidth: '680px', maxHeight: '90vh', overflow: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>Faire une demande</h3>
              <button onClick={() => setShowFormChooser(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '5px' }}>
                <X size={24} color="#64748b" />
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
              {/* Formulaires "vitrine" (Prêts, Consommables) ET formulaires dynamiques
                  proviennent tous de /api/request-forms/published — un admin peut les
                  activer/désactiver depuis /admin/tickets -> Formulaires de demande,
                  qu'il s'agisse d'un module externe (kind='external_module', le
                  contenu/la logique restent gérés par ce module) ou d'un formulaire
                  dynamique classique. */}
              {publishedForms.map((f) => (
                <button
                  key={f.id}
                  onClick={() => {
                    setShowFormChooser(false);
                    if (f.module_target === 'consommables') setShowConsumables(true);
                    else if (f.module_target === 'prets') setShowPretRequest(true);
                    else { setActiveForm(f); setFormAnswers({}); }
                  }}
                  style={{ textAlign: 'left', padding: '14px 16px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 12 }}
                >
                  <div style={{ width: 36, height: 36, borderRadius: 10, background: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <DynamicIcon name={f.icon} size={18} color="#4338ca" />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.95rem' }}>{f.name}</div>
                    {f.description && <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 2 }}>{f.description}</div>}
                  </div>
                </button>
              ))}
              {/* Repli : accès direct accordé à cet agent (tuile Consommables) même si
                  l'entrée globale est désactivée dans Formulaires de demande. */}
              {hasConsommablesAccess && !publishedForms.some((f) => f.module_target === 'consommables') && (
                <button
                  onClick={() => { setShowFormChooser(false); setShowConsumables(true); }}
                  style={{ textAlign: 'left', padding: '14px 16px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 12 }}
                >
                  <div style={{ width: 36, height: 36, borderRadius: 10, background: '#ecfeff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <ShoppingCart size={18} style={{ color: '#0891b2' }} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.95rem' }}>Consommables</div>
                    <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: 2 }}>Toner, papier, cartouches…</div>
                  </div>
                </button>
              )}
              <button
                onClick={() => { setShowFormChooser(false); setTicketType('demande'); setShowCreateTicket(true); }}
                style={{ gridColumn: '1 / -1', textAlign: 'left', padding: '16px 18px', marginTop: 4, background: '#eff6ff', border: '2px solid #2563eb', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12 }}
              >
                <div style={{ width: 40, height: 40, borderRadius: 10, background: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Plus size={20} color="white" />
                </div>
                <div>
                  <div style={{ fontWeight: 800, color: '#1d4ed8', fontSize: '1rem' }}>Autre demande…</div>
                  <div style={{ fontSize: '0.8rem', color: '#3b82f6', marginTop: 2 }}>Un besoin non listé ci-dessus ? Décrivez-le librement.</div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {activeForm && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: '20px' }}>
          <div style={{ background: 'white', borderRadius: '16px', padding: '30px', width: '100%', maxWidth: '540px', maxHeight: '90vh', overflow: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <DynamicIcon name={activeForm.icon} size={16} color="#4338ca" />
                </div>
                <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>{activeForm.name}</h3>
              </div>
              <button
                onClick={() => { setActiveForm(null); setFormAnswers({}); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '5px' }}
              >
                <X size={24} color="#64748b" />
              </button>
            </div>
            {activeForm.description && (
              <p style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: '20px' }}>{activeForm.description}</p>
            )}

            <RequestFormFieldRenderer
              fields={activeForm.fields_config}
              answers={formAnswers}
              onChange={(key, value) => setFormAnswers((prev) => ({ ...prev, [key]: value }))}
              serviceTree={requestFormServiceTree}
              columns={activeForm.columns}
              token={localStorage.getItem('token')}
            />

            <div style={{ display: 'flex', gap: '10px', marginTop: '24px' }}>
              <button
                onClick={() => { setActiveForm(null); setFormAnswers({}); }}
                style={{ flex: 1, padding: '12px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer' }}
              >
                Annuler
              </button>
              <button
                onClick={submitRequestForm}
                disabled={submittingForm}
                style={{ flex: 2, padding: '12px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '12px', fontSize: '0.9rem', fontWeight: 700, cursor: submittingForm ? 'default' : 'pointer', opacity: submittingForm ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
              >
                {submittingForm ? <Loader2 size={18} className="loading-spinner" /> : <Clock size={18} />}
                {submittingForm ? 'Envoi...' : 'Envoyer la demande'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreateTicket && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 2000,
          padding: '20px'
        }}>
          <div style={{
            background: 'white',
            borderRadius: '16px',
            padding: '30px',
            width: '100%',
            maxWidth: '500px',
            maxHeight: '90vh',
            overflow: 'auto'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>
                {ticketType === 'incident' ? 'Signaler un incident' : 'Faire une demande'}
              </h3>
              <button
                onClick={() => { setShowCreateTicket(false); setTicketDescription(''); setTicketPhone(''); setTicketTitle(''); setTicketAttachments([]); setIsIncidentGeneral(false); setIsBlocked(false); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '5px' }}
              >
                <X size={24} color="#64748b" />
              </button>
            </div>

            <div style={{ marginBottom: '15px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Titre *
              </label>
              <input
                type="text"
                value={ticketTitle}
                onChange={(e) => setTicketTitle(e.target.value)}
                placeholder={ticketType === 'incident' ? 'Courte description de l\'incident' : 'Objet de la demande'}
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '0.95rem'
                }}
              />
            </div>

            {ticketType === 'incident' && (
              <>
                <div style={{ marginBottom: '20px', padding: '15px', background: isIncidentGeneral ? '#fef3c7' : '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <label style={{ display: 'block', marginBottom: '10px', fontWeight: 600, color: '#475569' }}>
                    Cet incident concerne :
                  </label>
                  <div style={{ display: 'flex', gap: '20px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="incidentScope"
                        checked={!isIncidentGeneral}
                        onChange={() => setIsIncidentGeneral(false)}
                        style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: '0.95rem', color: '#1e293b' }}>Uniquement moi</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="incidentScope"
                        checked={isIncidentGeneral}
                        onChange={() => setIsIncidentGeneral(true)}
                        style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: '0.95rem', color: '#1e293b' }}>Tout le monde (incident général)</span>
                    </label>
                  </div>
                </div>

                <div style={{ marginBottom: '20px', padding: '12px 15px', background: isBlocked ? '#fee2e2' : '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={isBlocked}
                      onChange={(e) => setIsBlocked(e.target.checked)}
                      style={{ width: '20px', height: '20px', cursor: 'pointer', accentColor: '#dc2626' }}
                    />
                    <span style={{ fontSize: '0.95rem', fontWeight: 600, color: isBlocked ? '#991b1b' : '#1e293b' }}>
                      Je suis bloqué(e) dans mon travail
                    </span>
                  </label>
                </div>
              </>
            )}

            {/* La description est obligatoire, comme le titre : le bouton « Créer » reste
                grisé tant qu'elle est vide (voir handleCreateTicket) et le serveur refuse le
                ticket. Le rappel n'apparaît qu'une fois le titre renseigné — c'est le moment
                où l'agent s'apprête à valider et buterait sur un bouton gris sans raison. */}
            <div style={{ marginBottom: '25px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Description *
              </label>
              <textarea
                value={ticketDescription}
                onChange={(e) => setTicketDescription(e.target.value)}
                placeholder={ticketType === 'incident' ? 'Décrivez l\'incident en détail...' : 'Décrivez votre demande en détail...'}
                rows={5}
                style={{
                  width: '100%',
                  padding: '12px',
                  border: ticketTitle.trim() && !ticketDescription.trim() ? '1px solid #dc2626' : '1px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '0.95rem',
                  fontFamily: 'inherit',
                  resize: 'vertical'
                }}
              />
              {ticketTitle.trim() && !ticketDescription.trim() && (
                <div style={{ fontSize: '0.8rem', color: '#dc2626', marginTop: '6px' }}>
                  {ticketType === 'incident' ? 'Décrivez ce qui ne va pas' : 'Décrivez ce que vous demandez'} — sans description, le ticket ne peut pas être créé.
                </div>
              )}
            </div>

            <div style={{ marginBottom: '25px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Numéro de téléphone (pour vous joindre)
              </label>
              <input
                type="tel"
                value={ticketPhone}
                onChange={(e) => setTicketPhone(e.target.value)}
                placeholder="Ex: 01 43 60 80 00"
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '0.95rem'
                }}
              />
            </div>

            <div style={{ marginBottom: '25px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Pièces jointes
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 16px', background: '#f1f5f9', borderRadius: '8px', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <Paperclip size={16} />
                  Ajouter des fichiers
                  <input
                    type="file"
                    multiple
                    onChange={(e) => setTicketAttachments([...ticketAttachments, ...Array.from(e.target.files || [])])}
                    style={{ display: 'none' }}
                  />
                </label>
                {ticketAttachments.map((file, idx) => (
                  <span key={idx} style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px', background: '#e0f2fe', borderRadius: '4px', fontSize: '0.8rem' }}>
                    {file.name}
                    <X size={14} style={{ cursor: 'pointer' }} onClick={() => setTicketAttachments(ticketAttachments.filter((_, i) => i !== idx))} />
                  </span>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => { setShowCreateTicket(false); setTicketDescription(''); setTicketPhone(''); setTicketTitle(''); setTicketAttachments([]); setIsIncidentGeneral(false); setIsBlocked(false); }}
                style={{
                  flex: 1,
                  padding: '12px',
                  background: '#f1f5f9',
                  color: '#475569',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Annuler
              </button>
              <button
                onClick={handleCreateTicket}
                disabled={!ticketTitle.trim() || !ticketDescription.trim() || isCreatingTicket}
                style={{
                  flex: 1,
                  padding: '12px',
                  background: ticketTitle.trim() && ticketDescription.trim() && !isCreatingTicket ? '#dc2626' : '#fca5a5',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontWeight: 600,
                  cursor: ticketTitle.trim() && ticketDescription.trim() && !isCreatingTicket ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px'
                }}
              >
                {isCreatingTicket ? <Loader2 size={18} className="loading-spinner" /> : (ticketType === 'incident' ? <AlertTriangle size={18} /> : <Clock size={18} />)}
                {isCreatingTicket ? 'Création...' : (ticketType === 'incident' ? "Créer l'incident" : "Créer la demande")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale de sélection d'incident haute priorité */}
      {showIncidentSelector && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 2000,
          padding: '20px'
        }}>
          <div style={{
            background: 'white',
            borderRadius: '16px',
            padding: '30px',
            width: '100%',
            maxWidth: '500px',
            maxHeight: '90vh',
            overflow: 'auto'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#dc2626' }}>
                Incidents en cours
              </h3>
              <button
                onClick={() => { setShowIncidentSelector(false); setSelectedIncidentId(null); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '5px' }}
              >
                <X size={24} color="#64748b" />
              </button>
            </div>

            <p style={{ marginBottom: '20px', color: '#64748b', fontSize: '0.95rem' }}>
              Des incidents majeurs sont déjà signalés. Votre problème est-il lié à l'un d'eux ?
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '20px' }}>
              {highPriorityIncidents.map(ticket => (
                <div 
                  key={ticket.glpi_id}
                  onClick={() => setSelectedIncidentId(ticket.glpi_id)}
                  style={{ 
                    padding: '15px', 
                    background: selectedIncidentId === ticket.glpi_id ? '#fef2f2' : '#f8fafc',
                    border: `2px solid ${selectedIncidentId === ticket.glpi_id ? '#dc2626' : '#e2e8f0'}`,
                    borderRadius: '12px', 
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                    <input
                      type="radio"
                      checked={selectedIncidentId === ticket.glpi_id}
                      onChange={() => setSelectedIncidentId(ticket.glpi_id)}
                      style={{ marginTop: '4px', cursor: 'pointer' }}
                    />
                    <div style={{ flex: 1 }}>
                      <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1e293b' }}>
                        #{ticket.glpi_id} - {ticket.title}
                      </h4>
                      <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
                        {ticket.status_label} • {formatDate(ticket.date_creation)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => { setShowIncidentSelector(false); setSelectedIncidentId(null); setTicketType('incident'); setShowCreateTicket(true); }}
                style={{
                  flex: 1,
                  padding: '12px',
                  background: '#f1f5f9',
                  color: '#475569',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Mon problème est différent
              </button>
              <button
                onClick={handleSelectExistingIncident}
                disabled={!selectedIncidentId}
                style={{
                  flex: 1,
                  padding: '12px',
                  background: selectedIncidentId ? '#dc2626' : '#fca5a5',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontWeight: 600,
                  cursor: selectedIncidentId ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px'
                }}
              >
                <AlertTriangle size={18} />
Je confirme l'incident
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale de création d'idée */}
      {showCreateIdea && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 2000,
          padding: '20px'
        }}>
          <div style={{
            background: 'white',
            borderRadius: '16px',
            padding: '30px',
            width: '100%',
            maxWidth: '500px',
            maxHeight: '90vh',
            overflow: 'auto'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>Proposer une idée</h3>
              <button
                onClick={() => { setShowCreateIdea(false); setIdeaTitle(''); setIdeaDescription(''); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '5px' }}
              >
                <X size={24} color="#64748b" />
              </button>
            </div>

            <div style={{ marginBottom: '15px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Titre de l'idée *
              </label>
              <input
                type="text"
                value={ideaTitle}
                onChange={(e) => setIdeaTitle(e.target.value)}
                placeholder="Décrivez votre idée en quelques mots"
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '0.95rem'
                }}
              />
            </div>

            <div style={{ marginBottom: '25px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Description détaillée
              </label>
              <textarea
                value={ideaDescription}
                onChange={(e) => setIdeaDescription(e.target.value)}
                placeholder="Expliquez votre idée en détail..."
                rows={5}
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '0.95rem',
                  fontFamily: 'inherit',
                  resize: 'vertical'
                }}
              />
            </div>

            <div style={{ marginBottom: '25px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600, color: '#475569' }}>
                Pièces jointes
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 16px', background: '#f1f5f9', borderRadius: '8px', cursor: 'pointer', fontSize: '0.9rem' }}>
                  <Paperclip size={16} />
                  Ajouter des fichiers
                  <input
                    type="file"
                    multiple
                    onChange={(e) => setIdeaAttachments([...ideaAttachments, ...Array.from(e.target.files || [])])}
                    style={{ display: 'none' }}
                  />
                </label>
                {ideaAttachments.map((file, idx) => (
                  <span key={idx} style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px', background: '#e0f2fe', borderRadius: '4px', fontSize: '0.8rem' }}>
                    {file.name}
                    <X size={14} style={{ cursor: 'pointer' }} onClick={() => setIdeaAttachments(ideaAttachments.filter((_, i) => i !== idx))} />
                  </span>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => { setShowCreateIdea(false); setIdeaTitle(''); setIdeaDescription(''); setIdeaAttachments([]); }}
                style={{
                  flex: 1,
                  padding: '12px',
                  background: '#f1f5f9',
                  color: '#475569',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Annuler
              </button>
              <button
                onClick={handleCreateIdea}
                disabled={!ideaTitle.trim() || isCreatingIdea}
                style={{
                  flex: 1,
                  padding: '12px',
                  background: ideaTitle.trim() && !isCreatingIdea ? '#7c3aed' : '#c4b5fd',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '1rem',
                  fontWeight: 600,
                  cursor: ideaTitle.trim() && !isCreatingIdea ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px'
                }}
              >
                {isCreatingIdea ? <Loader2 size={18} className="loading-spinner" /> : <Lightbulb size={18} />}
                {isCreatingIdea ? 'Envoi...' : 'Proposer'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Library Modal */}
      {showLibrary && selectedAppForDocs && (
        <div className="modal-overlay">
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '600px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{ background: '#f0f9ff', color: '#0078a4', padding: '10px', borderRadius: '12px' }}>
                  <GraduationCap size={24} />
                </div>
                <div>
                  <h2 style={{ margin: 0 }}>Bibliothèque : {selectedAppForDocs.name}</h2>
                  <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                    {selectedAppDocs.length} document{selectedAppDocs.length > 1 ? 's' : ''} disponible{selectedAppDocs.length > 1 ? 's' : ''}
                  </p>
                </div>
              </div>
              <button className="close-button" onClick={() => setShowLibrary(false)}><X size={20} /></button>
            </div>
            
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', height: '60vh', padding: 0 }}>
              {settings.is_beta_user && (
                <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', background: '#f8fafc' }}>
                  <button 
                    onClick={() => setLibraryTab('public')}
                    style={{ 
                      flex: 1, 
                      padding: '12px', 
                      border: 'none', 
                      background: libraryTab === 'public' ? 'white' : 'transparent',
                      borderBottom: libraryTab === 'public' ? '2px solid #0078a4' : 'none',
                      color: libraryTab === 'public' ? '#0078a4' : '#64748b',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    Documentation
                  </button>
                  <button 
                    onClick={() => setLibraryTab('technical')}
                    style={{ 
                      flex: 1, 
                      padding: '12px', 
                      border: 'none', 
                      background: libraryTab === 'technical' ? 'white' : 'transparent',
                      borderBottom: libraryTab === 'technical' ? '2px solid #0078a4' : 'none',
                      color: libraryTab === 'technical' ? '#0078a4' : '#64748b',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    Technique
                  </button>
                </div>
              )}

              <div style={{ flex: 1, overflowY: 'auto', padding: '20px' }}>
                {selectedAppDocs.filter(d => libraryTab === 'technical' ? d.is_technical : !d.is_technical).length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px 0', color: '#94a3b8' }}>
                    <FileText size={48} style={{ opacity: 0.3, marginBottom: '16px' }} />
                    <p>Aucun document {libraryTab === 'technical' ? 'technique' : ''} n'est disponible pour cette application.</p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {selectedAppDocs
                      .filter(d => libraryTab === 'technical' ? d.is_technical : !d.is_technical)
                      .map(doc => (
                      <div 
                        key={doc.id} 
                        className="doc-item" 
                        onClick={() => openDoc(doc)}
                        style={{ 
                          display: 'flex', 
                          alignItems: 'center', 
                          gap: '16px', 
                          padding: '16px', 
                          background: '#f8fafc', 
                          borderRadius: '12px', 
                          cursor: 'pointer',
                          transition: 'all 0.2s',
                          border: '1px solid #e2e8f0',
                          position: 'relative'
                        }}
                      >
                        <div style={{ 
                          background: doc.doc_type === 'pdf' ? '#fee2e2' : (doc.doc_type === 'youtube' ? '#ffedd5' : '#f0f9ff'),
                          color: doc.doc_type === 'pdf' ? '#dc2626' : (doc.doc_type === 'youtube' ? '#ea580c' : '#0078a4'),
                          padding: '10px',
                          borderRadius: '10px'
                        }}>
                          {doc.doc_type === 'pdf' && <FileText size={20} />}
                          {doc.doc_type === 'youtube' && <Activity size={20} />}
                          {doc.doc_type === 'link' && <Eye size={20} />}
                        </div>
                        
                        <div style={{ flex: 1 }}>
                          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: doc.is_favorite ? 800 : 600 }}>
                            {doc.title}
                            {doc.is_favorite && <Star size={14} fill="#f59e0b" color="#f59e0b" style={{ marginLeft: '8px' }} />}
                            {doc.is_technical && <Briefcase size={14} color="#64748b" style={{ marginLeft: '8px' }} />}
                          </h3>
                          <p style={{ margin: '4px 0 0 0', fontSize: '0.8rem', color: '#94a3b8' }}>
                            Ajouté le {new Date(doc.created_at).toLocaleDateString('fr-FR')}
                          </p>
                        </div>
                        
                        <button style={{ 
                          background: '#0f172a', 
                          color: 'white', 
                          border: 'none', 
                          borderRadius: '8px', 
                          padding: '6px 12px', 
                          fontSize: '0.8rem', 
                          fontWeight: 600 
                        }}>
                          Ouvrir
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Doc Viewer Modal */}
      {sdsiUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="SDSI — Schéma Directeur des Systèmes d’Information"
          style={{ position: 'fixed', inset: 0, zIndex: 5000, background: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2vh 2vw' }}
          onClick={(e) => { if (e.target === e.currentTarget) setSdsiUrl(null); }}
        >
          <div style={{ width: '100%', maxWidth: 1400, height: '100%', background: 'white', borderRadius: 14, overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 25px 60px rgba(0,0,0,0.35)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '6px 10px 6px 16px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#1e4e8c', fontSize: '0.95rem' }}>
                <Compass size={18} /> SDSI
              </span>
              <span style={{ display: 'inline-flex', gap: 4 }}>
                <button
                  type="button"
                  title="Ouvrir SDSI dans un onglet"
                  aria-label="Ouvrir SDSI dans un onglet"
                  onClick={() => { window.open('/sdsi/', '_blank', 'noopener'); setSdsiUrl(null); }}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 6, borderRadius: 8, color: '#475569', display: 'inline-flex' }}
                >
                  <ExternalLink size={18} />
                </button>
                <button
                  type="button"
                  title="Fermer (Échap)"
                  aria-label="Fermer SDSI"
                  onClick={() => setSdsiUrl(null)}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 6, borderRadius: 8, color: '#475569', display: 'inline-flex' }}
                >
                  <X size={20} />
                </button>
              </span>
            </div>
            <iframe src={sdsiUrl} title="SDSI" style={{ flex: 1, width: '100%', border: 'none' }} />
          </div>
        </div>
      )}

      {showDocViewer && activeDoc && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ width: '95vw', height: '90vh', maxWidth: '1200px' }}>
            <div className="modal-header" style={{ padding: '16px 24px' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.2rem' }}>{activeDoc.title}</h2>
                  {activeDoc.description && <p style={{ margin: '4px 0 0', fontSize: '0.85rem', color: '#64748b' }}>{activeDoc.description}</p>}
                </div>
              <button className="close-button" onClick={() => setShowDocViewer(false)}><X size={20} /></button>
            </div>
            
            <div style={{ flex: 1, background: '#f1f5f9', position: 'relative' }}>
              {activeDoc.doc_type === 'pdf' && (
                <iframe 
                  src={activeDoc.url.startsWith('http') ? activeDoc.url : (activeDoc.url.startsWith('/uploads') || activeDoc.url.startsWith('/api/storage') ? activeDoc.url : (activeDoc.url.startsWith('/storage') ? '/api' + activeDoc.url : `/api/magapp/docs/file/${activeDoc.url}`))} 
                  style={{ width: '100%', height: '100%', border: 'none' }}
                  title={activeDoc.title}
                />
              )}
              {activeDoc.doc_type === 'youtube' && (
                <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'black' }}>
                  <iframe 
                    width="100%" 
                    height="100%" 
                    src={(() => {
                      let url = activeDoc.url;
                      if (!url) return '';
                      
                      // Match video ID from various YouTube URL formats
                      const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
                      const match = url.match(regExp);
                      
                      let id = (match && match[2].length === 11) ? match[2] : null;
                      
                      if (!id) {
                        // Fallback if URL is just the ID
                        if (url.length === 11) id = url;
                      }
                      
                      if (id) {
                        return `https://www.youtube.com/embed/${id}?rel=0&modestbranding=1&autoplay=0`;
                      }
                      
                      // Return original URL if no ID found (might be a direct embed link)
                      return url;
                    })()}
                    title="YouTube video player" 
                    frameBorder="0" 
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
                    allowFullScreen
                  />
                </div>
              )}
              {activeDoc.doc_type === 'link' && (
                <iframe 
                  src={activeDoc.url} 
                  style={{ width: '100%', height: '100%', border: 'none', background: 'white' }}
                  title={activeDoc.title}
                />
              )}
            </div>
            
            <div className="modal-footer" style={{ padding: '20px 30px', background: 'white', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ flex: 1 }}>
                <p style={{ margin: 0, fontWeight: 700, color: '#0f172a' }}>Ce document vous a-t-il été utile ?</p>
                <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>Votre note nous aide à améliorer la bibliothèque.</p>
              </div>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {[1, 2, 3, 4, 5].map(star => (
                  <button 
                    key={star}
                    onClick={(e) => { 
                      e.preventDefault();
                      e.stopPropagation();
                      console.log('Star clicked:', star); 
                      submitRating(star); 
                    }}
                    disabled={isRecordingInteraction || docRating > 0}
                    className="star-rating-btn"
                    style={{ 
                      background: 'none', 
                      border: 'none', 
                      cursor: docRating > 0 ? 'default' : 'pointer',
                      padding: '12px',
                      color: (docRating || 0) >= star ? '#f59e0b' : '#cbd5e1',
                      transition: 'all 0.2s',
                      pointerEvents: 'auto',
                      position: 'relative',
                      zIndex: 2000,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Star 
                      size={40} 
                      fill={(docRating || 0) >= star ? "#f59e0b" : "none"} 
                      style={{ pointerEvents: 'none' }} 
                    />
                  </button>
                ))}
                
                {docRating > 0 && (
                  <div style={{ marginLeft: '16px' }}>
                    <span style={{ background: '#dcfce7', color: '#166534', padding: '6px 16px', borderRadius: '20px', fontWeight: 700, fontSize: '0.9rem' }}>
                      Merci !
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ChatWidget rightOffset={forumChatOffset} liveEnabled={settings.show_chat_live} beta={settings.show_chat_live && !(settings as any).show_chat_live_original} />
    </div>
  );
}

interface AppCardProps {
  app: AppItem;
  isFavorite: boolean;
  isSubscribed: boolean;
  showSubscriptions: boolean;
  toggleFavorite: (e: React.MouseEvent, appId: number) => void;
  handleSubscribe: (e: React.MouseEvent, app: AppItem) => void;
  handleAppClick: (app: AppItem) => void;
  formatDate: (dateStr: string | null) => string;
  healthStatus?: 'ok' | 'fail';
  openLibrary: (app: AppItem) => void;
  showLibraryFeature: boolean;
}

const AppCard: React.FC<AppCardProps> = ({ app, isFavorite, isSubscribed, showSubscriptions, toggleFavorite, handleSubscribe, handleAppClick, formatDate, healthStatus, openLibrary, showLibraryFeature }) => {
  const isMaint = app.is_maintenance === 1;
  const nextMaint = !isMaint ? app.next_maintenance : null;
  const nextMaintTooltip = nextMaint ? [
    `📅 ${nextMaint.name}`,
    `Du ${formatDate(nextMaint.start_date)} au ${formatDate(nextMaint.end_date)}`,
    `${nextMaint.severity === 'majeure' ? 'Gravité majeure' : 'Gravité mineure'} — ${nextMaint.has_interruption ? 'avec interruption de service' : 'sans interruption de service'}`,
    nextMaint.description || '',
  ].filter(Boolean).join('\n') : '';
  const healthClass = healthStatus === 'ok' ? 'health-ok' : (healthStatus === 'fail' ? 'health-fail' : '');
  
  return (
    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
      <a 
        href={isMaint || app.prive_bloque ? undefined : app.url} 
        target={isMaint || app.prive_bloque ? undefined : "_blank"} 
        rel="noopener noreferrer" 
        className={`app-card ${isMaint ? 'maintenance' : ''} ${healthClass}`}
        title={isMaint ? `En maintenance du ${formatDate(app.maintenance_start)} au ${formatDate(app.maintenance_end)}` : app.prive_bloque ? 'Application privée : seuls ses vibecodeurs peuvent l\'ouvrir' : app.description}
        aria-disabled={app.prive_bloque || undefined}
        onClick={(e) => { 
          if (isMaint || app.prive_bloque) {
            e.preventDefault(); 
          } else {
            handleAppClick(app);
          }
        }}
        style={{ cursor: isMaint || app.prive_bloque ? 'not-allowed' : 'pointer', flexGrow: 1 }}
      >
        <div className="health-bar"></div>
        <div className="app-icon-container">
          <img 
            src={app.icon} 
            alt={app.name} 
            style={{ filter: isMaint ? 'grayscale(1) opacity(0.5)' : 'none' }}
            onError={(e) => { (e.target as HTMLImageElement).src = '/api/img/default.png'; }} 
          />
        </div>
        <span className="app-name" style={{ 
          color: isMaint ? '#94a3b8' : 'var(--text-blue)', 
          paddingRight: '80px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>{app.name}</span>

          </div>
          {app.vibecode && (app.vibecodeurs || app.prive) ? (
            <span style={{ display: 'inline-flex', marginLeft: 6, flexShrink: 0 }} aria-label={app.vibecodeurs ? `Vibecodée par ${app.vibecodeurs}` : undefined}>
              {app.prive ? (
                <span title={app.prive_bloque ? "Application privée : seuls ses vibecodeurs peuvent l'ouvrir" : 'Application privée : vous en êtes vibecodeur'}
                  style={{ height: 24, padding: '0 8px', borderRadius: 12, display: 'inline-flex', alignItems: 'center', gap: 3, marginRight: 4,
                    background: '#fef3c7', color: '#92400e', fontSize: '.62rem', fontWeight: 700, border: '2px solid #fff' }}>
                  <Lock size={11} /> Privé
                </span>
              ) : null}
              {(app.vibecodeurs || '').split(',').map(n => n.trim()).filter(Boolean).map((nom, i) => (
                <span key={nom} title={`Vibecodée par ${nom}`}
                  style={{ width: 24, height: 24, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '.62rem', fontWeight: 700, color: '#fff', border: '2px solid #fff', marginLeft: i ? -6 : 0,
                    background: ['#283c9b', '#7a2f7d', '#cd232d', '#0e7490', '#b45309'][[...nom].reduce((h, c) => h + c.charCodeAt(0), 0) % 5] }}>
                  {nom.split(/[\s-]+/).filter(Boolean).map(m => m[0]).join('').slice(0, 2).toUpperCase()}
                </span>
              ))}
              {app.depot ? (
                <span title={`${/github\.com/i.test(app.depot) ? 'Dépôt GitHub' : 'Dépôt de code (Gitea)'} : ${app.depot}`}
                  style={{ width: 24, height: 24, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginLeft: 4,
                    background: '#24292f', color: '#fff', border: '2px solid #fff' }}>
                  {/github\.com/i.test(app.depot) ? <Github size={13} /> : <GitBranch size={13} />}
                </span>
              ) : null}
            </span>
          ) : null}
          {healthStatus === 'ok' && <CheckCircle2 size={14} color="#22c55e" />}
          {healthStatus === 'fail' && <XCircle size={14} color="#ef4444" />}
        </span>
        
        {isMaint && (
          <div className="maintenance-overlay" style={{ right: '85px' }}>
            <Clock size={14} />
            <span>Maintenance</span>
          </div>
        )}
      </a>

      <div className="card-actions" style={{ position: 'absolute', right: '25px', display: 'flex', gap: '8px', zIndex: 5 }}>
        {nextMaint && (
          <span
            title={nextMaintTooltip}
            style={{
              background: '#eef2ff',
              border: '1px solid #c7d2fe',
              borderRadius: '50%',
              width: '32px',
              height: '32px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
              color: '#4f46e5',
              flexShrink: 0,
            }}
          >
            <Wrench size={15} />
          </span>
        )}
        {app.url_test && (
          <a
            className="animate-hover"
            href={app.url_test}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            title={`Accéder à la version de test : ${app.url_test}`}
            style={{
              background: 'white',
              border: '1px dashed #c4b5fd',
              borderRadius: '50%',
              width: '32px',
              height: '32px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
              color: '#8b5cf6',
              transition: 'all 0.2s',
              textDecoration: 'none'
            }}
          >
            <FlaskConical size={15} />
          </a>
        )}
        {showSubscriptions && (
          <button 
            className="subscribe-btn-custom animate-hover"
            onClick={(e) => handleSubscribe(e, app)}
            title={isSubscribed ? "Se désabonner des alertes" : "S'abonner aux alertes maintenance"}
            style={{ 
              background: 'white', 
              border: '1px solid #e2e8f0', 
              borderRadius: '50%', 
              width: '32px', 
              height: '32px', 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'center', 
              cursor: 'pointer',
              boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
              color: isSubscribed ? '#0078a4' : '#94a3b8',
              transition: 'all 0.2s'
            }}
          >
            <Bell size={16} fill={isSubscribed ? "#0078a4" : "none"} />
          </button>
        )}
        {showLibraryFeature && (app.doc_count || 0) > 0 && (
          <div style={{ position: 'relative' }}>
            <button 
              className="library-btn-custom animate-hover"
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); openLibrary(app); }}
              title="Consulter la documentation"
              style={{ 
                background: 'white', 
                color: '#0f172a',
                borderRadius: '50%', 
                width: '32px', 
                height: '32px', 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center', 
                cursor: 'pointer',
                border: '1px solid #e2e8f0',
                boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                transition: 'all 0.2s'
              }}
            >
              <GraduationCap size={16} />
            </button>
          </div>
        )}
        <button 
          className="favorite-btn animate-hover"
          onClick={(e) => toggleFavorite(e, app.id)}
          title={isFavorite ? "Retirer des favoris" : "Ajouter aux favoris"}
          style={{ 
            background: 'white', 
            border: '1px solid #e2e8f0', 
            borderRadius: '50%', 
            width: '32px', 
            height: '32px', 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center', 
            cursor: 'pointer',
            boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
            color: isFavorite ? '#e11d48' : '#94a3b8',
            transition: 'all 0.2s'
          }}
        >
          <Heart size={18} fill={isFavorite ? "#e11d48" : "none"} />
        </button>
      </div>
    </div>
  );
};

export default App;
