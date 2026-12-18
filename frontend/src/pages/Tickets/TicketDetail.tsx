import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import 'react-quill-new/dist/quill.snow.css';
import Header from '../../components/Header';
import CreateTaskModal from '../../components/CreateTaskModal';
import { useAuth } from '../../contexts/AuthContext';
import { useADSearch } from '../../utils/useADSearch';
import { normalizeLinksHtml } from './ticketEditor';
import AssociateProblemModal from './AssociateProblemModal';
import ProblemModal from './ProblemModal';
import ResponseSuggestions from './ResponseSuggestions';
import ReplyEditor from './ReplyEditor';
import QualificationSheet from './QualificationSheet';
import ReplyRecipients from './ReplyRecipients';
import DocumentSuggestions from './DocumentSuggestions';
import type { AttachDoc } from './DocumentSuggestions';
import PasswordChangeModal, { looksLikePasswordTicket } from './PasswordChangeAction';
import { Phone, MessageSquare, Upload, X, Edit3, Columns, Send, Ban, ChevronDown, AlertTriangle } from 'lucide-react';
import SiteSelectField from '../../components/SiteSelectField';
import { formatDateTime, formatDate as formatDateParis } from '../../utils/datetime';
import UserHoverCard from '../../components/tickets/UserHoverCard';
import AgentPresenceBadge from '../../components/AgentPresenceBadge';
import TicketOnboardingPanel from './TicketOnboardingPanel';
import { useClosureCheck } from './ClosureTasks';
import SoftwareSelect from '../../components/SoftwareSelect';
import DsiPresenceBadge, { loadDsiAgentsStatus, findDsiAgentStatus, buildDsiTooltip } from '../../components/DsiPresenceBadge';
import type { DsiAgentStatus } from '../../components/DsiPresenceBadge';
import { stripDangerousHtmlTags } from '../../utils/sanitizeHtml';
import RemoteControlIcon from '../../components/RemoteControlIcon';

function decodeHtml(str: string) {
  const txt = document.createElement('textarea');
  txt.innerHTML = str;
  return txt.value;
}

// Diagnostic de qualification : riche depuis la feuille de qualification, mais les notes
// antérieures sont du texte simple — on convertit leurs sauts de ligne pour qu'elles
// restent lisibles. Passé par stripDangerousHtmlTags avant toute injection.
function qualifNoteHtml(note: string | null | undefined) {
  const html = stripDangerousHtmlTags(note || '');
  return /<[a-z][^>]*>/i.test(html) ? html : html.replace(/\n/g, '<br>');
}

// Longueur du texte visible d'un contenu riche : <p><br></p> ne doit pas compter comme
// un diagnostic saisi (contrôle d'ajout au bouton « Marquer comme qualifié »).
function richTextLength(html: string | null | undefined) {
  return (html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().length;
}

// Compare deux contenus de message (HTML ou texte brut, entités et espaces
// variables) pour reconnaître qu'une solution historique est déjà présente
// dans un followup et éviter un doublon dans le feed.
function sameMessageText(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const clean = (v: string) => decodeHtml(v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const x = clean(a);
  const y = clean(b);
  return x.length > 0 && x === y;
}

// Âge d'un ticket : le badge affiché est l'âge ACTIF (temps de traitement réel,
// hors périodes « En attente »), pas l'âge calendaire depuis la création. Ces
// helpers construisent un libellé explicite et un tooltip détaillé pour éviter
// toute confusion (ex. ticket créé il y a 90 j mais actif seulement ~32 j).
function formatActiveAge(ticket: any): string {
  const ad = ticket?.active_days;
  if (ad == null) return '';
  if (ad < 1) return '<1 j actif';
  const d = Math.round(ad);
  return `${d} j actif${d > 1 ? 's' : ''}`;
}

function buildAgeTooltip(ticket: any): string {
  const lines: string[] = [];
  const ad = ticket?.active_days;
  if (ad != null) {
    lines.push(`Âge actif : ${ad < 1 ? '<1' : Math.round(ad)} j`);
    lines.push("Temps de traitement réel, hors périodes « En attente ».");
  }
  if (ticket?.date_creation) {
    const start = new Date(ticket.date_creation).getTime();
    const end = ticket.date_solved ? new Date(ticket.date_solved).getTime()
      : ticket.date_closed ? new Date(ticket.date_closed).getTime()
      : Date.now();
    const totalDays = Math.max(0, (end - start) / 86400000);
    const waitDays = (ticket.total_waiting_seconds || 0) / 86400;
    let line = `Total depuis la création : ${totalDays < 1 ? '<1' : Math.round(totalDays)} j`;
    if (waitDays >= 0.5) line += `, dont ${Math.round(waitDays)} j inactifs (« En attente »)`;
    lines.push(line);
  }
  return lines.join('\n');
}

// Point d'entrée unique pour afficher un HTML de ticket / commentaire / solution :
// décodage des entités, normalisation des liens sans schéma (cf. ticketEditor)
// puis réécriture des images GLPI / cid:.
function renderTicketHtml(raw: string, cidMap?: Record<string, number>): string {
  let s = decodeHtml(raw || '');
  // Les commentaires texte brut (ex. réponses mail/formulaire sans HTML) contiennent
  // des retours à la ligne qui seraient ignorés en HTML : on les convertit en <br>.
  if (s && !/<[a-z][\s\S]*>/i.test(s)) {
    s = s.replace(/\r\n/g, '\n').replace(/\n/g, '<br>');
  }
  return rewriteGlpiImages(normalizeLinksHtml(s), cidMap);
}

// Réécrit les liens d'images GLPI (document.send.php + cid:) vers notre proxy authentifié.
// cidMap : { "image001.png" → docid } — fourni quand le ticket vient d'un email inline.
function rewriteGlpiImages(html: string, cidMap?: Record<string, number>): string {
  if (!html) return html;
  const token = localStorage.getItem('token') || '';
  let out = html;

  // Sécurité : le contenu vient d'emails importés tels quels (Outlook/Word ajoutent
  // souvent <base href="..."> dans le HTML). Injecté via dangerouslySetInnerHTML, un
  // <base> prend effet sur TOUTE la page (pas seulement le fragment) et détourne la
  // résolution de tous les liens/appels relatifs (ex: "Accueil" → site externe, voire
  // les appels /api/* avec le token JWT). On le retire, avec les <meta refresh> pour
  // la même raison (redirection auto de la page entière).
  out = out
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*http-equiv\s*=\s*["']?refresh)[^>]*>/gi, '')
    // Un <style>/<link> injecté via dangerouslySetInnerHTML devient global et peut
    // imposer white-space:nowrap (ou autre) à TOUTE la page. On les retire, ainsi que
    // le <head>/<title> ambiants des imports Outlook/Word.
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi, '')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    // Les emails Outlook/Word utilisent des espaces insécables (&nbsp; / &#160; /
    // U+00A0). Contrairement aux espaces normales, elles n'offrent AUCUN point de
    // rupture : le texte devient une ligne unique qui ne se coupe pas « mot à mot ».
    // On les remplace par des espaces normales pour rétablir le retour à la ligne.
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/gi, ' ')
    .replace(/\u00A0/g, ' ');

  // Réécriture des cid: (images inline d'email : cid:image001.png@XXXXX)
  if (cidMap && Object.keys(cidMap).length > 0) {
    out = out.replace(
      /(src\s*=\s*["'])cid:([^@"']+)@[^"']*["']/gi,
      (_m, p1, cidFilename) => {
        const docid = cidMap[cidFilename.toLowerCase()];
        if (!docid) return _m;
        return `${p1}/api/glpi/document/${docid}?token=${encodeURIComponent(token)}"`;
      }
    );
  }

  // Réécriture des document.send.php
  out = out.replace(
    /(?:https?:\/\/[^"'\s)]*?)?\/glpi\/front\/document\.send\.php\?([^"'\s)]*)/gi,
    (_m, qs) => {
      const params = new URLSearchParams(String(qs).replace(/&amp;/g, '&'));
      const docid = params.get('docid');
      if (!docid) return _m;
      return `/api/glpi/document/${docid}?token=${encodeURIComponent(token || "")}`;
    }
  );
  // Ajoute le token d'auth aux URLs de PJ qui n'en ont pas encore.
  out = out.replace(
    /(src\s*=\s*["'])(\/api\/tickets\/\d+\/attachments\/\d+)((?:\?[^"']*)?)(["'])/gi,
    (_m, p1, url, qs, p4) => {
      if (/[?&]token=/.test(qs)) return _m;
      const sep = qs ? '&' : '?';
      return `${p1}${url}${qs}${sep}token=${encodeURIComponent(token)}${p4}`;
    }
  );
  return out;
}

const STATUS_COLORS: Record<number, string> = {
  1: '#6366f1', 2: '#8b5cf6', 3: '#f59e0b',
  4: '#f97316', 5: '#22c55e', 6: '#64748b', 7: '#64748b', 8: '#ef4444'
};

const PRIORITY_COLORS: Record<number, string> = {
  2: '#22c55e', 3: '#f59e0b', 4: '#f97316', 5: '#ef4444',
};
const PRIORITY_LABELS: Record<number, string> = {
  2: 'Basse', 3: 'Normale', 4: 'Haute', 5: 'Très haute',
};
const IMPACT_INFO: Record<number, { icon: string; label: string }> = {
  2: { icon: '👤', label: '1 utilisateur' },
  3: { icon: '👥', label: 'Groupe de travail' },
  4: { icon: '🏢', label: 'Service / Direction' },
  5: { icon: '🌍', label: 'Global' },
};

const STATUS_NAMES: Record<number, string> = {
  1: 'Nouveau', 2: 'En cours (Attribué)', 3: 'En cours (Planifié)',
  4: 'En attente', 5: 'Résolu', 6: 'Clos', 7: 'Clos', 8: 'Rejeté'
};

// Miroir de CALL_OUTCOMES (backend/modules/tickets/services/qualification.service.js) :
// les appels sont lus depuis l'historique (action « call_logged », new_value = résultat).
const CALL_OUTCOME_LABELS: Record<string, string> = {
  joint: 'Utilisateur joint',
  non_joint: 'Non joint (pas de réponse)',
  message: 'Message laissé',
};
const CALL_OUTCOME_COLORS: Record<string, string> = {
  joint: '#15803d',
  non_joint: '#b91c1c',
  message: '#b45309',
};

// Résultat d'une recherche annuaire (base locale puis Active Directory) pour le champ
// « Personne appelée » de la modale d'appel.
type Correspondant = { name?: string; email?: string; username?: string; phone?: string };

// Qui a été joint et à quel numéro, lu dans la colonne metadata de la ligne d'historique
// (voir qualification.service.logCall). JSONB côté Postgres, donc déjà un objet — mais une
// ligne reprise à la main en base pourrait arriver en chaîne, et les appels antérieurs à
// ce champ n'ont pas de metadata du tout.
type TraceAppel = { called_name?: string; called_number?: string };
function callTrace(h: { metadata?: unknown }): { name: string | null; number: string | null } {
  const brut = h?.metadata;
  const meta = (typeof brut === 'string'
    ? (() => { try { return JSON.parse(brut) as TraceAppel | null; } catch { return null; } })()
    : (brut as TraceAppel | null)) || {};
  return { name: meta.called_name || null, number: meta.called_number || null };
}

// Bascules d'affichage de la section « Activité ». Tâches et appels sont montrés d'office à
// tout le monde : ce sont eux qui racontent le travail réellement fait sur le ticket, et les
// laisser cachés faisait croire à un ticket sans suivi. Changements de statut et assignations
// restent masqués — trop bavards pour un affichage par défaut. Ces valeurs ne s'appliquent
// qu'à l'agent qui n'a jamais cliqué le filtre ; dès qu'il l'a fait, son choix premier est
// conservé (voir activityTogglesKey dans le composant).
const ACTIVITY_DEFAULTS = { tasks: true, status: false, assignments: false, calls: true } as const;
type ActivityFilter = keyof typeof ACTIVITY_DEFAULTS;
// Ce que l'on met en réserve sous ticket_activity_toggles_<agent>. « touched » distingue
// l'absence de choix d'un choix explicite « masquer ».
type ActivityStored = Partial<Record<ActivityFilter, boolean>> & {
  touched?: Partial<Record<ActivityFilter, boolean>>;
};

const VALID_TRANSITIONS: Record<number, { to: number; label: string; color: string }[]> = {
  1: [{ to: 3, label: 'Prendre en charge', color: '#f59e0b' }],
  2: [{ to: 3, label: 'Prendre en charge', color: '#f59e0b' }, { to: 1, label: 'Réinitialiser', color: '#64748b' }],
  3: [{ to: 3, label: 'Prendre en charge', color: '#f59e0b' }, { to: 4, label: 'Mettre en pause', color: '#f97316' }, { to: 5, label: 'Résoudre', color: '#22c55e' }],
  4: [{ to: 3, label: 'Reprendre', color: '#f59e0b' }, { to: 5, label: 'Résoudre', color: '#22c55e' }],
  5: [{ to: 6, label: 'Fermer', color: '#64748b' }, { to: 2, label: 'Réouvrir', color: '#f59e0b' }],
  6: [{ to: 2, label: 'Réouvrir', color: '#f59e0b' }],
  8: [{ to: 2, label: 'Réouvrir', color: '#f59e0b' }],
};

// Modes de réponse du ticket : sélecteur vertical façon "dossiers à onglets" (cf. zone de réponse).
type ReplyMode = 'comment' | 'internal' | 'email' | 'resolution';
const REPLY_MODES: { key: ReplyMode; label: string; icon: string; color: string; bg: string; border: string; accent: string }[] = [
  { key: 'comment', label: 'Commentaire simple', icon: '💬', color: '#52525b', bg: '#f4f4f5', border: '#d4d4d8', accent: '#94a3b8' },
  { key: 'internal', label: 'Note interne', icon: '🔒', color: '#c2410c', bg: '#fff7ed', border: '#fdba74', accent: '#fb923c' },
  { key: 'email', label: 'Réponse e-mail', icon: '✉️', color: '#1d4ed8', bg: '#eff6ff', border: '#93c5fd', accent: '#38bdf8' },
  { key: 'resolution', label: 'Résolution', icon: '✅', color: '#15803d', bg: '#f0fdf4', border: '#86efac', accent: '#10b981' },
];

// Teinte "à peine visible" : mélange ~6% de la couleur (hex) dans du blanc.
const faintTintOf = (hex: string) => {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const t = (v: number) => Math.round(255 - (255 - v) * 0.06);
  return `rgb(${t(r)}, ${t(g)}, ${t(b)})`;
};

// Séparateur de panneaux réutilisable (drag pour redimensionner). Identique partout.
function PaneDivider({ onMouseDown }: { onMouseDown: (e: React.MouseEvent) => void }) {
  return (
    <div
      onMouseDown={onMouseDown}
      style={{
        width: 5, flexShrink: 0, cursor: 'col-resize', background: 'transparent',
        borderLeft: '1px solid #e4e4e7', borderRight: '1px solid #e4e4e7',
        transition: 'background 0.15s',
      }}
      onMouseEnter={e => (e.currentTarget.style.background = '#e0e7ff')}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
    />
  );
}

// Avancement d'un statut de tâche. Une tâche d'équipe vit en N lignes
// (une par membre) : on affiche le statut le plus avancé du groupe. Le rang
// rend le fusionnement indépendant de l'ordre des lignes (ordre DB aléatoire).
function taskStatutRank(statut?: string) {
  if (statut === 'abandonnee') return 4;
  if (statut === 'terminé') return 3;
  if (statut === 'sans_objet' || statut === 'refuse') return 2;
  if (statut === 'en_cours') return 1;
  return 0;
}

const TASK_DONE_STATUTS = new Set([
  'terminé', 'terminee', 'terminée',
  'sans_objet',
  'refuse', 'refusee', 'refusée',
  'abandonnee', 'abandonnée',
]);

// Même agrégation que le backend de clôture : une tâche d'équipe est jugée
// sur le statut le plus « avancé » de ses lignes.
const TASK_STATUS_PRIORITY = new Map<string, number>([
  ['a_faire', 0],
  ['refuse', 1], ['refusee', 1], ['refusée', 1],
  ['en_cours', 2],
  ['sans_objet', 3],
  ['terminé', 4], ['terminee', 4], ['terminée', 4],
  ['abandonnee', 5], ['abandonnée', 5],
]);

function hasBlockingTicketTasks(tasks: any[]): boolean {
  const groups = new Map<string, { statut: string; isArbitrage: boolean; pendingArbitrage: boolean }>();
  for (const task of tasks) {
    const key = task.team_group_id ? `team:${task.team_group_id}` : `id:${task.id}`;
    const group = groups.get(key) || { statut: 'a_faire', isArbitrage: false, pendingArbitrage: false };
    const statut = task.statut || 'a_faire';
    if ((TASK_STATUS_PRIORITY.get(statut) ?? 0) > (TASK_STATUS_PRIORITY.get(group.statut) ?? 0)) group.statut = statut;
    if (task.is_arbitrage) {
      group.isArbitrage = true;
      if (!task.arbitrage_decision) group.pendingArbitrage = true;
    }
    groups.set(key, group);
  }
  return [...groups.values()].some(group => {
    const terminal = TASK_DONE_STATUTS.has(group.statut);
    return group.isArbitrage ? group.pendingArbitrage && !terminal : !terminal;
  });
}

export default function TicketDetail() {
  const { id } = useParams();
  const { user, token } = useAuth();
  const isEmbedded = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embedded') === '1';
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [mobileTab, setMobileTab] = useState<'discussion' | 'infos'>('discussion');

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [ticket, setTicket] = useState<any>(null);
  const [pendingAssign, setPendingAssign] = useState<{ userId: number; agent: DsiAgentStatus } | null>(null);
  const [comments, setComments] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [ticketTasks, setTicketTasks] = useState<any[]>([]);
  const taskPendingRef = React.useRef<Set<number>>(new Set());
  const taskMutationRef = React.useRef(0);
  // Bascules d'affichage de la section "Activité" : tâches, changements de statut,
  // assignations et appels. Défauts : ACTIVITY_DEFAULTS (tâches et appels visibles) ; seul
  // le clic de l'agent est mémorisé, par utilisateur.
  const activityTogglesKey = `ticket_activity_toggles_${user?.username || 'anon'}`;
  const [showActivityTasks, setShowActivityTasks] = useState<boolean>(ACTIVITY_DEFAULTS.tasks);
  const [showActivityStatus, setShowActivityStatus] = useState<boolean>(ACTIVITY_DEFAULTS.status);
  const [showActivityAssignments, setShowActivityAssignments] = useState<boolean>(ACTIVITY_DEFAULTS.assignments);
  const [showActivityCalls, setShowActivityCalls] = useState<boolean>(ACTIVITY_DEFAULTS.calls);
  const togglesLoadedRef = useRef<string | null>(null);
  const togglesSkipSaveRef = useRef(false);
  // Filtres sur lesquels l'agent est réellement intervenu : un filtre jamais touché
  // reprend le défaut à chaque ouverture, un filtre touché garde le choix de l'agent —
  // y compris « masqué », qui doit être respecté durablement.
  const togglesTouchedRef = useRef<Record<ActivityFilter, boolean>>({ tasks: false, status: false, assignments: false, calls: false });
  // Chargement initial + rechargement quand la clé utilisateur change (user charge async).
  useEffect(() => {
    if (togglesLoadedRef.current === activityTogglesKey) return;
    togglesLoadedRef.current = activityTogglesKey;
    togglesSkipSaveRef.current = true;
    let stored: ActivityStored | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(activityTogglesKey) || 'null');
    } catch {
      stored = null; // stockage corrompu ou désactivé : on repart des défauts
    }
    // Les enregistrements antérieurs à ce réglage n'ont pas de « touched » : une valeur à
    // true ne peut venir que d'un clic, une valeur à false laissait le doute entre « jamais
    // cliqué » et « cliqué pour masquer » — elle reprend donc le défaut, ce qui rallume
    // tâches et appels pour tout le monde.
    const t: Partial<Record<ActivityFilter, boolean>> = stored?.touched || {};
    const aTouche = (k: ActivityFilter) => (stored?.touched ? t[k] === true : stored?.[k] === true);
    const valeur = (k: ActivityFilter) => (aTouche(k) ? stored?.[k] === true : ACTIVITY_DEFAULTS[k]);
    togglesTouchedRef.current = {
      tasks: aTouche('tasks'), status: aTouche('status'), assignments: aTouche('assignments'), calls: aTouche('calls'),
    };
    setShowActivityTasks(valeur('tasks'));
    setShowActivityStatus(valeur('status'));
    setShowActivityAssignments(valeur('assignments'));
    setShowActivityCalls(valeur('calls'));
  }, [activityTogglesKey]);
  // Persistance par utilisateur : sauvegarde à chaque changement des toggles.
  // Le flush qui suit immédiatement une hydratation est ignoré pour ne pas
  // écraser avec les valeurs par défaut ni croiser les valeurs d'un autre user.
  useEffect(() => {
    if (togglesLoadedRef.current !== activityTogglesKey) return;
    if (togglesSkipSaveRef.current) {
      togglesSkipSaveRef.current = false;
      return;
    }
    try {
      localStorage.setItem(activityTogglesKey, JSON.stringify({
        tasks: showActivityTasks, status: showActivityStatus, assignments: showActivityAssignments,
        calls: showActivityCalls, touched: togglesTouchedRef.current,
      }));
    } catch { /* ignore */ }
  }, [activityTogglesKey, showActivityTasks, showActivityStatus, showActivityAssignments, showActivityCalls]);
  // Cliquer un filtre est une préférence de l'agent : elle est notée comme telle et ne
  // sera plus jamais remplacée par le défaut.
  function toggleActivityFilter(key: ActivityFilter) {
    togglesTouchedRef.current = { ...togglesTouchedRef.current, [key]: true };
    if (key === 'tasks') setShowActivityTasks(v => !v);
    else if (key === 'status') setShowActivityStatus(v => !v);
    else if (key === 'assignments') setShowActivityAssignments(v => !v);
    else setShowActivityCalls(v => !v);
  }
  // Fusion commentaires + événements de la timeline (assignation / statut / appel) pour la
  // section "Activité", triés du plus récent au plus ancien (même sens que les commentaires).
  const activityItems = useMemo(() => {
    const seen = new Map<string, any>();
    // Textes des solutions enregistrées (historique « solved » + solution actuelle)
    // pour reconnaître les messages de résolution quel que soit le parcours utilisé.
    const solutionTexts: string[] = history
      .filter((h: any) => h.action === 'solved' && !isCommentEmpty(h.new_value || ''))
      .map((h: any) => String(h.new_value));
    if (!isCommentEmpty(ticket?.solution || '')) solutionTexts.push(String(ticket.solution));
    const isSolutionText = (content: any) => solutionTexts.some((text: string) => sameMessageText(content, text));

    const items: { kind: 'comment' | 'event' | 'task' | 'call'; ts: number; c?: any; h?: any; t?: any }[] = [
      ...comments.map((c: any) => {
        const alreadySent = c.sent_to_user === 1 || c.sent_to_user === true;
        // Résolution publiée depuis la zone de réponse avant l'historisation des
        // destinataires : le followup existe mais n'a pas le drapeau « envoyé ».
        // On l'aligne sur une résolution faite depuis la modale, en conservant
        // l'absence d'adresses historisées (mention dédiée dans le feed).
        // Un sent_to vide (chaîne '') signifie au contraire un envoi explicite
        // sans destinataire : on ne doit pas le transformer en envoi au demandeur.
        const noTracing = c.sent_to === null || c.sent_to === undefined;
        const c2 = !alreadySent && !c.is_private && noTracing && isSolutionText(c.content)
          ? { ...c, sent_to_user: 1, sent_to: null, is_solution: true, _legacySolution: true }
          : c;
        return { kind: 'comment' as const, ts: c2.date_creation ? new Date(c2.date_creation).getTime() : 0, c: c2 };
      }),
      ...history
        .filter((h: any) => (
          (showActivityStatus && h.action === 'status_changed')
          || (showActivityAssignments && (h.action === 'assigned' || h.action === 'assigned_group'))
        ))
        .map((h: any) => ({ kind: 'event' as const, ts: h.created_at ? new Date(h.created_at).getTime() : 0, h })),
      // Appels tracés (bouton « 📞 Appel ») : ils viennent aussi de l'historique, mais se
      // rendent en ligne compacte (comme les tâches) plutôt qu'en événement centré.
      ...(showActivityCalls
        ? history
          .filter(h => h.action === 'call_logged')
          .map(h => ({ kind: 'call' as const, ts: h.created_at ? new Date(h.created_at).getTime() : 0, h }))
        : []),
    ];
    // Résolutions antérieures à la création d'un followup (modale historique) :
    // l'événement « solved » contient le texte de la solution mais aucun message
    // n'a été publié. On le réintègre sous forme de message envoyé ; si un
    // commentaire équivalent existe déjà, c'est lui qui est utilisé (ci-dessus).
    for (const h of history) {
      if (h.action !== 'solved' || isCommentEmpty(h.new_value || '')) continue;
      if (comments.some((c: any) => sameMessageText(c.content, h.new_value))) continue;
      items.push({
        kind: 'comment' as const,
        ts: h.created_at ? new Date(h.created_at).getTime() : 0,
        c: {
          id: `virtual-solved-${h.id || h.created_at}`,
          author_name: h.user_name || h.username || 'Système',
          author_email: '',
          content: h.new_value,
          date_creation: h.created_at,
          is_private: 0,
          sent_to_user: 1,
          sent_to: null,
          is_solution: true,
          _virtualSolved: true,
        },
      });
    }
    // Tâches : une tâche d'équipe a 1 ligne par membre dans user_tasks → on
    // déduplique par team_group_id (même logique que displayTasks). Les lignes
    // d'un même groupe portent toutes le même team_group_name, mais on le
    // recale au cas où seule la 1re ligne est conservée.
    if (showActivityTasks) {
      for (const task of ticketTasks) {
        const key = task.is_team_task && task.team_group_id ? `team-${task.team_group_id}` : `id-${task.id}`;
        if (seen.has(key)) {
          const prev = seen.get(key);
          if (!prev.team_group_name && task.team_group_name) prev.team_group_name = task.team_group_name;
          if (task.taken_by && !prev.taken_by) prev.taken_by = task.taken_by;
          if (task.refus_raison && !prev.refus_raison) prev.refus_raison = task.refus_raison;
          if (taskStatutRank(task.statut) > taskStatutRank(prev.statut)) prev.statut = task.statut;
          continue;
        }
        const entry = { ...task, _isTeam: !!task.is_team_task };
        seen.set(key, entry);
        items.push({ kind: 'task' as const, ts: task.created_at ? new Date(task.created_at).getTime() : 0, t: entry });
      }
    }
    items.sort((a, b) => b.ts - a.ts);
    return items;
  }, [comments, history, ticketTasks, ticket?.solution, showActivityTasks, showActivityStatus, showActivityAssignments, showActivityCalls]);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<number>>(new Set());
  const [taskNotes, setTaskNotes] = useState<Record<number, any[]>>({});
  const [taskNoteInput, setTaskNoteInput] = useState<Record<number, string>>({});
  const [taskNoteLoading, setTaskNoteLoading] = useState<Record<number, boolean>>({});
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null);
  const [editingTaskDesc, setEditingTaskDesc] = useState('');
  // Édition de l'échéance d'une tâche (réservée à son créateur)
  const [editingDueTaskId, setEditingDueTaskId] = useState<number | null>(null);
  const [editingDueValue, setEditingDueValue] = useState('');
  // Abandon d'une tâche de ticket : motif obligatoire, affiché dans la liste.
  const [abandonTaskId, setAbandonTaskId] = useState<number | null>(null);
  const [abandonReason, setAbandonReason] = useState('');
  const [abandoningTask, setAbandoningTask] = useState(false);
  const [expandedReasonIds, setExpandedReasonIds] = useState<Set<number>>(new Set());
  // Panneau de décision d'arbitrage (remplace le cycle a_faire/en_cours/
  // terminé pour les tâches is_arbitrage) : arbitratingTaskId ouvre le
  // panneau, arbitrationChoice mémorise le bouton cliqué (favorable/
  // défavorable) avant confirmation, arbitrationComment le commentaire/la
  // justification saisie.
  const [arbitratingTaskId, setArbitratingTaskId] = useState<number | null>(null);
  const [arbitrationChoice, setArbitrationChoice] = useState<'positif' | 'negatif' | null>(null);
  const [arbitrationComment, setArbitrationComment] = useState('');
  const [submittingArbitration, setSubmittingArbitration] = useState(false);
  const taskFileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingTaskNote, setUploadingTaskNote] = useState(false);
  const taskNoteTargetId = useRef<number | null>(null);
  const [newComment, setNewComment] = useState('');
  const [replyMode, setReplyMode] = useState<ReplyMode>('comment');
  const [replyModeHover, setReplyModeHover] = useState<ReplyMode | null>(null);
  const [ccTechnicians, setCcTechnicians] = useState(false);
  // Le demandeur est destinataire par défaut mais peut être décoché.
  const [ccRequester, setCcRequester] = useState(true);
  const [loading, setLoading] = useState(true);
  const [actionsWidth, setActionsWidth] = useState(0);
  const actionsRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = actionsRowRef.current;
    if (!el) return;
    const update = () => setActionsWidth(el.clientWidth);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, [loading]);
  const compactRecipients = actionsWidth < 760;
  const compactLeftActions = actionsWidth < 560;
  const [replyBarWidth, setReplyBarWidth] = useState(0);
  const replyBarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = replyBarRef.current;
    if (!el) return;
    const update = () => setReplyBarWidth(el.clientWidth);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, [loading]);
  const compactReplyModes = replyBarWidth > 0 && replyBarWidth < 660;
  const [requesterTickets, setRequesterTickets] = useState<any>(null);
  const [showRequesterTickets, setShowRequesterTickets] = useState(false);
  const [requesterEquip, setRequesterEquip] = useState<{ total: number; contact: string | null; rows: any[] } | null>(null);
  const [equipDetail, setEquipDetail] = useState<{ item: any; loading: boolean } | null>(null);
  const [glpiTicketUrl, setGlpiTicketUrl] = useState<string | null>(null);
  const [cidDocs, setCidDocs] = useState<Record<string, number>>({});
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [commentFile, setCommentFile] = useState<File | null>(null);
  // Documents (base de connaissance / doc logiciel) à envoyer en pièce jointe
  const [pendingDocs, setPendingDocs] = useState<{ source: 'kb' | 'magapp'; id: number; name: string }[]>([]);
  const [sendingToUser, setSendingToUser] = useState(false);
  const [solutionning, setSolutionning] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<any[]>([]);
  // Groupe de tickets
  const [ticketGroup, setTicketGroup] = useState<any>(null);
  const [showAddToGroup, setShowAddToGroup] = useState(false);
  const [addTicketId, setAddTicketId] = useState('');
  const [groupActionLoading, setGroupActionLoading] = useState(false);
  const [showProblemModal, setShowProblemModal] = useState(false);
  const [showAssociateProblemModal, setShowAssociateProblemModal] = useState(false);
  const [showWaitingModal, setShowWaitingModal] = useState(false);
  const [waitingComment, setWaitingComment] = useState('');
  const [showSolutionModal, setShowSolutionModal] = useState(false);
  const { ensureClosable, closureModal } = useClosureCheck();
  const [solutionText, setSolutionText] = useState('');
  const [solutionSubmitting, setSolutionSubmitting] = useState(false);
  // Destinataires cochés depuis la modale de résolution (demandeur inclus par défaut).
  const [solutionCcRequester, setSolutionCcRequester] = useState(true);
  const [solutionCcObservers, setSolutionCcObservers] = useState(false);
  const [solutionCcTechnicians, setSolutionCcTechnicians] = useState(false);

  // Échap ferme la modale de résolution, sauf pendant l'envoi.
  useEffect(() => {
    if (!showSolutionModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || solutionSubmitting) return;
      e.preventDefault();
      setShowSolutionModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSolutionModal, solutionSubmitting]);

  // Échap ferme la modale d'abandon d'une tâche, sauf pendant l'enregistrement.
  useEffect(() => {
    if (abandonTaskId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || abandoningTask) return;
      e.preventDefault();
      setAbandonTaskId(null);
      setAbandonReason('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [abandonTaskId, abandoningTask]);

  const [showPasswordChangeModal, setShowPasswordChangeModal] = useState(false);
  const [observers, setObservers] = useState<any[]>([]);
  const [showAddObserver, setShowAddObserver] = useState(false);
  const [observerSearch, setObserverSearch] = useState('');
  const [observerResults, setObserverResults] = useState<any[]>([]);
  const [observerSearching, setObserverSearching] = useState(false);
  // Agents DSI (pour distinguer les commentaires "tech/DSI" des réponses demandeur)
  const [dsiAgents, setDsiAgents] = useState<{ emails: Set<string>; usernames: Set<string> } | null>(null);
  const [requesterSearch, setRequesterSearch] = useState('');
  const [requesterResults, setRequesterResults] = useState<any[]>([]);
  const [requesterSearching, setRequesterSearching] = useState(false);
  // Empêche la recherche de se relancer automatiquement quand on pré-remplit le champ
  // avec le demandeur déjà en place à l'ouverture du mode édition (sinon son propre
  // nom réapparaît dans la liste de résultats, comme s'il fallait le resélectionner).
  const requesterSearchSkipRef = useRef(false);
  // Sélection clavier dans l'autocomplete Demandeur (-1 = aucune)
  const [requesterHighlight, setRequesterHighlight] = useState(-1);
  const requesterListRef = useRef<HTMLDivElement | null>(null);
  const [escaladeTargets, setEscaladeTargets] = useState<any[]>([]);
  const [assignees, setAssignees] = useState<any[]>([]);
  const [assignTab, setAssignTab] = useState<'tech' | 'escalade'>('tech');
  // Qualification SSD : préalable obligatoire à l'escalade (contrôlé aussi côté backend)
  const [qualif, setQualif] = useState<{
    qualified: boolean; qualified_at: string | null; qualified_by_name: string | null; qualification_note: string | null;
    missing: string[]; can_qualify: boolean; can_force: boolean; is_ssd: boolean;
  } | null>(null);
  const [showQualifModal, setShowQualifModal] = useState(false);
  const [qualifNote, setQualifNote] = useState('');
  const [qualifSaving, setQualifSaving] = useState(false);
  const [qualifError, setQualifError] = useState<string | null>(null);
  // Appels à l'utilisateur (bouton « 📞 Appel »), tracés dans l'historique
  const [calls, setCalls] = useState<{ id: number; outcome: string; outcome_label: string; note: string | null; created_at: string; user_name: string | null; called_name: string | null; called_number: string | null }[]>([]);
  const [showCallModal, setShowCallModal] = useState(false);
  const [callOutcome, setCallOutcome] = useState<'joint' | 'non_joint' | 'message'>('joint');
  const [callNote, setCallNote] = useState('');
  const [callSaving, setCallSaving] = useState(false);
  // Au téléphone, on ne joint pas toujours le demandeur : un collègue, un N+1, un
  // éditeur. « Personne appelée » est donc saisie (cherchée dans l'annuaire, mais un nom
  // hors liste doit rester traçable) et « Numéro contacté » part du numéro du ticket,
  // avec le numéro de la fiche de la personne choisie qui reprend la main dessus.
  const [callPerson, setCallPerson] = useState('');
  const [callNumber, setCallNumber] = useState('');
  const [callPersonResults, setCallPersonResults] = useState<Correspondant[]>([]);
  const [callPersonSearching, setCallPersonSearching] = useState(false);
  const [callPersonHighlight, setCallPersonHighlight] = useState(-1);
  const callPersonListRef = useRef<HTMLDivElement | null>(null);
  // La dernière valeur de « Personne appelée » vient-elle du clavier ? Les valeurs posées
  // par le code (préremplissage sur le demandeur, choix dans l'annuaire) ne doivent pas
  // déclencher de recherche — et doivent refermer la liste. Comparer la provenance plutôt
  // qu'un drapeau à consommer : un drapeau posé sur une valeur qui ne change rien (le même
  // demandeur en rouvrant la modale) ferait sauter la recherche suivante.
  const callPersonFromKeyboardRef = useRef(false);
  // Dans le panneau « Infos », le numéro du dernier contact reste caché derrière un clic
  // (ou le survol) : la fiche est déjà chargée en numéros, et celui-ci concerne un appel
  // ponctuel, pas l'identité du demandeur.
  const [contactNumberShown, setContactNumberShown] = useState(false);
  const [contactNumberCopied, setContactNumberCopied] = useState(false);

  // Raccourcis clavier des modales d'appel et de qualification. L'écoute est posée sur
  // window : un onKeyDown sur la div ne voyait Échap que si le focus était déjà dedans
  // (la modale de qualification s'ouvre sans qu'aucun champ ne prenne le focus). Les
  // validateurs passent par une ref pour que l'écoute, posée à l'ouverture, appelle la
  // version du rendu courant — sinon Ctrl+Entrée enverrait le texte tel qu'il était alors.
  const submitCallRef = useRef<() => void>(() => {});
  const submitQualifRef = useRef<() => void>(() => {});
  useEffect(() => {
    submitCallRef.current = () => { void submitCall(); };
    submitQualifRef.current = () => { void submitQualification(); };
  });

  useEffect(() => {
    if (!showCallModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowCallModal(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.repeat && !callSaving) {
        e.preventDefault();
        submitCallRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCallModal, callSaving]);

  // Annuaire de « Personne appelée » : même protocole que le champ Demandeur (300 ms de
  // latence, utilisateurs de la base puis Active Directory, doublons écartés par login).
  useEffect(() => {
    if (!showCallModal) { setCallPersonResults([]); return; }
    if (!callPersonFromKeyboardRef.current) { setCallPersonResults([]); return; }
    if (callPerson.trim().length < 2) { setCallPersonResults([]); return; }
    const timer = setTimeout(async () => {
      setCallPersonSearching(true);
      try {
        const token = localStorage.getItem('token');
        const [hubRes, adRes] = await Promise.all([
          axios.get(`/api/tickets/users/search?q=${encodeURIComponent(callPerson)}`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => ({ data: [] })),
          axios.get(`/api/ad/search?q=${encodeURIComponent(callPerson)}`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => ({ data: [] })),
        ]);
        const hubUsers: Correspondant[] = (hubRes.data || []).map((u: Correspondant) => ({ name: u.name, email: u.email, username: u.username, phone: u.phone || '' }));
        // L'Active Directory rend displayName, la base locale rend name : même moule à la sortie.
        const adUsers: Correspondant[] = (adRes.data || []).map((u: Correspondant & { displayName?: string }) => ({ name: u.displayName || u.name, email: u.email, username: u.username, phone: u.phone || '' }));
        const vus = new Set(hubUsers.map(u => u.username?.toLowerCase()));
        setCallPersonResults([...hubUsers, ...adUsers.filter(u => !vus.has(u.username?.toLowerCase()))]);
      } catch { setCallPersonResults([]); }
      finally { setCallPersonSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [callPerson, showCallModal]);

  // La liste change → on repart sans sélection, et la ligne sélectionnée reste visible.
  useEffect(() => { setCallPersonHighlight(-1); }, [callPersonResults]);
  useEffect(() => {
    if (callPersonHighlight < 0) return;
    callPersonListRef.current?.querySelector(`[data-idx="${callPersonHighlight}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [callPersonHighlight]);

  useEffect(() => {
    if (!showQualifModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowQualifModal(false);
        return;
      }
      if (!((e.ctrlKey || e.metaKey) && e.key === 'Enter') || e.repeat) return;
      e.preventDefault();
      // Mêmes conditions que le bouton « Marquer comme qualifié » : rien à envoyer tant que
      // le diagnostic est trop court ou qu'une information du ticket manque.
      if (qualifSaving || !qualif || qualif.qualified) return;
      if (qualif.missing.length > 0 || richTextLength(qualifNote) < 10) return;
      submitQualifRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showQualifModal, qualifSaving, qualif, qualifNote]);

  // Panels latéraux
  const [showJournalPanel, setShowJournalPanel] = useState(false);

  // Edition des informations
  const [editingInfo, setEditingInfo] = useState(false);
  const [categories, setCategories] = useState<any[]>([]);
  const [apps, setApps] = useState<any[]>([]);
  const [editForm, setEditForm] = useState<any>({});

  // Resize panneau gauche/droite
  const [paneRatio, setPaneRatio] = useState<number>(() => {
    const v = localStorage.getItem('ticket-pane-ratio');
    return v ? Math.min(0.85, Math.max(0.3, parseFloat(v))) : 0.667;
  });
  const isDragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartRatio = useRef(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Mode fractionné description (gauche) | tâches+activité (droite), avec séparateur
  // ajustable — ce qui donne trois panneaux côte à côte avec la colonne de droite. C'est le
  // layout par défaut : le travail de l'agent, c'est le ticket d'un seul coup d'œil, et
  // l'affichage empilé oblige à faire défiler pour voir les tâches ou l'activité. On n'y
  // revient que sur choix explicite, alors mémorisé — la clé n'est écrite que par
  // toggleSplitMode(), donc une valeur présente est une décision de l'agent, son absence le
  // défaut.
  const [splitMode, setSplitMode] = useState<boolean>(() => {
    // « 0 » = l'agent a cliqué pour empiler ; absent ou « 1 » = trois panneaux.
    return localStorage.getItem('ticket-split-mode') !== '0';
  });
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    const v = localStorage.getItem('ticket-split-ratio');
    return v ? Math.min(0.75, Math.max(0.25, parseFloat(v))) : 0.5;
  });
  const splitBoxRef = useRef<HTMLDivElement>(null);
  const splitDragging = useRef(false);
  const splitStartX = useRef(0);
  const splitStartRatio = useRef(0);
  const activeSplitMode = splitMode && !isMobile;

  // Reformule
  const [reformulating, setReformulating] = useState(false);
  const [reformulationProposal, setReformulationProposal] = useState<string | null>(null);
  const [aiReformulationEnabled, setAiReformulationEnabled] = useState(true);

  // CC observateurs à l'envoi
  const [ccObservers, setCcObservers] = useState(false);

  // Réinitialise les destinataires à chaque changement de mode : le demandeur
  // redevient coché par défaut, les copies sont décochées.
  useEffect(() => {
    setCcRequester(true);
    setCcObservers(false);
    setCcTechnicians(false);
  }, [replyMode]);

  // Résolution en cascade
  const [showCascadeModal, setShowCascadeModal] = useState(false);
  const [cascadeSolution, setCascadeSolution] = useState('');

  // Dictée vocale commentaire
  const [listenComment, setListenComment] = useState(false);
  const commentRecognitionRef = useRef<any>(null);

  // Tickets liés (Problème/Groupe)
  const [linkedTickets, setLinkedTickets] = useState<any[]>([]);

  // Changement de type
  const [ticketModuleRole, setTicketModuleRole] = useState<string>('user');
  const [canChangeTypePerm, setCanChangeTypePerm] = useState<boolean>(false);

  // Edition de commentaires
  const [editingCommentId, setEditingCommentId] = useState<number | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');

  // Arbitrage
  const [showArbitrageModal, setShowArbitrageModal] = useState(false);
  const arbitreAd = useADSearch(token);
  const [selectedArbitre, setSelectedArbitre] = useState<any>(null);
  const [arbitreMotif, setArbitreMotif] = useState('');
  const [arbitreSubmitting, setArbitreSubmitting] = useState(false);

  // Scission de ticket
  const [showSplitModal, setShowSplitModal] = useState(false);
  const [splitOriginalTitle, setSplitOriginalTitle] = useState('');
  const [splitNewTitle, setSplitNewTitle] = useState('');
  const [splitLoading, setSplitLoading] = useState(false);
  const [splitNewId, setSplitNewId] = useState<number | null>(null);

  useEffect(() => {
    loadTicket(); loadGroup(); loadCategoriesAndApps();
    const token = localStorage.getItem('token');
    axios.get('/api/tickets/config/public', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setAiReformulationEnabled(r.data.ai_reformulation_enabled !== false))
      .catch(() => {});
    axios.get('/api/tickets/my-role', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setTicketModuleRole(r.data.role || 'user'))
      .catch(() => {});
    axios.get('/api/tickets/has-permission/ticket:change_type', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setCanChangeTypePerm(r.data.allowed !== false))
      .catch(() => {});
  }, [id]);

  // Chargement de la liste des agents DSI (pour distinguer les commentaires "tech/DSI" des réponses demandeur)
  useEffect(() => {
    (async () => {
      try {
        const token = localStorage.getItem('token');
        const res = await axios.get('/api/calendrier-dsi/agents', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        const list: any[] = Array.isArray(res.data) ? res.data : [];
        setDsiAgents({
          emails: new Set(list.map(a => String(a.email || '').toLowerCase()).filter(Boolean)),
          usernames: new Set(list.map(a => String(a.username || '').toLowerCase()).filter(Boolean)),
        });
      } catch {
        /* silencieux */
      }
    })();
  }, []);

  useEffect(() => {
    if (!ticket) return;
    const prev = document.title;
    document.title = `#${ticket.id} · ${ticket.title || 'Ticket'}`;
    return () => { document.title = prev; };
  }, [ticket?.id, ticket?.title]);

  useEffect(() => {
    const id = 'ticket-html-content-styles';
    let style = document.getElementById(id) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      document.head.appendChild(style);
    }
    style.textContent = `
      .ticket-html-content { max-width: 100%; overflow: hidden; word-break: break-word; overflow-wrap: break-word; }
      .ticket-html-content *, .ticket-html-content p, .ticket-html-content div, .ticket-html-content span, .ticket-html-content li, .ticket-html-content td, .ticket-html-content a { word-break: break-word !important; overflow-wrap: break-word !important; max-width: 100% !important; min-width: 0 !important; }
      .ticket-html-content p, .ticket-html-content div, .ticket-html-content span, .ticket-html-content li, .ticket-html-content td, .ticket-html-content h1, .ticket-html-content h2, .ticket-html-content h3, .ticket-html-content h4, .ticket-html-content blockquote, .ticket-html-content ul, .ticket-html-content ol { white-space: normal !important; }
      .ticket-html-content table { display: block; max-width: 100% !important; overflow-x: auto; }
      .ticket-html-content p { margin: 0 0 8px 0; }
      .ticket-html-content p:last-child { margin-bottom: 0; }
      /* Listes : la puce doit toujours rester DANS la bulle. Le défaut navigateur
         (padding-left: 40px + margin-block 1em) déborde des conteneurs étroits
         (bulle de commentaire en padding: 8px 12px, volet splitté). */
      .ticket-html-content ul, .ticket-html-content ol { margin: 0 0 8px 0 !important; padding-left: 20px !important; list-style-position: outside; }
      .ticket-html-content ul ul, .ticket-html-content ol ol, .ticket-html-content ul ol, .ticket-html-content ol ul { margin: 0 !important; padding-left: 18px !important; }
      .ticket-html-content li { margin-bottom: 2px; }
      .ticket-html-content > li:last-child { margin-bottom: 0; }
      /* Listes "faux" des emails Outlook/Word : le HTML importé n'a pas de <ul>, mais des
         <p style="margin-left:36pt; text-indent:-18pt"> contenant la puce en caractère
         littéral (mso-list:Ignore). Le text-indent négatif projetait la puce en dehors du
         cadre : on l'annule au profit d'un retrait interne constant. */
      .ticket-html-content p.MsoListParagraph, .ticket-html-content div.MsoListParagraph, .ticket-html-content p[style*="mso-list"], .ticket-html-content div[style*="mso-list"], .ticket-html-content p[style*="text-indent:-"], .ticket-html-content div[style*="text-indent:-"] { margin-left: 20px !important; text-indent: 0 !important; padding-left: 0 !important; }
      .ticket-html-content a { color: #2563eb; text-decoration: underline; }
      .ticket-html-content a:hover { color: #1d4ed8; }
      .ticket-html-content strong, .ticket-html-content b { font-weight: 600; }
      .ticket-html-content em, .ticket-html-content i { font-style: italic; }
      .ticket-html-content table { border-collapse: collapse; width: 100%; margin-bottom: 8px; font-size: 13px; }
      .ticket-html-content th, .ticket-html-content td { border: 1px solid #e2e8f0; padding: 6px 10px; text-align: left; }
      .ticket-html-content th { background: #f8fafc; font-weight: 600; }
      .ticket-html-content blockquote { border-left: 3px solid #cbd5e1; margin: 0 0 8px 0; padding: 4px 12px; color: #64748b; }
      .ticket-html-content img { max-width: 100%; height: auto; border-radius: 4px; }
      .ticket-html-content pre, .ticket-html-content code { background: #f1f5f9; border-radius: 4px; padding: 2px 6px; font-family: monospace; font-size: 12px; }
      .ticket-html-content pre { padding: 10px 14px; overflow-x: auto; }
      .ticket-html-content hr { border: none; border-top: 1px solid #e2e8f0; margin: 10px 0; }
    `;
    document.head.appendChild(style);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    axios.get('/api/tickets/admin/glpi-url', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setGlpiTicketUrl(r.data.ticketUrl))
      .catch(() => {});
  }, []);

  async function loadCategoriesAndApps() {
    try {
      const token = localStorage.getItem('token');
      const [catRes, appRes] = await Promise.all([
        axios.get('/api/tickets/admin/categories', { headers: { Authorization: `Bearer ${token}` } }),
        axios.get('/api/magapp/apps', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      setCategories(catRes.data || []);
      // Toutes les applications du catalogue, y compris non publiées sur le portail
      // (un ticket peut concerner un applicatif interne non exposé). Les apps dsi_only
      // restent filtrées côté serveur pour les non-admins.
      setApps(appRes.data || []);
    } catch (e) { console.error('Failed to load categories/apps:', e); }
  }

  async function loadRequesterEquip(email: string) {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/parc/hub/by-email?email=${encodeURIComponent(email)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setRequesterEquip(res.data);
    } catch (e) { /* silencieux : le parc peut ne pas être synchronisé */ }
  }

  async function loadEquipDetail(typeKey: string, id: number) {
    setEquipDetail({ item: null, loading: true });
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/parc/hub/${typeKey}/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setEquipDetail({ item: res.data, loading: false });
    } catch (e: any) {
      setEquipDetail({ item: { error: e?.response?.data?.message || 'Erreur' }, loading: false });
    }
  }

  async function loadRequesterTickets(email: string) {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/tickets/requester/${encodeURIComponent(email)}?exclude_id=${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setRequesterTickets(res.data);
    } catch (e) { console.error(e); }
  }

  async function loadTicket() {
    const mutationAtStart = taskMutationRef.current;
    try {
      const token = localStorage.getItem('token');
      const headers = { Authorization: `Bearer ${token}` };
      const [ticketRes, commentsRes, historyRes, tasksRes, observersRes, attachmentsRes] = await Promise.all([
        axios.get(`/api/tickets/${id}`, { headers }),
        axios.get(`/api/tickets/${id}/comments`, { headers }),
        axios.get(`/api/tickets/${id}/history`, { headers }),
        axios.get(`/api/tasks/by-context?source=ticket&id=${id}`, { headers }).catch(() => ({ data: [] })),
        axios.get(`/api/tickets/${id}/observers`, { headers }).catch(e => { console.error('[OBSERVERS] fetch error:', e?.response?.status, e?.message); return { data: [] }; }),
        axios.get(`/api/tickets/${id}/attachments`, { headers }).catch(() => ({ data: [] })),
      ]);
      // Load assignees in parallel
      axios.get(`/api/tickets/${id}/assignees`, { headers }).then(r => setAssignees(r.data || [])).catch(() => setAssignees([]));
      loadQualification();
      const t = ticketRes.data;
      setTicket(t);
      setEditForm({
        title: t.title || '',
        priority: t.priority?.id || t.priority,
        impact: t.impact?.id || t.impact,
        category_id: t.category_id?.toString() || '',
        subcategory_id: t.subcategory_id?.toString() || '',
        software_id: t.software_id?.toString() || '',
        location: t.location || '',
        requester_name: t.requester?.name || t.requester_name || ''
      });
      setRequesterSearch(t.requester?.name || t.requester_name || '');
      setComments(commentsRes.data);
      setHistory(historyRes.data);
      // Si une tâche a été cochée pendant ce chargement, sa réponse est périmée : on ne l'écrase pas.
      if (taskMutationRef.current === mutationAtStart && taskPendingRef.current.size === 0) {
        setTicketTasks(tasksRes.data || []);
      }
      // À l'ouverture du ticket : déplie d'office les notes des tâches qui en
      // contiennent (note_count > 0). Le endpoint by-context renvoie déjà les
      // notes imbriquées (task.notes), on évite donc un appel supplémentaire.
      const loadedTasks = tasksRes.data || [];
      const tasksWithNotes = loadedTasks.filter((t: any) => (t.note_count || 0) > 0);
      setExpandedTaskIds(new Set(tasksWithNotes.map((t: any) => t.id)));
      if (tasksWithNotes.length > 0) {
        setTaskNotes(prev => {
          const next = { ...prev };
          for (const t of tasksWithNotes) next[t.id] = t.notes || [];
          return next;
        });
      }
      setObservers(observersRes.data || []);
      setAttachments(attachmentsRes.data || []);
      // Si le contenu contient des images cid: (emails inline), récupère les documents GLPI pour les réécrire
      if ((t.content || '').includes('cid:') && t.glpi_id) {
        axios.get(`/api/glpi/ticket-docs/${t.glpi_id}`, { headers })
          .then(r => {
            const map: Record<string, number> = {};
            for (const doc of (r.data || [])) {
              if (doc.filename) {
                const base = doc.filename.split('/').pop() || doc.filename;
                map[base.toLowerCase()] = doc.docid;
              }
            }
            setCidDocs(map);
          })
          .catch(() => {});
      }
      if (t.requester?.email) {
        loadRequesterTickets(t.requester.email);
        loadRequesterEquip(t.requester.email);
      }
      if (String(t.type) === '3') {
        await fetchLinkedTickets();
      }
    } catch (e) {
      console.error('Failed to load ticket:', e);
    } finally {
      setLoading(false);
    }
  }

  async function fetchLinkedTickets() {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/tickets/problem/${id}/tickets`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setLinkedTickets(res.data || []);
    } catch (e) { setLinkedTickets([]); }
  }

  async function loadGroup() {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/tickets/groups/by-ticket/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTicketGroup(res.data);
    } catch (e) { setTicketGroup(null); }
  }

  async function saveInfo() {
    try {
      const token = localStorage.getItem('token');
      const updateData: any = {};
      if (editForm.title !== undefined && editForm.title.trim()) updateData.title = editForm.title.trim();
      if (editForm.priority !== undefined) updateData.priority = editForm.priority;
      if (editForm.impact !== undefined) updateData.impact = editForm.impact;
      updateData.category_id = editForm.category_id ? parseInt(editForm.category_id.toString()) : null;
      updateData.subcategory_id = editForm.subcategory_id ? parseInt(editForm.subcategory_id.toString()) : null;
      updateData.software_id = editForm.software_id ? parseInt(editForm.software_id.toString()) : null;
      updateData.location = editForm.location || '';
      if (editForm.requester_name !== undefined) updateData.requester_name = editForm.requester_name;
      // Si un demandeur a été sélectionné dans la recherche, on met aussi à jour son email.
      // email_alt est le champ prioritaire (COALESCE(NULLIF(email_alt,''), requester_email_22)),
      // on aligne les deux pour que l'email affiché ET les notifications utilisent la bonne adresse.
      if (editForm.requester_email) {
        updateData.email_alt = editForm.requester_email;
        updateData.requester_email_22 = editForm.requester_email;
      }

      await axios.patch(`/api/tickets/${id}`, updateData, { headers: { Authorization: `Bearer ${token}` } });
      setEditingInfo(false);
      loadTicket();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la sauvegarde');
    }
  }

  async function removeFromGroup(ticketIdToRemove: number) {
    if (!ticketGroup) return;
    if (!confirm(`Retirer le ticket #${ticketIdToRemove} du groupe ?`)) return;
    setGroupActionLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.delete(
        `/api/tickets/groups/${ticketGroup.id}/members/${ticketIdToRemove}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.data.dissolved) {
        setTicketGroup(null);
      } else {
        await loadGroup();
      }
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setGroupActionLoading(false); }
  }

  async function dissolveGroup() {
    if (!ticketGroup) return;
    if (!confirm(`Dissoudre le groupe "${ticketGroup.name}" ? Les tickets ne seront plus liés.`)) return;
    setGroupActionLoading(true);
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/groups/${ticketGroup.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTicketGroup(null);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setGroupActionLoading(false); }
  }

  async function addToGroup() {
    const tid = parseInt(addTicketId);
    if (!tid || isNaN(tid)) return;
    setGroupActionLoading(true);
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/groups/${ticketGroup.id}/members`, { ticket_id: tid }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setAddTicketId('');
      setShowAddToGroup(false);
      await loadGroup();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setGroupActionLoading(false); }
  }

  async function handleTaskStatusCycle(taskId: number, currentStatut: string, teamGroupId?: string, hasReason = false) {
    // Un seul changement à la fois par tâche : évite qu'un 2e clic (pendant que le serveur répond)
    // refasse avancer le cycle et annule/décale le premier.
    if (taskPendingRef.current.has(taskId)) return;
    taskPendingRef.current.add(taskId);
    taskMutationRef.current++;
    // Une tâche refusée/abandonnée repart en « à faire » (pas en « en cours »).
    // Le motif éventuel est alors effacé (voir mise à jour optimiste ci-dessous).
    const next = (currentStatut === 'a_faire' && !hasReason)
      ? 'en_cours'
      : currentStatut === 'en_cours'
        ? 'terminé'
        : 'a_faire';
    const applies = (t: any) => t.id === taskId || (!!teamGroupId && t.team_group_id === teamGroupId);
    // Mise à jour immédiate de l'affichage (le serveur propage le statut à tout le groupe d'équipe).
    // Rouvrir une tâche refusée/abandonnée repart en « à faire » : le motif doit
    // aussi être effacé localement, sinon la pastille refusée/abandonnée reste visible.
    const before = ticketTasks;
    setTicketTasks(prev => prev.map(t => applies(t)
      ? { ...t, statut: next, taken_by: next === 'a_faire' ? null : (next === 'en_cours' ? (t.taken_by || user?.username) : t.taken_by), refus_raison: null }
      : t));
    try {
      const token = localStorage.getItem('token');
      await axios.patch(`/api/tasks/ticket/${taskId}`, { statut: next }, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (e: any) {
      // Retour à l'état précédent si le serveur a refusé
      setTicketTasks(prev => prev.map(t => {
        if (!applies(t)) return t;
        const old = before.find((b: any) => b.id === t.id);
        return old ? { ...t, statut: old.statut, taken_by: old.taken_by, refus_raison: old.refus_raison } : t;
      }));
      alert(e.response?.data?.message || 'Erreur lors de la mise à jour de la tâche');
    } finally {
      taskPendingRef.current.delete(taskId);
      taskMutationRef.current++;
    }
  }

  function toggleTaskReason(taskId: number) {
    setExpandedReasonIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  async function handleAbandonTask() {
    const taskId = abandonTaskId;
    const raison = abandonReason.trim();
    if (taskId === null || !raison || abandoningTask) return;
    const task = ticketTasks.find((t: any) => t.id === taskId);
    const teamGroupId = task?.team_group_id;
    const applies = (t: any) => t.id === taskId || (!!teamGroupId && t.team_group_id === teamGroupId);
    setAbandoningTask(true);
    taskMutationRef.current++;
    const before = ticketTasks;
    setTicketTasks(prev => prev.map(t => applies(t)
      ? { ...t, statut: 'abandonnee', refus_raison: raison, taken_by: null, updated_at: new Date().toISOString() }
      : t));
    try {
      const token = localStorage.getItem('token');
      await axios.patch(`/api/tasks/ticket/${taskId}`, {
        statut: 'abandonnee',
        refus_raison: raison,
      }, { headers: { Authorization: `Bearer ${token}` } });
      setAbandonTaskId(null);
      setAbandonReason('');
    } catch (e: any) {
      setTicketTasks(prev => prev.map(t => {
        if (!applies(t)) return t;
        const old = before.find((b: any) => b.id === t.id);
        return old ? { ...t, statut: old.statut, refus_raison: old.refus_raison, taken_by: old.taken_by } : t;
      }));
      alert(e.response?.data?.message || 'Erreur lors de l’abandon de la tâche');
    } finally {
      setAbandoningTask(false);
      taskMutationRef.current++;
    }
  }

  function openArbitrationPanel(taskId: number, choice: 'positif' | 'negatif') {
    setArbitratingTaskId(taskId);
    setArbitrationChoice(choice);
    setArbitrationComment('');
  }

  async function submitArbitration(task: any) {
    if (!arbitrationChoice) return;
    if (arbitrationChoice === 'negatif' && !arbitrationComment.trim()) return;
    setSubmittingArbitration(true);
    try {
      const token = localStorage.getItem('token');
      const source = task.context_source || 'personal';
      await axios.post(`/api/tasks/${source}/${task.id}/arbitrage`,
        { decision: arbitrationChoice, comment: arbitrationComment.trim() || undefined },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setTicketTasks(prev => prev.map(t => {
        if (t.id === task.id || (task.team_group_id && t.team_group_id === task.team_group_id)) {
          return { ...t, statut: 'terminé', arbitrage_decision: arbitrationChoice, arbitrage_comment: arbitrationComment.trim() || null };
        }
        return t;
      }));
      setArbitratingTaskId(null);
      setArbitrationChoice(null);
      setArbitrationComment('');
      loadTicket(); // recharge l'historique du ticket (entrée arbitrage_decision)
    } catch (e: any) {
      alert(e.response?.data?.error || 'Erreur lors de l\'envoi de la décision');
    } finally {
      setSubmittingArbitration(false);
    }
  }

  async function handleEditTask(taskId: number, newDescription: string) {
    if (!newDescription.trim()) return;
    try {
      const token = localStorage.getItem('token');
      await axios.patch(`/api/tasks/edit/${taskId}`, { description: newDescription.trim() }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTicketTasks(prev => prev.map(t => t.id === taskId ? { ...t, description: newDescription.trim() } : t));
      setEditingTaskId(null);
      setEditingTaskDesc('');
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la modification de la tâche');
    }
  }

  // echeance est une colonne DATE : pg la renvoie en timestamp UTC (minuit Paris =
  // 23h00Z la veille). On repasse par le fuseau de Paris pour obtenir le bon
  // AAAA-MM-JJ attendu par <input type="date"> (un simple slice décalerait d'un jour).
  function toDateInputValue(value: string | null | undefined): string {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value).slice(0, 10);
    return d.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
  }

  async function handleEditTaskEcheance(task: any, value: string) {
    try {
      const token = localStorage.getItem('token');
      await axios.patch(`/api/tasks/edit/${task.id}`, { echeance: value || null }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      // Tâche d'équipe : le backend modifie toutes les lignes du groupe, on fait de même.
      setTicketTasks(prev => prev.map(t =>
        (t.id === task.id || (task.team_group_id && t.team_group_id === task.team_group_id))
          ? { ...t, echeance: value || null } : t));
      setEditingDueTaskId(null);
      setEditingDueValue('');
    } catch (e: any) {
      alert(e.response?.data?.error || 'Erreur lors de la modification de l\'échéance');
    }
  }

  const displayTasks = useMemo(() => {
    const seen = new Map<string, any>();
    const result: any[] = [];
    for (const task of ticketTasks) {
      if (task.is_team_task && task.team_group_id) {
        if (seen.has(task.team_group_id)) {
          const existing = seen.get(task.team_group_id);
          if (task.username) existing._members.push(task.username);
          if (taskStatutRank(task.statut) > taskStatutRank(existing.statut)) existing.statut = task.statut;
          if (task.taken_by && !existing.taken_by) existing.taken_by = task.taken_by;
          if (task.refus_raison && !existing.refus_raison) existing.refus_raison = task.refus_raison;
        } else {
          const entry = { ...task, _isTeam: true, _members: task.username ? [task.username] : [] };
          seen.set(task.team_group_id, entry);
          result.push(entry);
        }
      } else {
        result.push(task);
      }
    }
    return result;
  }, [ticketTasks]);

  const hasBlockingTasks = useMemo(() => hasBlockingTicketTasks(ticketTasks), [ticketTasks]);

  async function loadTaskNotes(taskId: number) {
    const t = ticketTasks.find(t => t.id === taskId);
    if (!t) return;
    setTaskNoteLoading(prev => ({ ...prev, [taskId]: true }));
    try {
      const token = localStorage.getItem('token');
      const source = t.context_source || 'personal';
      const res = await axios.get(`/api/tasks/${source}/${taskId}/notes`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTaskNotes(prev => ({ ...prev, [taskId]: res.data || [] }));
    } catch { setTaskNotes(prev => ({ ...prev, [taskId]: [] })); }
    finally { setTaskNoteLoading(prev => ({ ...prev, [taskId]: false })); }
  }

  function toggleTaskNotes(taskId: number) {
    setExpandedTaskIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
        if (!taskNotes[taskId]) loadTaskNotes(taskId);
      }
      return next;
    });
  }

  async function addTaskNote(taskId: number) {
    const content = (taskNoteInput[taskId] || '').trim();
    if (!content) return;
    const t = ticketTasks.find(t => t.id === taskId);
    if (!t) return;
    try {
      const token = localStorage.getItem('token');
      const source = t.context_source || 'personal';
      await axios.post(`/api/tasks/${source}/${taskId}/notes`,
        { content },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setTaskNoteInput(prev => ({ ...prev, [taskId]: '' }));
      await loadTaskNotes(taskId);
    } catch { /* ignore */ }
  }

  function triggerTaskFileUpload(taskId: number) {
    taskNoteTargetId.current = taskId;
    taskFileInputRef.current?.click();
  }

  async function uploadTaskNoteFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const taskId = taskNoteTargetId.current;
    if (!file || !taskId) return;
    const t = ticketTasks.find(t => t.id === taskId);
    if (!t) return;
    setUploadingTaskNote(true);
    try {
      const token = localStorage.getItem('token');
      const source = t.context_source || 'personal';
      const formData = new FormData();
      formData.append('file', file);
      await axios.post(`/api/tasks/${source}/${taskId}/notes/file`, formData, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await loadTaskNotes(taskId);
    } catch { /* ignore */ }
    finally { setUploadingTaskNote(false); if (taskFileInputRef.current) taskFileInputRef.current.value = ''; }
  }

  async function deleteTaskNote(taskId: number, noteId: number) {
    if (!window.confirm('Supprimer cette note ?')) return;
    const t = ticketTasks.find(t => t.id === taskId);
    if (!t) return;
    try {
      const token = localStorage.getItem('token');
      const source = t.context_source || 'personal';
      await axios.delete(`/api/tasks/${source}/${taskId}/notes/${noteId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await loadTaskNotes(taskId);
    } catch { /* ignore */ }
  }

  async function doChangeStatus(newStatus: number, comment?: string) {
    const token = localStorage.getItem('token');
    await axios.post(`/api/tickets/${id}/status`, { status: newStatus, comment }, { headers: { Authorization: `Bearer ${token}` } });
  }

  async function handleTypeChange(newType: 1 | 2) {
    if (!ticket || String(ticket.type) === String(newType)) return;
    try {
      const token = localStorage.getItem('token');
      await axios.patch(`/api/tickets/${id}/type`, { type: newType }, { headers: { Authorization: `Bearer ${token}` } });
      loadTicket();
    } catch (e: any) { alert('Erreur: ' + (e.response?.data?.message || e.message)); }
  }

  async function handleStatusChange(newStatus: number) {
    if (newStatus === 6 && String(ticket.type) === '3') {
        const isAdminOrSupervisor = ['superadmin','admin','supervisor','superviseur'].includes((user?.role ?? '').toLowerCase().trim());
        if (!isAdminOrSupervisor) {
            alert('Seuls les superviseurs peuvent clore un ticket Problème.');
            return;
        }
    }
    if (newStatus === 3) {
      try {
        const token = localStorage.getItem('token');
        if (ticket.status?.id === 4) {
          // "Reprendre" depuis "En attente" : le technicien est déjà affecté, on ne
          // fait que remettre le ticket en cours (l'endpoint /assign ne change pas le
          // statut quand il n'est pas Nouveau/Attribué, cf. assignment.service.js).
          await doChangeStatus(3);
        } else if (user?.username) {
          await axios.post(`/api/tickets/${id}/assign`, { technician_username: user.username }, { headers: { Authorization: `Bearer ${token}` } });
        }
        loadTicket();
      } catch (err: any) {
        console.error('[STATUS_CHANGE]', err.response?.status, err.response?.data, err.message);
        alert('Erreur: ' + (err.response?.data?.message || err.message || 'Erreur'));
      }
      return;
    }
    if (newStatus === 2) {
      try {
        const token = localStorage.getItem('token');
        await axios.post(`/api/tickets/${id}/reopen`, {}, { headers: { Authorization: `Bearer ${token}` } });
        if (user?.username) {
          await axios.post(`/api/tickets/${id}/assign`, { technician_username: user.username }, { headers: { Authorization: `Bearer ${token}` } });
        }
        loadTicket();
      } catch (err: any) {
        alert(err.response?.data?.message || err.message || 'Erreur');
      }
      return;
    }
    if (newStatus === 4) {
      setWaitingComment('');
      setShowWaitingModal(true);
      return;
    }
    if (newStatus === 5) {
      // Le blocage éventuel doit être traité AVANT d'ouvrir la modale de résolution.
      if (!(await ensureClosable(id!))) return;
      setSolutionText('');
      setSolutionCcRequester(true);
      setSolutionCcObservers(false);
      setSolutionCcTechnicians(false);
      setShowSolutionModal(true);
      // Rafraîchit les tâches après un éventuel arbitrage/abandon depuis la modale de blocage.
      loadTicket();
      return;
    }
    if (newStatus === 6 && !(await ensureClosable(id!))) {
      loadTicket();
      return;
    }
    try {
      await doChangeStatus(newStatus);
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur');
    }
  }

  async function handleWaitingSubmit() {
    setShowWaitingModal(false);
    try {
      await doChangeStatus(4, waitingComment);
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur');
    }
  }

  // Chemin de résolution commun à la zone de réponse et à la modale : le message est
  // publié comme commentaire envoyé (donc visible dans l'activité avec les destinataires),
  // puis le ticket passe en Résolu et le mail de résolution est envoyé avec les copies.
  // is_solution évite le mail « commentaire ajouté » en doublon du mail de résolution.
  async function submitSolution(
    content: string,
    attachmentIds: number[],
    recipients: { ccRequester: boolean; ccObservers: boolean; ccTechnicians: boolean },
  ): Promise<string> {
    const token = localStorage.getItem('token');
    const h = { headers: { Authorization: `Bearer ${token}` } };
    const clean = normalizeLinksHtml(content);
    const seen = new Set<string>();
    const requesterEmail = ticket?.requester?.email || ticket?.email_alt || ticket?.requester_email_22;
    const sendToRequester = recipients.ccRequester && !!requesterEmail;
    const sentTo = [
      ...(sendToRequester ? [requesterEmail] : []),
      ...(recipients.ccObservers ? observers.map((o: any) => o.email) : []),
      ...(recipients.ccTechnicians && ticket?.technician_email ? [ticket.technician_email] : []),
    ].filter((email: any): email is string => {
      const key = String(email || '').toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    await axios.post(`/api/tickets/${id}/comments`, {
      content: clean,
      is_private: 0,
      is_solution: true,
      attachment_ids: attachmentIds,
      sent_to_user: sendToRequester ? 1 : 0,
      sent_to: sentTo,
    }, h);
    await axios.post(`/api/tickets/${id}/solution`, {
      solution: clean,
      send_to_requester: sendToRequester,
      cc_observers: recipients.ccObservers,
      cc_technicians: recipients.ccTechnicians,
    }, h);
    return clean;
  }

  async function handleSolutionSubmit() {
    if (isCommentEmpty(solutionText) || solutionSubmitting) return;
    // Le contrôle de blocage a déjà été effectué avant l'ouverture de cette modale.
    setSolutionSubmitting(true);
    try {
      const content = await submitSolution(solutionText, [], {
        ccRequester: solutionCcRequester,
        ccObservers: solutionCcObservers,
        ccTechnicians: solutionCcTechnicians,
      });
      setShowSolutionModal(false);
      setSolutionText('');
      setSolutionCcRequester(true);
      await loadTicket();
      // Proposer résolution en cascade si groupe avec d'autres tickets ou problème lié
      const groupOthers = ticketGroup?.members?.filter((m: any) => m.ticket_id !== parseInt(id || '0')) || [];
      const linked = linkedTickets.filter((t: any) => t.id !== parseInt(id || '0'));
      if (groupOthers.length > 0 || linked.length > 0) {
        setCascadeSolution(content);
        setShowCascadeModal(true);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Erreur');
    } finally {
      setSolutionSubmitting(false);
    }
  }

  async function handleAddObserver(user: any) {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/${id}/observers`, {
        user_id: user.id, name: user.name, email: user.email, username: user.username
      }, { headers: { Authorization: `Bearer ${token}` } });
      setShowAddObserver(false);
      setObserverSearch('');
      setObserverResults([]);
      loadTicket();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur');
    }
  }

  async function handleRemoveObserver(userId: number) {
    if (!confirm('Retirer cet observateur ?')) return;
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/${id}/observers/${userId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      loadTicket();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur');
    }
  }

  useEffect(() => {
    if (!observerSearch || observerSearch.length < 2) { setObserverResults([]); return; }
    const timer = setTimeout(async () => {
      setObserverSearching(true);
      try {
        const token = localStorage.getItem('token');
        const [hubRes, adRes] = await Promise.all([
          axios.get(`/api/tickets/users/search?q=${encodeURIComponent(observerSearch)}`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => ({ data: [] })),
          axios.get(`/api/ad/search?q=${encodeURIComponent(observerSearch)}`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => ({ data: [] })),
        ]);
        const hubUsers: any[] = (hubRes.data || []).map((u: any) => ({ id: u.id, name: u.name, email: u.email, username: u.username, service: u.service }));
        const adUsers: any[] = (adRes.data || []).map((u: any) => ({ id: u.id || null, name: u.displayName, email: u.email, username: u.username, service: u.service }));
        const seen = new Set(hubUsers.map(u => u.username?.toLowerCase()));
        const merged = [...hubUsers, ...adUsers.filter(u => !seen.has(u.username?.toLowerCase()))];
        setObserverResults(merged);
      } catch { setObserverResults([]); }
      finally { setObserverSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [observerSearch]);

  useEffect(() => {
    if (!editingInfo || !requesterSearch || requesterSearch.length < 2) { setRequesterResults([]); return; }
    if (requesterSearchSkipRef.current) { requesterSearchSkipRef.current = false; return; }
    const timer = setTimeout(async () => {
      setRequesterSearching(true);
      try {
        const token = localStorage.getItem('token');
        const [hubRes, adRes] = await Promise.all([
          axios.get(`/api/tickets/users/search?q=${encodeURIComponent(requesterSearch)}`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => ({ data: [] })),
          axios.get(`/api/ad/search?q=${encodeURIComponent(requesterSearch)}`, {
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => ({ data: [] })),
        ]);
        const hubUsers: any[] = (hubRes.data || []).map((u: any) => ({ name: u.name, email: u.email, username: u.username }));
        const adUsers: any[] = (adRes.data || []).map((u: any) => ({ name: u.displayName, email: u.email, username: u.username }));
        const seen = new Set(hubUsers.map(u => u.username?.toLowerCase()));
        setRequesterResults([...hubUsers, ...adUsers.filter(u => !seen.has(u.username?.toLowerCase()))]);
      } catch { setRequesterResults([]); }
      finally { setRequesterSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [requesterSearch, editingInfo]);

  // La liste change → on repart sans sélection, et on garde la ligne
  // sélectionnée visible quand on navigue au clavier.
  useEffect(() => { setRequesterHighlight(-1); }, [requesterResults]);
  useEffect(() => {
    if (requesterHighlight < 0) return;
    requesterListRef.current?.querySelector(`[data-idx="${requesterHighlight}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [requesterHighlight]);

  function selectRequester(u: { name?: string; username?: string; email?: string }) {
    // On ne relance pas la recherche sur le nom qu'on vient de choisir : sinon
    // la liste se rouvre immédiatement avec les correspondances de ce nom.
    requesterSearchSkipRef.current = true;
    setRequesterSearch(u.name || '');
    setEditForm((f: any) => ({ ...f, requester_name: u.username || u.name, requester_email: u.email || '' }));
    setRequesterResults([]);
  }

  function requesterKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const count = requesterResults.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!count) return;
      e.preventDefault();
      const last = count - 1;
      setRequesterHighlight(prev => {
        if (e.key === 'ArrowDown') return prev >= last ? 0 : prev + 1;
        return prev <= 0 ? last : prev - 1;
      });
    } else if (e.key === 'Enter') {
      if (count && requesterHighlight >= 0) {
        e.preventDefault();
        const u = requesterResults[requesterHighlight];
        if (u) selectRequester(u);
      }
    } else if (e.key === 'Escape') {
      if (count) { e.preventDefault(); setRequesterResults([]); }
    }
  }

  function isCommentEmpty(html: string) {
    return !html || html === '<p><br></p>' || html.replace(/<[^>]*>/g, '').trim() === '';
  }
  // Rien à envoyer : ni texte, ni fichier, ni document joint
  const nothingToSend = isCommentEmpty(newComment) && pendingDocs.length === 0 && !commentFile;
  // Au moins un destinataire effectif (le demandeur peut être décoché).
  const hasRecipients = (ccRequester && !!ticket?.requester?.email)
    || (ccObservers && observers.length > 0)
    || (ccTechnicians && !!ticket?.technician_email);

  // Attache au ticket le fichier manuel + les documents KB/logiciel sélectionnés,
  // et renvoie la liste des id de pièces jointes créées (pour l'envoi en PJ email).
  async function buildAttachmentIds(): Promise<number[]> {
    const token = localStorage.getItem('token');
    const h = { headers: { Authorization: `Bearer ${token}` } };
    const ids: number[] = [];
    if (commentFile) {
      const formData = new FormData();
      formData.append('file', commentFile);
      const res = await axios.post(`/api/tickets/${id}/attachments`, formData, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data' }
      });
      if (res.data?.id != null) ids.push(res.data.id);
    }
    for (const d of pendingDocs) {
      try {
        const res = await axios.post(`/api/tickets/${id}/attach-doc`, { source: d.source, id: d.id }, h);
        if (res.data?.id != null) ids.push(res.data.id);
      } catch (e: any) {
        alert(`Document « ${d.name} » non joignable : ${e.response?.data?.message || 'erreur'}`);
      }
    }
    return ids;
  }

  async function handleAddComment(isPrivate: boolean) {
    if (nothingToSend) return;
    try {
      const token = localStorage.getItem('token');
      const attachment_ids = await buildAttachmentIds();
      await axios.post(`/api/tickets/${id}/comments`, {
        content: normalizeLinksHtml(newComment),
        is_private: isPrivate ? 1 : 0,
        attachment_ids
      }, { headers: { Authorization: `Bearer ${token}` } });
      setNewComment('');
      setCommentFile(null);
      setPendingDocs([]);
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur');
    }
  }

  async function handleSaveCommentEdit(commentId: number) {
    if (!editingCommentText.trim()) return;
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/${id}/comments/${commentId}`, { content: normalizeLinksHtml(editingCommentText) }, { headers: { Authorization: `Bearer ${token}` } });
      setEditingCommentId(null);
      setEditingCommentText('');
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur lors de la modification');
    }
  }

  // Valide le commentaire comme SOLUTION : le poste, le définit comme solution du ticket
  // (affichage distinct) et passe le statut à Résolu. Seul le mail de résolution est envoyé.
  async function handleSolutionner() {
    if (isCommentEmpty(newComment)) return;
    if (!(await ensureClosable(id!))) return;
    setSolutionning(true);
    try {
      const attachment_ids = await buildAttachmentIds();
      await submitSolution(newComment, attachment_ids, { ccRequester, ccObservers, ccTechnicians });
      setNewComment('');
      setCommentFile(null);
      setPendingDocs([]);
      setCcRequester(true);
      setCcObservers(false);
      setCcTechnicians(false);
      await loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur lors de la résolution');
    } finally {
      setSolutionning(false);
    }
  }

  async function handleSendToUser() {
    if (nothingToSend) return;
    if (!hasRecipients) { alert('Aucun destinataire sélectionné : impossible d\'envoyer par e-mail.'); return; }
    setSendingToUser(true);
    try {
      const token = localStorage.getItem('token');
      const attachment_ids = await buildAttachmentIds();
      await axios.post(`/api/tickets/${id}/comments/send`, {
          content: normalizeLinksHtml(newComment),
          is_private: 0,
          send_to_requester: ccRequester,
          cc_observers: ccObservers,
          cc_technicians: ccTechnicians,
          attachment_ids
        }, { headers: { Authorization: `Bearer ${token}` } });
      setNewComment('');
      setCommentFile(null);
      setPendingDocs([]);
      setCcRequester(true);
      setCcObservers(false);
      setCcTechnicians(false);
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur envoi email');
    } finally {
      setSendingToUser(false);
    }
  }

  // Point d'entrée unique de publication : dispatch selon le mode actif.
  function handleSubmitReply() {
    if (replyMode === 'internal') return handleAddComment(true);
    if (replyMode === 'email') return handleSendToUser();
    if (replyMode === 'resolution') return handleSolutionner();
    return handleAddComment(false);
  }

  const submitDisabled = replyMode === 'resolution'
    ? (isCommentEmpty(newComment) || solutionning)
    : replyMode === 'email'
      ? (nothingToSend || sendingToUser || !hasRecipients)
      : nothingToSend;

  const sendSolutionLabel = <><Send size={13} style={{ marginRight: 6, verticalAlign: -2 }} />Envoyer la solution</>;
  const submitLabel = replyMode === 'internal' ? '🔒 Enregistrer la note'
    : replyMode === 'email' ? (sendingToUser ? 'Envoi...' : '✉️ Envoyer')
      : replyMode === 'resolution' ? (solutionning ? 'Envoi…' : sendSolutionLabel)
        : 'Publier';

  const activeReplyMode = REPLY_MODES.find(m => m.key === replyMode)!;
  const techCount = ticket?.technician_email ? 1 : 0;

  async function handleToggleVip() {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/${id}/vip`, {}, { headers: { Authorization: `Bearer ${token}` } });
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur');
    }
  }

  function loadQualification() {
    const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
    // Un échec de ces deux appels masque silencieusement le bouton « Qualifier » et vide
    // la liste des appels : on journalise le statut HTTP pour que ce ne soit pas invisible
    // (un 404 trahit en général un backend plus ancien que le front, routes absentes).
    axios.get(`/api/tickets/${id}/qualification`, { headers: h })
      .then(r => setQualif(r.data || null))
      .catch(e => {
        console.warn('[QUALIFICATION] fetch error:', e?.response?.status, e?.message, '— bouton « Qualifier » masqué');
        setQualif(null);
      }); // en cas d'échec, le backend reste seul juge
    axios.get(`/api/tickets/${id}/calls`, { headers: h })
      .then(r => setCalls(Array.isArray(r.data) ? r.data : []))
      .catch(e => {
        console.warn('[CALLS] fetch error:', e?.response?.status, e?.message, '— appels non chargés');
        setCalls([]);
      });
  }

  // Numéro du demandeur, tel qu'il figure au ticket : point de départ de « Numéro
  // contacté » et repère à conserver sous la main quand on appelle quelqu'un d'autre.
  const callRequesterPhone = String(ticket?.requester_phone || ticket?.requester?.phone || '');

  // Appels : le plus récent (calls est trié du plus récent au plus ancien côté service),
  // et le plus récent qui dise QUI a été joint — un appel tracé avant l'existence du champ
  // ne le dit pas et ne doit pas masquer le dernier contact renseigné.
  const dernierAppel = calls[0] || null;
  const dernierContact = calls.find(c => String(c.called_name || '').trim() || String(c.called_number || '').trim()) || null;
  const dernierContactNom = String(dernierContact?.called_name || '').trim();
  const dernierContactNumero = String(dernierContact?.called_number || '').trim();

  // Ouvre la modale d'appel préremplie : sur le dernier contact tracé s'il y en a un —
  // quand on rappelle, c'est en général la même personne, et son numéro suit — sinon sur
  // le demandeur, qui reste le cas par défaut (premier appel, ou appel tracé avant
  // l'existence du champ « Personne appelée »).
  function openCallModal() {
    const demandeur = String(ticket?.requester?.name || ticket?.requester_name || '');
    const nom = dernierContactNom || demandeur;
    const numero = dernierContactNumero || callRequesterPhone;
    setCallOutcome('joint');
    setCallNote('');
    setCallPerson(nom);
    setCallNumber(numero);
    setCallPersonResults([]);
    setCallPersonHighlight(-1);
    // Le nom posé ici n'est pas une saisie : il ne doit pas ouvrir l'autocomplete sur
    // lui-même à chaque ouverture.
    callPersonFromKeyboardRef.current = false;
    setShowCallModal(true);
  }

  // Le numéro du dernier contact, affiché à la demande dans le panneau « Infos ».
  async function copyContactNumber(numero: string) {
    try {
      await navigator.clipboard.writeText(numero);
      setContactNumberCopied(true);
      setTimeout(() => setContactNumberCopied(false), 1600);
    } catch {
      // Pas de clipboard (contexte non sécurisé) : le numéro est à l'écran, sélectionnable.
      setContactNumberShown(true);
    }
  }

  // Choisir quelqu'un dans l'annuaire fait basculer le numéro sur celui de sa fiche.
  // Sans numéro connu (utilisateur vu seulement dans l'AD, fiche vide), on ne touche à
  // rien : le numéro en place — celui du ticket, tel que laissé — garde la main.
  function selectCallPerson(u: { name?: string; phone?: string }) {
    callPersonFromKeyboardRef.current = false;
    setCallPerson(u.name || '');
    if (u.phone) setCallNumber(u.phone);
    setCallPersonResults([]);
  }

  function callPersonKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const count = callPersonResults.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!count) return;
      e.preventDefault();
      const last = count - 1;
      setCallPersonHighlight(prev => {
        if (e.key === 'ArrowDown') return prev >= last ? 0 : prev + 1;
        return prev <= 0 ? last : prev - 1;
      });
    } else if (e.key === 'Enter') {
      // Entrée sur une suggestion : elle est avalée. Sans suggestion choisie, elle ne
      // fait rien — enregistrer un appel reste un clic (ou Ctrl+Entrée).
      if (count && callPersonHighlight >= 0) {
        e.preventDefault();
        const u = callPersonResults[callPersonHighlight];
        if (u) selectCallPerson(u);
      }
    } else if (e.key === 'Escape') {
      // Échap referme d'abord la liste ; la modale ne se ferme qu'une fois la liste vide.
      if (count) { e.preventDefault(); e.stopPropagation(); setCallPersonResults([]); }
    }
  }

  async function submitCall() {
    // La personne appelée est ce qui donne sa valeur à la trace : sans elle, l'appel
    // enregistré ne dit rien de plus qu'avant. Le bouton est déjà grisé dans ce cas.
    const personne = callPerson.trim();
    if (!personne) return;
    setCallSaving(true);
    try {
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      const r = await axios.post(`/api/tickets/${id}/calls`, {
        outcome: callOutcome,
        note: callNote,
        called_name: personne,
        called_number: callNumber.trim(),
      }, { headers: h });
      setCalls(Array.isArray(r.data) ? r.data : []);
      setShowCallModal(false);
      setCallNote('');
      setCallOutcome('joint');
      loadTicket();
    } catch (err: any) {
      alert("Erreur lors de l'enregistrement de l'appel : " + (err.response?.data?.message || err.message));
    } finally {
      setCallSaving(false);
    }
  }

  // Ouvre la modale de qualification avec le diagnostic déjà saisi dans la feuille.
  function openQualifModal() {
    setQualifError(null);
    setQualifNote(qualif?.qualification_note || '');
    setShowQualifModal(true);
  }

  async function submitQualification() {
    setQualifSaving(true);
    setQualifError(null);
    try {
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      const r = await axios.post(`/api/tickets/${id}/qualification`, { diagnostic: qualifNote }, { headers: h });
      setQualif(r.data || null);
      setShowQualifModal(false);
      setQualifNote('');
      loadTicket();
    } catch (err: any) {
      setQualifError(err.response?.data?.message || err.message || 'Erreur');
    } finally {
      setQualifSaving(false);
    }
  }

  async function removeQualification() {
    if (!window.confirm('Retirer la qualification SSD de ce ticket ? Le diagnostic de la feuille est conservé, seul le statut « qualifié » saute. Le ticket ne pourra plus être escaladé avant une nouvelle qualification.')) return;
    try {
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      const r = await axios.delete(`/api/tickets/${id}/qualification`, { headers: h });
      setQualif(r.data || null);
      setShowQualifModal(false);
      loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || err.message || 'Erreur');
    }
  }

  // Escalade d'un ticket non qualifié : dérogation (superviseur/admin) avec motif obligatoire
  async function forceEscalade(payload: { group_id?: number; technician_id?: number }) {
    const reason = window.prompt("Ce ticket n'a pas été qualifié par SSD.\nMotif de la dérogation (obligatoire, inscrit dans l'historique) :");
    if (!reason || !reason.trim()) return;
    try {
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      const url = payload.group_id ? `/api/tickets/${id}/assign-to-group` : `/api/tickets/${id}/assign`;
      await axios.post(url, { ...payload, force_reason: reason.trim() }, { headers: h });
      setShowAssignModal(false);
      loadTicket();
    } catch (err: any) {
      alert('Escalade refusée : ' + (err.response?.data?.message || err.message));
    }
  }

  async function openAssignModal() {
    try {
      const token = localStorage.getItem('token');
      const h = { Authorization: `Bearer ${token}` };
      const techRes = await axios.get('/api/tickets/admin/technicians/available', { headers: h });
      setTechnicians(techRes.data);
      try {
        const escRes = await axios.get('/api/tickets/escalade/targets', { headers: h });
        const escData = escRes.data || {};
        const agents = (escData.agents || []).map((a: any) => ({ ...a, target_type: 'agent' }));
        const supervisors = (escData.supervisors || []).map((s: any) => ({ ...s, target_type: 'supervisor' }));
        const groups = (escData.groups || []).map((g: any) => ({ ...g, target_type: 'group' }));
        // Ordre d'affichage : groupes d'escalade, puis agents, puis superviseurs.
        setEscaladeTargets([...groups, ...agents, ...supervisors]);
      } catch (e: any) {
        console.warn('[OPEN_ASSIGN] Escalade targets failed, continuing without them:', e.message);
        setEscaladeTargets([]);
      }
      setAssignTab('tech');
      setShowAssignModal(true);
    } catch (err: any) {
      console.error('[OPEN_ASSIGN]', err.response?.status, err.response?.data, err.message);
      alert('Erreur chargement techniciens: ' + (err.response?.data?.message || err.message || 'Erreur'));
    }
  }

  async function doAssignTechnician(userId: number) {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/${id}/assign`, { technician_id: userId }, { headers: { Authorization: `Bearer ${token}` } });
      setShowAssignModal(false);
      setPendingAssign(null);
      loadTicket();
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Erreur inconnue';
      const status = err.response?.status;
      console.error('[ASSIGN] Error:', status, msg, err);
      alert(`Erreur assignation (${status || '?'}): ${msg}`);
    }
  }

  async function assignTechnician(userId: number, techInfo?: { email?: string | null; name?: string | null; username?: string | null }) {
    if (techInfo && (techInfo.email || techInfo.name || techInfo.username)) {
      try {
        const list = await loadDsiAgentsStatus();
        const agent = findDsiAgentStatus(list, techInfo.email, techInfo.name, techInfo.username);
        if (agent && agent.status === 'absent') {
          setPendingAssign({ userId, agent });
          return;
        }
      } catch {
        // en cas d'échec de la vérification de présence, on n'empêche pas l'affectation
      }
    }
    doAssignTechnician(userId);
  }

  function startDrag(e: React.MouseEvent) {
    isDragging.current = true;
    dragStartX.current = e.clientX;
    dragStartRatio.current = paneRatio;
    e.preventDefault();
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    const onMove = (ev: MouseEvent) => {
      if (!isDragging.current || !bodyRef.current) return;
      const totalW = bodyRef.current.offsetWidth;
      if (!totalW) return;
      const dx = ev.clientX - dragStartX.current;
      const newRatio = Math.min(0.85, Math.max(0.3, dragStartRatio.current + dx / totalW));
      setPaneRatio(newRatio);
    };
    const onUp = (ev: MouseEvent) => {
      if (!isDragging.current) return;
      isDragging.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      const totalW = bodyRef.current?.offsetWidth || 1;
      const dx = ev.clientX - dragStartX.current;
      const newRatio = Math.min(0.85, Math.max(0.3, dragStartRatio.current + dx / totalW));
      localStorage.setItem('ticket-pane-ratio', String(newRatio));
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function startSplitDrag(e: React.MouseEvent) {
    if (!activeSplitMode) return;
    splitDragging.current = true;
    splitStartX.current = e.clientX;
    splitStartRatio.current = splitRatio;
    e.preventDefault();
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    const onMove = (ev: MouseEvent) => {
      if (!splitDragging.current || !splitBoxRef.current) return;
      const totalW = splitBoxRef.current.offsetWidth;
      if (!totalW) return;
      const dx = ev.clientX - splitStartX.current;
      const newRatio = Math.min(0.75, Math.max(0.25, splitStartRatio.current + dx / totalW));
      setSplitRatio(newRatio);
    };
    const onUp = (ev: MouseEvent) => {
      if (!splitDragging.current) return;
      splitDragging.current = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      const totalW = splitBoxRef.current?.offsetWidth || 1;
      const dx = ev.clientX - splitStartX.current;
      const newRatio = Math.min(0.75, Math.max(0.25, splitStartRatio.current + dx / totalW));
      localStorage.setItem('ticket-split-ratio', String(newRatio));
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function toggleSplitMode() {
    setSplitMode(v => {
      const nv = !v;
      localStorage.setItem('ticket-split-mode', nv ? '1' : '0');
      return nv;
    });
  }

  function toggleCommentDictation() {
    if (listenComment) {
      commentRecognitionRef.current?.stop();
      setListenComment(false);
      return;
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { alert('Dictée vocale non supportée par ce navigateur'); return; }
    const rec = new SR();
    rec.lang = 'fr-FR';
    rec.continuous = true;
    rec.interimResults = false;
    commentRecognitionRef.current = rec;
    rec.onresult = (e: any) => {
      const t = Array.from(e.results).slice(e.resultIndex).map((r: any) => r[0].transcript).join(' ');
      setNewComment(prev => {
        if (!prev || prev === '<p><br></p>') return '<p>' + t + '</p>';
        if (prev.endsWith('</p>')) return prev.slice(0, -4) + ' ' + t + '</p>';
        return prev + ' ' + t;
      });
    };
    rec.onend = () => setListenComment(false);
    rec.onerror = () => setListenComment(false);
    rec.start();
    setListenComment(true);
  }

  async function handleReformulate() {
    const plainText = newComment.replace(/<[^>]*>/g, '').trim();
    if (!plainText) return;
    setReformulating(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/ai/reformulate', { text: plainText }, { headers: { Authorization: `Bearer ${token}` } });
      setReformulationProposal(res.data.result);
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la reformulation');
    } finally {
      setReformulating(false);
    }
  }

  async function handleSplitTicket() {
    if (!splitOriginalTitle.trim() || !splitNewTitle.trim()) return;
    setSplitLoading(true);
    try {
      const tok = localStorage.getItem('token');
      const res = await axios.post(`/api/tickets/${id}/split`, {
        original_title: splitOriginalTitle.trim(),
        new_title: splitNewTitle.trim(),
      }, { headers: { Authorization: `Bearer ${tok}` } });
      setSplitNewId(res.data.id);
      setSplitNewTitle('');
      await loadTicket();
    } catch (err: any) {
      alert(err.response?.data?.message || 'Erreur lors de la scission');
    } finally {
      setSplitLoading(false);
    }
  }

  async function handleArbitrage() {
    if (!selectedArbitre || !arbitreMotif.trim()) return;
    setArbitreSubmitting(true);
    try {
      const token = localStorage.getItem('token');
      if (ticket.status?.id !== 4) {
        await doChangeStatus(4, arbitreMotif);
      }
      await axios.post('/api/tasks', {
        description: `Arbitrage : ${arbitreMotif}`,
        assignees: [selectedArbitre.username],
        context_source: 'ticket',
        context_id: parseInt(id || '0'),
        context_title: ticket.title || null,
        statut: 'a_faire',
        // Vraie tâche d'arbitrage (Favorable/Défavorable via
        // POST /api/tasks/:source/:id/arbitrage), même format que celles
        // générées par les formulaires de demande — pas un simple todo.
        is_arbitrage: true
      }, { headers: { Authorization: `Bearer ${token}` } });
      setShowArbitrageModal(false);
      arbitreAd.setQuery('');
      arbitreAd.clearResults();
      setSelectedArbitre(null);
      setArbitreMotif('');
      loadTicket();
    } catch (e: any) {
      alert(e.response?.data?.message || "Erreur lors de la création de la demande d'arbitrage");
    } finally {
      setArbitreSubmitting(false);
    }
  }

  async function handleCascadeResolve() {
    if (!id) return;
    try {
      const token = localStorage.getItem('token');
      const r = await axios.post(`/api/tickets/${id}/resolve`,
        { solution: cascadeSolution, auto_resolve_linked: true },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setShowCascadeModal(false);
      // Les échecs de résolution des tickets liés ne sont plus silencieux côté
      // serveur : on les affiche pour ne pas laisser croire à tort que tout a été résolu.
      if (r.data?.failures?.length) {
        alert(r.data.message);
      }
      loadTicket();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la résolution');
    }
  }

  if (loading) return <div style={{ textAlign: 'center', padding: 60, color: '#64748b', fontFamily: 'system-ui, sans-serif' }}>Chargement...</div>;
  if (!ticket) return <div style={{ textAlign: 'center', padding: 60, color: '#ef4444', fontFamily: 'system-ui, sans-serif' }}>Ticket non trouvé</div>;

  const transitions = VALID_TRANSITIONS[ticket.status?.id] || [];

  // Le ticket est-il déjà porté par le technicien connecté ? Affectation nominative
  // principale, ou l'une des lignes d'affectation (/assignees).
  const myUsername = (user?.username || '').toLowerCase().trim();
  const myEmail = (user?.email || '').toLowerCase().trim();
  const isAssignedToMe = [
    { username: ticket.technician_username, email: ticket.technician_email },
    ...assignees.filter(a => a.technician_name).map(a => ({ username: a.username, email: a.email })),
  ].some(a => {
    const uname = String(a?.username || '').toLowerCase().trim();
    const mail = String(a?.email || '').toLowerCase().trim();
    return (!!uname && uname === myUsername) || (!!mail && !!myEmail && mail === myEmail);
  });

  // « Prendre en charge » n'a plus d'objet quand le ticket est déjà en cours entre les
  // mains du technicien : on le retire de la barre. Il reste visible pour ses collègues
  // (qui peuvent se l'attribuer) et depuis « Nouveau »/« Attribué », où c'est justement
  // ce bouton qui déclenche la prise en charge.
  const actions = (isAssignedToMe && ticket.status?.id === 3)
    ? transitions.filter(t => t.to !== 3)
    : transitions;

  function getInitials(name: string) {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return (parts[0][0] || '?').toUpperCase();
    return ((parts[0][0] || '') + (parts[parts.length - 1][0] || '')).toUpperCase();
  }
  function avatarColor(name: string) {
    const palette = ['#6366f1','#8b5cf6','#ec4899','#14b8a6','#f59e0b','#10b981','#3b82f6','#f97316'];
    if (!name) return palette[0];
    let h = 0; for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
    return palette[Math.abs(h) % palette.length];
  }

   const SL: React.CSSProperties = { fontSize: 10, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', minWidth: 80, flexShrink: 0 };
   const SF: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid #f4f4f5', padding: '6px 0' };
   const SV: React.CSSProperties = { fontSize: 12, color: '#18181b', fontWeight: 600 };

  // Styles du conteneur de contenu gauche : empilé (défaut) ou fractionné
  // description (gauche) | tâches+activité (droite) selon le mode.
  const splitWrapStyle: React.CSSProperties = activeSplitMode
    ? { flex: 1, display: 'flex', flexDirection: 'row', overflow: 'hidden', minWidth: 0 }
    : { flex: 1, overflowY: 'auto', padding: '0 20px 20px' };
  const splitLeftStyle: React.CSSProperties = activeSplitMode
    ? { width: `${splitRatio * 100}%`, flexShrink: 0, minWidth: 0, overflowY: 'auto', padding: '0 16px 20px 20px' }
    : {};
  const splitRightStyle: React.CSSProperties = activeSplitMode
    ? { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
    : {};
  const splitRightScrollStyle: React.CSSProperties = activeSplitMode
    ? { flex: 1, overflowY: 'auto', padding: '0 20px 20px 16px' }
    : {};
  // En mode fractionné, la colonne description devient une colonne flex : la zone qui défile
  // (description, problème, solution) et, collée en bas, la feuille de qualification.
  const splitLeftColStyle: React.CSSProperties = { width: `${splitRatio * 100}%`, flexShrink: 0, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' };
  const splitLeftScrollStyle: React.CSSProperties = { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 20px 20px' };

  // Feuille de qualification : panneau autonome, collé en bas de la colonne de gauche et hors
  // de la zone qui défile — on garde ainsi le diagnostic sous les yeux pendant que l'on fait
  // défiler la description. Placée sous la colonne description en mode fractionné, sous la
  // colonne entière en mode empilé (au-dessus de la barre de réponse). C'est le composant qui
  // habille le panneau (class .quali-panel) : seul lui sait s'il doit se réduire à un onglet.
  // En vue empilée sur grand écran, le repli devient donc un simple onglet collé au bord
  // gauche — la colonne y est trop comptée pour y laisser un bandeau et son aperçu.
  const qualiPanelJSX = id ? (
    <QualificationSheet key={id} ticketId={id} qualif={qualif} onUpdated={setQualif}
      onRefresh={loadQualification} edgeTab={!activeSplitMode && !isMobile} />
  ) : null;

  const replyBarJSX = (
    <div ref={replyBarRef} style={{ flexShrink: 0, borderTop: '1px solid #f4f4f5', background: '#fff' }}>
      <div style={{ display: 'flex', alignItems: 'stretch' }}>

        {/* Sélecteur de mode — colonne verticale avec barre d'accent */}
        <div style={{ display: 'flex', flexDirection: 'column', background: '#fafafa', flexShrink: 0, borderRight: '1px solid #d4d4d8' }}>
          {REPLY_MODES.map((m, idx) => {
            const active = replyMode === m.key;
            const hovered = replyModeHover === m.key && !active;
            const isLast = idx === REPLY_MODES.length - 1;
            const belowActive = REPLY_MODES[idx + 1]?.key === replyMode;
            return (
              <button key={m.key} type="button" onClick={() => setReplyMode(m.key)} title={m.label}
                onMouseEnter={() => setReplyModeHover(m.key)}
                onMouseLeave={() => setReplyModeHover(null)}
                style={{
                  position: 'relative',
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: isMobile ? '9px 10px' : compactReplyModes ? '10px 8px' : '10px 11px',
                  fontSize: 11, fontWeight: 600,
                  textAlign: 'left', cursor: 'pointer', whiteSpace: 'nowrap',
                  border: 'none',
                  borderTop: active ? '1px solid #d4d4d8' : 'none',
                  borderBottom: isLast
                    ? '1px solid #d4d4d8'
                    : (active
                      ? '1px solid #d4d4d8'
                      : (belowActive ? 'none' : '1px solid #f1f1f3')),
                  marginRight: active ? -1 : 0,
                  zIndex: active ? 1 : 0,
                  background: active ? m.bg : hovered ? '#f1f5f9' : 'transparent',
                  color: active ? m.color : hovered ? '#3f3f46' : '#a1a1aa',
                  transition: 'background 0.15s, color 0.15s',
                }}>
                <span style={{
                  position: 'absolute', left: 0, top: 0, bottom: 0, width: 3,
                  borderRadius: '0 3px 3px 0',
                  background: m.accent,
                  opacity: active ? 1 : 0.3,
                  transition: 'opacity 0.15s',
                }} />
                <span style={{ fontSize: 13, lineHeight: 1 }}>{m.icon}</span>
                {!isMobile && !compactReplyModes && <span style={{ lineHeight: 1 }}>{m.label}</span>}
                {m.key === 'resolution' && hasBlockingTasks && (
                  <span
                    title="Il y a des tâches en cours dans ce ticket"
                    aria-label="Il y a des tâches en cours dans ce ticket"
                    style={{ display: 'inline-flex', alignItems: 'center', color: '#dc2626', flexShrink: 0, marginLeft: 2 }}
                  >
                    <AlertTriangle size={12} />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Contenu du mode actif */}
        <div style={{
          flex: 1, minWidth: 0, padding: '10px 20px 10px 14px',
          borderTop: '1px solid #d4d4d8',
          background: activeReplyMode.bg,
        }}>
          {/* Reformulation proposal */}
          {reformulationProposal !== null && (
            <div style={{ marginBottom: 8, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#15803d', marginBottom: 6 }}>✨ Proposition de reformulation :</div>
              <div style={{ fontSize: 13, color: '#166534', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word', marginBottom: 8 }}>{reformulationProposal}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={() => { setNewComment(reformulationProposal); setReformulationProposal(null); }}
                  style={{ padding: '4px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 5, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>
                  ✓ Accepter
                </button>
                <button onClick={() => setReformulationProposal(null)}
                  style={{ padding: '4px 12px', background: 'transparent', color: '#6b7280', border: '1px solid #e4e4e7', borderRadius: 5, cursor: 'pointer', fontSize: 11 }}>
                  ✕ Ignorer
                </button>
              </div>
            </div>
          )}
          <div data-mentions
            onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (!submitDisabled) handleSubmitReply(); } }}
            style={{ border: '1px solid #d4d4d8', borderRadius: 8, overflow: 'hidden', marginBottom: 8, background: faintTintOf(activeReplyMode.accent) }}>
            <ReplyEditor value={newComment} onChange={setNewComment} placeholder="Ajouter un commentaire... (Ctrl+Entrée pour publier)" resizable />
          </div>
          {(commentFile || pendingDocs.length > 0) && (
            <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {commentFile && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#71717a', background: '#f9f9fb', padding: '3px 8px', borderRadius: 5, border: '1px solid #f4f4f5' }}>
                  <span>📎 {commentFile.name}</span>
                  <button onClick={() => setCommentFile(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a1a1aa', padding: 0, fontSize: 13 }}>✕</button>
                </div>
              )}
              {pendingDocs.map(d => (
                <div key={`${d.source}-${d.id}`} title="Sera envoyé en pièce jointe"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#047857', background: '#ecfdf5', padding: '3px 8px', borderRadius: 5, border: '1px solid #d1fae5' }}>
                  <span>📎 {d.name}</span>
                  <button onClick={() => setPendingDocs(prev => prev.filter(p => !(p.source === d.source && p.id === d.id)))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#10b981', padding: 0, fontSize: 13 }}>✕</button>
                </div>
              ))}
            </div>
          )}
          <div ref={actionsRowRef} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'nowrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 }}>
              <button onClick={() => fileInputRef.current?.click()} title="Joindre un fichier"
                style={{ background: 'none', border: '1px solid #e4e4e7', borderRadius: 5, padding: '3px 8px', cursor: 'pointer', fontSize: 11, color: '#71717a', display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0, whiteSpace: 'nowrap' }}>
                📎{!compactLeftActions && ' Fichier'}
              </button>
              <input ref={fileInputRef} type="file" style={{ display: 'none' }}
                onChange={e => setCommentFile(e.target.files?.[0] || null)}
                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.zip,.txt" />
              <button onClick={toggleCommentDictation}
                title={listenComment ? 'Arrêter la dictée' : 'Dictée vocale'}
                style={{ background: listenComment ? '#fef2f2' : 'none', border: `1px solid ${listenComment ? '#fca5a5' : '#e4e4e7'}`, borderRadius: 5, padding: '3px 8px', cursor: 'pointer', fontSize: 11, color: listenComment ? '#dc2626' : '#71717a', display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0, whiteSpace: 'nowrap' }}>
                🎤{!compactLeftActions && (listenComment ? ' Arrêter' : ' Dicter')}
              </button>
              {aiReformulationEnabled && (
                <button onClick={handleReformulate} disabled={isCommentEmpty(newComment) || reformulating}
                  title="Reformuler avec l'IA"
                  style={{ background: 'none', border: '1px solid #e4e4e7', borderRadius: 5, padding: '3px 8px', cursor: isCommentEmpty(newComment) ? 'default' : 'pointer', fontSize: 11, color: '#8b5cf6', display: 'flex', alignItems: 'center', gap: 3, opacity: isCommentEmpty(newComment) ? 0.4 : 1, flexShrink: 0, whiteSpace: 'nowrap' }}>
                  {reformulating ? '⏳' : '✨'}{!compactLeftActions && ' Reformuler'}
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
              {(replyMode === 'email' || replyMode === 'resolution') && (
                <ReplyRecipients
                  key={replyMode}
                  requesterEmail={ticket?.requester?.email}
                  ccRequester={ccRequester}
                  onCcRequesterChange={setCcRequester}
                  techniciansCount={techCount}
                  observers={observers}
                  ccTechnicians={ccTechnicians}
                  onCcTechniciansChange={setCcTechnicians}
                  ccObservers={ccObservers}
                  onCcObserversChange={setCcObservers}
                  compact={compactRecipients}
                />
              )}
              <button onClick={handleSubmitReply} disabled={submitDisabled}
                title={replyMode === 'resolution' ? 'Envoyer la solution au demandeur et passer le ticket à Résolu' : replyMode === 'email' ? `Envoyer par email à ${ticket.requester?.email || ''}` : undefined}
                style={{ padding: '6px 18px', background: activeReplyMode.color, color: '#fff', border: 'none', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: submitDisabled ? 0.5 : 1 }}>
                {submitLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {!isEmbedded && !isMobile && <Header />}
      <div style={{
        display: 'flex', flexDirection: 'column',
        height: (isEmbedded || isMobile) ? '100vh' : 'calc(100vh - 80px)',
        background: '#fafaf9',
        fontFamily: 'Geist, ui-sans-serif, system-ui, sans-serif',
        overflow: isMobile ? 'auto' : 'hidden', fontSize: 13, color: '#18181b'
      }}>

        {/* ── TOPBAR ── */}
        <div style={{
          height: 46, flexShrink: 0,
          borderBottom: '1px solid #f4f4f5', background: '#fff',
          display: 'flex', alignItems: 'center', padding: '0 20px', gap: 8,
          overflowX: isMobile ? 'auto' : 'visible', WebkitOverflowScrolling: 'touch'
        }}>
          {!isEmbedded && (<a href="/tickets" title="Retour aux tickets" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#dc2626', textDecoration: 'none', fontSize: 13, fontWeight: 600, padding: '2px 8px', borderRadius: 5, border: '1px solid #fca5a5', background: '#fef2f2' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            Accueil
          </a>)}
          {!isEmbedded && <span style={{ color: '#d4d4d8', fontSize: 16 }}>·</span>}
          <span style={{ fontFamily: 'monospace', fontSize: 13, fontWeight: 600, color: '#6366f1' }}>#{ticket.id}</span>
          {glpiTicketUrl && (
            <a href={`${glpiTicketUrl}${ticket.id}`} target="_blank" rel="noopener noreferrer"
              title="Ouvrir dans GLPI"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: '#a1a1aa', textDecoration: 'none', padding: '2px 6px', border: '1px solid #e4e4e7', borderRadius: 5 }}>
              GLPI
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
            </a>
          )}
          <div style={{ flex: 1 }} />
          <button onClick={handleToggleVip}
            title={ticket.is_vip ? 'Retirer le statut VIP' : 'Marquer comme VIP'}
            style={{ padding: '4px 10px', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600, border: ticket.is_vip ? '1px solid #fde68a' : '1px solid #e4e4e7', background: ticket.is_vip ? '#fef3c7' : 'transparent', color: ticket.is_vip ? '#92400e' : '#71717a' }}>
            {ticket.is_vip ? '⭐ VIP' : '☆ VIP'}
          </button>
          <button onClick={() => loadTicket()} title="Rafraîchir"
            style={{ padding: '4px 8px', borderRadius: 6, cursor: 'pointer', fontSize: 14, border: '1px solid #e4e4e7', background: 'transparent', color: '#71717a' }}>↻</button>
          {!isMobile && (
            <button onClick={toggleSplitMode}
              title={splitMode ? 'Revenir à l\'affichage empilé' : 'Afficher la description et les tâches/activités côte à côte'}
              style={{ padding: '4px 8px', borderRadius: 6, cursor: 'pointer', border: splitMode ? '1px solid #a5b4fc' : '1px solid #e4e4e7', background: splitMode ? '#eef2ff' : 'transparent', color: splitMode ? '#4f46e5' : '#71717a', display: 'flex', alignItems: 'center', gap: 4 }}>
              <Columns size={14} />
            </button>
          )}
          {/* Le bouton dit qui a été joint en dernier — le numéro est dans l'infobulle (le
              survol) et dans la modale (le clic), pour ne pas encombrer la barre d'actions. */}
          <button onClick={openCallModal}
            title={calls.length > 0 && dernierAppel
              ? `${calls.length} appel${calls.length > 1 ? 's' : ''} tracé${calls.length > 1 ? 's' : ''} — dernier : ${String(dernierAppel.called_name || '').trim() ? `${dernierAppel.called_name}${String(dernierAppel.called_number || '').trim() ? ` au ${dernierAppel.called_number}` : ''}, ` : ''}${dernierAppel.outcome_label.toLowerCase()}, ${new Date(dernierAppel.created_at).toLocaleString('fr-FR')} — cliquer pour tracer l'appel suivant (le champ « Numéro contacté » est prérempli)`
              : "Tracer un appel (qui a été joint, à quel numéro)"}
            style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #bfdbfe', background: calls.length > 0 ? '#dbeafe' : '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#1e40af', maxWidth: 210 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
              <span>📞</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {dernierContactNom || 'Appel'}
              </span>
              {calls.length > 0 && <span style={{ color: '#3b82f6' }}>({calls.length})</span>}
            </span>
          </button>
          {qualif && (qualif.qualified ? (
            <button onClick={openQualifModal}
              title={`Qualifié par ${qualif.qualified_by_name || 'SSD'}${qualif.qualified_at ? ' le ' + new Date(qualif.qualified_at).toLocaleString('fr-FR') : ''} — escalade autorisée`}
              style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #86efac', background: '#dcfce7', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#166534' }}>
              ✅ Qualifié SSD
            </button>
          ) : (
            <button onClick={openQualifModal}
              disabled={!qualif.can_qualify}
              title={qualif.can_qualify
                ? "Qualifier le ticket (catégorie, type, diagnostic) : préalable obligatoire à toute escalade"
                : "Non qualifié : seul un agent SSD (support) peut qualifier ce ticket. L'escalade est bloquée tant qu'il ne l'est pas."}
              style={{ padding: '5px 10px', borderRadius: 6, border: '1px solid #fcd34d', background: '#fef9c3', cursor: qualif.can_qualify ? 'pointer' : 'not-allowed', fontSize: 12, fontWeight: 600, color: '#854d0e', opacity: qualif.can_qualify ? 1 : 0.75 }}>
              🔍 {qualif.can_qualify ? 'Qualifier' : 'Non qualifié'}
            </button>
          ))}
          <button onClick={openAssignModal}
            style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid #e4e4e7', background: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 500, color: '#18181b' }}>
            Assigner
          </button>
          <button onClick={() => setShowTaskModal(true)}
            style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid #e4e4e7', background: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 500, color: '#18181b' }}>
            📋 Tâche
          </button>
          {actions.length > 0 && (
            <>
              <span style={{ color: '#e4e4e7', fontSize: 18, margin: '0 2px' }}>|</span>
              {actions.map(t => (
                <button key={t.to} onClick={() => handleStatusChange(t.to)}
                  style={{ padding: '5px 13px', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 12, color: '#fff', background: t.color, whiteSpace: 'nowrap' }}>
                  {t.label}
                </button>
              ))}
            </>
          )}
        </div>

        {/* ── TITLE AREA ── */}
        <div style={{ flexShrink: 0, padding: isMobile ? '10px 12px' : '11px 20px 10px', borderBottom: '1px solid #f4f4f5', background: '#fff' }}>
          <h1 style={{ fontSize: isMobile ? 15 : 17, fontWeight: 700, color: '#18181b', margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', lineHeight: 1.4 }}>
            {ticket.is_vip && (
              <span style={{ fontSize: 10, fontWeight: 700, color: '#92400e', background: '#fef3c7', border: '1px solid #fde68a', padding: '2px 7px', borderRadius: 10, flexShrink: 0 }}>⭐ VIP</span>
            )}
            <span>{ticket.title}</span>
            {ticket.category_name && (
              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: 4, fontSize: 10, fontWeight: 600, background: '#f1f5f9', color: '#64748b', flexShrink: 0 }}>
                {ticket.category_name}{ticket.subcategory_name ? ` / ${ticket.subcategory_name}` : ''}
              </span>
            )}
            {ticket.software_name && (
              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: 4, fontSize: 10, fontWeight: 600, background: '#f0fdf4', color: '#16a34a', flexShrink: 0 }}>
                💾 {ticket.software_name}
                {ticket.project_manager_name && (
                  <span style={{ marginLeft: 6, fontWeight: 400, color: '#64748b' }}>
                    👤 {ticket.project_manager_name}
                  </span>
                )}
              </span>
            )}
            {/* Pills inline avec le titre */}
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0,
              padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
              background: (STATUS_COLORS[ticket.status?.id] || '#64748b') + '18',
              color: STATUS_COLORS[ticket.status?.id] || '#64748b',
              cursor: ticket.status?.id === 4 && ticket.waiting_reason ? 'help' : 'default'
            }} title={ticket.status?.id === 4 && ticket.waiting_reason ? `Motif : ${ticket.waiting_reason}` : undefined}>
              {ticket.status?.label || 'Inconnu'}
              {ticket.status?.id === 4 && ticket.waiting_reason && <span style={{ fontSize: 10, opacity: 0.75 }}>💬</span>}
            </span>
            <span style={{
              display: 'inline-block', flexShrink: 0,
              padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
              background: (PRIORITY_COLORS[ticket.priority?.id] || '#64748b') + '18',
              color: PRIORITY_COLORS[ticket.priority?.id] || '#64748b'
            }}>
              {ticket.priority?.label || 'Normale'}
            </span>
            {/* Badge type — indicateur simple (la modification se fait dans le panneau d'édition) */}
            {(() => {
              const color = String(ticket.type) === '3' ? '#7c3aed' : String(ticket.type) === '2' ? '#0369a1' : '#92400e';
              return (
                <span style={{
                  display: 'inline-block', flexShrink: 0,
                  padding: '2px 9px', borderRadius: 20, fontSize: 11, fontWeight: 600,
                  background: color + '18', color
                }}>
                  {ticket.type_label || 'Incident'}
                </span>
              );
            })()}
          </h1>
        </div>

        {/* ── Mobile tab bar ── */}
        {isMobile && (
          <div style={{ display: 'flex', flexShrink: 0, borderBottom: '1px solid #f4f4f5', background: '#fff' }}>
            {([['discussion', '💬 Discussion'], ['infos', 'ℹ️ Informations']] as const).map(([key, label]) => (
              <button key={key} onClick={() => setMobileTab(key)}
                style={{
                  flex: 1, padding: '10px 0', border: 'none', cursor: 'pointer',
                  fontSize: 13, fontWeight: 700,
                  color: mobileTab === key ? '#6366f1' : '#94a3b8',
                  borderBottom: mobileTab === key ? '2px solid #6366f1' : '2px solid transparent',
                  background: 'transparent',
                }}>
                {label}
              </button>
            ))}
          </div>
        )}

        {/* ── BODY ── */}
        <div ref={bodyRef} style={{ flex: 1, display: 'flex', overflow: 'hidden', flexDirection: isMobile ? 'column' : 'row' }}>

          {/* ── LEFT PANE ── */}
          <div style={{ flexDirection: 'column', overflow: 'hidden', width: isMobile ? '100%' : `${paneRatio * 100}%`, flexShrink: 0, background: '#fff', display: isMobile && mobileTab !== 'discussion' ? 'none' : 'flex' }}>
          <div ref={splitBoxRef} style={splitWrapStyle}>
          <div style={activeSplitMode ? splitLeftColStyle : undefined}>
          <div style={activeSplitMode ? splitLeftScrollStyle : splitLeftStyle}>

            {/* DESCRIPTION */}
            <div style={{ borderBottom: '1px solid #f4f4f5', paddingBottom: 20 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', padding: '16px 0 8px' }}>Description</span>
              <div style={{ background: '#fafafa', border: '1px solid #e4e4e7', borderRadius: 8, padding: '12px 14px' }}>
                {ticket.content
                  ? <div className="ticket-html-content" style={{ fontSize: 13, color: '#3f3f46', lineHeight: 1.6, maxHeight: activeSplitMode ? 'none' : 320, overflowY: activeSplitMode ? 'visible' : 'auto', paddingRight: 4, wordBreak: 'break-word', overflowWrap: 'break-word', maxWidth: '100%',
                    minWidth: 0 }} dangerouslySetInnerHTML={{ __html: renderTicketHtml(ticket.content, cidDocs) }} />
                  : <p style={{ fontSize: 13, color: '#a1a1aa', margin: 0, fontStyle: 'italic' }}>Aucune description</p>
                }
              </div>
            </div>

            {/* PROBLÈME */}
            {String(ticket.type) === '3' && (
              <div style={{ borderBottom: '1px solid #f4f4f5', paddingBottom: 20 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', padding: '16px 0 8px' }}>Ticket Problème</span>
                <div style={{ background: '#faf5ff', border: '1px solid #ddd6fe', borderRadius: 8, padding: 14 }}>
                  <h4 style={{ fontSize: 12, fontWeight: 600, color: '#7c3aed', margin: '0 0 6px' }}>Méthode de résolution</h4>
                  {ticket.resolution_method
                    ? <p style={{ fontSize: 13, color: '#374151', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}>{ticket.resolution_method}</p>
                    : <p style={{ fontSize: 12, color: '#a1a1aa', margin: 0, fontStyle: 'italic' }}>Non définie</p>
                  }
                  {ticket.knowledge_article && (
                    <div style={{ marginTop: 12 }}>
                      <h4 style={{ fontSize: 12, fontWeight: 600, color: '#7c3aed', margin: '0 0 6px' }}>Article de connaissance</h4>
                      <p style={{ fontSize: 13, color: '#374151', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}>{ticket.knowledge_article}</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SOLUTION */}
            {ticket.solution && (
              <div style={{ borderBottom: '1px solid #f4f4f5', paddingBottom: 20 }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', padding: '16px 0 8px' }}>Solution</span>
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '12px 14px' }}>
                  <div className="ticket-html-content" style={{ fontSize: 13, color: '#166534', lineHeight: 1.6, wordBreak: 'break-word', overflowWrap: 'break-word' }} dangerouslySetInnerHTML={{ __html: renderTicketHtml(ticket.solution, cidDocs) }} />
                  {!!ticket.time_spent_seconds && (
                    <p style={{ margin: '10px 0 0', paddingTop: 8, borderTop: '1px solid #bbf7d0', fontSize: 12, color: '#15803d' }}>
                      Temps passé sur le problème : {ticket.time_spent_seconds >= 3600
                        ? `${Math.round(ticket.time_spent_seconds / 3600 * 10) / 10} h`
                        : `${ticket.time_spent_seconds / 60} min`}
                    </p>
                  )}
                </div>
              </div>
            )}

          </div>
          {/* Feuille de qualification : collée en bas de la colonne description en mode
              fractionné (elle ne rogne pas la colonne tâches/activité). */}
          {activeSplitMode && qualiPanelJSX}
          </div>
          {activeSplitMode && (
            <PaneDivider onMouseDown={startSplitDrag} />
          )}
          <div style={splitRightStyle}>
          <div style={splitRightScrollStyle}>

            {/* ONBOARDING RH STUDIO (comptes à créer, en direct) */}
            {id && <TicketOnboardingPanel ticketId={id} />}

            {/* TÂCHES */}
            <div style={{ borderBottom: '1px solid #f4f4f5', paddingBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 0 8px' }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Tâches{displayTasks.length > 0 ? ` (${displayTasks.length})` : ''}
                </span>
                <button onClick={() => setShowTaskModal(true)}
                  style={{ padding: '3px 10px', border: '1px dashed #c7d2fe', borderRadius: 6, background: 'transparent', color: '#6366f1', cursor: 'pointer', fontSize: 11, fontWeight: 500 }}>
                  + Ajouter
                </button>
              </div>
              {displayTasks.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {displayTasks.map((task: any) => {
                    const statut = task.statut || 'a_faire';
                    const dismissed = statut === 'sans_objet';
                    const done = statut === 'terminé' || dismissed;
                    const inprog = statut === 'en_cours';
                    // Tolérance aux tâches abandonnées avec l'ancien backend : le motif
                    // reste présent alors que le statut agrégé est retombé en a_faire.
                    const abandoned = statut === 'abandonnee' || (!!task.refus_raison && !['refuse', 'terminé', 'en_cours', 'sans_objet'].includes(statut));
                    const refused = statut === 'refuse';
                    const closed = done || abandoned || refused;
                    const hasReason = !!task.refus_raison;
                    const reasonOpen = expandedReasonIds.has(task.id);
                    const isExpanded = expandedTaskIds.has(task.id);
                    const notes = taskNotes[task.id] || [];
                    const noteCount = task.note_count || 0;
                    const isArbitrage = !!task.is_arbitrage;
                    const arbitrated = !!task.arbitrage_decision;
                    const isArbitratingThis = arbitratingTaskId === task.id || (task.team_group_id && arbitratingTaskId && displayTasks.find((t: any) => t.id === arbitratingTaskId)?.team_group_id === task.team_group_id);
                    const reasonExpanded = hasReason && reasonOpen;
                    const boxBackground = arbitrated ? (task.arbitrage_decision === 'positif' ? '#f0fdf4' : '#fef2f2') : done ? '#f0fdf4' : abandoned ? '#f1f5f9' : refused ? '#fef2f2' : '#fff';
                    const boxBorder = arbitrated ? (task.arbitrage_decision === 'positif' ? '#bbf7d0' : '#fecaca') : done ? '#bbf7d0' : abandoned ? '#cbd5e1' : refused ? '#fecaca' : '#f4f4f5';
                    return (<React.Fragment key={task.team_group_id || task.id}>
                      {/* Ligne et raison dans un même conteneur : aucun gap entre elles. */}
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <div style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '8px 12px', borderRadius: reasonExpanded ? '7px 7px 0 0' : 7,
                        background: boxBackground,
                        border: `1px solid ${boxBorder}`,
                        ...(reasonExpanded ? { borderBottom: 'none' } : {}),
                        opacity: closed && !isArbitrage ? 0.75 : 1
                      }}>
                        {isArbitrage ? (
                          <span style={{ flexShrink: 0, fontSize: 14 }}>
                            {arbitrated ? (task.arbitrage_decision === 'positif' ? '✅' : '❌') : '⚖️'}
                          </span>
                        ) : (
                          <button onClick={() => handleTaskStatusCycle(task.id, statut, task._isTeam ? task.team_group_id : undefined, !!task.refus_raison)}
                            style={{
                              flexShrink: 0, width: 18, height: 18, borderRadius: '50%',
                              border: `2px solid ${dismissed ? '#94a3b8' : done ? '#22c55e' : inprog ? '#3b82f6' : abandoned ? '#94a3b8' : refused ? '#ef4444' : '#d4d4d8'}`,
                              background: dismissed ? '#94a3b8' : done ? '#22c55e' : inprog ? '#dbeafe' : abandoned ? '#e2e8f0' : refused ? '#fee2e2' : 'transparent',
                              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                              padding: 0, color: done || inprog ? '#fff' : abandoned ? '#475569' : '#dc2626', fontSize: 9
                            }}>
                            {dismissed ? '–' : done ? '✓' : inprog ? '⟳' : abandoned ? '⊘' : refused ? '✕' : ''}
                          </button>
                        )}
                        {editingTaskId === task.id ? (
                          <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input
                              type="text"
                              value={editingTaskDesc}
                              onChange={e => setEditingTaskDesc(e.target.value)}
                              onKeyDown={e => { if (e.key === 'Enter') handleEditTask(task.id, editingTaskDesc); if (e.key === 'Escape') { setEditingTaskId(null); setEditingTaskDesc(''); } }}
                              style={{ flex: 1, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: 13 }}
                              autoFocus
                            />
                            <button onClick={() => handleEditTask(task.id, editingTaskDesc)} style={{ padding: '3px 8px', background: '#6366f1', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600, fontSize: 10, whiteSpace: 'nowrap' }}>
                              OK
                            </button>
                            <button onClick={() => { setEditingTaskId(null); setEditingTaskDesc(''); }} style={{ padding: '3px 8px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 4, cursor: 'pointer', fontWeight: 600, fontSize: 10 }}>
                              Annuler
                            </button>
                          </div>
                        ) : (
                          <span style={{ flex: 1, fontSize: 13, color: closed ? '#94a3b8' : '#18181b', textDecoration: closed ? 'line-through' : 'none', wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                            {task.description}
                          </span>
                        )}
                        {hasReason && (
                          <button
                            onClick={() => toggleTaskReason(task.id)}
                            title={reasonOpen ? 'Masquer la raison' : 'Afficher la raison'}
                            aria-expanded={reasonOpen}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0,
                              fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 999,
                              color: abandoned ? '#475569' : '#b91c1c',
                              background: abandoned ? '#e2e8f0' : '#fee2e2',
                              border: `1px solid ${abandoned ? '#cbd5e1' : '#fecaca'}`,
                              cursor: 'pointer', lineHeight: 1.4,
                            }}
                          >
                            {abandoned ? 'abandonnée' : 'refusée'}
                            <ChevronDown size={11} style={{ transform: reasonOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }} />
                          </button>
                        )}
                        {dismissed && (
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 4, flexShrink: 0, color: '#475569', background: '#f1f5f9' }}>
                            SANS OBJET
                          </span>
                        )}
                        {arbitrated && (
                          <span style={{
                            fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 4, flexShrink: 0,
                            color: task.arbitrage_decision === 'positif' ? '#166534' : '#991b1b',
                            background: task.arbitrage_decision === 'positif' ? '#dcfce7' : '#fee2e2',
                          }}>
                            {task.arbitrage_decision === 'positif' ? 'FAVORABLE' : 'DÉFAVORABLE'}
                          </span>
                        )}
                        {task._isTeam ? (
                          <span style={{ fontSize: 11, color: '#a1a1aa', flexShrink: 0 }} title={task._members.join(', ')}>
                            👥 {task.team_group_name || `${task._members.length} membres`}
                          </span>
                        ) : (
                          task.username && <span style={{ fontSize: 11, color: '#a1a1aa', flexShrink: 0 }}>{task.username}</span>
                        )}
                        {task.taken_by && task.statut === 'en_cours' && (
                          <span style={{ fontSize: 11, color: '#1d4ed8', background: '#dbeafe', borderRadius: 4, padding: '1px 5px', fontWeight: 600, flexShrink: 0 }}>
                            ⚙ {task.taken_by}
                          </span>
                        )}
                        {task.taken_by && task.statut === 'terminé' && (
                          <span style={{ fontSize: 11, color: '#15803d', background: '#dcfce7', borderRadius: 4, padding: '1px 5px', fontWeight: 600, flexShrink: 0 }}>
                            ✓ {task.taken_by}
                          </span>
                        )}
                        {(() => {
                          // Échéance : modifiable par le créateur de la tâche tant qu'elle est ouverte.
                          const canEditDue = !closed && !isArbitrage && !!task.created_by
                            && String(task.created_by).toLowerCase().trim() === myUsername;
                          const cancelDue = () => { setEditingDueTaskId(null); setEditingDueValue(''); };
                          if (canEditDue && editingDueTaskId === task.id) {
                            return (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                                <input
                                  type="date" autoFocus
                                  value={editingDueValue}
                                  onChange={e => setEditingDueValue(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') handleEditTaskEcheance(task, editingDueValue);
                                    if (e.key === 'Escape') { e.stopPropagation(); cancelDue(); }
                                  }}
                                  style={{ padding: '2px 6px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: 12 }}
                                />
                                <button onClick={() => handleEditTaskEcheance(task, editingDueValue)}
                                  style={{ padding: '3px 8px', background: '#6366f1', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600, fontSize: 10 }}>
                                  OK
                                </button>
                                <button onClick={cancelDue} title="Annuler"
                                  style={{ padding: '3px 6px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 4, cursor: 'pointer', fontSize: 10 }}>
                                  ✕
                                </button>
                              </span>
                            );
                          }
                          const overdue = !!task.echeance && new Date(task.echeance) < new Date() && !closed;
                          if (canEditDue) {
                            return (
                              <button
                                onClick={() => { setEditingDueTaskId(task.id); setEditingDueValue(toDateInputValue(task.echeance)); }}
                                title={task.echeance ? "Modifier l'échéance" : 'Ajouter une échéance'}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px 4px', fontSize: 11, flexShrink: 0, color: overdue ? '#ef4444' : '#a1a1aa', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                📅 {task.echeance ? formatDateParis(task.echeance) : <span style={{ fontStyle: 'italic' }}>échéance</span>}
                                <Edit3 size={10} />
                              </button>
                            );
                          }
                          return task.echeance ? (
                            <span style={{ fontSize: 11, color: overdue ? '#ef4444' : '#a1a1aa', flexShrink: 0 }}>
                              📅 {formatDateParis(task.echeance)}
                            </span>
                          ) : null;
                        })()}
                        {!closed && !isArbitrage && (
                          <button
                            onClick={() => { setAbandonTaskId(task.id); setAbandonReason(''); }}
                            title="Abandonner cette tâche (motif obligatoire)"
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: '2px 4px', lineHeight: 1 }}>
                            <Ban size={12} />
                          </button>
                        )}
                        <button onClick={() => { setEditingTaskId(task.id); setEditingTaskDesc(task.description); }}
                          title="Modifier la description"
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: editingTaskId === task.id ? '#6366f1' : '#a1a1aa', padding: '2px 4px', lineHeight: 1 }}>
                          <Edit3 size={12} />
                        </button>
                        <button onClick={() => toggleTaskNotes(task.id)}
                          className={noteCount > 0 && !isExpanded ? 'task-note-badge' : undefined}
                          title={noteCount > 0 ? `${noteCount} commentaire${noteCount > 1 ? 's' : ''} — cliquer pour voir` : 'Ajouter un commentaire'}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                            background: noteCount > 0 ? '#2563eb' : 'transparent',
                            border: noteCount > 0 ? '1px solid #1d4ed8' : '1px dashed #cbd5e1',
                            borderRadius: 999, cursor: 'pointer',
                            color: noteCount > 0 ? '#ffffff' : '#94a3b8',
                            padding: noteCount > 0 ? '2px 8px' : '2px 5px', marginLeft: 2,
                            fontWeight: noteCount > 0 ? 700 : 400, fontSize: 10,
                            lineHeight: '18px', verticalAlign: 'middle',
                            boxShadow: noteCount > 0 ? '0 1px 3px rgba(37,99,235,0.35)' : 'none'
                          }}>
                          <MessageSquare size={12} />
                          {noteCount > 0 ? noteCount : '+'}
                        </button>
                      </div>
                      {reasonExpanded && (
                        <div style={{
                          padding: '4px 12px 8px 15px', borderRadius: '0 0 7px 7px',
                          background: boxBackground,
                          border: `1px solid ${boxBorder}`,
                          borderTop: 'none',
                        }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 11, lineHeight: 1.5, color: abandoned ? '#475569' : '#b91c1c' }}>
                            <MessageSquare size={12} style={{ flexShrink: 0, marginTop: 1, color: abandoned ? '#94a3b8' : '#ef4444' }} />
                            <span style={{ marginLeft: 7, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                              {abandoned
                                ? <><strong>Raison d'abandon :</strong> {task.refus_raison}</>
                                : <><strong>Raison du refus :</strong> {task.refus_raison}</>}
                            </span>
                          </div>
                        </div>
                      )}
                      </div>
                      {isArbitrage && (
                        <div style={{
                          padding: '6px 12px 10px 34px', marginTop: -5,
                          background: arbitrated ? 'transparent' : '#fffbeb',
                          border: arbitrated ? 'none' : '1px solid #fde68a', borderTop: 'none',
                          borderRadius: '0 0 7px 7px',
                        }}>
                          {!arbitrated ? (
                            isArbitratingThis ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 480 }}>
                                <textarea
                                  value={arbitrationComment}
                                  onChange={(e) => setArbitrationComment(e.target.value)}
                                  onKeyDown={(e) => {
                                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                      e.preventDefault();
                                      if (!submittingArbitration) submitArbitration(task);
                                    }
                                  }}
                                  placeholder={arbitrationChoice === 'negatif' ? 'Justification (obligatoire)…' : 'Commentaire (facultatif)…'}
                                  rows={2}
                                  autoFocus
                                  style={{ padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 5, fontSize: 12, fontFamily: 'inherit', resize: 'vertical' }}
                                />
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <button
                                    onClick={() => submitArbitration(task)}
                                    disabled={submittingArbitration || (arbitrationChoice === 'negatif' && !arbitrationComment.trim())}
                                    style={{
                                      padding: '4px 12px', color: 'white', border: 'none', borderRadius: 5, fontWeight: 600, fontSize: 11,
                                      background: arbitrationChoice === 'positif' ? '#16a34a' : '#dc2626',
                                      cursor: (submittingArbitration || (arbitrationChoice === 'negatif' && !arbitrationComment.trim())) ? 'default' : 'pointer',
                                      opacity: (submittingArbitration || (arbitrationChoice === 'negatif' && !arbitrationComment.trim())) ? 0.5 : 1,
                                    }}
                                  >
                                    {submittingArbitration ? '…' : `Confirmer ${arbitrationChoice === 'positif' ? 'favorable' : 'défavorable'}`}
                                  </button>
                                  <button onClick={() => { setArbitratingTaskId(null); setArbitrationChoice(null); setArbitrationComment(''); }}
                                    style={{ padding: '4px 12px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 5, cursor: 'pointer', fontWeight: 600, fontSize: 11 }}>
                                    Annuler
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button onClick={() => openArbitrationPanel(task.id, 'positif')}
                                  style={{ padding: '4px 12px', background: 'white', color: '#16a34a', border: '1px solid #bbf7d0', borderRadius: 5, cursor: 'pointer', fontWeight: 600, fontSize: 11 }}>
                                  ✅ Favorable
                                </button>
                                <button onClick={() => openArbitrationPanel(task.id, 'negatif')}
                                  style={{ padding: '4px 12px', background: 'white', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 5, cursor: 'pointer', fontWeight: 600, fontSize: 11 }}>
                                  ❌ Défavorable
                                </button>
                              </div>
                            )
                          ) : task.arbitrage_comment ? (
                            <div style={{
                              fontSize: 12, borderRadius: 5, padding: '5px 8px',
                              color: task.arbitrage_decision === 'positif' ? '#166534' : '#991b1b',
                              background: task.arbitrage_decision === 'positif' ? '#f0fdf4' : '#fef2f2',
                              border: `1px solid ${task.arbitrage_decision === 'positif' ? '#bbf7d0' : '#fecaca'}`,
                            }}>
                              💬 {task.arbitrage_comment}
                            </div>
                          ) : null}
                        </div>
                      )}
                      {isExpanded && (
                        <div style={{ padding: '4px 12px 8px 12px', background: '#fafafa', borderRadius: '0 0 7px 7px', marginTop: -5 }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            {notes.length === 0 && taskNoteLoading[task.id] && (
                              <div style={{ fontSize: 11, color: '#94a3b8', padding: '4px 0' }}>Chargement...</div>
                            )}
                            {notes.length === 0 && !taskNoteLoading[task.id] && (
                              <div style={{ fontSize: 11, color: '#94a3b8', padding: '4px 0' }}>Aucune note pour l'instant.</div>
                            )}
                            {notes.map((n: any, ni: number) => (
                              <div key={n.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0', fontSize: 11, borderBottom: ni < notes.length - 1 ? '1px solid #f1f5f9' : 'none' }}>
                                {n.type === 'file' ? (
                                  <a
                                    href={`/api/tasks/${task.context_source || 'ticket'}/${task.id}/notes/${n.id}/file?mode=inline&token=${localStorage.getItem('token')}`}
                                    target="_blank" rel="noopener noreferrer"
                                    style={{ flex: 1, color: '#2563eb', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}
                                  >
                                    <Upload size={10} /> {n.filename || n.content}
                                  </a>
                                ) : (
                                  <span style={{ flex: 1, color: '#1e293b' }}>{n.content}</span>
                                )}
                                <span style={{ fontSize: 9, color: '#94a3b8', whiteSpace: 'nowrap' }}>
                                  {n.created_by} · {n.created_at ? new Date(n.created_at).toLocaleDateString('fr-FR') : ''}
                                </span>
                                <button onClick={() => deleteTaskNote(task.id, n.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 1, lineHeight: 1 }} title="Supprimer">
                                  <X size={10} />
                                </button>
                              </div>
                            ))}
                            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                              <input
                                type="text"
                                placeholder="Ajouter une note..."
                                style={{ flex: 1, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: 11 }}
                                value={taskNoteInput[task.id] || ''}
                                onChange={e => setTaskNoteInput(prev => ({ ...prev, [task.id]: e.target.value }))}
                                onKeyDown={e => { if (e.key === 'Enter') addTaskNote(task.id); }}
                              />
                              <button onClick={() => addTaskNote(task.id)} style={{ padding: '4px 8px', background: '#2563eb', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600, fontSize: 10, whiteSpace: 'nowrap' }}>
                                Ajouter
                              </button>
                              <button onClick={() => triggerTaskFileUpload(task.id)} disabled={uploadingTaskNote} style={{ padding: '4px 8px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 4, cursor: 'pointer', fontWeight: 600, fontSize: 10, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 3 }}>
                                <Upload size={10} /> {uploadingTaskNote ? '...' : 'Fichier'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </React.Fragment>);
                  })}
                </div>
              ) : (
                <p style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic', margin: '0 0 4px' }}>Aucune tâche</p>
              )}
              <input ref={taskFileInputRef} type="file" style={{ display: 'none' }} onChange={uploadTaskNoteFile} />
            </div>

            {/* ACTIVITÉ */}
            <div>
              <div style={{ padding: '16px 0 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Activité
                  </span>
                  {(() => {
                    const commentCount = comments.length
                      + activityItems.filter((it: any) => it.kind === 'comment' && it.c?._virtualSolved).length;
                    const taskCount = showActivityTasks ? activityItems.filter((it: any) => it.kind === 'task').length : 0;
                    const statusCount = showActivityStatus ? history.filter((h: any) => h.action === 'status_changed').length : 0;
                    const assignmentCount = showActivityAssignments ? history.filter((h: any) => h.action === 'assigned' || h.action === 'assigned_group').length : 0;
                    const callCount = showActivityCalls ? history.filter(h => h.action === 'call_logged').length : 0;
                    return (
                      <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                        {commentCount > 0 && (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px',
                            fontSize: 10, fontWeight: 600, gap: 2,
                            background: '#e0f2fe', color: '#0284c7'
                          }} title={`${commentCount} commentaire${commentCount > 1 ? 's' : ''}`}>
                            💬{commentCount}
                          </span>
                        )}
                        {showActivityTasks && taskCount > 0 && (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px',
                            fontSize: 10, fontWeight: 600, gap: 2,
                            background: '#fef3c7', color: '#d97706'
                          }} title={`${taskCount} tâche${taskCount > 1 ? 's' : ''}`}>
                            📋{taskCount}
                          </span>
                        )}
                        {showActivityStatus && statusCount > 0 && (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px',
                            fontSize: 10, fontWeight: 600, gap: 2,
                            background: '#f0f4ff', color: '#4f46e5'
                          }} title={`${statusCount} changement${statusCount > 1 ? 's' : ''} de statut`}>
                            🔄{statusCount}
                          </span>
                        )}
                        {showActivityAssignments && assignmentCount > 0 && (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px',
                            fontSize: 10, fontWeight: 600, gap: 2,
                            background: '#ede9fe', color: '#7c3aed'
                          }} title={`${assignmentCount} assignation${assignmentCount > 1 ? 's' : ''}`}>
                            👤{assignmentCount}
                          </span>
                        )}
                        {showActivityCalls && callCount > 0 && (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px',
                            fontSize: 10, fontWeight: 600, gap: 2,
                            background: '#ccfbf1', color: '#0f766e'
                          }} title={`${callCount} appel${callCount > 1 ? 's' : ''} tracé${callCount > 1 ? 's' : ''}`}>
                            📞{callCount}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    onClick={() => toggleActivityFilter('status')}
                    title={showActivityStatus ? 'Masquer les changements de statut' : 'Afficher les changements de statut'}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '3px 8px', borderRadius: 999, cursor: 'pointer',
                      fontSize: 10, fontWeight: 600, border: '1px solid #e4e4e7',
                      background: showActivityStatus ? '#eef2ff' : '#fafafa',
                      color: showActivityStatus ? '#4f46e5' : '#a1a1aa',
                    }}>
                    <span style={{ fontSize: 11, lineHeight: 1 }}>🔄</span> Statut
                  </button>
                  <button
                    onClick={() => toggleActivityFilter('tasks')}
                    title={showActivityTasks ? 'Masquer les tâches' : 'Afficher les tâches'}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '3px 8px', borderRadius: 999, cursor: 'pointer',
                      fontSize: 10, fontWeight: 600, border: '1px solid #e4e4e7',
                      background: showActivityTasks ? '#eef2ff' : '#fafafa',
                      color: showActivityTasks ? '#4f46e5' : '#a1a1aa',
                    }}>
                    <span style={{ fontSize: 11, lineHeight: 1 }}>📋</span> Tâches
                  </button>
                  <button
                    onClick={() => toggleActivityFilter('assignments')}
                    title={showActivityAssignments ? 'Masquer les assignations' : 'Afficher les assignations'}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '3px 8px', borderRadius: 999, cursor: 'pointer',
                      fontSize: 10, fontWeight: 600, border: '1px solid #e4e4e7',
                      background: showActivityAssignments ? '#eef2ff' : '#fafafa',
                      color: showActivityAssignments ? '#4f46e5' : '#a1a1aa',
                    }}>
                    <span style={{ fontSize: 11, lineHeight: 1 }}>👤</span> Assigné
                  </button>
                  <button
                    onClick={() => toggleActivityFilter('calls')}
                    title={showActivityCalls ? 'Masquer les appels tracés' : 'Afficher les appels tracés'}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '3px 8px', borderRadius: 999, cursor: 'pointer',
                      fontSize: 10, fontWeight: 600, border: '1px solid #e4e4e7',
                      background: showActivityCalls ? '#eef2ff' : '#fafafa',
                      color: showActivityCalls ? '#4f46e5' : '#a1a1aa',
                    }}>
                    <span style={{ fontSize: 11, lineHeight: 1 }}>📞</span> Appels
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {activityItems.map((item: any, i: number) => {
                  if (item.kind === 'event') {
                    const h = item.h;
                    const label = h.action === 'status_changed'
                      ? `🔄 Statut → ${STATUS_NAMES[parseInt(h.new_value)] || h.new_value}`
                      : h.action === 'assigned'
                        ? `👤 Assigné${h.new_value_label ? ' à ' + h.new_value_label : ''}`
                        : `⬆️ Escaladé au groupe${h.new_value_label ? ' ' + h.new_value_label : ''}`;
                    // Le motif d'attente est stocké dans le commentaire de l'événement
                    // de passage au statut « En attente » (4).
                    const waitingMotif = h.action === 'status_changed'
                      && parseInt(h.new_value) === 4
                      && !isCommentEmpty(h.comment || '')
                      ? decodeHtml(String(h.comment))
                      : null;
                    // Auteur de l'événement : displayName résolu par username côté
                    // requête, sinon le username brut. Vide = action automatique.
                    const eventAuthor = (h.user_name || '').trim();
                    return (
                      <div key={`ev-${h.id || i}`}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '6px 0', flexWrap: 'wrap' }}>
                          {/* Gauche : qui a fait le changement */}
                          {eventAuthor ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, maxWidth: '45%' }}>
                              <span style={{ fontSize: 11 }}>👤</span>
                              <span title={eventAuthor} style={{ fontSize: 11, color: '#52525b', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{eventAuthor}</span>
                              <AgentPresenceBadge name={eventAuthor} size={11} />
                            </span>
                          ) : (
                            <span style={{ flexShrink: 0, fontSize: 11, color: '#a1a1aa', fontStyle: 'italic' }}>⚙️ Système</span>
                          )}
                          {/* Centre : le changement, encadré par les filets de séparation. Le motif
                          d'attente est intégré DANS la pastille (même conteneur,
                          fond ambre) au lieu d'être une carte détachée en dessous :
                          la ligne se lit alors « qui → quoi → message d'attente ». */}
                          <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            <div style={{ flex: 1, height: 1, background: '#e4e4e7' }} />
                            {waitingMotif ? (
                              <div style={{
                                flexShrink: 1, maxWidth: '86%', display: 'flex', flexDirection: 'column',
                                alignItems: 'center', gap: 3, padding: '5px 10px',
                                background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 12,
                              }}>
                                <span style={{ flexShrink: 0, fontSize: 11, color: '#b45309', fontWeight: 600, background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 999, padding: '2px 12px', whiteSpace: 'nowrap' }}>
                                  {label}
                                </span>
                                <span style={{
                                  display: 'flex', alignItems: 'flex-start', gap: 5,
                                  fontSize: 11, color: '#92400e', lineHeight: 1.4,
                                  textAlign: 'left', wordBreak: 'break-word', overflowWrap: 'break-word',
                                }}>
                                  <span style={{ flexShrink: 0, lineHeight: 1.4 }}>💬</span>
                                  <span style={{ minWidth: 0 }}>{waitingMotif}</span>
                                </span>
                              </div>
                            ) : (
                              <span style={{ flexShrink: 0, fontSize: 11, color: '#71717a', fontWeight: 600, background: '#fafafa', border: '1px solid #e4e4e7', borderRadius: 999, padding: '3px 12px' }}>{label}</span>
                            )}
                            <div style={{ flex: 1, height: 1, background: '#e4e4e7' }} />
                          </div>
                          {/* Droite : quand */}
                          <span style={{ flexShrink: 0, marginLeft: 'auto', fontSize: 10, color: '#a1a1aa', whiteSpace: 'nowrap' }}>
                            {h.created_at ? formatDateTime(h.created_at) : ''}
                          </span>
                        </div>
                      </div>
                    );
                  }
                  if (item.kind === 'task') {
                    const task = item.t;
                    const taskIcon = task.statut === 'abandonnee' ? '🚫' : task.statut === 'refuse' ? '❌' : task.statut === 'sans_objet' ? '🚫' : task.statut === 'terminé' ? '✅' : task.statut === 'en_cours' ? '🔄' : '📋';
                    const taskDone = ['terminé', 'sans_objet', 'abandonnee', 'refuse'].includes(task.statut);
                    const desc = (task.description || '').slice(0, 80);
                    const creatorLabel = task.creator_name || task.created_by || null;
                    const groupName = task._isTeam ? (task.team_group_name || null) : null;
                    return (
                      <div key={`task-${task.id || i}`} style={{ margin: '2px 0' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 2, flexWrap: 'wrap' }}>
                          {creatorLabel ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: '#18181b' }}>
                              <span style={{ fontSize: 11, lineHeight: 1 }}>📋</span>
                              <UserHoverCard email={task.creator_email || undefined}>
                                <span>{creatorLabel}</span>
                              </UserHoverCard>
                              <span style={{ fontSize: 10, color: '#a1a1aa', fontWeight: 400 }}>a créé la tâche</span>
                              {task.creator_email && <AgentPresenceBadge email={task.creator_email} name={creatorLabel} size={11} />}
                            </span>
                          ) : (
                            <span style={{ fontSize: 12, fontWeight: 600, color: '#18181b' }}>Tâche</span>
                          )}
                          <span style={{ fontSize: 11, color: '#a1a1aa', marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                            {task.created_at ? formatDateTime(task.created_at) : ''}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 10px', background: '#f0f4ff', border: '1px solid #dbe4ff', borderRadius: 8, fontSize: 12, color: '#64748b', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 11, flexShrink: 0 }}>{taskIcon}</span>
                          <span style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>{desc || 'Tâche'}</span>
                          {groupName ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#a1a1aa', flexShrink: 0 }}>
                              <span>·</span> 👥 {groupName}
                            </span>
                          ) : !task._isTeam ? (
                            <span style={{ fontSize: 10, color: '#a1a1aa', flexShrink: 0 }}>· individuelle</span>
                          ) : null}
                          {task.echeance && (
                            <span
                              title={`Échéance : ${formatDateParis(task.echeance)}`}
                              style={{
                                fontSize: 10, fontWeight: 600, flexShrink: 0, marginLeft: 'auto',
                                color: !taskDone && new Date(task.echeance) < new Date() ? '#b91c1c' : '#475569',
                                background: !taskDone && new Date(task.echeance) < new Date() ? '#fee2e2' : '#e2e8f0',
                                borderRadius: 4, padding: '1px 5px',
                              }}>
                              📅 {formatDateParis(task.echeance)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }
                  if (item.kind === 'call') {
                    // Appel tracé depuis le bouton « 📞 Appel » : même gabarit que la tâche
                    // (une ligne d'auteur + une ligne teintée) pour ne pas gonfler le fil.
                    const h = item.h;
                    const outcome = CALL_OUTCOME_LABELS[h.new_value] || h.new_value;
                    const outcomeColor = CALL_OUTCOME_COLORS[h.new_value] || '#1e40af';
                    const callNoteText = !isCommentEmpty(h.comment || '') ? decodeHtml(String(h.comment)) : null;
                    const callAuthor = (h.user_name || '').trim();
                    const trace = callTrace(h);
                    return (
                      <div key={`call-${h.id || i}`} style={{ margin: '2px 0' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 2, flexWrap: 'wrap' }}>
                          {callAuthor ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: '#18181b' }}>
                              <span style={{ fontSize: 11, lineHeight: 1 }}>📞</span>
                              <span title={callAuthor} style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{callAuthor}</span>
                              <span style={{ fontSize: 10, color: '#a1a1aa', fontWeight: 400 }}>
                                {trace.name ? <>a appelé <b style={{ color: '#0f766e', fontWeight: 600 }}>{trace.name}</b></> : 'a tracé un appel'}
                              </span>
                              <AgentPresenceBadge name={callAuthor} size={11} />
                            </span>
                          ) : (
                            <span style={{ fontSize: 12, fontWeight: 600, color: '#18181b' }}>📞 Appel</span>
                          )}
                          <span style={{ fontSize: 11, color: '#a1a1aa', marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                            {h.created_at ? formatDateTime(h.created_at) : ''}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 10px', background: '#f0fdfa', border: '1px solid #5eead4', borderRadius: 8, fontSize: 12, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, color: outcomeColor, flexShrink: 0 }}>{outcome}</span>
                          {trace.number && (
                            <span style={{ color: '#0f766e', flexShrink: 0 }}>☎ {trace.number}</span>
                          )}
                          {callNoteText && (
                            <span style={{ color: '#64748b', minWidth: 0, wordBreak: 'break-word', overflowWrap: 'break-word' }}>· {callNoteText}</span>
                          )}
                        </div>
                      </div>
                    );
                  }
                  const c = item.c;
                  const requesterEmails = [
                    ticket?.requester?.email,
                    ticket?.email_alt,
                    ticket?.requester_email_22,
                  ].filter(Boolean).map((e: string) => e.toLowerCase());
                  const isFromRequester = !!(c.author_email && requesterEmails.includes(c.author_email.toLowerCase()));
                  // Commentaire rédigé par un observateur du ticket
                  const observerIds = new Set<string>();
                  for (const o of (observers || [])) {
                    [o.email, o.login, o.username, o.name]
                      .filter(Boolean)
                      .forEach((v: any) => observerIds.add(String(v).toLowerCase()));
                  }
                  const authorEmail = (c.author_email || '').toLowerCase();
                  const authorLogin = authorEmail.includes('@') ? authorEmail.split('@')[0] : authorEmail;
                  const isFromObserver = !!authorEmail && (
                    observerIds.has(authorEmail) ||
                    (!!authorLogin && observerIds.has(authorLogin))
                  );
                  // Auteur membre de l'équipe DSI / technicien (calendrier DSI)
                  const isAuthorDsi = !!authorEmail && !!dsiAgents && (
                    dsiAgents.emails.has(authorEmail) ||
                    (!!authorLogin && dsiAgents.usernames.has(authorLogin))
                  );
                  // "Réponse" : tag explicite (formulaire / collecteur) OU, par compromis temporaire,
                  // tout commentaire du demandeur non membre de l'équipe DSI/tech.
                  // (plus tard : seuls les commentaires avec le tag seront affichés comme réponse)
                  const isReplyToTechTag = !!(c.is_reply_to_tech === 1 || c.is_reply_to_tech === true);
                  const isRequesterReply = isReplyToTechTag || (isFromRequester && !isAuthorDsi);
                  const isSentToUser = c.sent_to_user === 1 || c.sent_to_user === true;
                  // Destinataires explicitement enregistrés (chaîne vide = aucun destinataire).
                  const storedRecipients = c.sent_to == null
                    ? []
                    : String(c.sent_to).split(',').map((e: string) => e.trim()).filter(Boolean);
                  // Un message peut avoir été envoyé uniquement en copie (demandeur décoché).
                  const wasEmailed = isSentToUser || storedRecipients.length > 0;
                  // Commentaire retenu comme solution du ticket (fond distinct)
                  const isSolution = c.is_solution === true
                    || (!!ticket?.solution && !!c.content && c.content === ticket.solution);
                  // Résolution enregistrée sans aucun destinataire : aucun mail envoyé.
                  const noMailResolution = isSolution && !wasEmailed && c.sent_to != null;

                  // Couleur de bulle selon le type de commentaire (pas selon l'auteur).
                  // Solution: vert émeraude; envoyé: violet; privé/interne: jaune; sinon: gris.
                  const bgColor = isSolution ? '#dcfce7' : wasEmailed ? '#f3e8ff' : c.is_private ? '#fffbeb' : '#f9f9fb';
                  const borderColor = isSolution ? '#16a34a' : wasEmailed ? '#d8b4fe' : c.is_private ? '#fde68a' : '#f4f4f5';

                  return (
                    <div key={c.id || i} style={{ display: 'flex', gap: 10, marginLeft: isRequesterReply ? 20 : 0 }}>
                      <div style={{
                        flexShrink: 0, width: 28, height: 28, borderRadius: '50%',
                        background: isRequesterReply ? '#16a34a' : wasEmailed ? '#2563eb' : avatarColor(c.author_name || ''),
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, fontWeight: 700, color: '#fff'
                      }}>{isRequesterReply ? '↩' : getInitials(c.author_name || '')}</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: '#18181b' }}>{c.author_name || 'Inconnu'}</span>
                          {isFromRequester && <span style={{ fontSize: 10, color: '#0369a1', background: '#e0f2fe', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>👤 Demandeur</span>}
                          {isFromObserver && <span style={{ fontSize: 10, color: '#7c3aed', background: '#ede9fe', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>👁️ Observateur</span>}
                          {isRequesterReply && <span style={{ fontSize: 10, color: '#15803d', background: '#dcfce7', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>↩ Réponse</span>}
                          {wasEmailed && <span style={{ fontSize: 10, color: '#1d4ed8', background: '#dbeafe', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>✉️ Envoyé</span>}
                          {noMailResolution && <span title="La résolution a été enregistrée sans destinataire : aucun email n'a été envoyé."
                            style={{ fontSize: 10, color: '#b45309', background: '#fef3c7', padding: '1px 6px', borderRadius: 8, fontWeight: 600 }}>📭 Aucun mail envoyé</span>}
                          {!!c.is_private && <span style={{ fontSize: 10, color: '#d97706', background: '#fef3c7', padding: '1px 5px', borderRadius: 8, fontWeight: 600 }}>🔒 Interne</span>}
                          {isSolution && <span style={{ fontSize: 10, color: '#15803d', background: '#bbf7d0', padding: '1px 6px', borderRadius: 8, fontWeight: 700 }}>✅ Solution</span>}
                          <span style={{ fontSize: 11, color: '#a1a1aa', marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                            {formatDateTime(c.date_creation)}
                          </span>
                          {!wasEmailed && ['technician', 'supervisor', 'admin', 'superadmin'].includes(ticketModuleRole) && c.author_email?.toLowerCase() === user?.email?.toLowerCase() && (
                            <button
                              onClick={() => { setEditingCommentId(c.id); setEditingCommentText(c.content || ''); }}
                              title="Modifier ce commentaire"
                              style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', color: '#a1a1aa', display: 'flex', alignItems: 'center' }}
                            ><Edit3 size={13} /></button>
                          )}
                        </div>
                        {wasEmailed && (() => {
                          // Destinataires enregistrés au moment de l'envoi. Pour les envois
                          // antérieurs au 08/09/2026 (colonne sent_to ajoutée ensuite), la
                          // liste est vide : on affiche au minimum le demandeur du ticket,
                          // avec une mention pour ne pas laisser croire à une liste exhaustive.
                          const stored = storedRecipients;
                          const recipients = stored.length > 0
                            ? stored
                            : [ticket?.requester?.email || ticket?.email_alt || ticket?.requester_email_22 || 'demandeur'];
                          return (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginBottom: 5 }}>
                              <span style={{ fontSize: 11, color: '#a1a1aa' }}>À :</span>
                              {recipients.map((email: string) => (
                                <span key={email} style={{ fontSize: 11, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '1px 8px' }}>
                                  {email}
                                </span>
                              ))}
                              {stored.length === 0 && (
                                <span
                                  title={(c._virtualSolved || c._legacySolution)
                                    ? "Résolution antérieure à l'historisation des messages envoyés : le demandeur a reçu le mail de résolution ; les copies éventuelles ne sont pas connues."
                                    : "Envoi antérieur à l'enregistrement des destinataires (septembre 2026) : le demandeur était destinataire ; d'éventuelles copies ne sont pas affichées."}
                                  style={{ fontSize: 10, color: '#a1a1aa', fontStyle: 'italic' }}
                                >destinataires non historisés</span>
                              )}
                            </div>
                          );
                        })()}
                        {editingCommentId === c.id ? (
                          <div>
                            <div style={{ border: '1px solid #d4d4d8', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
                              <ReplyEditor value={editingCommentText} onChange={setEditingCommentText} placeholder="Contenu du commentaire..." />
                            </div>
                            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                              <button onClick={() => handleSaveCommentEdit(c.id)} style={{ fontSize: 12, padding: '3px 12px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 5, cursor: 'pointer' }}>Enregistrer</button>
                              <button onClick={() => { setEditingCommentId(null); setEditingCommentText(''); }} style={{ fontSize: 12, padding: '3px 10px', background: '#f4f4f5', color: '#3f3f46', border: '1px solid #e4e4e7', borderRadius: 5, cursor: 'pointer' }}>Annuler</button>
                            </div>
                          </div>
                        ) : !isCommentEmpty(c.content || '') && (
                          <div className="ticket-html-content" style={{
                            fontSize: 13, color: '#3f3f46', lineHeight: 1.5,
                            background: bgColor,
                            border: `1px solid ${borderColor}`,
                            borderRadius: 8, padding: '8px 12px',
                            wordBreak: 'break-word', overflowWrap: 'break-word'
                          }} dangerouslySetInnerHTML={{ __html: renderTicketHtml(c.content, cidDocs) }} />
                        )}
                        {(() => {
                          const atts = attachments.filter((a: any) => a.followup_id === c.id);
                          if (atts.length === 0) return null;
                          return (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                              {atts.map((a: any) => (
                                <a key={a.id} href={`/api/tickets/${id}/attachments/${a.id}?mode=attachment&token=${encodeURIComponent(token || "")}`}
                                  target="_blank" rel="noopener noreferrer"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#0369a1', background: '#e0f2fe', border: '1px solid #bae6fd', borderRadius: 6, padding: '3px 8px', textDecoration: 'none', maxWidth: 240 }}>
                                  <span>📎</span>
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.original_name || a.filename}</span>
                                </a>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
                {activityItems.length === 0 && <p style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic', margin: 0 }}>Aucun commentaire</p>}
              </div>
            </div>
          </div>
          {activeSplitMode && replyBarJSX}
          </div>
          </div>
          {/* end scrollable content */}

          {/* Mode empilé : la feuille est collée au bas du panneau de gauche, au-dessus de
              la barre de réponse. */}
          {!activeSplitMode && qualiPanelJSX}
          {!activeSplitMode && replyBarJSX}
          </div>
          {/* end left pane */}

          {/* ── DRAG HANDLE ── */}
          {!isMobile && (
          <PaneDivider onMouseDown={startDrag} />
          )}

          {/* ── RIGHT SIDEBAR ── */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '0 14px 20px', minWidth: 0, background: '#fff', display: isMobile && mobileTab !== 'infos' ? 'none' : 'block' }}>

            {/* Sidebar top bar: Edit + Journal */}
            <div style={{ padding: '10px 0 8px', borderBottom: '1px solid #f4f4f5', display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              {/* Journal button */}
              <button onClick={() => { setShowJournalPanel(v => !v); }}
                style={{
                  padding: '3px 9px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 600,
                  border: showJournalPanel ? '1px solid #a5b4fc' : '1px solid #e4e4e7',
                  background: showJournalPanel ? '#eef2ff' : 'transparent',
                  color: showJournalPanel ? '#4f46e5' : '#71717a',
                  display: 'flex', alignItems: 'center', gap: 4
                }}>
                📋 Journal
                {history.length > 0 && (
                  <span style={{ background: '#a1a1aa', color: '#fff', borderRadius: 10, fontSize: 9, padding: '0 4px', lineHeight: '14px' }}>
                    {history.length}
                  </span>
                )}
              </button>
              <div style={{ flex: 1 }} />
              {['technician', 'supervisor', 'admin', 'superadmin'].includes(ticketModuleRole) && (
                <button onClick={() => { setSplitOriginalTitle(ticket?.title || ''); setSplitNewTitle(''); setSplitNewId(null); setShowSplitModal(true); }}
                  style={{ padding: '3px 9px', background: 'transparent', border: '1px solid #a78bfa', borderRadius: 6, color: '#7c3aed', cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>
                  ✂️ Scinder
                </button>
              )}
              <button onClick={() => { setShowArbitrageModal(true); setSelectedArbitre(null); arbitreAd.setQuery(''); setArbitreMotif(''); }}
                style={{ padding: '3px 9px', background: 'transparent', border: '1px solid #fbbf24', borderRadius: 6, color: '#b45309', cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>
                ⚖️ Arbitrage
              </button>
              {!editingInfo ? (
                <button onClick={() => { 
                  setEditingInfo(true); 
                  setEditForm({
                    title: ticket.title || '',
                    priority: ticket.priority?.id || ticket.priority,
                    impact: ticket.impact?.id || ticket.impact,
                    category_id: ticket.category_id?.toString() || '',
                    subcategory_id: ticket.subcategory_id?.toString() || '',
                    software_id: ticket.software_id?.toString() || '',
                    location: ticket.location || '',
                    requester_name: ticket.requester?.name || ticket.requester_name || ''
                  });
                  requesterSearchSkipRef.current = true;
                  setRequesterSearch(ticket.requester?.name || ticket.requester_name || '');
                }}
                  style={{ padding: '3px 9px', background: 'transparent', border: '1px solid #e4e4e7', borderRadius: 6, color: '#6366f1', cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>
                  ✏️ Éditer
                </button>
              ) : (
                <>
                  <button onClick={saveInfo} style={{ padding: '3px 9px', background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>✓</button>
                  <button onClick={() => setEditingInfo(false)} style={{ padding: '3px 9px', background: 'transparent', border: '1px solid #e4e4e7', color: '#ef4444', borderRadius: 6, cursor: 'pointer', fontSize: 11 }}>✕</button>
                </>
              )}
            </div>

            {/* STATUT */}
            <div style={SF}>
              <span style={SL}>Statut</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, background: (STATUS_COLORS[ticket.status?.id] || '#64748b') + '18', color: STATUS_COLORS[ticket.status?.id] || '#64748b', flexShrink: 0 }}>
                  {ticket.status?.label || 'Inconnu'}
                </span>
                {ticket.status?.id === 4 && ticket.waiting_reason && (
                  <span style={{ fontSize: 11, color: '#92400e', background: '#fef3c7', border: '1px solid #fde68a', borderRadius: 4, padding: '2px 6px', lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                    💬 {ticket.waiting_reason}
                  </span>
                )}
              </div>
            </div>

            {/* TITRE */}
            {editingInfo && (
              <div style={SF}>
                <span style={SL}>Titre</span>
                <input
                  value={editForm.title || ''}
                  onChange={e => setEditForm({...editForm, title: e.target.value})}
                  style={{ padding: '5px 7px', border: '1px solid #e4e4e7', borderRadius: 6, fontSize: 12, background: '#fff', width: '100%', maxWidth: 220 }}
                  placeholder="Titre du ticket"
                />
              </div>
            )}

            {/* PRIORITÉ + IMPACT */}
            <div style={SF}>
              <span style={SL}>Priorité</span>
              {editingInfo ? (
                <select value={editForm.priority || 3} onChange={e => setEditForm({...editForm, priority: parseInt(e.target.value)})}
                  style={{ padding: '4px 6px', border: '1px solid #e4e4e7', borderRadius: 5, fontSize: 11, background: '#fff' }}>
                  <option value={2}>Basse</option><option value={3}>Normale</option><option value={4}>Haute</option><option value={5}>Très haute</option>
                </select>
              ) : (
                <span style={{ padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 600, background: (PRIORITY_COLORS[ticket.priority?.id] || '#64748b') + '18', color: PRIORITY_COLORS[ticket.priority?.id] || '#64748b' }}>
                  {ticket.priority?.label || 'Normale'}
                </span>
              )}
              <span style={SL}>Impact</span>
              {editingInfo ? (
                <select value={editForm.impact || 2} onChange={e => setEditForm({...editForm, impact: parseInt(e.target.value)})}
                  style={{ padding: '4px 6px', border: '1px solid #e4e4e7', borderRadius: 5, fontSize: 11, background: '#fff' }}>
                  <option value={2}>1 utilisateur</option><option value={3}>Groupe de travail</option><option value={4}>Service / Direction</option><option value={5}>Global</option>
                </select>
              ) : (
                <span style={{ fontSize: 11, fontWeight: 600, color: '#3f3f46' }}>
                  {ticket.impact?.id && IMPACT_INFO[ticket.impact.id] ? `${IMPACT_INFO[ticket.impact.id].icon} ${IMPACT_INFO[ticket.impact.id].label}` : '—'}
                </span>
              )}
            </div>

            {/* TYPE */}
            <div style={SF}>
              <span style={SL}>Type</span>
              {(() => {
                const canChangeType = String(ticket.type) !== '3' && canChangeTypePerm;
                const cur = String(ticket.type);
                const color = cur === '3' ? '#7c3aed' : cur === '2' ? '#0369a1' : '#92400e';
                if (!canChangeType) {
                  return (
                    <span style={{ padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 600, background: color + '18', color }}>
                      {ticket.type_label || 'Incident'}
                    </span>
                  );
                }
                return (
                  <div style={{ display: 'inline-flex', border: '1px solid #e4e4e7', borderRadius: 6, overflow: 'hidden' }}>
                    {([{ v: 1, label: 'Incident', color: '#92400e' }, { v: 2, label: 'Demande', color: '#0369a1' }] as const).map(opt => {
                      const active = cur === String(opt.v);
                      return (
                        <button key={opt.v} onClick={() => handleTypeChange(opt.v)} disabled={active}
                          style={{
                            padding: '3px 10px', border: 'none', cursor: active ? 'default' : 'pointer',
                            fontSize: 11, fontWeight: 600,
                            background: active ? opt.color + '18' : '#fff',
                            color: active ? opt.color : '#a1a1aa',
                          }}
                          title={active ? undefined : `Basculer en ${opt.label}`}>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* ASSIGNÉ */}
            <div style={SF}>
              <span style={SL}>Assigné</span>
              {(() => {
                // Affectation : peut être un groupe ET/OU un technicien (les deux à la fois)
                const groupRow = assignees.find((a: any) => a.group_name);
                const hasAssigneeGroup = !!groupRow;
                const groupName = hasAssigneeGroup ? groupRow.group_name : ticket.assignee_group_name;
                // Nombre réel de membres du groupe (et non le nombre de lignes d'affectation)
                const groupMembers = hasAssigneeGroup ? (Number(groupRow.group_member_count) || null) : null;
                const techRow = assignees.find((a: any) => a.technician_name);
                const techName = techRow ? techRow.technician_name : ticket.technician_name;
                const techEmail = techRow ? techRow.email : ticket.technician_email;
                const techUsername = techRow ? techRow.username : ticket.technician_username;
                if (!groupName && !techName) {
                  return <span style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic' }}>Non assigné</span>;
                }
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {groupName && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <div style={{ flexShrink: 0, width: 22, height: 22, borderRadius: 6, background: '#6366f1', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#fff' }}>👥</div>
                        <div>
                          <span style={{ ...SV, fontWeight: 600 }}>{groupName}</span>
                          {groupMembers ? <span style={{ fontSize: 10, color: '#71717a', marginLeft: 6 }}>{groupMembers} membre{groupMembers > 1 ? 's' : ''}</span> : null}
                        </div>
                      </div>
                    )}
                    {techName && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <div style={{ flexShrink: 0, width: 22, height: 22, borderRadius: '50%', background: avatarColor(techName), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#fff' }}>{getInitials(techName)}</div>
                        <span style={SV}>{techName}</span>
                        <DsiPresenceBadge email={techEmail} name={techName} username={techUsername} />
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* CATÉGORIE */}
            <div style={SF}>
              <span style={SL}>Catégorie</span>
              {editingInfo ? (
                <select value={editForm.category_id || ''} onChange={e => setEditForm({...editForm, category_id: e.target.value, subcategory_id: ''})}
                  style={{ padding: '5px 7px', border: '1px solid #e4e4e7', borderRadius: 6, fontSize: 12, background: '#fff', width: '100%', maxWidth: 180 }}>
                  <option value="">— Non défini —</option>
                  {categories.filter(c => !c.parent_id).map(c => <option key={c.id} value={c.id.toString()}>{c.name}</option>)}
                </select>
              ) : (
                <span style={SV}>{ticket.category_name || '—'}</span>
              )}
            </div>

            {/* SOUS-CATÉGORIE */}
            {(editForm.category_id || ticket.subcategory_id) ? (
              <div style={SF}>
                <span style={SL}>Sous-catégorie</span>
                {editingInfo ? (
                  <select value={editForm.subcategory_id || ''} onChange={e => setEditForm({...editForm, subcategory_id: e.target.value})}
                    disabled={!editForm.category_id}
                    style={{ padding: '5px 7px', border: '1px solid #e4e4e7', borderRadius: 6, fontSize: 12, background: '#fff', opacity: !editForm.category_id ? 0.5 : 1, width: '100%', maxWidth: 180 }}>
                    <option value="">— Non défini —</option>
                    {categories.filter(c => c.parent_id === parseInt(editForm.category_id || '0')).map(c => <option key={c.id} value={c.id.toString()}>{c.name}</option>)}
                  </select>
                ) : (
                  <span style={SV}>{ticket.subcategory_name || '—'}</span>
                )}
              </div>
            ) : null}

            {/* LOGICIEL */}
            {(editForm.software_id || ticket.software_id || (editingInfo && editForm.category_id && categories.find(c => c.id === parseInt(editForm.category_id || '0'))?.name.toLowerCase().includes('logiciel'))) ? (
              <div style={SF}>
                <span style={SL}>Logiciel</span>
                {editingInfo ? (
                  <SoftwareSelect apps={apps} value={editForm.software_id || ''}
                    onChange={v => setEditForm({ ...editForm, software_id: v })} />
                ) : (
                  <span style={SV}>{ticket.software_name || '—'}</span>
                )}
              </div>
            ) : null}

            {/* DEMANDEUR */}
            <div style={SF}>
              <span style={SL}>Demandeur</span>
              {editingInfo ? (
                <div style={{ position: 'relative', width: '100%', maxWidth: 200 }}>
                  <input
                    value={requesterSearch}
                    onChange={e => { setRequesterSearch(e.target.value); setEditForm((f: any) => ({ ...f, requester_name: e.target.value })); }}
                    onKeyDown={requesterKeyDown}
                    placeholder="Nom du demandeur…"
                    style={{ width: '100%', boxSizing: 'border-box', padding: '5px 7px', border: '1px solid #e4e4e7', borderRadius: 6, fontSize: 12, outline: 'none' }}
                  />
                  {requesterSearching && <div style={{ fontSize: 11, color: '#a1a1aa', marginTop: 3 }}>Recherche...</div>}
                  {requesterResults.length > 0 && (
                    <div ref={requesterListRef} style={{ position: 'absolute', top: 'calc(100% + 3px)', left: 0, right: 0, zIndex: 60, background: '#fff', border: '1px solid #e4e4e7', borderRadius: 6, boxShadow: '0 6px 18px rgba(0,0,0,0.1)', overflow: 'hidden', maxHeight: 200, overflowY: 'auto' }}>
                      {requesterResults.map((u, i) => (
                        <div key={u.username || u.email} data-idx={i} onClick={() => selectRequester(u)}
                          onMouseEnter={() => setRequesterHighlight(i)}
                          style={{ padding: '5px 8px', cursor: 'pointer', fontSize: 12, borderBottom: '1px solid #f9f9fb', background: i === requesterHighlight ? '#f4f4f5' : '#fff' }}>
                          <div style={{ fontWeight: 500 }}>{u.name}</div>
                          <div style={{ fontSize: 10, color: '#71717a' }}>{u.email}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: ticket.requester?.email ? 4 : 0 }}>
                <div style={{ flexShrink: 0, width: 22, height: 22, borderRadius: '50%', background: avatarColor(ticket.requester?.name || ''), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: '#fff' }}>{getInitials(ticket.requester?.name || '')}</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#18181b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <UserHoverCard email={ticket.requester?.email || ticket.email_alt || ticket.requester_email_22}>
                      {ticket.requester?.name || 'Anonyme'}
                    </UserHoverCard>
                    {' '}
                    <AgentPresenceBadge email={ticket.requester?.email || ticket.email_alt || ticket.requester_email_22} name={ticket.requester?.name} />
                    <DsiPresenceBadge email={ticket.requester?.email || ticket.email_alt || ticket.requester_email_22} name={ticket.requester?.name} />
                  </div>
                  {ticket.requester?.email && (
                    <a href={`mailto:${ticket.requester.email}`} style={{ fontSize: 11, color: '#6366f1', textDecoration: 'none', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ticket.requester.email}</a>
                  )}
                  {ticket.requester?.phone && (
                    <div style={{ fontSize: 11, color: '#71717a', display: 'flex', alignItems: 'center', gap: 3, marginTop: 2 }}>
                      <Phone size={11} /> {ticket.requester.phone}
                    </div>
                  )}
                </div>
              </div>
              )}
              {ticket.requester?.email && requesterTickets && (
                <div>
                  <span onClick={() => setShowRequesterTickets(!showRequesterTickets)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: requesterTickets.count > 0 ? 'pointer' : 'default', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600, background: requesterTickets.count > 0 ? '#fef2f2' : '#f0fdf4', color: requesterTickets.count > 0 ? '#dc2626' : '#16a34a' }}>
                    {requesterTickets.count > 0 ? '🔴' : '🟢'} {requesterTickets.count} ticket(s)
                  </span>
                  {showRequesterTickets && requesterTickets.tickets.length > 0 && (
                    <div style={{ marginTop: 5, border: '1px solid #f4f4f5', borderRadius: 6, overflow: 'hidden' }}>
                      {requesterTickets.tickets.map((t: any) => (
                        <div key={t.id} onClick={() => window.location.href = `/tickets/${t.id}`}
                          style={{ padding: '5px 8px', cursor: 'pointer', borderBottom: '1px solid #f9f9fb', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}
                          onMouseEnter={e => e.currentTarget.style.background = '#f9f9fb'}
                          onMouseLeave={e => e.currentTarget.style.background = '#fff'}>
                          <span style={{ fontFamily: 'monospace', fontWeight: 600, color: '#6366f1', flexShrink: 0 }}>#{t.id}</span>
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#18181b' }}>{t.title}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* DERNIER CONTACT — qui a réellement été au bout du fil, parfois autre que le
                demandeur (N+1, collègue, éditeur). Le nom est d'emblée lisible ; le numéro
                reste derrière un clic ou le survol : c'est une donnée d'appel ponctuelle, la
                fiche affiche déjà le numéro du demandeur juste au-dessus. */}
            {(dernierContactNom || dernierContactNumero) && (
              <div style={SF}>
                <span style={SL}>Dernier contact</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                  <span onClick={() => setContactNumberShown(v => !v)}
                    title={`${dernierContactNom || 'Personne non nommée'}${dernierContactNumero ? ` · ☎ ${dernierContactNumero}` : ''} — ${dernierContact?.outcome_label || ''}${dernierContact ? `, ${new Date(dernierContact.created_at).toLocaleString('fr-FR')}` : ''} · ${calls.length} appel${calls.length > 1 ? 's' : ''} tracé${calls.length > 1 ? 's' : ''} — cliquer pour ${contactNumberShown ? 'masquer' : 'afficher'} le numéro`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600, background: '#f0fdfa', border: '1px solid #99f6e4', color: '#0f766e', cursor: 'pointer' }}>
                    👤 {dernierContactNom || 'Personne non nommée'}
                  </span>
                  {contactNumberShown && dernierContactNumero && (
                    <button type="button" onClick={() => void copyContactNumber(dernierContactNumero)}
                      title="Copier le numéro"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600, background: '#fff', border: '1px solid #d4d4d8', color: '#18181b', cursor: 'pointer' }}>
                      <Phone size={11} /> {dernierContactNumero}
                      {contactNumberCopied && <span style={{ color: '#16a34a' }}>✓ copié</span>}
                    </button>
                  )}
                  {contactNumberShown && !dernierContactNumero && (
                    <span style={{ fontSize: 11, color: '#a1a1aa' }}>numéro non tracé</span>
                  )}
                </div>
              </div>
            )}

            {/* ÉQUIPEMENTS du demandeur (hub_parc) — rubrique déroulée, une ligne par type d’équipement */}
            {requesterEquip !== null && requesterEquip.total >= 0 && (
              <div style={{ ...SF, alignItems: 'flex-start' }}>
                <span style={{ ...SL, paddingTop: 2 }}>Équipements{requesterEquip.total > 0 ? ` (${requesterEquip.total})` : ''}</span>
                {requesterEquip.rows.length === 0 ? (
                  <span style={{ fontSize: 12, color: '#94a3b8' }}>Aucun équipement au parc</span>
                ) : (
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {/* Classés par type (ordinateurs d'abord), un clic ouvre le détail. */}
                    {Object.entries(requesterEquip.rows.reduce((acc: Record<string, any[]>, eq: any) => {
                      const k = eq.itemtype_label || 'PC';
                      (acc[k] = acc[k] || []).push(eq);
                      return acc;
                    }, {} as Record<string, any[]>))
                      .sort(([a], [b]) => (a === 'Ordinateurs' ? -1 : b === 'Ordinateurs' ? 1 : a.localeCompare(b, 'fr')))
                      .map(([type, list]) => (
                        <div key={type} style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
                          <span style={{ fontSize: 10, background: '#dbeafe', color: '#1d4ed8', padding: '1px 6px', borderRadius: 4, fontWeight: 700, flexShrink: 0 }}>
                            {type}{list.length > 1 ? ` (${list.length})` : ''}
                          </span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 4px', minWidth: 0 }}>
                            {list.map((eq: any) => (
                              <span key={`${eq.type_key}-${eq.id}`}
                                onClick={() => loadEquipDetail(eq.type_key || 'ordinateurs', eq.id)}
                                title="Voir le détail de l'équipement"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '0 5px', borderRadius: 4, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#18181b' }}
                                onMouseEnter={e => (e.currentTarget.style.background = '#f0f9ff')}
                                onMouseLeave={e => (e.currentTarget.style.background = '')}>
                                {eq.name || `#${eq.id}`}
                                {(eq.type_key || 'ordinateurs') === 'ordinateurs' && <RemoteControlIcon name={eq.name} size={13} ticketId={id} />}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* SOURCE */}
            <div style={SF}>
              <span style={SL}>Source</span>
              <span style={SV}>
                {(ticket.source === 'glpi')
                  ? <span style={{ color: '#6366f1', fontWeight: 600 }}>GLPI</span>
                  : ticket.source === 'email' || ticket.source === 'mail'
                    ? <span style={{ color: '#16a34a', fontWeight: 600 }}>Email</span>
                    : ticket.source === 'magapp'
                      ? <span style={{ color: '#d946ef', fontWeight: 600 }}>Magapp</span>
                      : ticket.source === 'hub'
                        ? <span style={{ color: '#64748b', fontWeight: 600 }}>Hub</span>
                        : ticket.source
                          ? <span>{ticket.source}</span>
                          : <span style={{ color: '#94a3b8' }}>—</span>
                }
              </span>
            </div>

            {/* LIEU */}
            <div style={SF}>
              <span style={SL}>Lieu</span>
              {editingInfo ? (
                <div style={{ position: 'relative', width: '100%', maxWidth: 420, flex: 1, minWidth: 0 }}>
                  <SiteSelectField
                    initialValue={editForm.location || ''}
                    onSelect={s => { const l = s.code_bien ? `${s.code_bien} — ${s.nom}` : s.nom; setEditForm((f: any) => ({ ...f, location: l })); }}
                    onClear={() => setEditForm((f: any) => ({ ...f, location: '' }))}
                    onQueryChange={q => setEditForm((f: any) => ({ ...f, location: q }))}
                    placeholder="Chercher un site..."
                    compact
                    maxResults={20}
                    showAbbreviation={false}
                    dropdownStyle={{ borderRadius: 6, maxHeight: 240, background: '#fff', border: '1px solid #e4e4e7', boxShadow: '0 4px 6px rgba(0,0,0,0.1)', minWidth: '100%', maxWidth: '100%', width: '100%' }}
                    inputStyle={{ border: '1px solid #e4e4e7', borderRadius: 6, fontSize: 12, padding: '5px 8px', width: '100%', minWidth: 320 }}
                  />
                </div>
              ) : (
                <span style={{ ...SV, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span>📍</span>
                  <span>{ticket.location || 'Non renseigné'}</span>
                </span>
              )}
            </div>

            {/* PIÈCES JOINTES */}
            {attachments.length > 0 && (
              <div style={SF}>
                <span style={SL}>Pièces jointes ({attachments.length})</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                  {attachments.map((att: any) => (
                    <div key={att.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {att.is_image ? (
                        <a href={`/api/tickets/${id}/attachments/${att.id}?token=${encodeURIComponent(token || "")}`} target="_blank" rel="noopener noreferrer"
                          style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#6366f1', textDecoration: 'none' }}>
                          <span>🖼️</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>{att.original_name || att.filename}</span>
                        </a>
                      ) : (
                        <a href={`/api/tickets/${id}/attachments/${att.id}?token=${encodeURIComponent(token || "")}`} target="_blank" rel="noopener noreferrer"
                          style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: '#6366f1', textDecoration: 'none' }}>
                          <span>📎</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>{att.original_name || att.filename}</span>
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* CRÉÉ LE */}
            <div style={SF}>
              <span style={SL}>Créé le</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <span style={SV}>{ticket.date_creation ? formatDateTime(ticket.date_creation) : '—'}</span>
                {ticket.date_creation && (() => {
                  const start = new Date(ticket.date_creation).getTime();
                  const end = ticket.date_solved ? new Date(ticket.date_solved).getTime()
                    : ticket.date_closed ? new Date(ticket.date_closed).getTime()
                    : Date.now();
                  const totalDays = Math.max(0, (end - start) / 86400000);
                  const activeDays = ticket.active_days != null ? ticket.active_days : null;
                  const inactiveDays = activeDays != null
                    ? Math.max(0, totalDays - activeDays)
                    : (ticket.total_waiting_seconds || 0) / 86400;
                  if (inactiveDays < 0.5) return null;
                  const j = (n: number) => (n < 1 ? '<1' : Math.round(n));
                  return (
                    <span style={{ fontSize: 10, color: '#a1a1aa' }} title="Répartition de la durée écoulée : jours au total, jours de traitement actif, jours inactifs (statut « En attente »)">
                      {j(totalDays)} j au total · {activeDays != null ? `${j(activeDays)} j actifs · ` : ''}{j(inactiveDays)} j inactifs
                    </span>
                  );
                })()}
              </div>
              {ticket.active_days != null && (
                <span title={buildAgeTooltip(ticket)}
                  style={{ fontSize: 11, fontWeight: 600, color: ticket.active_days > 7 ? '#dc2626' : ticket.active_days > 3 ? '#f59e0b' : '#16a34a', marginLeft: 'auto', cursor: 'help', whiteSpace: 'nowrap' }}>
                  {formatActiveAge(ticket)}
                </span>
              )}
            </div>

            {/* RÉSOLU LE */}
            {ticket.date_solved && (
              <div style={SF}>
                <span style={SL}>Résolu le</span>
                <span style={SV}>{formatDateTime(ticket.date_solved)}</span>
              </div>
            )}

            {/* FERMÉ LE */}
            {ticket.date_closed && (
              <div style={SF}>
                <span style={SL}>Fermé le</span>
                <span style={SV}>{formatDateTime(ticket.date_closed)}</span>
              </div>
            )}

            {/* OBSERVATEURS */}
            <div style={{ borderBottom: '1px solid #f4f4f5', padding: '10px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
                <span style={SL}>Observateurs ({observers.length})</span>
                <button onClick={() => setShowAddObserver(!showAddObserver)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6366f1', fontSize: 11, fontWeight: 600, padding: 0 }}>+ Ajouter</button>
              </div>
              {observers.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {observers.map(o => (
                    <div key={o.user_id} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                      <span style={{ color: '#3f3f46', flex: 1 }}>{o.display_name || o.name || o.login || o.email || `#${o.user_id}`}</span>
                      <span onClick={() => handleRemoveObserver(o.user_id)} style={{ cursor: 'pointer', color: '#a1a1aa', fontSize: 14 }}>×</span>
                    </div>
                  ))}
                </div>
              )}
              {showAddObserver && (
                <div style={{ marginTop: 6 }}>
                  <input value={observerSearch} onChange={e => setObserverSearch(e.target.value)} placeholder="Rechercher..."
                    style={{ width: '100%', padding: '5px 8px', border: '1px solid #e4e4e7', borderRadius: 5, fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
                  {observerSearching && <div style={{ fontSize: 11, color: '#a1a1aa', marginTop: 3 }}>Recherche...</div>}
                  {observerResults.length > 0 && (
                    <div style={{ marginTop: 3, border: '1px solid #f4f4f5', borderRadius: 5, overflow: 'hidden' }}>
                      {observerResults.filter(u => !observers.some(o => (o.login || '').toLowerCase() === (u.username || '').toLowerCase())).map(u => (
                        <div key={u.username || u.email || u.id} onClick={() => handleAddObserver(u)}
                          style={{ padding: '5px 8px', cursor: 'pointer', fontSize: 12, borderBottom: '1px solid #f9f9fb', display: 'flex', justifyContent: 'space-between' }}>
                          <div>
                            <div style={{ fontWeight: 500 }}>{u.name}</div>
                            <div style={{ fontSize: 10, color: '#71717a' }}>{u.email}{u.service ? ` · ${u.service}` : ''}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {observerSearch.length >= 2 && observerResults.length === 0 && !observerSearching && (
                    <div style={{ fontSize: 11, color: '#a1a1aa', marginTop: 3 }}>Aucun utilisateur trouvé</div>
                  )}
                </div>
              )}
            </div>

            {/* SUGGESTION : action rapide changement de mot de passe */}
            {ticket && (ticket.status?.id ?? 1) < 5 && looksLikePasswordTicket(ticket) && (
              <div style={{ borderBottom: '1px solid #f4f4f5', padding: '10px 0' }}>
                <button onClick={() => setShowPasswordChangeModal(true)}
                  style={{ width: '100%', display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', border: '1px solid #fde68a', borderRadius: 10, background: '#fffbeb', cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ fontSize: 20, lineHeight: 1 }}>🔐</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: '#92400e' }}>Ce ticket ressemble à une demande de mot de passe</div>
                    <div style={{ fontSize: 11, color: '#78350f', marginTop: 2 }}>Lancer l'action rapide : recherche AD, changement de mot de passe et résolution automatique du ticket.</div>
                  </div>
                </button>
              </div>
            )}

            {/* RÉPONSES TYPES & BASE DE CONNAISSANCE (repliées) */}
            <div style={{ borderBottom: '1px solid #f4f4f5', padding: '10px 0' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Aide à la réponse</div>
              <ResponseSuggestions
                categoryId={ticket?.category_id}
                subcategoryId={ticket?.subcategory_id}
                ticket={ticket}
                onApply={(html) => setNewComment(html)}
              />
              <DocumentSuggestions
                categoryId={ticket?.category_id}
                softwareId={ticket?.software_id}
                softwareName={ticket?.software_name}
                onAttach={(doc: AttachDoc) => setPendingDocs(prev =>
                  prev.some(p => p.source === doc.source && p.id === doc.id) ? prev : [...prev, doc])}
              />
            </div>

            {/* GROUPES & ASSOCIATIONS */}
            <div style={{ borderBottom: '1px solid #f4f4f5', padding: '10px 0' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Associations</div>
              
              {/* Groupe */}
              {ticketGroup && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                    🔗 Groupe : {ticketGroup.name}
                    <span style={{ background: '#e4e4e7', borderRadius: 10, fontSize: 10, padding: '0 5px', color: '#52525b' }}>{ticketGroup.members?.length || ''}</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {(ticketGroup.members || []).map((m: any) => (
                      <div key={m.ticket_id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                        <a href={`/tickets/${m.ticket_id}`} style={{ color: '#6366f1', textDecoration: 'none' }}>#{m.ticket_id}</a>
                        <span style={{ color: '#374151', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.title || 'Sans titre'}</span>
                        <button
                          onClick={() => removeFromGroup(m.ticket_id)}
                          disabled={groupActionLoading}
                          title="Retirer du groupe"
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: '1px 3px', lineHeight: 1, flexShrink: 0, opacity: groupActionLoading ? 0.5 : 1 }}
                        >×</button>
                      </div>
                    ))}
                  </div>

                  {/* Ajouter un ticket au groupe */}
                  {showAddToGroup ? (
                    <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                      <input
                        type="number"
                        placeholder="N° ticket"
                        value={addTicketId}
                        onChange={e => setAddTicketId(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') addToGroup(); if (e.key === 'Escape') { setShowAddToGroup(false); setAddTicketId(''); } }}
                        autoFocus
                        style={{ width: 90, padding: '3px 6px', border: '1px solid #6366f1', borderRadius: 5, fontSize: 11, outline: 'none' }}
                      />
                      <button onClick={addToGroup} disabled={groupActionLoading || !addTicketId}
                        style={{ padding: '3px 8px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 5, cursor: 'pointer', fontSize: 11, fontWeight: 600, opacity: (!addTicketId || groupActionLoading) ? 0.5 : 1 }}>
                        {groupActionLoading ? '…' : '✓'}
                      </button>
                      <button onClick={() => { setShowAddToGroup(false); setAddTicketId(''); }}
                        style={{ padding: '3px 6px', background: 'none', border: '1px solid #e4e4e7', borderRadius: 5, cursor: 'pointer', fontSize: 11, color: '#71717a' }}>
                        ✕
                      </button>
                    </div>
                  ) : (
                    <button onClick={() => setShowAddToGroup(true)}
                      style={{ marginTop: 5, background: 'none', border: '1px dashed #a5b4fc', borderRadius: 5, padding: '3px 8px', color: '#6366f1', fontSize: 11, cursor: 'pointer', width: '100%' }}>
                      + Ajouter un ticket
                    </button>
                  )}

                  {/* Transformer en problème (Si groupe mais pas problème lié) */}
                  {!ticketGroup.problem_ticket_id && String(ticket.type) !== '3' && (
                    <button onClick={() => setShowProblemModal(true)}
                      style={{ marginTop: 4, background: 'none', border: 'none', cursor: 'pointer', color: '#7c3aed', fontSize: 11, fontWeight: 600, padding: '4px 0', textDecoration: 'underline' }}>
                      ⚠️ Transformer en problème
                    </button>
                  )}
                </div>
              )}

              {/* Problème */}
              {String(ticket.type) === '3' ? (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#7c3aed', marginBottom: 4 }}>⚠️ Tickets liés à ce problème</div>
                  {linkedTickets.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {linkedTickets.map(t => (
                        <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                           <a href={`/tickets/${t.id}`} style={{ color: '#6366f1', textDecoration: 'none' }}>#{t.id}</a>
                           <span style={{ color: '#374151' }}>{t.title}</span>
                           <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>({t.requester_name || 'Anonyme'})</span>
                        </div>
                      ))}
                    </div>
                  ) : <div style={{ fontSize: 11, color: '#a1a1aa', fontStyle: 'italic' }}>Aucun ticket lié</div>}
                </div>
              ) : !ticketGroup ? (
                /* Associer à un problème */
                <button onClick={() => setShowAssociateProblemModal(true)} style={{ background: 'none', border: '1px dashed #c4b5fd', borderRadius: 6, padding: '4px 8px', color: '#7c3aed', fontSize: 11, cursor: 'pointer', width: '100%' }}>
                  + Associer à un problème
                </button>
              ) : null}
            </div>

          </div>
          {/* end right sidebar */}
        </div>
        {/* end body grid */}
        {/* ── PANEL : JOURNAL ── */}
        {showJournalPanel && (
          <div style={{ position: 'fixed', top: isMobile ? 0 : 80, right: 0, width: isMobile ? '100%' : 340, height: isMobile ? '100vh' : 'calc(100vh - 80px)', background: '#fff', borderLeft: isMobile ? 'none' : '1px solid #e4e4e7', boxShadow: '-4px 0 16px rgba(0,0,0,0.06)', zIndex: 200, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 12px', borderBottom: '1px solid #f4f4f5', flexShrink: 0 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#18181b' }}>📋 Journal des événements</span>
              <button onClick={() => setShowJournalPanel(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a1a1aa', fontSize: 18, lineHeight: 1, padding: 0 }}>×</button>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {history.map((h: any, i: number) => (
                  <div key={h.id || i} style={{ fontSize: 12, color: '#71717a', borderLeft: '2px solid #f4f4f5', paddingLeft: 10 }}>
                    <div style={{ fontWeight: 500, color: '#3f3f46', lineHeight: 1.3 }}>
                      {h.action === 'created' && '🎫 Ticket créé'}
                      {h.action === 'status_changed' && `🔄 Statut → ${STATUS_NAMES[parseInt(h.new_value)] || h.new_value}`}
                      {h.action === 'assigned' && `👤 Assigné${h.new_value_label ? ' à ' + h.new_value_label : ''}`}
                      {h.action === 'assigned_group' && `⬆️ Escaladé au groupe${h.new_value_label ? ' ' + h.new_value_label : ''}`}
                      {h.action === 'comment_added' && '💬 Commentaire ajouté'}
                      {h.action === 'comment_sent_to_requester' && '✉️ Envoyé au demandeur'}
                      {h.action === 'task_created' && '📋 Tâche créée'}
                      {h.action === 'task_status_changed' && '📋 Statut tâche mis à jour'}
                      {h.action === 'sla_breached' && '⚠️ Dépassement SLA'}
                      {h.action === 'vip_set' && '⭐ Marqué VIP'}
                      {h.action === 'vip_unset' && '☆ Retiré VIP'}
                      {h.action === 'deleted' && '🗑️ Supprimé'}
                      {h.action === 'grouped' && '🔗 Ajouté à un groupe'}
                      {h.action === 'ungrouped' && '🔓 Retiré du groupe'}
                      {h.action === 'problem_created' && `⚠️ Problème #${h.new_value} créé`}
                      {h.action === 'comment_propagated' && '💬 Commentaire propagé (groupe)'}
                      {h.action === 'solved' && '✅ Ticket résolu'}
                      {h.action === 'updated' && `✏️ ${h.field_name || 'Champ modifié'}`}
                      {h.action === 'requester_changed' && '👤 Changement de demandeur'}
                      {h.action === 'arbitrage_task_created' && '⚖️ Arbitrage demandé'}
                      {h.action === 'arbitrage_decision' && (h.new_value === 'positif' ? '✅ Arbitrage favorable' : '❌ Arbitrage défavorable')}
                      {h.action === 'onboarding_rhstudio' && '📧 Email envoyé au manager (RH Studio)'}
                      {h.action === 'onboarding_rhstudio_failed' && '⚠️ Échec envoi onboarding RH Studio'}
                      {h.action === 'qualified' && '🔍 Qualifié par SSD'}
                      {h.action === 'unqualified' && '↩️ Qualification SSD retirée'}
                      {h.action === 'escalation_forced' && `⚠️ Escalade forcée sans qualification${h.new_value ? ' → ' + h.new_value : ''}`}
                      {h.action === 'call_logged' && (() => {
                        const t = callTrace(h);
                        return `📞 Appel${t.name ? ` à ${t.name}` : ''} : ${(CALL_OUTCOME_LABELS[h.new_value] || h.new_value).toLowerCase()}${t.number ? ` · ☎ ${t.number}` : ''}`;
                      })()}
                      {h.action === 'qualification_note' && (h.new_value ? `📝 Diagnostic de qualification${h.old_value ? ' mis à jour' : ' rédigé'}` : '📝 Diagnostic de qualification effacé')}
                      {!['call_logged','created','status_changed','assigned','assigned_group','comment_added','comment_propagated','comment_sent_to_requester','task_created','task_status_changed','sla_breached','vip_set','vip_unset','deleted','grouped','ungrouped','problem_created','solved','updated','requester_changed','arbitrage_task_created','arbitrage_decision','onboarding_rhstudio','onboarding_rhstudio_failed','qualified','unqualified','escalation_forced','qualification_note'].includes(h.action) && h.action}
                    </div>
                    {h.created_at && (
                      <div style={{ fontSize: 11, color: '#a1a1aa', marginTop: 2 }}>
                        <span>{h.user_name || 'Système'} · </span>
                        {formatDateTime(h.created_at)}
                      </div>
                    )}
                    {h.comment && h.action === 'status_changed' && h.new_value === '4' ? (
                      <div style={{ marginTop: 4, fontSize: 11, color: '#92400e', background: '#fef3c7', border: '1px solid #fde68a', borderRadius: 5, padding: '3px 8px', lineHeight: 1.4 }}>
                        💬 <strong>Motif :</strong> {h.comment}
                      </div>
                    ) : h.comment ? (
                      <div style={{ color: '#71717a', marginTop: 2, fontSize: 11 }}>{h.comment}</div>
                    ) : null}
                  </div>
                ))}
                {history.length === 0 && <div style={{ color: '#a1a1aa', fontStyle: 'italic', fontSize: 12 }}>Aucun événement</div>}
              </div>
            </div>
          </div>
        )}

      </div>

      {showTaskModal && (
        <CreateTaskModal
          ticketId={ticket.id}
          ticketTitle={ticket.title}
          onClose={() => setShowTaskModal(false)}
          onCreated={async (taskTitle?: string) => {
            try {
              const token = localStorage.getItem('token');
              await axios.post(`/api/tickets/${id}/log-activity`, {
                action: 'task_created',
                comment: `Tâche créée${taskTitle ? ` : ${taskTitle}` : ''}`
              }, { headers: { Authorization: `Bearer ${token}` } });
              loadTicket();
            } catch (e) {}
          }}
        />
      )}

      {/* ── Modal : Transformer en Problème ──────────────────────── */}
{showProblemModal && ticketGroup && (
        <ProblemModal
          groupId={ticketGroup.id}
          groupName={ticketGroup.name}
          members={ticketGroup.members || []}
          onClose={() => setShowProblemModal(false)}
          onCreated={(problemId: number) => {
            setShowProblemModal(false);
            setTicketGroup((g: any) => g ? { ...g, problem_ticket_id: problemId } : g);
            loadGroup();
          }}
        />
      )}

      {/* ── Modal : Associer à un problème ─────────────────────────── */}
      {showAssociateProblemModal && (
        <AssociateProblemModal
          ticketId={parseInt(id || '0')}
          onClose={() => setShowAssociateProblemModal(false)}
          onAssociated={() => {
            setShowAssociateProblemModal(false);
            loadTicket();
            loadGroup();
          }}
        />
      )}

      {showPasswordChangeModal && ticket && (
        <PasswordChangeModal
          ticketId={ticket.id}
          requesterName={ticket.requester?.name}
          requesterEmail={ticket.requester?.email}
          onClose={() => setShowPasswordChangeModal(false)}
          onResolved={() => { loadTicket(); }}
        />
      )}

      {showAssignModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: 16, width: 440, maxHeight: '80vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === 'Escape') setShowAssignModal(false); if (e.key === 'Enter' && technicians.length > 0) assignTechnician(technicians[0].user_id); }}>
            {/* Header */}
            <div style={{ padding: '16px 20px 12px', borderBottom: '1px solid #f4f4f5', flexShrink: 0 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: '#18181b' }}>+ Assigner ce ticket</div>
                  <div style={{ fontSize: 11, color: '#71717a', marginTop: 2 }}>#{ticket.id} · {(ticket.title || '').substring(0, 48)}{(ticket.title || '').length > 48 ? '…' : ''}</div>
                </div>
                <button onClick={() => setShowAssignModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a1a1aa', fontSize: 20, lineHeight: 1, padding: '0 0 0 8px', flexShrink: 0 }}>×</button>
              </div>
            </div>
            {/* Content */}
            <div style={{ overflowY: 'auto', padding: '16px 20px 12px', flex: 1 }}>
              {/* Tabs */}
              <div style={{ display: 'flex', gap: 4, marginBottom: 14 }}>
                <button onClick={() => setAssignTab('tech')}
                  style={{ padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 11, background: assignTab === 'tech' ? '#6366f1' : '#f1f5f9', color: assignTab === 'tech' ? '#fff' : '#475569' }}>
                  🔧 Techniciens
                </button>
                <button onClick={() => setAssignTab('escalade')}
                  style={{ padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 11, background: assignTab === 'escalade' ? '#8b5cf6' : '#f1f5f9', color: assignTab === 'escalade' ? '#fff' : '#475569' }}>
                  ⬆️ Escalade
                </button>
              </div>

              {assignTab === 'tech' ? (
                technicians.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: 30, color: '#94a3b8', fontSize: 13 }}>Aucun technicien disponible</div>
                ) : (
                  <>
                    {/* Suggéré */}
                    <div style={{ fontSize: 10, fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Suggéré</div>
                    {(() => {
                      const best = technicians[0];
                      const load = parseInt(best.active_tickets || '0');
                      const loadColor = load === 0 ? '#22c55e' : load <= 3 ? '#f59e0b' : '#ef4444';
                      return (
                        <div style={{ border: '2px solid #fca5a5', borderRadius: 12, padding: '14px 16px', marginBottom: 16, background: '#fff5f5' }}>
                          <div style={{ fontSize: 9, fontWeight: 700, color: '#ef4444', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>Moins chargé de l'équipe</div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <div style={{ width: 38, height: 38, borderRadius: '50%', background: avatarColor(best.displayname || best.displayName || ''), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, color: '#fff', flexShrink: 0 }}>
                              {getInitials(best.displayname || best.displayName || '')}
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 14, fontWeight: 700, color: '#18181b', display: 'flex', alignItems: 'center', gap: 6 }}>
                                {best.displayname || best.displayName}
                                <AgentPresenceBadge email={best.email} name={best.displayname || best.displayName} />
                                <DsiPresenceBadge email={best.email} name={best.displayname || best.displayName} username={best.username} showCaption />
                              </div>
                              <div style={{ fontSize: 11, color: '#71717a', marginTop: 1 }}>{best.module_role || 'technicien'} · {load} ticket{load !== 1 ? 's' : ''} actif{load !== 1 ? 's' : ''}</div>
                            </div>
                            <button onClick={() => assignTechnician(best.user_id, { email: best.email, name: best.displayname || best.displayName, username: best.username })}
                              style={{ padding: '7px 16px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer', flexShrink: 0 }}>
                              Assigner
                            </button>
                          </div>
                          <div style={{ height: 4, background: '#fee2e2', borderRadius: 2 }}>
                            <div style={{ height: '100%', width: `${Math.min(100, load * 12.5)}%`, background: loadColor, borderRadius: 2 }} />
                          </div>
                        </div>
                      );
                    })()}
                    {/* Disponibles */}
                    {technicians.length > 1 && (
                      <>
                        <div style={{ fontSize: 10, fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Disponibles</div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {technicians.slice(1).map((t: any) => {
                            const load = parseInt(t.active_tickets || '0');
                            const loadColor = load === 0 ? '#22c55e' : load <= 3 ? '#f59e0b' : '#ef4444';
                            return (
                              <div key={t.user_id}
                                className="assign-row"
                                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 8, border: '1px solid #f4f4f5', background: '#fff', cursor: 'pointer', position: 'relative' }}
                                onMouseEnter={e => { e.currentTarget.style.background = '#f9f9fb'; (e.currentTarget.querySelector('.assign-hover-btn') as HTMLElement).style.opacity = '1'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = '#fff'; (e.currentTarget.querySelector('.assign-hover-btn') as HTMLElement).style.opacity = '0'; }}>
                                <div style={{ width: 30, height: 30, borderRadius: '50%', background: avatarColor(t.displayname || t.displayName || ''), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#fff', flexShrink: 0 }}>
                                  {getInitials(t.displayname || t.displayName || '')}
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ fontSize: 13, fontWeight: 600, color: '#18181b', display: 'flex', alignItems: 'center', gap: 6 }}>
                                    {t.displayname || t.displayName}
                                    <AgentPresenceBadge email={t.email} name={t.displayname || t.displayName} />
                                    <DsiPresenceBadge email={t.email} name={t.displayname || t.displayName} username={t.username} showCaption />
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 2 }}>
                                    <span style={{ fontSize: 10, color: '#a1a1aa' }}>{t.module_role || 'technicien'}</span>
                                    <div style={{ width: 50, height: 3, background: '#f4f4f5', borderRadius: 2 }}>
                                      <div style={{ height: '100%', width: `${Math.min(100, load * 12.5)}%`, background: loadColor, borderRadius: 2 }} />
                                    </div>
                                    <span style={{ fontSize: 10, color: '#71717a' }}>{load}</span>
                                  </div>
                                </div>
                                <button className="assign-hover-btn" onClick={() => assignTechnician(t.user_id, { email: t.email, name: t.displayname || t.displayName, username: t.username })}
                                  style={{ padding: '5px 12px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: 11, cursor: 'pointer', flexShrink: 0, opacity: 0, transition: 'opacity 0.15s' }}>
                                  Assigner
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </>
                )
              ) : (
                <>
                  {(() => {
                    // Règle : pas d'escalade sans qualification SSD (le backend refuse aussi, HTTP 409)
                    const escLocked = !!qualif && !qualif.qualified;
                    const canForce = !!qualif?.can_force;
                    const escLockedReason = canForce
                      ? "Ticket non qualifié par SSD : escalade possible uniquement par dérogation (motif obligatoire, historisé)"
                      : "Ticket non qualifié par SSD : un agent du support doit d'abord le qualifier (catégorie, type, diagnostic)";
                    const agents = escaladeTargets.filter((t: any) => t.target_type === 'agent');
                    const supervisors = escaladeTargets.filter((t: any) => t.target_type === 'supervisor');
                    const groups = escaladeTargets.filter((t: any) => t.target_type === 'group');
                    // Bloc agent / superviseur (même structure, couleur différente)
                    const agentBlock = (list: any[], title: string, color: string, bg: string, border: string, nameColor: string, subColor: string) => (
                      <>
                        <div style={{ fontSize: 10, fontWeight: 700, color, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>{title}</div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
                          {list.map((t: any) => (
                            <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 8, border: `1px solid ${border}`, background: bg }}>
                              <div style={{ width: 28, height: 28, borderRadius: '50%', background: color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: '#fff', flexShrink: 0, fontWeight: 700 }}>
                                {(t.display_name || t.username || '?')[0].toUpperCase()}
                              </div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 13, fontWeight: 600, color: nameColor, display: 'flex', alignItems: 'center', gap: 6 }}>
                                  {t.display_name || t.username}
                                  <AgentPresenceBadge email={t.email} name={t.display_name || t.username} />
                                  <DsiPresenceBadge email={t.email} name={t.display_name || t.username} username={t.username} showCaption />
                                </div>
                                <div style={{ fontSize: 11, color: subColor }}>{t.email || t.username}</div>
                              </div>
                              <button
                                onClick={() => {
                                  if (escLocked) { if (canForce) forceEscalade({ technician_id: t.user_id }); return; }
                                  assignTechnician(t.user_id, { email: t.email, name: t.display_name || t.username, username: t.username });
                                }}
                                disabled={escLocked && !canForce}
                                title={escLocked ? escLockedReason : undefined}
                                style={{ padding: '5px 12px', background: escLocked ? (canForce ? '#b45309' : '#cbd5e1') : color, color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: 11, cursor: escLocked && !canForce ? 'not-allowed' : 'pointer', flexShrink: 0 }}>
                                {escLocked ? (canForce ? 'Forcer…' : '🔒 Escalader') : 'Escalader'}
                              </button>
                            </div>
                          ))}
                        </div>
                      </>
                    );
                    return (
                      <>
                        <div style={{ fontSize: 11, color: '#71717a', marginBottom: 10, lineHeight: 1.5 }}>
                          Escalader vers un groupe, un agent ou un superviseur. Pour un groupe, le ticket est affecté au groupe sans technicien individuel.
                        </div>
                        {escLocked && (
                          <div style={{ background: '#fef9c3', border: '1px solid #fcd34d', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12, color: '#854d0e', lineHeight: 1.5 }}>
                            <div style={{ fontWeight: 700, marginBottom: 2 }}>🔒 Escalade bloquée : ticket non qualifié par SSD</div>
                            <div>
                              Un agent du support doit d'abord qualifier le ticket (catégorie, type et diagnostic).
                              {qualif && qualif.missing.length > 0 && <> Il manque encore : <b>{qualif.missing.join(', ')}</b>.</>}
                            </div>
                            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                              {qualif?.can_qualify && (
                                <button onClick={() => { setShowAssignModal(false); setQualifError(null); setShowQualifModal(true); }}
                                  style={{ padding: '4px 10px', background: '#854d0e', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                                  🔍 Qualifier maintenant
                                </button>
                              )}
                              {canForce && <span style={{ fontSize: 11 }}>En tant que superviseur, vous pouvez <b>forcer</b> l'escalade avec un motif (inscrit dans l'historique).</span>}
                            </div>
                          </div>
                        )}
                        {/* 1. Groupes d'escalade */}
                        {groups.length > 0 && (
                          <>
                            <div style={{ fontSize: 10, fontWeight: 700, color: '#22c55e', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>👥 Groupes d'escalade</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
                              {groups.map((g: any) => (
                                <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 8, border: '1px solid #86efac', background: '#f0fdf4' }}>
                                  <div style={{ width: 28, height: 28, borderRadius: 6, background: '#22c55e', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: '#fff', flexShrink: 0 }}>
                                    👥
                                  </div>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 13, fontWeight: 600, color: '#14532d' }}>{g.name}</div>
                                    <div style={{ fontSize: 11, color: '#16a34a' }}>{(g.members || []).length} membre{(g.members || []).length !== 1 ? 's' : ''} · Affectation au groupe, sans technicien individuel</div>
                                  </div>
                                  <button onClick={async () => {
                                    if (escLocked) { if (canForce) forceEscalade({ group_id: g.id }); return; }
                                    try {
                                      const token = localStorage.getItem('token');
                                      await axios.post(`/api/tickets/${id}/assign-to-group`, { group_id: g.id }, { headers: { Authorization: `Bearer ${token}` } });
                                      setShowAssignModal(false);
                                      loadTicket();
                                    } catch (err: any) {
                                      alert('Erreur escalation: ' + (err.response?.data?.message || err.message));
                                    }
                                  }}
                                    disabled={escLocked && !canForce}
                                    title={escLocked ? escLockedReason : undefined}
                                    style={{ padding: '5px 12px', background: escLocked ? (canForce ? '#b45309' : '#cbd5e1') : '#22c55e', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: 11, cursor: escLocked && !canForce ? 'not-allowed' : 'pointer', flexShrink: 0 }}>
                                    {escLocked ? (canForce ? 'Forcer…' : '🔒 Escalader') : 'Escalader'}
                                  </button>
                                </div>
                              ))}
                            </div>
                          </>
                        )}
                        {/* 2. Agents d'escalade */}
                        {agents.length > 0 && agentBlock(agents, "👤 Agents d'escalade", '#8b5cf6', '#faf5ff', '#c4b5fd', '#1e1b4b', '#7c3aed')}
                        {/* 3. Superviseurs d'escalade */}
                        {supervisors.length > 0 && agentBlock(supervisors, '🎯 Superviseurs', '#f59e0b', '#fffbeb', '#fcd34d', '#78350f', '#b45309')}
                        {agents.length === 0 && supervisors.length === 0 && groups.length === 0 && (
                          <div style={{ textAlign: 'center', padding: 30, color: '#94a3b8', fontSize: 13 }}>Aucune cible d'escalade configurée.<br /><span style={{ fontSize: 11 }}>Configurez des groupes, agents ou superviseurs dans Admin → Escalade.</span></div>
                        )}
                      </>
                    );
                  })()}
                </>
              )}
            </div>
            {/* Footer */}
            <div style={{ padding: '10px 20px', borderTop: '1px solid #f4f4f5', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, color: '#a1a1aa' }}>
                {ticket.category_name ? `Auto-assign : ${ticket.category_name}` : ''}
              </span>
              <span style={{ fontSize: 11, color: '#a1a1aa', fontFamily: 'monospace' }}>esc: annuler</span>
            </div>
          </div>
        </div>
      )}

      {/* ── Appel à l'utilisateur (traçage) ───────────────────────────── */}
      {showCallModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}
          onClick={() => setShowCallModal(false)}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 440, maxWidth: '94vw' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <span style={{ fontSize: 20 }}>📞</span>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#18181b' }}>Tracer un appel à l'utilisateur</h3>
              <button type="button" onClick={() => setShowCallModal(false)} aria-label="Fermer"
                style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: '#a1a1aa', fontSize: 20, lineHeight: 1, padding: '0 0 0 8px', flexShrink: 0 }}>
                ×
              </button>
            </div>
            {/* Les deux champs d'abord, dans l'ordre du geste : c'est la personne appelée
                qui décide du numéro composé. Le nom est cherché dans l'annuaire mais reste
                libre — un correspondant hors liste (éditeur, agent d'accueil) doit pouvoir
                être tracé. */}
            <div style={{ marginBottom: 12, position: 'relative' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 5 }}>
                Personne appelée <span style={{ color: '#dc2626' }}>*</span>
              </div>
              <input value={callPerson}
                onChange={e => { callPersonFromKeyboardRef.current = true; setCallPerson(e.target.value); }}
                onKeyDown={callPersonKeyDown}
                onFocus={e => e.target.select()}
                placeholder="Qui a été au bout du fil ?"
                autoComplete="off" autoFocus aria-label="Personne appelée"
                style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${callPerson.trim() ? '#d4d4d8' : '#fca5a5'}`, borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit' }} />
              {callPersonSearching && (
                <div style={{ fontSize: 11, color: '#a1a1aa', marginTop: 3 }}>Recherche dans l'annuaire…</div>
              )}
              {callPersonResults.length > 0 && (
                <div ref={callPersonListRef}
                  style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10, background: '#fff', border: '1px solid #e4e4e7', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', overflow: 'hidden', maxHeight: 170, overflowY: 'auto' }}>
                  {callPersonResults.map((u, i) => (
                    <div key={`${u.username || u.name}-${i}`} data-idx={i}
                      onMouseEnter={() => setCallPersonHighlight(i)} onClick={() => selectCallPerson(u)}
                      style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 12, background: callPersonHighlight === i ? '#eef2ff' : '#fff', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600, color: '#18181b', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name || u.username}</span>
                      <span style={{ color: '#a1a1aa', fontSize: 11, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.email}</span>
                      {u.phone && <span style={{ marginLeft: 'auto', color: '#0f766e', fontSize: 11, whiteSpace: 'nowrap' }}>☎ {u.phone}</span>}
                    </div>
                  ))}
                </div>
              )}
              {!callPerson.trim() && (
                <div style={{ fontSize: 11, color: '#dc2626', marginTop: 3 }}>
                  Indiquez qui a été appelé — sans cela, l'appel ne peut pas être tracé.
                </div>
              )}
            </div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 5 }}>
                Numéro contacté
              </div>
              <input value={callNumber} onChange={e => setCallNumber(e.target.value)}
                placeholder="Numéro composé" autoComplete="off" aria-label="Numéro contacté"
                style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #d4d4d8', borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit' }} />
              {/* Le numéro du ticket reste à portée de clic : on change de correspondant
                  sans perdre celui du demandeur des yeux. */}
              {callRequesterPhone && callNumber.trim() !== callRequesterPhone && (
                <button type="button" onClick={() => setCallNumber(callRequesterPhone)}
                  style={{ marginTop: 4, background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 11, color: '#1e40af', textDecoration: 'underline' }}>
                  Reprendre le numéro du demandeur ({callRequesterPhone})
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
              {([['joint', '✅ Joint'], ['non_joint', '❌ Non joint'], ['message', '📨 Message laissé']] as const).map(([v, l]) => (
                <button key={v} onClick={() => setCallOutcome(v)}
                  style={{ padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontWeight: 600,
                    border: callOutcome === v ? '2px solid #1e40af' : '1px solid #e4e4e7',
                    background: callOutcome === v ? '#dbeafe' : '#fff', color: callOutcome === v ? '#1e40af' : '#3f3f46' }}>
                  {l}
                </button>
              ))}
            </div>
            {/* Le focus est pris par « Personne appelée » (le champ que l'on a le plus de
                chance de corriger), la note reste au clavier par Tab. */}
            <textarea value={callNote} onChange={e => setCallNote(e.target.value)} rows={3}
              placeholder="Note (facultative) : ce qui a été dit, rappel prévu…"
              style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #d4d4d8', borderRadius: 8, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', resize: 'vertical' }} />
            {calls.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>Appels déjà tracés</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
                  {calls.map(c => (
                    <div key={c.id} style={{ fontSize: 12, color: '#3f3f46', background: '#f8fafc', borderRadius: 6, padding: '5px 8px' }}>
                      <b>{c.outcome_label}</b> · {new Date(c.created_at).toLocaleString('fr-FR')}{c.user_name ? ` · ${c.user_name}` : ''}
                      {(c.called_name || c.called_number) && (
                        <div style={{ color: '#0f766e', marginTop: 2 }}>
                          👤 {c.called_name || '—'}{c.called_number ? ` · ☎ ${c.called_number}` : ''}
                        </div>
                      )}
                      {c.note && <div style={{ color: '#71717a', marginTop: 2 }}>{c.note}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button onClick={() => setShowCallModal(false)}
                style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #e4e4e7', background: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                Annuler
              </button>
              <button onClick={submitCall} disabled={callSaving || !callPerson.trim()}
                style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#1e40af', color: '#fff', fontWeight: 700, fontSize: 12, cursor: callSaving || !callPerson.trim() ? 'not-allowed' : 'pointer', opacity: callSaving || !callPerson.trim() ? 0.6 : 1 }}>
                {callSaving ? 'Enregistrement…' : "Enregistrer l'appel"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Qualification SSD (préalable à l'escalade) ─────────────────── */}
      {showQualifModal && qualif && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}
          onClick={() => setShowQualifModal(false)}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 480, maxWidth: '94vw' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 20 }}>{qualif.qualified ? '✅' : '🔍'}</span>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#18181b' }}>
                {qualif.qualified ? 'Ticket qualifié par SSD' : 'Qualifier le ticket'}
              </h3>
              <button type="button" onClick={() => setShowQualifModal(false)} aria-label="Fermer"
                style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: '#a1a1aa', fontSize: 20, lineHeight: 1, padding: '0 0 0 8px', flexShrink: 0 }}>
                ×
              </button>
            </div>
            {qualif.qualified ? (
              <>
                <p style={{ margin: '0 0 8px', fontSize: 13, color: '#3f3f46' }}>
                  Par <b>{qualif.qualified_by_name || '—'}</b>{qualif.qualified_at ? ` le ${new Date(qualif.qualified_at).toLocaleString('fr-FR')}` : ''}. L'escalade est autorisée.
                </p>
                {richTextLength(qualif.qualification_note) > 0 && (
                  <div className="quill-html" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, color: '#334155', marginBottom: 14 }}
                    dangerouslySetInnerHTML={{ __html: qualifNoteHtml(qualif.qualification_note) }} />
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  {qualif.can_qualify && (
                    <button onClick={removeQualification}
                      style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #fecaca', background: '#fff', color: '#b91c1c', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                      Retirer la qualification
                    </button>
                  )}
                  <button onClick={() => setShowQualifModal(false)}
                    style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #e4e4e7', background: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                    Fermer
                  </button>
                </div>
              </>
            ) : (
              <>
                <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#52525b', lineHeight: 1.5 }}>
                  Avant toute escalade, SSD qualifie le ticket : <b>catégorie</b> et <b>type</b> renseignés, et <b>diagnostic</b> de ce qui a été vérifié ou tenté (appel à l'utilisateur, tests…).
                </p>
                <div style={{ fontSize: 12, marginBottom: 10, color: calls.length > 0 ? '#1e40af' : '#854d0e' }}>
                  {calls.length > 0
                    ? <>📞 {calls.length} appel{calls.length > 1 ? 's' : ''} tracé{calls.length > 1 ? 's' : ''} (dernier : {calls[0].outcome_label.toLowerCase()}).</>
                    : <>📞 Aucun appel tracé : pensez à appeler l'utilisateur et à le noter avec le bouton <b>📞 Appel</b>.</>}
                </div>
                {qualif.missing.length > 0 && (
                  <div style={{ background: '#fee2e2', color: '#991b1b', borderRadius: 8, padding: '8px 10px', fontSize: 12, marginBottom: 10 }}>
                    À renseigner d'abord dans les informations du ticket : <b>{qualif.missing.join(', ')}</b>.
                  </div>
                )}
                <ReplyEditor value={qualifNote} onChange={setQualifNote}
                  placeholder="Diagnostic SSD : symptômes constatés, utilisateur joint ou non, vérifications faites, raison de l'escalade…" />
                <div style={{ fontSize: 10, color: '#a1a1aa', margin: '4px 0 0' }}>
                  Ce diagnostic est celui de la feuille de qualification, affichée sous la description.
                </div>
                {qualifError && <div style={{ color: '#b91c1c', fontSize: 12, marginTop: 6 }}>{qualifError}</div>}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                  <button onClick={() => setShowQualifModal(false)}
                    style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #e4e4e7', background: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                    Annuler
                  </button>
                  <button onClick={submitQualification}
                    disabled={qualifSaving || qualif.missing.length > 0 || richTextLength(qualifNote) < 10}
                    title={qualif.missing.length > 0 ? `Renseignez d'abord : ${qualif.missing.join(', ')}` : richTextLength(qualifNote) < 10 ? 'Diagnostic : 10 caractères minimum' : undefined}
                    style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: (qualifSaving || qualif.missing.length > 0 || richTextLength(qualifNote) < 10) ? 0.5 : 1 }}>
                    {qualifSaving ? 'Enregistrement…' : '✅ Marquer comme qualifié'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Confirmation affectation à un agent absent ──────────────────── */}
      {pendingAssign && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 420 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 22 }}>⚠️</span>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#18181b' }}>Agent absent</h3>
            </div>
            <p style={{ margin: '0 0 20px 0', fontSize: 13.5, color: '#3f3f46', lineHeight: 1.5 }}>
              Attention, <strong>{pendingAssign.agent.nom}</strong> {buildDsiTooltip(pendingAssign.agent).toLowerCase()}. Souhaitez-vous tout de même lui affecter ce ticket&nbsp;?
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button onClick={() => setPendingAssign(null)}
                style={{ padding: '8px 16px', background: '#f4f4f5', color: '#3f3f46', border: 'none', borderRadius: 8, fontWeight: 600, fontSize: 12.5, cursor: 'pointer' }}>
                Annuler
              </button>
              <button onClick={() => doAssignTechnician(pendingAssign.userId)}
                style={{ padding: '8px 16px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
                Affecter quand même
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Waiting Reason Modal ─────────────────────────────────────────── */}
      {showWaitingModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 460 }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: 18, fontWeight: 600 }}>Mettre en attente</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: 14, color: '#64748b' }}>
              Indiquez le motif de la mise en attente
            </p>
            <textarea
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical', minHeight: 80 }}
              placeholder="Motif..."
              value={waitingComment}
              onChange={e => setWaitingComment(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button onClick={() => setShowWaitingModal(false)}
                style={{ padding: '10px 20px', background: '#fff', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>
                Annuler
              </button>
              <button onClick={handleWaitingSubmit} disabled={!waitingComment.trim()}
                style={{ padding: '10px 20px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Abandon d'une tâche (motif obligatoire) ──────────────────────── */}
      {abandonTaskId !== null && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.65)', zIndex: 1001, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div
            style={{ background: '#fff', borderRadius: 12, padding: 24, width: '100%', maxWidth: 440, boxShadow: '0 20px 40px rgba(0,0,0,0.2)' }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                if (!abandoningTask) handleAbandonTask();
              }
            }}
          >
            <h3 style={{ margin: '0 0 6px', color: '#475569', fontSize: 16, fontWeight: 800 }}>
              <Ban size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Abandonner la tâche
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: '#475569' }}>
              <strong>{ticketTasks.find((t: any) => t.id === abandonTaskId)?.description || ''}</strong>
            </p>
            <label style={{ fontSize: 12, fontWeight: 700, color: '#374151', display: 'block', marginBottom: 5 }}>
              Motif de l’abandon (obligatoire)
            </label>
            <textarea
              value={abandonReason}
              onChange={e => setAbandonReason(e.target.value)}
              placeholder="Expliquez pourquoi vous abandonnez cette tâche..."
              autoFocus
              rows={3}
              style={{ width: '100%', borderRadius: 8, border: '1px solid #e2e8f0', padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box', outline: 'none' }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button onClick={() => { setAbandonTaskId(null); setAbandonReason(''); }} disabled={abandoningTask}
                style={{ flex: 1, padding: '9px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 13, color: '#64748b' }}>
                Annuler
              </button>
              <button onClick={handleAbandonTask} disabled={!abandonReason.trim() || abandoningTask}
                style={{ flex: 2, padding: '9px', border: 'none', borderRadius: 8, background: abandonReason.trim() ? '#64748b' : '#e2e8f0', cursor: abandonReason.trim() ? 'pointer' : 'not-allowed', color: abandonReason.trim() ? '#fff' : '#94a3b8', fontWeight: 700, fontSize: 13 }}>
                {abandoningTask ? 'Abandon…' : 'Confirmer l’abandon'}
              </button>
            </div>
          </div>
        </div>
      )}
      {closureModal}

      {/* ── Solution Modal ──────────────────────────────────────────────── */}
      {showSolutionModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div
            style={{ background: '#fff', borderRadius: 16, padding: 24, width: 820, maxWidth: 'calc(100vw - 32px)', maxHeight: '90vh', overflowY: 'auto' }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                if (!isCommentEmpty(solutionText) && !solutionSubmitting) handleSolutionSubmit();
              }
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px 0' }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Résoudre le ticket</h3>
              <button type="button" onClick={() => setShowSolutionModal(false)} disabled={solutionSubmitting} aria-label="Fermer"
                style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: solutionSubmitting ? 'default' : 'pointer', color: '#a1a1aa', fontSize: 20, lineHeight: 1, padding: '0 0 0 8px', flexShrink: 0 }}>
                ×
              </button>
            </div>
            <p style={{ margin: '0 0 16px 0', fontSize: 14, color: '#64748b' }}>
              Décrivez la solution apportée : le message sera publié dans l'activité et envoyé au demandeur.
            </p>
            {/* Même éditeur et mêmes destinataires que la zone de réponse (mode Résolution). */}
            <div data-mentions
              style={{ border: `1px solid ${REPLY_MODES[3].border}`, borderRadius: 8, overflow: 'hidden', marginBottom: 8, background: faintTintOf(REPLY_MODES[3].accent) }}>
              <ReplyEditor value={solutionText} onChange={setSolutionText} placeholder="Solution... (Ctrl+Entrée pour envoyer)" resizable />
            </div>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap' }}>
              <ReplyRecipients
                requesterEmail={ticket?.requester?.email}
                ccRequester={solutionCcRequester}
                onCcRequesterChange={setSolutionCcRequester}
                techniciansCount={techCount}
                observers={observers}
                ccTechnicians={solutionCcTechnicians}
                onCcTechniciansChange={setSolutionCcTechnicians}
                ccObservers={solutionCcObservers}
                onCcObserversChange={setSolutionCcObservers}
              />
              <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
                <button onClick={() => setShowSolutionModal(false)} disabled={solutionSubmitting}
                  style={{ padding: '10px 20px', background: '#fff', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>
                  Annuler
                </button>
                <button onClick={handleSolutionSubmit} disabled={isCommentEmpty(solutionText) || solutionSubmitting}
                  style={{ display: 'inline-flex', alignItems: 'center', padding: '10px 20px', background: REPLY_MODES[3].color, color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer', opacity: (isCommentEmpty(solutionText) || solutionSubmitting) ? 0.5 : 1 }}>
                  {solutionSubmitting ? 'Envoi…' : sendSolutionLabel}
                </button>
              </div>
            </div>
            <div style={{ marginTop: 16, borderTop: '1px solid #f4f4f5', paddingTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>Aide à la réponse</div>
              <ResponseSuggestions
                categoryId={ticket?.category_id}
                subcategoryId={ticket?.subcategory_id}
                ticket={ticket}
                onApply={setSolutionText}
                defaultOpenAll
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Scission Modal ──────────────────────────────────────────────── */}
      {showSplitModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 28, width: 500, boxShadow: '0 8px 32px rgba(0,0,0,0.15)' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 6px 0', fontSize: 17, fontWeight: 700, color: '#1e1b4b' }}>✂️ Scinder le ticket</h3>
            <p style={{ margin: '0 0 20px 0', fontSize: 13, color: '#64748b', lineHeight: 1.5 }}>
              Un nouveau ticket sera créé en copiant les informations du ticket actuel (demandeur, description, priorité, catégorie…).
              Modifiez les titres pour distinguer les deux tickets.
            </p>

            {splitNewId ? (
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '16px 20px', marginBottom: 20 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#15803d', marginBottom: 8 }}>✅ Ticket scindé avec succès !</div>
                <div style={{ fontSize: 13, color: '#166534' }}>
                  Le nouveau ticket{' '}
                  <a href={`/tickets/${splitNewId}`} target="_blank" rel="noreferrer"
                    style={{ color: '#6366f1', fontWeight: 700, textDecoration: 'none' }}>
                    #{splitNewId}
                  </a>{' '}
                  a été créé.
                </div>
              </div>
            ) : (
              <>
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                    Titre du ticket original #{id}
                  </label>
                  <input
                    value={splitOriginalTitle}
                    onChange={e => setSplitOriginalTitle(e.target.value)}
                    placeholder="Titre du ticket original…"
                    style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', outline: 'none' }}
                    onFocus={e => e.currentTarget.style.borderColor = '#a78bfa'}
                    onBlur={e => e.currentTarget.style.borderColor = '#e2e8f0'}
                    disabled={splitLoading}
                  />
                </div>
                <div style={{ marginBottom: 20 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
                    Titre du nouveau ticket
                  </label>
                  <input
                    value={splitNewTitle}
                    onChange={e => setSplitNewTitle(e.target.value)}
                    placeholder="Titre du nouveau ticket à créer…"
                    style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', outline: 'none' }}
                    onFocus={e => e.currentTarget.style.borderColor = '#a78bfa'}
                    onBlur={e => e.currentTarget.style.borderColor = '#e2e8f0'}
                    disabled={splitLoading}
                    autoFocus
                  />
                </div>
              </>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowSplitModal(false)} disabled={splitLoading}
                style={{ padding: '9px 20px', background: '#fff', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, cursor: 'pointer' }}>
                {splitNewId ? 'Fermer' : 'Annuler'}
              </button>
              {!splitNewId && (
                <button
                  onClick={handleSplitTicket}
                  disabled={splitLoading || !splitOriginalTitle.trim() || !splitNewTitle.trim()}
                  style={{
                    padding: '9px 20px', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer',
                    background: (splitLoading || !splitOriginalTitle.trim() || !splitNewTitle.trim()) ? '#c4b5fd' : '#7c3aed',
                    color: '#fff',
                  }}>
                  {splitLoading ? 'Création…' : '✂️ Créer le ticket'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Arbitrage Modal ─────────────────────────────────────────────── */}
      {showArbitrageModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 460 }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: 17, fontWeight: 700 }}>⚖️ Demander un arbitrage</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: 14, color: '#64748b' }}>
              Le ticket sera mis en attente et une tâche d'arbitrage sera attribuée à l'arbitre choisi.
            </p>
            {/* Arbitre */}
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Arbitre</label>
              {selectedArbitre ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', border: '1px solid #c7d2fe', borderRadius: 8, background: '#eef2ff' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#4f46e5', flex: 1 }}>{selectedArbitre.displayName}</span>
                  <button onClick={() => setSelectedArbitre(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a1a1aa', fontSize: 16, padding: 0 }}>×</button>
                </div>
              ) : (
                <>
                  <input value={arbitreAd.query} onChange={e => arbitreAd.setQuery(e.target.value)} placeholder="Rechercher un utilisateur..."
                    style={{ width: '100%', padding: '8px 10px', border: '1px solid #e4e4e7', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', outline: 'none' }} autoFocus />
                  {arbitreAd.searching && <div style={{ fontSize: 11, color: '#a1a1aa', marginTop: 3 }}>Recherche...</div>}
                  {arbitreAd.results.length > 0 && (
                    <div style={{ border: '1px solid #f4f4f5', borderRadius: 8, overflow: 'hidden', marginTop: 3 }}>
                      {arbitreAd.results.map((u: any) => (
                        <div key={u.username || u.email} onClick={() => { setSelectedArbitre(u); arbitreAd.setQuery(''); arbitreAd.clearResults(); }}
                          style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid #f9f9fb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                          onMouseEnter={e => (e.currentTarget.style.background = '#f9f9fb')}
                          onMouseLeave={e => (e.currentTarget.style.background = '#fff')}>
                          <div>
                            <div style={{ fontWeight: 500 }}>{u.displayName}</div>
                            <div style={{ fontSize: 11, color: '#71717a' }}>{u.email}{u.service ? ` · ${u.service}` : ''}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
            {/* Motif */}
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Motif de l'arbitrage</label>
              <textarea
                style={{ width: '100%', padding: '8px 10px', border: '1px solid #e4e4e7', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical', minHeight: 80, outline: 'none' }}
                placeholder="Décrivez le motif de l'arbitrage..."
                value={arbitreMotif}
                onChange={e => setArbitreMotif(e.target.value)}
              />
            </div>
            {ticket.status?.id !== 4 && (
              <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 6, padding: '8px 12px', marginBottom: 14, fontSize: 12, color: '#c2410c' }}>
                ⚠️ Le ticket sera automatiquement mis en attente.
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowArbitrageModal(false)}
                style={{ padding: '9px 20px', background: '#fff', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, cursor: 'pointer' }}>
                Annuler
              </button>
              <button onClick={handleArbitrage} disabled={!selectedArbitre || !arbitreMotif.trim() || arbitreSubmitting}
                style={{ padding: '9px 20px', background: (!selectedArbitre || !arbitreMotif.trim()) ? '#a5b4fc' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
                {arbitreSubmitting ? 'Envoi...' : "⚖️ Demander l'arbitrage"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Cascade Resolution Modal ────────────────────────────────────── */}
      {showCascadeModal && (ticketGroup || linkedTickets.length > 0) && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1500 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 28, width: 500 }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: 17, fontWeight: 700 }}>✅ Résolution en cascade</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: 14, color: '#64748b' }}>
              {String(ticket?.type) === '3'
                ? 'Ce problème a des tickets associés. Voulez-vous les résoudre automatiquement avec la même solution ?'
                : 'Ce ticket fait partie d\'un groupe. Voulez-vous résoudre les tickets liés avec la même solution ?'}
            </p>
            <div style={{ background: '#f9f9fb', borderRadius: 8, padding: '8px 12px', marginBottom: 14 }}>
              {(linkedTickets.length > 0 ? linkedTickets : ticketGroup?.members?.filter((m: any) => m.ticket_id !== parseInt(id || '0')) || []).map((m: any) => (
                <div key={m.id || m.ticket_id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 13 }}>
                  <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#6366f1' }}>#{m.id || m.ticket_id}</span>
                  <span style={{ color: '#3f3f46', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.title}</span>
                </div>
              ))}
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 6 }}>Solution à appliquer</label>
              <textarea value={cascadeSolution} onChange={e => setCascadeSolution(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 7, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical', minHeight: 60 }} />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowCascadeModal(false)}
                style={{ padding: '9px 20px', background: '#fff', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, cursor: 'pointer' }}>
                Non, ignorer
              </button>
              <button onClick={handleCascadeResolve}
                style={{ padding: '9px 20px', background: '#22c55e', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
                ✓ Résoudre tous les tickets liés
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modale détail équipement parc ── */}
      {equipDetail && (() => {
        const s = equipDetail.item?.summary || {};
        // Styles alignés sur le module /tickets
        const mSF: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid #f4f4f5', padding: '6px 0' };
        const mSL: React.CSSProperties = { fontSize: 10, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', minWidth: 130, flexShrink: 0 };
        const mSV: React.CSSProperties = { fontSize: 12, color: '#18181b', fontWeight: 600 };
        const rows: [string, any, boolean?][] = [
          ['Usager',              s.contact],
          ['E-mail usager',       s.contact_email, true],
          ['Utilisateur GLPI',    s.user !== '0' ? s.user : null],
          ['Groupe',              s.group],
          ['Lieu',                s.location],
          ['Entité',              s.entity],
          ['Fabricant',           s.manufacturer],
          ['Modèle',              s.model],
          ['Type',                s.type],
          ['Statut',              s.state],
          ['N° de série',         s.serial],
          ["N° d'inventaire",     s.otherserial],
          ["Date d'achat",        s.buy_date],
          ['Fin de garantie',     s.warranty_end],
          ['Fournisseur',         s.supplier !== '0' ? s.supplier : null],
          ['Valeur',              s.value != null && s.value !== 0 ? `${s.value} €` : null],
          ['OS',                  s.os ? `${s.os}${s.os_version ? ` — ${s.os_version}` : ''}` : null],
          ['Dernière modif.',     s.date_mod],
        ];
        return (
          <div
            style={{ position: 'fixed', inset: 0, background: 'rgba(24,24,27,.35)', zIndex: 3000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '48px 16px', overflowY: 'auto' }}>
            <div onClick={e => e.stopPropagation()}
              style={{ background: '#fafaf9', borderRadius: 12, width: '100%', maxWidth: 560, boxShadow: '0 8px 32px rgba(0,0,0,.12)', border: '1px solid #e4e4e7', overflow: 'hidden' }}>

              {/* En-tête sobre — style barre ticket */}
              <div style={{ background: '#fff', borderBottom: '1px solid #f4f4f5', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: '#71717a', background: '#f4f4f5', padding: '2px 8px', borderRadius: 4, textTransform: 'uppercase', letterSpacing: '0.06em', flexShrink: 0 }}>
                  {equipDetail.item?.label || 'Équipement'}
                </span>
                <span style={{ fontSize: 14, fontWeight: 700, color: '#18181b', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.name || '…'}
                  {/ordinateur/i.test(String(equipDetail.item?.label || '')) && <RemoteControlIcon name={s.name} ticketId={id} />}
                </span>
                {s.state && (
                  <span style={{ fontSize: 10, fontWeight: 600, color: '#16a34a', background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '2px 8px', borderRadius: 4, flexShrink: 0 }}>
                    {s.state}
                  </span>
                )}
                <button onClick={() => setEquipDetail(null)}
                  style={{ background: 'none', border: '1px solid #e4e4e7', color: '#71717a', borderRadius: 6, padding: '3px 8px', cursor: 'pointer', fontSize: 13, flexShrink: 0 }}>✕</button>
              </div>

              {/* Corps */}
              <div style={{ padding: '4px 16px 16px' }}>
                {equipDetail.loading && (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: '#a1a1aa', fontSize: 13 }}>Chargement…</div>
                )}
                {equipDetail.item?.error && (
                  <div style={{ color: '#b91c1c', padding: '10px 12px', background: '#fef2f2', borderRadius: 6, fontSize: 12, marginTop: 12 }}>{equipDetail.item.error}</div>
                )}
                {!equipDetail.loading && s.name && (
                  <>
                    {rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([label, val, isEmail]) => (
                      <div key={label} style={mSF}>
                        <span style={mSL}>{label}</span>
                        <span style={mSV}>
                          {isEmail
                            ? <a href={`mailto:${val}`} style={{ color: '#6366f1', textDecoration: 'none' }}>{String(val)}</a>
                            : String(val)}
                        </span>
                      </div>
                    ))}

                    {/* Réseau */}
                    {equipDetail.item?.network?.length > 0 && (
                      <>
                        <div style={{ fontSize: 10, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', padding: '10px 0 4px' }}>Réseau</div>
                        {equipDetail.item.network.map((n: any, i: number) => (
                          <div key={i} style={mSF}>
                            <span style={{ ...mSL, color: '#71717a' }}>{n.name || `Port ${i + 1}`}</span>
                            <span style={{ ...mSV, fontFamily: 'monospace', fontSize: 11 }}>
                              {[n.mac, n.ip].filter(Boolean).join(' · ') || '—'}
                            </span>
                          </div>
                        ))}
                      </>
                    )}

                    {/* Documents */}
                    {equipDetail.item?.documents?.length > 0 && (
                      <>
                        <div style={{ fontSize: 10, fontWeight: 600, color: '#a1a1aa', textTransform: 'uppercase', letterSpacing: '0.06em', padding: '10px 0 4px' }}>
                          Documents · {equipDetail.item.documents.length}
                        </div>
                        {equipDetail.item.documents.map((d: any) => (
                          <a key={d.id}
                            href={`/api/parc/file/document/${d.id}?token=${localStorage.getItem('token') || ''}`}
                            target="_blank" rel="noreferrer"
                            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid #f4f4f5', textDecoration: 'none' }}>
                            <span style={{ fontSize: 11, color: '#6366f1', fontWeight: 600 }}>📎 {d.name}</span>
                            {d.mime && <span style={{ fontSize: 10, color: '#a1a1aa' }}>{d.mime}</span>}
                          </a>
                        ))}
                      </>
                    )}

                    {/* Pied */}
                    <div style={{ paddingTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                      <a href="/parc" target="_blank" rel="noreferrer"
                        style={{ fontSize: 12, color: '#6366f1', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 12px', border: '1px solid #e0e7ff', borderRadius: 6, background: '#eef2ff' }}>
                        Ouvrir dans le parc →
                      </a>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MODAL : Transformer un groupe en Problème

