import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { io } from 'socket.io-client';
import Header from '../../components/Header';
import TicketList from './TicketList';
import TicketKanban from './TicketKanban';
import TicketInbox from './TicketInbox';
import LiveSessionsPanel from './LiveSessionsPanel';
import RemoteControlAction from './RemoteControlAction';
import SophosQuarantineAction from './SophosQuarantineAction';
import { useAuth } from '../../contexts/AuthContext';
import { LineChart, Line, ResponsiveContainer, Tooltip } from 'recharts';
import { useRealtimeNotifications } from '../../hooks/useRealtimeNotifications';

const KPI_FILTERS: Record<string, { label: string; params?: Record<string, string> }> = {
  new:       { label: 'Nouveaux',   params: { status_in: '1' } },
  open:      { label: 'Ouverts',    params: { status_in: '1,2,3' } },
  in_progress: { label: 'En cours', params: { status_in: '2,3' } },
  waiting:   { label: 'En attente', params: { status_in: '4' } },
  critical:  { label: 'Critiques',  params: { status_in: '1,2,3', priority: '5' } },
  resolved:  { label: 'Résolus',    params: { status_in: '5' } },
  closed:    { label: 'Clos',       params: { status_in: '6' } },
  problems:  { label: 'Problèmes',  params: { type: '3', status_in: '1,2,3,4,5,6' } },
  sla_breached: { label: 'SLA dépassées', params: { sla_breached: '1' } },
  // Tuile « Résolus auj. » : la date (solved_on) est ajoutée au chargement,
  // aujourd'hui par défaut ou celle choisie dans le sélecteur de la tuile.
  resolved_on: { label: 'Résolus du jour', params: {} },
};

/** Date du jour à Paris (YYYY-MM-DD) : date_solved est stocké en heure de Paris. */
const parisToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const frDate = (d: string) => d.split('-').reverse().join('/');

const USER_FILTERS: Record<string, { label: string; icon?: string; getParams: () => Record<string, string> }> = {
  my:       { label: 'Mes tickets assignés', getParams: () => { const u = JSON.parse(localStorage.getItem('user') || '{}'); return { my_username: u.username }; } },
  my_req:   { label: 'Mes tickets',          getParams: () => { const u = JSON.parse(localStorage.getItem('user') || '{}'); return { requester_email: u.email }; } },
  vip:      { label: 'VIP', icon: '⭐',      getParams: () => ({ vip: '1' }) },
};

const ROLE_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  superadmin:   { label: 'Super Admin',   color: '#dc2626', bg: '#fef2f2' },
  superadmins:  { label: 'Super Admin',   color: '#dc2626', bg: '#fef2f2' },
  admin:        { label: 'Admin',         color: '#ea580c', bg: '#fff7ed' },
  superviseur:  { label: 'Superviseur',   color: '#7c3aed', bg: '#faf5ff' },
  supervisor:   { label: 'Superviseur',   color: '#7c3aed', bg: '#faf5ff' },
  technicien:   { label: 'Technicien',    color: '#1d4ed8', bg: '#eff6ff' },
  technicienne: { label: 'Technicien',    color: '#1d4ed8', bg: '#eff6ff' },
  technician:   { label: 'Technicien',    color: '#1d4ed8', bg: '#eff6ff' },
  tech:         { label: 'Technicien',    color: '#1d4ed8', bg: '#eff6ff' },
  readonly:     { label: 'Lecture seule', color: '#64748b', bg: '#f1f5f9' },
  user:         { label: 'Utilisateur',   color: '#0284c7', bg: '#e0f2fe' },
};

const AM_VERDICT: Record<string, { label: string; color: string }> = {
  compromise_likely: { label: 'Compromission probable', color: '#dc2626' },
  signals_to_check: { label: 'Signaux à vérifier', color: '#d97706' },
  no_strong_signal: { label: 'RAS', color: '#16a34a' },
};
const AM_SEVERITY: Record<string, string> = { critical: '#dc2626', high: '#ea580c', medium: '#d97706', low: '#64748b' };

const SORT_OPTIONS = [
  { label: 'Plus récents', sortKey: 'date_creation', sortDir: 'desc' as const },
  { label: 'Plus anciens', sortKey: 'date_creation', sortDir: 'asc' as const },
  { label: 'Commentaires', sortKey: 'date_mod', sortDir: 'desc' as const },
  { label: 'Importance', sortKey: 'importance', sortDir: 'desc' as const },
];

// Fenêtre des sparklines « flux » (tuiles Nouveaux / Résolus / Clos) : nombre
// de jours ouvrés représentés sur la courbe.
const FLOW_SPARK_DAYS = 14;
// Fenêtre de la pastille de tendance « flux » : total des 7 derniers jours
// ouvrés comparé au total des 7 jours ouvrés précédents.
const FLOW_TREND_DAYS = 7;

const FILTER_SESSION_KEY = 'tickets_dash_filters';
const VIEW_MODE_KEY = 'tickets_dash_view_mode';

// Filtre « Demandeur » : e-mail canonique si le compte AD en a un, sinon on
// retombe sur le nom et le login (sAMAccountName) — cf. backend `requester_name`
// / `requester_login`. Certains comptes internes ont un attribut mail vide.
type ActiveRequester = { email: string | null; name: string; login: string } | null;

type FilterSnapshot = {
  activeRequester?: ActiveRequester;
  activeRequesterEmail?: string | null;
} | null;

function requesterFromSnapshot(snap: FilterSnapshot): ActiveRequester {
  if (snap?.activeRequester) return snap.activeRequester;
  if (snap?.activeRequesterEmail) return { email: snap.activeRequesterEmail, name: '', login: '' };
  return null;
}

// La série KPI renvoie `snapshot_date` au format 'YYYY-MM-DD' (date calendaire,
// sans fuseau). `new Date('2026-10-21')` est interprété comme minuit UTC : sur
// un poste hors de Paris, l'étiquette de la sparkline afficherait le jour
// précédent. On formate donc directement la chaîne.
function formatKpiDate(value: string): string {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) {
    const d = new Date(value);
    return isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  }
  return `${m[3]}/${m[2]}`;
}

// Jour ouvré (lundi–vendredi) d'une ligne de la série KPI. Le backend expose
// déjà le drapeau `is_business_day` ; le repli JS couvre une réponse qui ne le
// contiendrait pas. `snapshot_date` est une date calendaire ('YYYY-MM-DD') :
// elle est lue en UTC pour ne pas basculer d'un jour à cause du fuseau.
function isBusinessDay(row: { snapshot_date?: string; is_business_day?: boolean }): boolean {
  if (typeof row.is_business_day === 'boolean') return row.is_business_day;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(row.snapshot_date || ''));
  if (!m) return false;
  const dow = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6;
}

function generatePassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const special = '@#$!%';
  const all = upper + lower + digits + special;
  const chars: string[] = [
    upper[Math.floor(Math.random() * upper.length)],
    upper[Math.floor(Math.random() * upper.length)],
    lower[Math.floor(Math.random() * lower.length)],
    lower[Math.floor(Math.random() * lower.length)],
    digits[Math.floor(Math.random() * digits.length)],
    digits[Math.floor(Math.random() * digits.length)],
    digits[Math.floor(Math.random() * digits.length)],
    special[Math.floor(Math.random() * special.length)],
  ];
  while (chars.length < 12) chars.push(all[Math.floor(Math.random() * all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export default function TicketsDashboard() {
  const { user } = useAuth();
  const userIdRef = useRef<number | string | undefined>(user?.id);
  useEffect(() => { userIdRef.current = user?.id; }, [user?.id]);
  const getCacheUserId = () => {
    if (userIdRef.current) return userIdRef.current;
    try { const u = JSON.parse(localStorage.getItem('user') || 'null'); return u?.id || 'anon'; } catch { return 'anon'; }
  };

  const _initSnap = (() => {
    try { return JSON.parse(sessionStorage.getItem(FILTER_SESSION_KEY) || 'null'); } catch { return null; }
  })();

  // Real-time notification hook
  useRealtimeNotifications(() => {
    // Reload data when a new ticket is detected
    loadData(activeFilter, activeUserFilter, page, search, activeCategory, activeSubcategory, activeSoftware);
  });

  const [resolvedRole, setResolvedRole] = useState<string | null>(null);
  const [canViewKpi, setCanViewKpi] = useState(true);
  // Vue initiale : « live » si on arrive via la bulle de chat (/tickets?view=live),
  // sinon la dernière vue choisie par l'utilisateur (persistée en localStorage).
  const initialView = ((): 'table' | 'kanban' | 'inbox' | 'live' => {
    if (typeof window === 'undefined') return 'table';
    if (new URLSearchParams(window.location.search).get('view') === 'live') return 'live';
    const saved = localStorage.getItem(VIEW_MODE_KEY);
    if (saved === 'table' || saved === 'kanban' || saved === 'inbox' || saved === 'live') return saved;
    return 'table';
  })();
  const [viewMode, setViewMode] = useState<'table' | 'kanban' | 'inbox' | 'live'>(initialView);
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [revalidating, setRevalidating] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const [dailyMetrics, setDailyMetrics] = useState<any>(null);
  const [durationBuckets, setDurationBuckets] = useState<{ age: number[]; waiting: number[] } | null>(null);
  const [activeFilter, setActiveFilter] = useState<string | null>(_initSnap?.activeFilter ?? null);
  // Tuile « Résolus auj. » : date consultée (null = aujourd'hui) et compte associé.
  const [resolvedOnDate, setResolvedOnDate] = useState<string | null>(null);
  const resolvedOnDateRef = useRef<string | null>(null);
  const [resolvedOnStats, setResolvedOnStats] = useState<{ date: string; count: number; incidents: number; requests: number; ssd?: number; other?: number } | null>(null);
  const [showResolvedDatePicker, setShowResolvedDatePicker] = useState(false);
  const [activeUserFilter, setActiveUserFilter] = useState<string | null>(_initSnap?.activeUserFilter ?? null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState(_initSnap?.search ?? '');
  // ── Réinitialisation GLPI (modale + barre de progression) ──
  const [showResetModal, setShowResetModal] = useState(false);
  const [backupBeforeReset, setBackupBeforeReset] = useState(true);
  const [resetRunning, setResetRunning] = useState(false);
  const [resetProgress, setResetProgress] = useState<{
    active: boolean; phase: string | null; percent: number; message: string;
    error: string | null; result: any;
  } | null>(null);
  const resetPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Volontairement non restaurés depuis la session : clos/résolus/rejetés
  // doivent toujours repartir masqués par défaut, à afficher à la demande.
  const [showRejected, setShowRejected] = useState(false);
  const showRejectedRef = useRef(false);
  const [showResolved, setShowResolved] = useState(false);
  const showResolvedRef = useRef(false);
  const [selectedInboxId, setSelectedInboxId] = useState<number | null>(null);
  const viewModeRef = useRef<'table' | 'kanban' | 'inbox' | 'live'>(initialView);
  useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);
  useEffect(() => {
    try { localStorage.setItem(VIEW_MODE_KEY, viewMode); } catch {}
  }, [viewMode]);
  const [sortKey, setSortKey] = useState(_initSnap?.sortKey ?? 'date_creation');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(_initSnap?.sortDir ?? 'desc');
  const sortKeyRef = useRef(sortKey);
  const sortDirRef = useRef(sortDir);
  useEffect(() => { sortKeyRef.current = sortKey; }, [sortKey]);
  useEffect(() => { sortDirRef.current = sortDir; }, [sortDir]);
  const [requesterSearch, setRequesterSearch] = useState(_initSnap?.requesterSearch ?? '');
  const [requesterResults, setRequesterResults] = useState<any[]>([]);
  const [requesterSearching, setRequesterSearching] = useState(false);
  const [requesterNoResult, setRequesterNoResult] = useState(false);
  const [activeRequester, setActiveRequesterState] = useState<ActiveRequester>(() => requesterFromSnapshot(_initSnap));
  // Ref synchronisée : loadData lit le filtre demandeur ici (et non via son 8e
  // argument), sans quoi il est perdu à l'appel (pagination, tri, recherche…).
  const activeRequesterRef = useRef<ActiveRequester>(activeRequester);
  const setActiveRequester = (v: ActiveRequester) => { activeRequesterRef.current = v; setActiveRequesterState(v); };
  // Sélection clavier dans l'autocomplete Demandeur (-1 = aucune)
  const [requesterHighlight, setRequesterHighlight] = useState(-1);
  const requesterListRef = useRef<HTMLDivElement | null>(null);
  const [kpiHistory, setKpiHistory] = useState<any[]>([]);
  const [kpiDays, setKpiDays] = useState(30);
  const [kpiActionLoading, setKpiActionLoading] = useState<string | null>(null);
  const [categories, setCategories] = useState<any[]>([]);
  const [activeCategory, setActiveCategory] = useState<number | 'none' | null>(_initSnap?.activeCategory ?? null);
  const [activeSubcategory, setActiveSubcategory] = useState<number | null>(_initSnap?.activeSubcategory ?? null);
  const [softwares, setSoftwares] = useState<{ id: number; name: string }[]>([]);
  const [activeSoftware, setActiveSoftware] = useState<number | null>(_initSnap?.activeSoftware ?? null);
  const [groups, setGroups] = useState<{ id: number; name: string }[]>([]);
  const [activeGroup, setActiveGroup] = useState<number | null>(_initSnap?.activeGroup ?? null);
  const activeGroupRef = useRef<number | null>(_initSnap?.activeGroup ?? null);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [activeTechnician, setActiveTechnician] = useState<number | null>(_initSnap?.activeTechnician ?? null);
  const activeTechnicianRef = useRef<number | null>(_initSnap?.activeTechnician ?? null);
  // Filtre Type : '' = tous, '1' = Incidents, '2' = Demandes
  const [typeFilter, setTypeFilter] = useState<string>(_initSnap?.typeFilter ?? '');
  const typeFilterRef = useRef<string>(_initSnap?.typeFilter ?? '');
  const [liveNotif, setLiveNotif] = useState<{ count: number; lastSession: any } | null>(null);
  // Supervision CCD : appel entrant alors qu'aucun poste n'est libre
  const [ccdAlertes, setCcdAlertes] = useState<{ groupeId: number; groupe: string; enFile: number; debordement: number }[]>([]);
  const [ccdMasquees, setCcdMasquees] = useState<string>('');
  const [ccdKpi, setCcdKpi] = useState<{ actif: boolean; centres: { groupeId: number; groupe: string; enAttente: number; libres: number; manques: number; perdus: number; debordement: number }[] } | null>(null);
  const [liveTickerMsg, setLiveTickerMsg] = useState<string | null>(null);
  const [activeLiveFilter, setActiveLiveFilter] = useState(_initSnap?.activeLiveFilter ?? false);
  const [liveStats, setLiveStats] = useState<any>(null);
  const ALL_KPI_KEYS = ['new','open','in_progress','waiting','critical','resolved','resolved_today','closed','problems','sla_breached','age','wait_time','resolve_time','live_chat','ccd_live'];
  const [selectedKpis, setSelectedKpis] = useState<string[]>(ALL_KPI_KEYS);
  const [showKpiConfig, setShowKpiConfig] = useState(false);

  // ── Actions automatiques ─────────────────────────────────────────
  const [showAutoActions, setShowAutoActions] = useState(false);
  const [aaStep, setAaStep] = useState(0);
  const [aaBeneficiaires, setAaBeneficiaires] = useState<any[]>([]);
  const [aaBenefLoading, setAaBenefLoading] = useState(false);
  const [aaSearch, setAaSearch] = useState('');
  const [aaSelected, setAaSelected] = useState<any>(null);
  
  const [aaSettings, setAaSettings] = useState<{ sms_message: string; sms_tuto_link: string; ad_sync_url: string; pwd_change_value: string } | null>(null);
  const [aaShowSettings, setAaShowSettings] = useState(false);
  const [aaSettingsDraft, setAaSettingsDraft] = useState({ sms_message: '', sms_tuto_link: '', ad_sync_url: '', pwd_change_value: '' });
  const [aaSending, setAaSending] = useState(false);
  const [aaSyncing, setAaSyncing] = useState(false);
  const [aaStepStatus, setAaStepStatus] = useState(0); // 0=idle, 1=AD, 2=SMS, 3=Sync, 4=done
  const [aaError, setAaError] = useState('');
  const [aaSuccess, setAaSuccess] = useState('');
  const [aaAdWarning, setAaAdWarning] = useState('');
  const [aaAdSearchQuery, setAaAdSearchQuery] = useState('');
  const [aaAdSearchResults, setAaAdSearchResults] = useState<any[]>([]);
  const [aaAdSearching, setAaAdSearching] = useState(false);
  const [aaAdSelectedUser, setAaAdSelectedUser] = useState<any>(null);
  const [aaAdToggling, setAaAdToggling] = useState(false);

  // ── Changement de mot de passe (ticket auto-résolu) ───────────────
  const [pcSearchQuery, setPcSearchQuery] = useState('');
  const [pcSearchResults, setPcSearchResults] = useState<any[]>([]);
  const [pcSearching, setPcSearching] = useState(false);
  const [pcSelected, setPcSelected] = useState<any>(null);
  const [pcSubmitting, setPcSubmitting] = useState(false);
  const [pcError, setPcError] = useState('');
  const [pcResult, setPcResult] = useState<any>(null);

  // ── Analyse mail (détection de compromission d'une boîte mail) ───
  const [amQuery, setAmQuery] = useState('');
  const [amResults, setAmResults] = useState<any[]>([]);
  const [amSearching, setAmSearching] = useState(false);
  const [amSelected, setAmSelected] = useState<any>(null);
  const [amLoading, setAmLoading] = useState(false);
  const [amResult, setAmResult] = useState<any>(null);
  const [amError, setAmError] = useState('');

  // ── Analyse mail : handlers ──────────────────────────────────────
  function openMailAnalysis() {
    setAaStep(4);
    setAaShowSettings(false);
    setAmQuery(''); setAmResults([]); setAmSelected(null);
    setAmLoading(false); setAmResult(null); setAmError('');
  }

  async function searchMailAgent() {
    if (amQuery.trim().length < 2) return;
    setAmSearching(true); setAmError(''); setAmSelected(null); setAmResult(null);
    try {
      const tk = localStorage.getItem('token');
      const r = await axios.get(`/api/tickets/auto-actions/ad-search?q=${encodeURIComponent(amQuery.trim())}`, { headers: { Authorization: `Bearer ${tk}` } });
      setAmResults(r.data || []);
      if (!r.data?.length) setAmError('Aucun agent trouvé dans l\'AD.');
    } catch (e: any) { setAmError(e.response?.data?.message || 'Erreur de recherche.'); }
    finally { setAmSearching(false); }
  }

  async function runMailAnalysis() {
    if (!amSelected) return;
    const email = (amSelected.mail || '').trim();
    if (!email || !email.includes('@')) { setAmError("Cet agent n'a pas d'adresse email dans l'AD."); return; }
    setAmLoading(true); setAmError(''); setAmResult(null);
    try {
      const tk = localStorage.getItem('token');
      const r = await axios.post('/api/analyse-mail/scan', { email, days: 7 }, { headers: { Authorization: `Bearer ${tk}` } });
      setAmResult(r.data);
    } catch (e: any) { setAmError(e.response?.data?.message || e.message || "Erreur lors de l'analyse."); }
    finally { setAmLoading(false); }
  }

  const limit = 50;

  // ── Filtres sauvegardés ──────────────────────────────────────────
  const [savedFilters, setSavedFilters] = useState<{ id: number; name: string; scope: string; filters: any; created_by: string }[]>([]);
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [saveFilterName, setSaveFilterName] = useState('');
  const [saveFilterScope, setSaveFilterScope] = useState<'personal' | 'global'>('personal');

  // Persistance session : sauvegarde automatique de l'état des filtres
  useEffect(() => {
    const snap = { activeFilter, activeUserFilter, search, activeRequester, activeRequesterEmail: activeRequester?.email ?? null, requesterSearch, activeCategory, activeSubcategory, activeSoftware, activeGroup, activeTechnician, typeFilter, activeLiveFilter, showResolved, showRejected, sortKey, sortDir };
    try { sessionStorage.setItem(FILTER_SESSION_KEY, JSON.stringify(snap)); } catch {}
  }, [activeFilter, activeUserFilter, search, activeRequester, requesterSearch, activeCategory, activeSubcategory, activeSoftware, activeGroup, activeTechnician, typeFilter, activeLiveFilter, showResolved, showRejected, sortKey, sortDir]);

  // Rend le filtre demandeur en paramètres d'URL : e-mail si présent (filtrage
  // exact), sinon nom + login AD (repli géré côté backend).
  const applyRequesterParams = (params: Record<string, string>, r: ActiveRequester) => {
    if (!r) return;
    if (r.email) { params.requester_email = r.email; return; }
    if (r.name) params.requester_name = r.name;
    if (r.login) params.requester_login = r.login;
  };

  const inboxParams = React.useMemo(() => {
    const params: Record<string, string> = {};
    if (activeFilter && KPI_FILTERS[activeFilter]?.params) {
      Object.assign(params, KPI_FILTERS[activeFilter].params);
      if (activeFilter === 'resolved_on') params.solved_on = resolvedOnDate || parisToday();
    } else if (!showRejected && !showResolved) {
      params.status_in = '1,2,3,4';
    } else if (!showRejected && showResolved) {
      params.status_in = '1,2,3,4,5,6';
    }
    if (activeUserFilter && USER_FILTERS[activeUserFilter]) {
      Object.assign(params, USER_FILTERS[activeUserFilter].getParams());
    }
    if (search.trim()) {
      params.search = search.trim();
    }
    applyRequesterParams(params, activeRequester);
    if (activeCategory) {
      params.category_id = String(activeCategory);
    }
    if (activeSubcategory) {
      params.subcategory_id = String(activeSubcategory);
    }
    if (activeSoftware) {
      params.software_id = String(activeSoftware);
    }
    if (activeGroup) {
      params.group_id = String(activeGroup);
    }
    if (activeTechnician) {
      params.technician_id = String(activeTechnician);
    }
    if (typeFilter) {
      params.type = typeFilter;
    }
    if (activeLiveFilter) {
      params.is_live = 'true';
      params.status_in = '1,2,3,4,5,6';
    }
    params.sort = sortKeyRef.current;
    params.order = sortDirRef.current;
    return params;
  }, [activeFilter, resolvedOnDate, activeUserFilter, search, activeRequester, activeCategory, activeSubcategory, activeSoftware, activeGroup, activeTechnician, typeFilter, activeLiveFilter, showRejected, showResolved, sortKey, sortDir]);

  // ── Cache mémoire : évite un round-trip réseau si le même filtre a été chargé < 45 s ──
  const resultCache = useRef<Map<string, { tickets: any[]; total: number; totalPages: number; stats: any; ts: number }>>(new Map());
  const CACHE_TTL = 45_000;
  const statsCacheRef = useRef<{ key: string; data: any } | null>(null);
  const inflightLoadRef = useRef<string | null>(null);
  const lastRevalidateRef = useRef<Record<string, number>>({});
  const REVALIDATE_COOLDOWN = 5_000;

  const lastLoadArgsRef = useRef<any[]>([]);
  const loadData = useCallback(async (
    filter?: string | null,
    userFilter?: string | null,
    pageNum?: number,
    searchValue: string = search,
    categoryId?: number | 'none' | null,
    subcategoryId?: number | null,
    softwareId?: number | null,
    requesterEmail?: string | null, // override éventuel ; sinon activeRequesterRef
    isLiveOverride?: boolean,
    silent?: boolean
  ) => {
    lastLoadArgsRef.current = [filter, userFilter, pageNum, searchValue, categoryId, subcategoryId, softwareId, requesterEmail, isLiveOverride];
    // Filtre demandeur : 8e argument passé explicitement (ancien appel), sinon
    // l'état courant via la ref — sinon tout appel sans cet argument perd le filtre.
    const requesterFilter: ActiveRequester = requesterEmail !== undefined
      ? (requesterEmail ? { email: requesterEmail, name: '', login: '' } : null)
      : activeRequesterRef.current;
    // `loading` n'est activé qu'après dédoublonnement et seulement si on va
    // réellement attendre le réseau. Un appel en doublon ne doit pas remettre
    // la liste en "Chargement..." alors qu'une requête est déjà en vol.
    try {
      const token = localStorage.getItem('token');
      const params: Record<string, string> = { limit: String(limit), page: String(pageNum || page) };
      if (filter && KPI_FILTERS[filter]?.params) {
        Object.assign(params, KPI_FILTERS[filter].params);
        if (filter === 'resolved_on') params.solved_on = resolvedOnDateRef.current || parisToday();
      } else if (!showRejectedRef.current && !showResolvedRef.current) {
        params.status_in = '1,2,3,4';
      } else if (!showRejectedRef.current && showResolvedRef.current) {
        params.status_in = '1,2,3,4,5,6';
      } else if (viewModeRef.current === 'kanban' || viewModeRef.current === 'inbox') {
        params.status_in = '1,2,3,4,5';
      }
      if (userFilter && USER_FILTERS[userFilter]) {
        Object.assign(params, USER_FILTERS[userFilter].getParams());
      }
      if (searchValue.trim()) {
        params.search = searchValue.trim();
      }
      applyRequesterParams(params, requesterFilter);
      if (!requesterFilter && (viewModeRef.current === 'kanban' || viewModeRef.current === 'inbox')) {
        params.status_in = '1,2,3,4,5';
      }
      if (userFilter && USER_FILTERS[userFilter]) {
        Object.assign(params, USER_FILTERS[userFilter].getParams());
      }
      if (searchValue.trim()) {
        params.search = searchValue.trim();
      }
      if (categoryId) {
        params.category_id = String(categoryId);
      }
      if (subcategoryId) {
        params.subcategory_id = String(subcategoryId);
      }
      if (softwareId) {
        params.software_id = String(softwareId);
      }
      if (activeGroupRef.current) {
        params.group_id = String(activeGroupRef.current);
      }
      if (activeTechnicianRef.current) {
        params.technician_id = String(activeTechnicianRef.current);
      }
      if (typeFilterRef.current) {
        params.type = typeFilterRef.current;
      }
      const isLiveActive = isLiveOverride !== undefined ? isLiveOverride : activeLiveFilter;
      if (isLiveActive) {
        params.is_live = 'true';
        params.status_in = '1,2,3,4,5,6';
      }
      params.sort = sortKeyRef.current;
      params.order = sortDirRef.current;
      const qs = new URLSearchParams(params).toString();
      // Filtres passés aux stats (pour afficher KPI filtrés + globaux)
      const statsParams: Record<string, string> = {};
      ['category_id', 'subcategory_id', 'software_id', 'group_id', 'technician_id', 'requester_email', 'requester_name', 'requester_login', 'search'].forEach(k => {
        if (params[k]) statsParams[k] = params[k];
      });
      statsParams.show_resolved = showResolvedRef.current ? '1' : '0';
      statsParams.show_rejected = showRejectedRef.current ? '1' : '0';
      const statsQs = new URLSearchParams(statsParams).toString();
      const cacheKey = qs + '|' + statsQs;
      const requestKey = `${silent ? 's' : 'l'}:${cacheKey}`;

      // Dédoublonne les appels identiques en vol (StrictMode/remontage, double trigger).
      if (inflightLoadRef.current === requestKey) return;
      inflightLoadRef.current = requestKey;

      const h = { Authorization: `Bearer ${token}` };

      // ── Enrichissement en 2ème passe : détails lourds (bundle/liens/compteurs/auteurs/appels) ──
      const enrichWithDetails = async (liteTickets: any[]) => {
        if (liteTickets.length === 0) return liteTickets;
        try {
          const ids = liteTickets.map((t: any) => t.id).join(',');
          const dr = await axios.get(`/api/tickets/batch-details?ids=${ids}`, { headers: h });
          const detailMap = new Map<number, any>((dr.data || []).map((d: any) => [d.id, d]));
          return liteTickets.map((t: any) => {
            const d = detailMap.get(t.id);
            if (!d) return t;
            return {
              ...t,
              bundle: t.bundle ? { ...t.bundle, members: d.bundle_members || [] } : null,
              linked_tickets: d.linked_tickets || [],
              waiting_reason: d.waiting_reason ?? t.waiting_reason,
              history_count: d.history_count ?? t.history_count,
              observer_count: d.observer_count ?? t.observer_count,
              followups_count: d.followups_count ?? t.followups_count,
              tasks_count: d.tasks_count ?? t.tasks_count,
              calls_count: d.calls_count ?? t.calls_count,
              last_call_name: d.last_call_name ?? t.last_call_name,
              last_call_number: d.last_call_number ?? t.last_call_number,
              last_call_at: d.last_call_at ?? t.last_call_at,
              resolved_by_name: d.resolved_by_name ?? t.resolved_by_name,
              resolved_by_system: d.resolved_by_system ?? t.resolved_by_system,
              closed_by_name: d.closed_by_name ?? t.closed_by_name,
              closed_by_system: d.closed_by_system ?? t.closed_by_system,
            };
          });
        } catch { return liteTickets; }
      };

      const getStats = async () => {
        if (statsCacheRef.current?.key === statsQs) return statsCacheRef.current.data;
        const sr = await axios.get(`/api/tickets/dashboard/stats${statsQs ? '?' + statsQs : ''}`, { headers: h });
        statsCacheRef.current = { key: statsQs, data: sr.data };
        return sr.data;
      };

      const cacheUser = getCacheUserId();
      const storageKey = `dsihub:tickets:list:v1:${cacheUser}:${cacheKey}`;
      const legacyStorageKey = cacheUser !== 'anon' ? `dsihub:tickets:list:v1:anon:${cacheKey}` : null;
      const readStored = () => {
        try {
          for (const k of [storageKey, legacyStorageKey].filter(Boolean) as string[]) {
            const raw = sessionStorage.getItem(k);
            if (!raw) continue;
            const p = JSON.parse(raw);
            if (p && Array.isArray(p.tickets)) return p;
          }
        } catch {}
        return null;
      };
      const writeStored = (v: { tickets: any[]; total: number; totalPages: number; stats: any; ts: number }) => {
        try {
          sessionStorage.setItem(storageKey, JSON.stringify(v));
          if (legacyStorageKey) sessionStorage.removeItem(legacyStorageKey);
        } catch { /* quota / navigation privée */ }
      };

      // Serve depuis le cache mémoire (frais) ou sessionStorage (persisté), puis revalide en arrière-plan.
      const memCached = resultCache.current.get(cacheKey);
      const storedCached = (!silent && !memCached) ? readStored() : null;
      const cached = (!silent && memCached && Date.now() - memCached.ts < CACHE_TTL) ? memCached : storedCached;
      if (!silent && cached) {
        setTickets(cached.tickets);
        setTotal(cached.total);
        setTotalPages(cached.totalPages);
        setStats(cached.stats);
        setLoading(false);
        // Rafraîchissement silencieux en arrière-plan (revalidation serveur : affiche le cache, applique les nouveautés).
        // Un reload peut déclencher 3 appels quasi simultanés (StrictMode + SSE/socket) :
        // un cooldown évite de lancer 3 fois la même revalidation pour rien.
        const bgKey = `s:${cacheKey}`;
        const now = Date.now();
        const last = lastRevalidateRef.current[cacheKey] || 0;
        if (inflightLoadRef.current !== bgKey && now - last >= REVALIDATE_COOLDOWN) {
          lastRevalidateRef.current[cacheKey] = now;
          inflightLoadRef.current = bgKey;
          setRevalidating(true);
          (async () => {
            try {
              const [tr, statsData] = await Promise.all([
                axios.get(`/api/tickets?lite=1&${qs}`, { headers: h }),
                getStats(),
              ]);
              const lite = tr.data.data || [];
              const enriched = await enrichWithDetails(lite);
              const fresh = { tickets: enriched, total: tr.data.pagination?.total || 0, totalPages: tr.data.pagination?.totalPages || 1, stats: statsData, ts: Date.now() };
              resultCache.current.set(cacheKey, fresh);
              writeStored(fresh);
              setTickets(fresh.tickets); setTotal(fresh.total); setTotalPages(fresh.totalPages); setStats(fresh.stats);
            } catch { /* ignore background errors */ } finally {
              if (inflightLoadRef.current === bgKey) inflightLoadRef.current = null;
              setRevalidating(false);
            }
          })();
        }
        return;
      }

      // 1ère passe : liste (toujours) + stats seulement si la clé stats a changé.
      if (!silent) setLoading(true);
      const [ticketsRes, statsData] = await Promise.all([
        axios.get(`/api/tickets?lite=1&${qs}`, { headers: h }),
        getStats(),
      ]);
      const liteTickets = ticketsRes.data.data || [];
      const pag = ticketsRes.data.pagination || {};

      // 2ème passe : enrichissement (détails lourds)
      const enriched = await enrichWithDetails(liteTickets);

      // Mise à jour UNIQUE (évite le "tremblement" dû aux rendus intermédiaires)
      setTickets(enriched);
      setTotal(pag.total || 0);
      setTotalPages(pag.totalPages || 1);
      setStats(statsData);
      if (!silent) setLoading(false);

      const fresh = { tickets: enriched, total: pag.total || 0, totalPages: pag.totalPages || 1, stats: statsData, ts: Date.now() };
      resultCache.current.set(cacheKey, fresh);
      writeStored(fresh);
      inflightLoadRef.current = null;
    } catch (e: any) {
      console.error('Failed to load tickets:', e);
      if (e.response?.data?.message) alert('Erreur serveur: ' + e.response.data.message);
      if (!silent) setLoading(false);
      inflightLoadRef.current = null;
    }
  }, [page, search, sortKey, sortDir, activeLiveFilter]);

  const loadDataRef = useRef(loadData);
  useEffect(() => { loadDataRef.current = loadData; }, [loadData]);


  const mountLoadRef = useRef(false);
  useEffect(() => {
    if (mountLoadRef.current) return;
    mountLoadRef.current = true;
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }, []);

  useEffect(() => {
    loadSavedFilters();
  }, []);

  // Dans /tickets, seule la Hot-line (support DSI) compte : les autres centres de contact restent dans la tuile Supervision CCD
  const estHotline = (nom: string) => /hot.?line/i.test(nom || '');
  // Supervision CCD : interroge toutes les 3 s les centres de contact où un appel attend sans poste libre
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    let stop = false;
    const tick = () => axios.get('/api/ccd/alertes', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!stop) setCcdAlertes(Array.isArray(r.data) ? r.data.filter((a: { groupe: string }) => estHotline(a.groupe)) : []); })
      .catch(() => { if (!stop) setCcdAlertes([]); });
    const tickKpi = () => axios.get('/api/ccd/kpi', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!stop) setCcdKpi(r.data ? { ...r.data, centres: (r.data.centres || []).filter((c: { groupe: string }) => estHotline(c.groupe)) } : null); })
      .catch(() => { if (!stop) setCcdKpi(null); });
    tick(); tickKpi();
    const t = setInterval(() => { tick(); tickKpi(); }, 3000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  // Appel « en plus » : signal fort (son + notification navigateur + flash du titre) dès qu'un nouvel
  // appel attend sans poste libre — même logique de visibilité qu'une arrivée de chat.
  const ccdPrevTotalRef = useRef(0);
  const ccdTitleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const total = ccdAlertes.reduce((n, a) => n + (a.enFile || 0) + (a.debordement || 0), 0);
    const prev = ccdPrevTotalRef.current;
    ccdPrevTotalRef.current = total;
    if (total <= prev) return;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        const ctx = new AC();
        const beep = (freq: number, at: number) => {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
          g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
          g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + at + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.28);
          o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.3);
        };
        beep(880, 0); beep(1175, 0.33);
        setTimeout(() => { try { ctx.close(); } catch { /* ignore */ } }, 900);
      }
    } catch { /* audio indisponible */ }
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('📞 Appel en attente — aucun poste libre', {
          body: ccdAlertes.map(a => `${a.groupe} : ${a.enFile} en file${a.debordement ? `, ${a.debordement} en débordement` : ''}`).join('\n'),
          icon: '/dsi_hub.gif', tag: 'dsihub-ccd-appel', renotify: true,
        } as NotificationOptions);
      } else if ('Notification' in window && Notification.permission === 'default') {
        void Notification.requestPermission();
      }
    } catch { /* ignore */ }
    try {
      const base = document.title.replace(/^📞[^·]*· /, '');
      document.title = `📞 Appel en attente · ${base}`;
      if (ccdTitleTimerRef.current) clearTimeout(ccdTitleTimerRef.current);
      ccdTitleTimerRef.current = setTimeout(() => { document.title = base; }, 8000);
    } catch { /* ignore */ }
  }, [ccdAlertes]);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    axios.get('/api/tickets/my-role', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setResolvedRole(r.data.role))
      .catch(() => {});
    axios.get('/api/tickets/has-permission/dashboard:view_kpi', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setCanViewKpi(r.data.allowed !== false))
      .catch(() => {});
    axios.get('/api/tickets/dashboard/live-stats', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setLiveStats(r.data))
      .catch(() => {});
    axios.get('/api/tickets/dashboard/widgets', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => {
        const saved = r.data || [];
        if (saved.length > 0) {
          // Les KPI masqués sont enregistrés (is_visible = false) : seuls les KPI
          // absents de la configuration — ajoutés depuis — s'affichent d'office.
          const knownKeys = saved.map((w: any) => w.widget_type);
          const visibleKeys = saved.filter((w: any) => w.is_visible !== false)
            .map((w: any) => w.widget_type).filter((k: string) => ALL_KPI_KEYS.includes(k));
          const newKeys = ALL_KPI_KEYS.filter(k => !knownKeys.includes(k));
          setSelectedKpis([...visibleKeys, ...newKeys]);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    axios.get('/api/tickets/admin/categories', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setCategories(r.data || []))
      .catch(() => {});
    axios.get('/api/tickets/admin/groups', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setGroups(r.data || []))
      .catch(() => {});
    axios.get('/api/tickets/admin/technicians/available', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setTechnicians(r.data || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    axios.get('/api/tickets/ticket-stats', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => {
        const list = (r.data || [])
          .filter((x: any) => x.software_id && x.software_name)
          .map((x: any) => ({ id: x.software_id, name: x.software_name }));
        setSoftwares(list);
      })
      .catch(() => {});
  }, []);

  const loadKpiHistory = useCallback((days: number) => {
    const token = localStorage.getItem('token');
    if (!token) return;
    axios.get(`/api/tickets/dashboard/kpi-history?days=${days}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setKpiHistory(r.data || []))
      .catch(() => {});
  }, []);

  const loadDailyMetrics = useCallback(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    axios.get('/api/tickets/dashboard/daily-metrics', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setDailyMetrics(r.data))
      .catch(() => {});
  }, []);

  const loadDurationBuckets = useCallback(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    axios.get('/api/tickets/dashboard/duration-buckets', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setDurationBuckets(r.data))
      .catch(() => {});
  }, []);

  const showResolvedMountRef = useRef(true);
  useEffect(() => {
    showResolvedRef.current = showResolved;
    if (showResolvedMountRef.current) { showResolvedMountRef.current = false; return; }
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }, [showResolved]);

  // Recherche : recharge (avec debounce) à chaque modification du champ.
  // Le premier rendu est ignoré (le chargement initial est fait à part).
  const searchMountRef = useRef(true);
  useEffect(() => {
    if (searchMountRef.current) { searchMountRef.current = false; return; }
    const t = setTimeout(() => {
      setPage(1);
      loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function handleCategoryFilter(categoryId: number | 'none' | null, subcategoryId: number | null) {
    setActiveCategory(categoryId);
    setActiveSubcategory(subcategoryId);
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, categoryId, subcategoryId, activeSoftware);
  }

  function handleGroupFilter(groupId: number | null) {
    setActiveGroup(groupId);
    activeGroupRef.current = groupId;
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }

  function handleTechnicianFilter(techId: number | null) {
    setActiveTechnician(techId);
    activeTechnicianRef.current = techId;
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }

  function handleTypeFilter(t: string) {
    setTypeFilter(t);
    typeFilterRef.current = t;
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }

  function handleSoftwareFilter(softwareId: number | null) {
    setActiveSoftware(softwareId);
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, softwareId);
  }

  // Autocomplete Demandeur : debounce 300 ms + garde anti-réponse périmée
  // (sinon une réponse lente écrase celle d'une frappe plus récente).
  const requesterDebounceRef = useRef<number | null>(null);
  const requesterReqIdRef = useRef(0);
  function handleRequesterSearch(q: string) {
    if (requesterDebounceRef.current) window.clearTimeout(requesterDebounceRef.current);
    if (!q || q.length < 2) {
      requesterReqIdRef.current++;
      setRequesterResults([]); setRequesterNoResult(false); setRequesterSearching(false);
      return;
    }
    setRequesterSearching(true); setRequesterNoResult(false);
    requesterDebounceRef.current = window.setTimeout(async () => {
      const reqId = ++requesterReqIdRef.current;
      try {
        const token = localStorage.getItem('token');
        // Recherche AD générique (évite le 403 de /tickets/users/search)
        const res = await axios.get(`/api/ad/search?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
        if (reqId !== requesterReqIdRef.current) return;
        const list = res.data || [];
        setRequesterResults(list);
        setRequesterNoResult(list.length === 0);
      } catch {
        if (reqId !== requesterReqIdRef.current) return;
        setRequesterResults([]); setRequesterNoResult(true);
      } finally {
        if (reqId === requesterReqIdRef.current) setRequesterSearching(false);
      }
    }, 300);
  }

  // La liste change → on repart sans sélection, et on garde la ligne
  // sélectionnée visible quand on navigue au clavier.
  useEffect(() => { setRequesterHighlight(-1); }, [requesterResults]);
  useEffect(() => {
    if (requesterHighlight < 0) return;
    requesterListRef.current?.querySelector(`[data-idx="${requesterHighlight}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [requesterHighlight]);

  function selectRequester(u: { displayName?: string; username?: string; email?: string }) {
    if (requesterDebounceRef.current) window.clearTimeout(requesterDebounceRef.current);
    requesterReqIdRef.current++;
    const email = u.email || null;
    const login = u.username || '';
    const name = u.displayName || u.username || requesterSearch || '';
    setRequesterSearch(u.displayName || u.username || '');
    setRequesterResults([]);
    setRequesterNoResult(false);
    setRequesterSearching(false);
    setActiveRequester({ email, name, login });
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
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

  function stopResetPolling() {
    if (resetPollRef.current) { clearInterval(resetPollRef.current); resetPollRef.current = null; }
  }

  async function pollResetProgress() {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/sync-glpi/progress', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const p = res.data;
      setResetProgress(p);
      if (!p.active) {
        stopResetPolling();
        setResetRunning(false);
        loadData(activeFilter, activeUserFilter, page);
      }
    } catch {
      // On ignore les erreurs ponctuelles de polling ; le prochain tick réessaiera.
    }
  }

  async function startGlpiReset() {
    setResetRunning(true);
    setResetProgress({ active: true, phase: 'starting', percent: 0, message: 'Démarrage…', error: null, result: null });
    try {
      const token = localStorage.getItem('token');
      await axios.post(
        '/api/tickets/admin/sync-glpi',
        { backup: backupBeforeReset },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      // Démarrer le polling de progression
      stopResetPolling();
      resetPollRef.current = setInterval(pollResetProgress, 1500);
      pollResetProgress();
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message
        || 'Erreur au démarrage de la réinitialisation';
      setResetRunning(false);
      setResetProgress({
        active: false, phase: 'error', percent: 0,
        message: msg, error: msg, result: null,
      });
    }
  }

  // Nettoyage du polling au démontage
  useEffect(() => () => stopResetPolling(), []);

  useEffect(() => { loadKpiHistory(kpiDays); }, [kpiDays]);
  useEffect(() => { loadDailyMetrics(); loadDurationBuckets(); }, []);

  // Live sessions socket listener — notif en temps réel pour les techs
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    const socket = io({ auth: { token } });
    socket.on('connect', () => { socket.emit('tech_watch'); socket.emit('tickets_watch'); });
    socket.on('new_live_session', (session: any) => {
      if (session.chat_type && session.chat_type !== 'ville') return;
      setLiveNotif(prev => ({ count: (prev?.count || 0) + 1, lastSession: session }));
    });
    socket.on('session_closed', () => {
      setLiveNotif(prev => {
        if (!prev) return null;
        const c = prev.count - 1;
        return c <= 0 ? null : { ...prev, count: c };
      });
    });
    // Mise à jour temps réel de la liste/KPI sans rafraîchissement global
    const silentReload = () => {
      const args = lastLoadArgsRef.current;
      if (args && args.length) loadDataRef.current(args[0], args[1], args[2], args[3], args[4], args[5], args[6], args[7], args[8], true);
      else loadDataRef.current(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, true);
      loadDurationBuckets();
    };
    socket.on('ticket_created', (payload: any) => {
      setLiveTickerMsg(`🎫 Nouveau ticket #${payload?.glpi_id ?? ''} : ${payload?.title || ''}`.trim());
      silentReload();
    });
    socket.on('ticket_updated', () => {
      resultCache.current.clear();
      try {
        const prefixes = [
          `dsihub:tickets:list:v1:${getCacheUserId()}:`,
          'dsihub:tickets:list:v1:anon:',
        ];
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
          const k = sessionStorage.key(i);
          if (k && prefixes.some(p => k.startsWith(p))) sessionStorage.removeItem(k);
        }
      } catch {}
      silentReload();
    });
    return () => { socket.disconnect(); };
  }, []);

  // Bandeau éphémère "mise à jour live"
  useEffect(() => {
    if (!liveTickerMsg) return;
    const t = setTimeout(() => setLiveTickerMsg(null), 6000);
    return () => clearTimeout(t);
  }, [liveTickerMsg]);

  /** Tuile « Résolus auj. » : change la date consultée (null = aujourd'hui). */
  async function changeResolvedOnDate(value: string | null) {
    const today = parisToday();
    const valid = !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
    const next = valid && (value as string) < today ? (value as string) : null;
    setResolvedOnDate(next);
    resolvedOnDateRef.current = next;
    if (activeFilter === 'resolved_on') {
      setPage(1);
      loadData('resolved_on', activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware, null, false);
    }
    fetchResolvedOn(next || today);
  }

  /** Compte (et répartition SSD / Autre) des résolus d'une date, pour la tuile « Résolus auj. ». */
  async function fetchResolvedOn(date: string) {
    try {
      const token = localStorage.getItem('token');
      const r = await axios.get('/api/tickets/stats/resolved-on', { params: { date }, headers: { Authorization: `Bearer ${token}` } });
      if ((resolvedOnDateRef.current || parisToday()) === date) setResolvedOnStats(r.data);
    } catch {
      if ((resolvedOnDateRef.current || parisToday()) === date) setResolvedOnStats({ date, count: 0, incidents: 0, requests: 0 });
    }
  }

  // Répartition SSD / Autre du jour : rafraîchie avec les indicateurs du tableau de bord.
  useEffect(() => {
    if (!resolvedOnDateRef.current) fetchResolvedOn(parisToday());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dailyMetrics]);

  function handleFilterClick(key: string) {
    setActiveLiveFilter(false);
    if (activeFilter === key) {
      setActiveFilter(null);
      setPage(1);
      loadData(null, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware, null, false);
    } else {
      setActiveFilter(key);
      setPage(1);
      loadData(key, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware, null, false);
    }
  }

  function handleUserFilterClick(key: string) {
    if (activeUserFilter === key) {
      setActiveUserFilter(null);
      setPage(1);
      loadData(activeFilter, null, 1, search, activeCategory, activeSubcategory, activeSoftware);
    } else {
      setActiveUserFilter(key);
      setPage(1);
      loadData(activeFilter, key, 1, search, activeCategory, activeSubcategory, activeSoftware);
    }
  }

  function goToPage(p: number) {
    if (p < 1 || p > totalPages) return;
    setPage(p);
    loadData(activeFilter, activeUserFilter, p, search, activeCategory, activeSubcategory, activeSoftware);
  }

  function showAll() {
    setActiveFilter(null);
    setActiveUserFilter(null);
    setSearch('');
    setActiveSoftware(null);
    setActiveRequester(null);
    setRequesterSearch('');
    setRequesterResults([]);
    setRequesterNoResult(false);
    setPage(1);
    loadData(null, null, 1, '', activeCategory, activeSubcategory, null);
  }

  const getCurrentFilterSnap = () => ({
    activeFilter, activeUserFilter, search, activeRequester, activeRequesterEmail: activeRequester?.email ?? null, requesterSearch,
    activeCategory, activeSubcategory, activeSoftware, activeGroup, activeTechnician,
    typeFilter, activeLiveFilter, showResolved, showRejected, sortKey, sortDir,
  });

  const loadSavedFilters = async () => {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/saved-filters', { headers: { Authorization: `Bearer ${token}` } });
      setSavedFilters(res.data || []);
    } catch {}
  };

  const saveCurrentFilter = async () => {
    if (!saveFilterName.trim()) return;
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/tickets/saved-filters', { name: saveFilterName.trim(), scope: saveFilterScope, filters: getCurrentFilterSnap() }, { headers: { Authorization: `Bearer ${token}` } });
      setSaveFilterName('');
      setShowSaveModal(false);
      loadSavedFilters();
    } catch (e: any) { alert('Erreur: ' + (e.response?.data?.message || e.message)); }
  };

  const deleteSavedFilter = async (filter: any) => {
    const id = filter?.id;
    if (!id || isNaN(Number(id)) || Number(id) < 1) {
      const keys = filter ? Object.keys(filter).join(', ') : 'null';
      console.error('[SAVED-FILTER] Filtre sans ID valide reçu:', JSON.stringify(filter, null, 2));
      alert('Erreur: ID invalide pour « ' + (filter?.name || '?') + ' » (clés: ' + keys + ', id=' + JSON.stringify(id) + ')');
      return;
    }
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/saved-filters/${Number(id)}`, { headers: { Authorization: `Bearer ${token}` } });
      loadSavedFilters();
    } catch (e: any) { alert('Erreur: ' + (e.response?.data?.message || e.message)); }
  };

  const applyFilterSnap = (snap: any) => {
    const af = snap.activeFilter ?? null;
    const auf = snap.activeUserFilter ?? null;
    const s = snap.search ?? '';
    const re = requesterFromSnapshot(snap);
    const cat = snap.activeCategory ?? null;
    const subcat = snap.activeSubcategory ?? null;
    const sw = snap.activeSoftware ?? null;
    const grp = snap.activeGroup ?? null;
    const tech = snap.activeTechnician ?? null;
    const tf = snap.typeFilter ?? '';
    const lf = snap.activeLiveFilter ?? false;
    const res = snap.showResolved ?? false;
    const rej = snap.showRejected ?? false;
    setActiveFilter(af); setActiveUserFilter(auf); setSearch(s);
    setActiveRequester(re);
    setRequesterSearch(snap.requesterSearch ?? (re && !re.email ? re.name : ''));
    setRequesterResults([]); setRequesterNoResult(false);
    setActiveCategory(cat); setActiveSubcategory(subcat); setActiveSoftware(sw);
    setActiveGroup(grp); activeGroupRef.current = grp;
    setActiveTechnician(tech); activeTechnicianRef.current = tech;
    setTypeFilter(tf); typeFilterRef.current = tf;
    setActiveLiveFilter(lf);
    setShowResolved(res); showResolvedRef.current = res;
    setShowRejected(rej); showRejectedRef.current = rej;
    setSortKey(snap.sortKey ?? 'date_creation');
    setSortDir(snap.sortDir ?? 'desc');
    setPage(1);
    setShowFilterPanel(false);
    loadData(af, auf, 1, s, cat, subcat, sw, undefined, lf);
  };

  function handleSort(key: string, dir: 'asc' | 'desc') {
    sortKeyRef.current = key;
    sortDirRef.current = dir;
    setSortKey(key);
    setSortDir(dir);
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }

  function runSearch(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
  }

  const getKpiValue = (key: string) =>
    key === 'open' ? stats?.open :
    key === 'in_progress' ? stats?.in_progress :
    key === 'waiting' ? stats?.waiting :
    key === 'critical' ? stats?.critical_open :
    stats?.resolved;

  const getTypeCounts = (key: string) => {
    const prefix = key === 'critical' ? 'critical' : key;
    return {
      incident: stats?.[`${prefix}_incident`] || 0,
      request: stats?.[`${prefix}_request`] || 0,
    };
  };

  function formatDuration(seconds: number) {
    if (!seconds || seconds <= 0) return '0j';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    if (days > 0) return `${days}j ${hours}h`;
    return `${hours}h`;
  }

  const getUserCount = (key: string) => {
    if (key === 'my') return stats?.user_counts?.assigned_to_me || 0;
    if (key === 'my_req') return stats?.user_counts?.requested_by_me || 0;
    if (key === 'vip') return stats?.user_counts?.vip || 0;
    return 0;
  };

  const style = document.createElement('style');
  style.textContent = `
    .tickets-dash { padding: 24px 12px; max-width: 100%; margin: 0 auto; font-family: system-ui, sans-serif; }
    .tickets-dash h1 { font-size: 24px; font-weight: 700; margin: 0 0 4px 0; display: flex; align-items: center; gap: 12px; }
    .tickets-dash .subtitle { color: #64748b; margin: 0 0 24px 0; font-size: 14px; }
    .tickets-dash .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; }
    .tickets-dash .view-tabs { display: flex; gap: 4px; background: #f1f5f9; padding: 3px; border-radius: 8px; }
    .tickets-dash .view-tab { padding: 8px 16px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 500; background: transparent; color: #475569; }
    .tickets-dash .view-tab.active { background: #fff; color: #1e293b; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    .tickets-dash .btn-new { background: #6366f1; color: #fff; border: none; padding: 10px 20px; border-radius: 8px; cursor: pointer; font-weight: 600; font-size: 14px; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    .tickets-dash .btn-new:hover { background: #4f46e5; }
    .tickets-dash .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 24px; }
    .tickets-dash .stat-card { background: #fff; border-radius: 12px; padding: 16px; border: 1px solid #e2e8f0; }
    .tickets-dash .stat-card .label { font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 600; letter-spacing: 0.5px; }
    .tickets-dash .stat-card .value { font-size: 28px; font-weight: 700; color: #1e293b; margin-top: 4px; }
    .tickets-dash .stat-card .value.red { color: #ef4444; }
    .tickets-dash .stat-card .value.amber { color: #f59e0b; }
    .tickets-dash .stat-card .value.green { color: #22c55e; }
    .tickets-dash .search-bar { display: flex; gap: 8px; margin-bottom: 16px; }
    .tickets-dash .search-bar input { flex: 1; padding: 10px 14px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 14px; outline: none; }
    .tickets-dash .search-bar input:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,0.1); }
    .tickets-dash .pagination { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 20px 0; }
    .tickets-dash .pagination button { padding: 8px 14px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; cursor: pointer; font-size: 13px; font-weight: 500; color: #475569; }
    .tickets-dash .pagination button:hover:not(:disabled) { background: #f1f5f9; border-color: #6366f1; color: #6366f1; }
    .tickets-dash .pagination button:disabled { opacity: 0.4; cursor: default; }
    .tickets-dash .pagination button.active { background: #6366f1; color: #fff; border-color: #6366f1; }
    .tickets-dash .pagination .info { font-size: 13px; color: #64748b; }
  `;
  document.head.appendChild(style);

  return (
    <>
      <Header />
      {liveTickerMsg && (
        <div style={{
          position: 'fixed', top: 70, right: 20, zIndex: 9999,
          background: '#1e293b', color: '#fff', padding: '10px 16px', borderRadius: 10,
          fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
          display: 'flex', alignItems: 'center', gap: 8, maxWidth: 360,
          animation: 'slideInRight 0.25s ease',
        }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', boxShadow: '0 0 0 3px rgba(34,197,94,0.3)' }} />
          {liveTickerMsg}
        </div>
      )}
      <div className="tickets-dash">
      <div className="header">
        <div>
          <h1>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#6366f1" strokeWidth="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            Support IT
            {(resolvedRole ?? user?.role) && (() => {
              const roleKey = (resolvedRole ?? user?.role ?? '').toLowerCase().trim();
              const cfg = ROLE_LABELS[roleKey] || { label: resolvedRole ?? user?.role, color: '#64748b', bg: '#f1f5f9' };
              return (
                <span style={{
                  fontSize: 12, fontWeight: 600, marginLeft: 10,
                  padding: '3px 10px', borderRadius: 20,
                  background: cfg.bg, color: cfg.color,
                  verticalAlign: 'middle', letterSpacing: '0.2px'
                }}>
                  {cfg.label}
                </span>
              );
            })()}
            <span style={{fontSize:14,fontWeight:400,color:'#64748b',marginLeft:8}}>
              {total} tickets · {stats && `${stats.open || 0} ouverts`}
            </span>
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <a href="/tickets/new" className="btn-new">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Nouveau ticket
          </a>
          {['superadmin','admin','supervisor','superviseur'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
            <a href="/tickets/stats" title="Statistiques du helpdesk"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '10px 18px', border: '1px solid #c7d2fe', borderRadius: 8, background: '#eef2ff', color: '#4338ca', fontWeight: 700, fontSize: 14, textDecoration: 'none', cursor: 'pointer' }}>
              📊 Statistiques
            </a>
          )}
          {['superadmin', 'superadmins', 'admin', 'supervisor', 'superviseur', 'technician', 'tech'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
            <a href="/tickets/guide" title="Guide du support : traiter un ticket de bout en bout"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', border: '1px solid #a7f3d0', borderRadius: 8, background: '#ecfdf5', color: '#065f46', fontWeight: 700, fontSize: 14, textDecoration: 'none', cursor: 'pointer' }}>
              📘 Guide
            </a>
          )}
          {['superadmin', 'superadmins', 'admin', 'supervisor', 'superviseur', 'technician', 'tech'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
            <button onClick={() => { setShowAutoActions(true); setAaStep(0); setAaSelected(null); setAaSearch(''); setAaError(''); setAaSuccess(''); setAaAdWarning(''); const tk = localStorage.getItem('token'); axios.get('/api/tickets/auto-actions/settings', { headers: { Authorization: `Bearer ${tk}` } }).then(r => { setAaSettings(r.data); setAaSettingsDraft(r.data); }).catch(() => {}); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', border: '1px solid #fbbf24', borderRadius: 8, background: '#fffbeb', color: '#92400e', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              ⚡ Actions
            </button>
          )}
          {['superadmin', 'superadmins', 'admin', 'supervisor', 'superviseur'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
            <a href="/tickets/admin" title="Paramètres du module Tickets"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', color: '#475569', fontWeight: 600, fontSize: 14, textDecoration: 'none', cursor: 'pointer' }}>
              ⚙️ Paramètres
            </a>
          )}
        </div>
      </div>

      {/* ── Alerte CCD : appel entrant sans poste libre ── */}
      {(() => {
        const cle = ccdAlertes.map(a => `${a.groupeId}:${a.enFile}:${a.debordement}`).join('|');
        if (!ccdAlertes.length || cle === ccdMasquees) return null;
        return (
          <div style={{
            marginBottom: 12, padding: '14px 18px',
            background: '#fef2f2', border: '2px solid #ef4444', borderRadius: 12,
            display: 'flex', alignItems: 'center', gap: 14,
            animation: 'ccdAlertIn 0.3s ease, ccdAlertPulse 1.3s infinite',
          }}>
            <style>{`@keyframes ccdAlertIn { from{opacity:0;transform:translateY(-6px)} to{opacity:1;transform:translateY(0)} } @keyframes ccdAlertPulse { 0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,.5)} 70%{box-shadow:0 0 0 10px rgba(239,68,68,0)} } @keyframes ccdBell { 0%,100%{transform:rotate(0)} 15%{transform:rotate(16deg)} 30%{transform:rotate(-13deg)} 45%{transform:rotate(9deg)} 60%{transform:rotate(-6deg)} 75%{transform:rotate(3deg)} }`}</style>
            <span style={{ fontSize: 24, flexShrink: 0, display: 'inline-block', transformOrigin: '50% 10%', animation: 'ccdBell 1.1s ease-in-out infinite' }}>📞</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: '#991b1b' }}>
                Appel en attente — aucun poste libre
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: '#b91c1c' }}>
                {ccdAlertes.map(a => `${a.groupe} : ${a.enFile} en file${a.debordement ? ` · ${a.debordement} en débordement` : ''}`).join('  ·  ')}
              </span>
            </div>
            <a href="/supervision-ccd" style={{ marginLeft: 'auto', flexShrink: 0, padding: '7px 16px', background: '#ef4444', color: '#fff', borderRadius: 8, fontWeight: 700, fontSize: 12.5, textDecoration: 'none' }}>Voir la supervision</a>
            <button onClick={() => setCcdMasquees(cle)} title="Masquer jusqu'au prochain changement" style={{ flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: 18 }}>✕</button>
          </div>
        );
      })()}

      {/* ── Bannière live ── */}
      {liveNotif && liveNotif.count > 0 && (
        <div style={{
          marginBottom: 12, padding: '10px 16px',
          background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: 10,
          display: 'flex', alignItems: 'center', gap: 12,
          animation: 'liveBannerIn 0.3s ease',
        }}>
          <style>{`@keyframes liveBannerIn { from{opacity:0;transform:translateY(-6px)} to{opacity:1;transform:translateY(0)} }`}</style>
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#22c55e', boxShadow: '0 0 0 3px rgba(34,197,94,0.3)', flexShrink: 0, display: 'inline-block' }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: '#15803d' }}>
            🟢 {liveNotif.count === 1 ? 'Une nouvelle session live' : `${liveNotif.count} sessions live`} en attente
            {liveNotif.lastSession?.user_display_name && ` — ${liveNotif.lastSession.user_display_name}`}
          </span>
          <button onClick={() => { setViewMode('live'); viewModeRef.current = 'live'; setLiveNotif(null); }}
            style={{ padding: '4px 14px', background: '#22c55e', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer', fontSize: 12 }}>
            Voir
          </button>
          <button onClick={() => setLiveNotif(null)} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: 16 }}>✕</button>
        </div>
      )}

      {/* ── Barre de filtres sur une ligne ── */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <button onClick={showAll}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 16px', border: 'none', borderRadius: 8, cursor: 'pointer',
            fontSize: 13, fontWeight: 500,
            background: !activeFilter && !activeUserFilter && !search && !requesterSearch ? '#6366f1' : '#f1f5f9',
            color: !activeFilter && !activeUserFilter && !search && !requesterSearch ? '#fff' : '#475569'
          }}>
          Tous
          <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 10, background: 'rgba(255,255,255,0.35)', color: 'inherit' }}>{stats?.total || 0}</span>
        </button>
        {Object.entries(USER_FILTERS).map(([key, cfg]) => (
          <button key={key} onClick={() => handleUserFilterClick(key)}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              padding: '8px 16px', border: 'none', borderRadius: 8, cursor: 'pointer',
              fontSize: 13, fontWeight: 500,
              background: activeUserFilter === key ? (key === 'vip' ? '#fef3c7' : '#6366f1') : '#f1f5f9',
              color: activeUserFilter === key ? (key === 'vip' ? '#92400e' : '#fff') : '#475569',
              borderWidth: key === 'vip' && activeUserFilter === key ? 1 : 0,
              borderStyle: 'solid',
              borderColor: key === 'vip' ? '#fde68a' : 'transparent'
            }}>
            {cfg.icon ? <span style={{ fontSize: 14 }}>{cfg.icon}</span> : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            )}
            {cfg.label}
            <span style={{
              fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 10,
              background: activeUserFilter === key ? 'rgba(255,255,255,0.35)' : '#fff',
              color: 'inherit'
            }}>{getUserCount(key)}</span>
          </button>
        ))}
        <button onClick={() => { const newVal = !showResolved; showResolvedRef.current = newVal; setShowResolved(newVal); setActiveFilter(null); setActiveUserFilter(null); setPage(1); loadData(null, null, 1, search, activeCategory, activeSubcategory, activeSoftware); }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '8px 16px', border: 'none', borderRadius: 8, cursor: 'pointer',
            fontSize: 13, fontWeight: 500, marginLeft: 8,
            background: showResolved ? '#f0fdf4' : '#f1f5f9',
            color: showResolved ? '#15803d' : '#475569'
          }}>
          {showResolved ? '🙈 Masquer clos & résolus' : '👁️ Voir clos & résolus'}
        </button>
        {['superadmin', 'admin', 'supervisor', 'superviseur'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
          <button onClick={() => { const newVal = !showRejected; showRejectedRef.current = newVal; setShowRejected(newVal); setActiveFilter(null); setActiveUserFilter(null); setPage(1); loadData(null, null, 1, search, activeCategory, activeSubcategory, activeSoftware); }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '8px 16px', border: 'none', borderRadius: 8, cursor: 'pointer',
              fontSize: 13, fontWeight: 500, marginLeft: 8,
              background: showRejected ? '#fef2f2' : '#f1f5f9',
              color: showRejected ? '#dc2626' : '#475569'
            }}>
            {showRejected ? '🙈 Masquer les rejetés' : '👁️ Voir les rejetés'}
          </button>
        )}

        {/* Live filter button */}
        <button onClick={() => {
          const next = !activeLiveFilter;
          setActiveLiveFilter(next);
          setActiveFilter(null);
          setActiveUserFilter(null);
          setPage(1);
          loadData(null, null, 1, search, activeCategory, activeSubcategory, activeSoftware);
        }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '8px 16px', border: activeLiveFilter ? '1.5px solid #86efac' : 'none',
            borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600,
            background: activeLiveFilter ? '#f0fdf4' : '#f1f5f9',
            color: activeLiveFilter ? '#15803d' : '#475569',
          }}>
          🟢 Live
        </button>

        <div style={{ flex: 1 }} />

        {/* Recherche */}
        <form onSubmit={runSearch} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher..." style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, width: 200, outline: 'none' }} />
          {/* Demandeur autocomplete */}
          <div style={{ position: 'relative' }}>
            <input value={requesterSearch} onChange={e => {
                const v = e.target.value;
                setRequesterSearch(v);
                // Saisie modifiée → le filtre sélectionné ne correspond plus : on le
                // retire (une seule fois) pour ne pas garder une liste filtrée.
                if (activeRequesterRef.current) {
                  setActiveRequester(null);
                  setPage(1);
                  loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
                }
                handleRequesterSearch(v);
              }} onKeyDown={requesterKeyDown} placeholder="🔍 Demandeur..." style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, width: 180, outline: 'none' }} />
            {requesterSearching && <div style={{ position: 'absolute', right: 8, top: 8, fontSize: 12, color: '#94a3b8' }}>⏳</div>}
            {requesterResults.length > 0 && (
              <div ref={requesterListRef} style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 100, maxHeight: 200, overflowY: 'auto' }}>
                {requesterResults.map((u, i) => (
                  <div key={u.username || u.email || i} data-idx={i}
                    onClick={() => selectRequester(u)}
                    onMouseEnter={() => setRequesterHighlight(i)}
                    style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid #f1f5f9', background: i === requesterHighlight ? '#eef2ff' : '#fff' }}>
                    <div style={{ fontWeight: 500 }}>{u.displayName || u.username}</div>
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>{u.email}{u.service ? ` · ${u.service}` : ''}</div>
                  </div>
                ))}
              </div>
            )}
            {requesterNoResult && !requesterSearching && requesterResults.length === 0 && (
              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.1)', zIndex: 100, padding: '8px 12px', fontSize: 13, color: '#94a3b8', fontStyle: 'italic' }}>
                Aucun résultat
              </div>
            )}
            {requesterSearch && (
              <button type="button" onClick={() => { setRequesterSearch(''); setRequesterResults([]); setRequesterNoResult(false); setActiveRequester(null); setPage(1); loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware); }} style={{ position: 'absolute', right: 8, top: 8, background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: 14 }}>×</button>
            )}
          </div>

          {categories.length > 0 && (
            <select
              value={activeCategory === 'none' ? 'none' : activeSubcategory ? `s${activeCategory}.${activeSubcategory}` : activeCategory ? `c${activeCategory}` : ''}
              onChange={e => {
                const v = e.target.value;
                if (!v) handleCategoryFilter(null, null);
                else if (v === 'none') handleCategoryFilter('none', null);
                else if (v[0] === 'c') handleCategoryFilter(parseInt(v.slice(1)), null);
                else { const [p, c] = v.slice(1).split('.'); handleCategoryFilter(parseInt(p), parseInt(c)); }
              }}
              style={{ padding: '7px 12px', border: `1px solid ${activeCategory ? '#6366f1' : '#e2e8f0'}`, borderRadius: 6, background: activeCategory ? '#eef2ff' : '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: activeCategory ? '#4f46e5' : '#64748b', outline: 'none', maxWidth: 240 }}>
              <option value="">📁 Catégorie</option>
              <option value="none">— Sans catégorie —</option>
              {categories.flatMap((cat: any) => [
                <option key={`c${cat.id}`} value={`c${cat.id}`}>{cat.name}</option>,
                ...((cat.children || []).map((sub: any) => (
                  <option key={`s${cat.id}.${sub.id}`} value={`s${cat.id}.${sub.id}`}>{'   └ '}{sub.name}</option>
                ))),
              ])}
            </select>
          )}
          {(activeCategory || activeSubcategory) && (
            <button type="button" onClick={() => handleCategoryFilter(null, null)} style={{ padding: '6px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fef2f2', color: '#ef4444', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>✕</button>
          )}
          {softwares.length > 0 && (
            <select value={activeSoftware || ''} onChange={e => handleSoftwareFilter(e.target.value ? parseInt(e.target.value) : null)}
              style={{ padding: '7px 12px', border: `1px solid ${activeSoftware ? '#0891b2' : '#e2e8f0'}`, borderRadius: 6, background: activeSoftware ? '#f0f9ff' : '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: activeSoftware ? '#0369a1' : '#64748b', outline: 'none' }}>
              <option value="">💾 Logiciel</option>
              {softwares.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {activeSoftware && (
            <button type="button" onClick={() => handleSoftwareFilter(null)} style={{ padding: '6px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fef2f2', color: '#ef4444', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>✕</button>
          )}
          {groups.length > 0 && (
            <select value={activeGroup || ''} onChange={e => handleGroupFilter(e.target.value ? parseInt(e.target.value) : null)}
              style={{ padding: '7px 12px', border: `1px solid ${activeGroup ? '#0d9488' : '#e2e8f0'}`, borderRadius: 6, background: activeGroup ? '#f0fdfa' : '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: activeGroup ? '#0f766e' : '#64748b', outline: 'none', maxWidth: 200 }}>
              <option value="">👥 Groupe</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
          {activeGroup && (
            <button type="button" onClick={() => handleGroupFilter(null)} style={{ padding: '6px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fef2f2', color: '#ef4444', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>✕</button>
          )}
          {technicians.length > 0 && (
            <select value={activeTechnician || ''} onChange={e => handleTechnicianFilter(e.target.value ? parseInt(e.target.value) : null)}
              style={{ padding: '7px 12px', border: `1px solid ${activeTechnician ? '#d97706' : '#e2e8f0'}`, borderRadius: 6, background: activeTechnician ? '#fffbeb' : '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: activeTechnician ? '#b45309' : '#64748b', outline: 'none', maxWidth: 200 }}>
              <option value="">🧑‍🔧 Technicien</option>
              {[...technicians]
                .sort((a: any, b: any) => (a.displayName || a.displayname || a.email || '').localeCompare(b.displayName || b.displayname || b.email || ''))
                .map((t: any) => {
                  const tid = t.user_id ?? t.id;
                  const tname = t.displayName || t.displayname || t.name || t.email || t.username || `#${tid}`;
                  return <option key={tid} value={tid}>{tname}</option>;
                })}
            </select>
          )}
          {activeTechnician && (
            <button type="button" onClick={() => handleTechnicianFilter(null)} style={{ padding: '6px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fef2f2', color: '#ef4444', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>✕</button>
          )}
          <select value={typeFilter} onChange={e => handleTypeFilter(e.target.value)}
            style={{ padding: '7px 12px', border: `1px solid ${typeFilter ? '#4f46e5' : '#e2e8f0'}`, borderRadius: 6, background: typeFilter ? '#eef2ff' : '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: typeFilter ? '#4338ca' : '#64748b', outline: 'none' }}>
            <option value="">🎫 Type : tous</option>
            <option value="1">🛠️ Incidents</option>
            <option value="2">📩 Demandes</option>
          </select>
          {typeFilter && (
            <button type="button" onClick={() => handleTypeFilter('')} style={{ padding: '6px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fef2f2', color: '#ef4444', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>✕</button>
          )}
          <button type="submit" style={{ padding: '8px 14px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: '#475569' }}>🔍</button>
        </form>

        {/* ── Filtres sauvegardés ── */}
        <div style={{ position: 'relative' }}>
          <button onClick={() => setShowFilterPanel(p => !p)}
            style={{ padding: '8px 14px', border: '1px solid ' + (showFilterPanel ? '#6366f1' : '#e2e8f0'), borderRadius: 8, background: showFilterPanel ? '#eef2ff' : '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: showFilterPanel ? '#4f46e5' : '#475569', display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            💾 Filtres
            {savedFilters.length > 0 && <span style={{ fontSize: 11, background: '#6366f1', color: '#fff', borderRadius: 10, padding: '1px 6px', fontWeight: 700 }}>{savedFilters.length}</span>}
          </button>
          {showFilterPanel && (
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 99 }} onClick={() => setShowFilterPanel(false)} />
              <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: 100, minWidth: 280, maxHeight: 400, overflowY: 'auto' }}>
                <div style={{ padding: '10px 12px', borderBottom: '1px solid #f1f5f9' }}>
                  <button onClick={() => { setShowFilterPanel(false); setShowSaveModal(true); }}
                    style={{ width: '100%', padding: '8px 12px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
                    + Enregistrer le filtre actuel
                  </button>
                </div>
                {savedFilters.length === 0 && (
                  <div style={{ padding: '16px 12px', color: '#94a3b8', fontSize: 13, textAlign: 'center' }}>Aucun filtre enregistré</div>
                )}
                {['global', 'personal'].map(scope => {
                  const group = savedFilters.filter(f => f.scope === scope);
                  if (group.length === 0) return null;
                  const canCreateGlobal = ['superadmin', 'admin'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim());
                  return (
                    <div key={scope}>
                      <div style={{ padding: '8px 12px 4px', fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        {scope === 'global' ? '🌐 Globaux' : '👤 Personnels'}
                      </div>
                      {group.map(f => (
                        <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderBottom: '1px solid #f8fafc' }}>
                          <button onClick={() => applyFilterSnap(f.filters)}
                            style={{ flex: 1, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: '#1e293b', padding: '2px 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {f.name}
                          </button>
                          {(f.created_by === user?.username || canCreateGlobal) && (
                            <button onClick={() => deleteSavedFilter(f)}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#cbd5e1', fontSize: 15, padding: '0 2px', flexShrink: 0 }}
                              title="Supprimer">✕</button>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

      </div>

      {/* ── Modale enregistrement filtre (portail → rendu dans document.body) ── */}
      {showSaveModal && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.45)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 28, width: 400, boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 16px', fontSize: 17, fontWeight: 700, color: '#1e293b' }}>Enregistrer le filtre</h3>
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 13, color: '#374151' }}>Nom</label>
              <input autoFocus value={saveFilterName} onChange={e => setSaveFilterName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') saveCurrentFilter(); if (e.key === 'Escape') setShowSaveModal(false); }}
                placeholder="Ex : Incidents critiques non assignés"
                style={{ width: '100%', padding: '9px 12px', border: '1px solid #d1d5db', borderRadius: 7, fontSize: 14, boxSizing: 'border-box' as const, outline: 'none' }} />
            </div>
            {['superadmin', 'admin'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
              <div style={{ marginBottom: 18 }}>
                <label style={{ display: 'block', fontWeight: 600, marginBottom: 6, fontSize: 13, color: '#374151' }}>Portée</label>
                <select value={saveFilterScope} onChange={e => setSaveFilterScope(e.target.value as 'personal' | 'global')}
                  style={{ width: '100%', padding: '9px 12px', border: '1px solid #d1d5db', borderRadius: 7, fontSize: 14 }}>
                  <option value="personal">👤 Personnel (moi uniquement)</option>
                  <option value="global">🌐 Global (tous les utilisateurs)</option>
                </select>
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowSaveModal(false)} style={{ padding: '9px 18px', border: '1px solid #e2e8f0', borderRadius: 7, background: '#fff', cursor: 'pointer', fontSize: 14 }}>Annuler</button>
              <button onClick={saveCurrentFilter} disabled={!saveFilterName.trim()}
                style={{ padding: '9px 18px', background: saveFilterName.trim() ? '#6366f1' : '#c7d2fe', color: '#fff', border: 'none', borderRadius: 7, cursor: saveFilterName.trim() ? 'pointer' : 'default', fontSize: 14, fontWeight: 600 }}>
                Enregistrer
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {activeFilter && (
        <div style={{marginBottom:12,fontSize:13,display:'flex',alignItems:'center',gap:8}}>
          <span style={{color:'#64748b'}}>Filtre :</span>
          <span style={{fontWeight:600,color:'#1e293b'}}>{activeFilter === 'resolved_on' ? (resolvedOnDate ? `Résolus le ${frDate(resolvedOnDate)}` : 'Résolus aujourd\u2019hui') : (KPI_FILTERS[activeFilter]?.label || activeFilter)}</span>
          <span style={{color:'#94a3b8',fontSize:12}}>({total} tickets)</span>
          <button onClick={() => handleFilterClick(activeFilter)} style={{padding:'2px 10px',border:'1px solid #e2e8f0',borderRadius:6,background:'#fff',cursor:'pointer',fontSize:12,color:'#ef4444'}}>✕ Effacer</button>
        </div>
      )}
      {/* ── Ligne unique de KPI avec sparklines ── */}
      {canViewKpi && (() => {
        const isAdmin = ['superadmin','admin'].includes((resolvedRole ?? user?.role ?? '').toLowerCase());

        const saveKpiConfig = async (keys: string[]) => {
          setSelectedKpis(keys);
          try {
            const token = localStorage.getItem('token');
            // Tous les KPI sont enregistrés, masqués compris : sans cela, un KPI
            // masqué était pris pour un KPI nouveau au rechargement et réaffiché.
            const hidden = ALL_KPI_KEYS.filter(k => !keys.includes(k));
            await axios.post('/api/tickets/dashboard/widgets', {
              widgets: [
                ...keys.map((k, i) => ({ widget_type: k, config: {}, position: i, is_visible: true })),
                ...hidden.map((k, i) => ({ widget_type: k, config: {}, position: keys.length + i, is_visible: false })),
              ]
            }, { headers: { Authorization: `Bearer ${token}` } });
          } catch (e: any) {
            console.error('[KPI] configuration non enregistrée :', e?.response?.data?.message || e?.message);
          }
        };

        const toggleKpi = (key: string) => {
          const next = selectedKpis.includes(key)
            ? selectedKpis.filter(k => k !== key)
            : [...selectedKpis, key];
          saveKpiConfig(next);
        };

        // Un filtre de liste est-il actif ? (pour afficher KPI filtrés + globaux)
        const hasActiveListFilters = !!(activeCategory || activeSubcategory || activeSoftware || activeGroup || activeTechnician || activeRequester || (search && search.trim()));

        // Sessions live par jour (l'API /dashboard/live-stats renvoie une série
        // sparse sur 30 jours : les jours sans session sont absents → 0).
        const liveDaily = new Map<string, number>(
          (liveStats?.daily || []).map((r: any) => [String(r.day), Number(r.count) || 0])
        );

        // Config unifiée : statuts + temps dans le même tableau
        const allCards = [
          { key: 'new',          label: 'Nouveaux',         color: '#0ea5e9', filterKey: 'new' as string|null,
            value: stats?.new || 0, histKey: 'new', fKey: 'new', flowKey: 'created_day', flowLabel: 'Créations par jour ouvré',
            sub: `${getTypeCounts('new').incident} inc · ${getTypeCounts('new').request} dem`,
            goodDown: true },
          { key: 'open',         label: 'Ouverts',          color: '#6366f1', filterKey: 'open' as string|null,
            value: stats?.open || 0, histKey: 'open', fKey: 'open',
            sub: `${getTypeCounts('open').incident} inc · ${getTypeCounts('open').request} dem`,
            goodDown: true },
          { key: 'in_progress',  label: 'En cours',         color: '#f59e0b', filterKey: 'in_progress',
            value: stats?.in_progress || 0, histKey: 'in_progress', fKey: 'in_progress',
            sub: `${getTypeCounts('in_progress').incident} inc · ${getTypeCounts('in_progress').request} dem`,
            goodDown: true },
          { key: 'waiting',      label: 'En attente',       color: '#f97316', filterKey: 'waiting',
            value: stats?.waiting || 0, histKey: 'waiting', fKey: 'waiting',
            sub: `${getTypeCounts('waiting').incident} inc · ${getTypeCounts('waiting').request} dem`,
            goodDown: true },
          { key: 'critical',     label: 'Critiques',        color: '#ef4444', filterKey: 'critical',
            value: stats?.critical_open || 0, histKey: 'critical_open', fKey: 'critical_open',
            sub: `${getTypeCounts('critical').incident} inc · ${getTypeCounts('critical').request} dem`,
            goodDown: true },
          { key: 'resolved',     label: 'Résolus',          color: '#22c55e', filterKey: 'resolved',
            value: stats?.resolved || 0, histKey: 'resolved', fKey: 'resolved', flowKey: 'resolved_day', flowLabel: 'Résolutions par jour ouvré',
            sub: `${getTypeCounts('resolved').incident} inc · ${getTypeCounts('resolved').request} dem`,
            goodDown: false },
          // Résolutions de la journée en cours (date_solved = aujourd'hui) :
          // même source que « X auj. » de la tuile Résolus, qui, elle, affiche
          // le stock de tickets au statut Résolu.
          { key: 'resolved_today', label: resolvedOnDate ? `Résolus le ${frDate(resolvedOnDate).slice(0, 5)}` : 'Résolus auj.',
            color: '#16a34a', filterKey: 'resolved_on',
            value: resolvedOnDate ? (resolvedOnStats?.date === resolvedOnDate ? resolvedOnStats.count : '…') : (dailyMetrics?.today_resolved ?? 0),
            histKey: null, flowKey: 'resolved_day', flowLabel: 'Résolutions par jour ouvré',
            sub: resolvedOnDate
              ? (resolvedOnStats?.date === resolvedOnDate ? `${resolvedOnStats.incidents} inc · ${resolvedOnStats.requests} dem` : 'chargement…')
              : 'résolutions du jour',
            // Répartition support (SSD, hors chef de service et agent hors N1) / autres.
            split: (() => {
              const d = resolvedOnDate || parisToday();
              return resolvedOnStats?.date === d && resolvedOnStats.ssd != null
                ? `(SSD : ${resolvedOnStats.ssd} / Autre : ${resolvedOnStats.other ?? 0})` : '';
            })(),
            goodDown: false },
          { key: 'closed',       label: 'Clos',             color: '#64748b', filterKey: 'closed',
            value: stats?.closed || 0, histKey: 'closed', fKey: 'closed', flowKey: 'closed_day', flowLabel: 'Clôtures par jour ouvré',
            sub: `${getTypeCounts('closed').incident} inc · ${getTypeCounts('closed').request} dem`,
            goodDown: false },
          { key: 'problems',     label: 'Problèmes',        color: '#7c3aed', filterKey: 'problems', onClick: () => handleFilterClick('problems'),
            value: stats?.problems || 0, histKey: 'problems', fKey: 'problems', sub: '', goodDown: true },
          { key: 'sla_breached', label: 'SLA dépassés',     color: '#ef4444', filterKey: 'sla_breached',
            value: stats?.sla_breached || 0, histKey: null, fKey: 'sla_breached',
            flowKey: 'sla_breached_day', flowLabel: 'Dépassements par jour ouvré',
            sub: `${stats?.sla_warning || 0} en alerte`, goodDown: true },
          { key: 'age',          label: 'Âge moy. ouverts', color: '#f97316', filterKey: null,
            value: (stats?.avg_age_open_seconds > 0) ? formatDuration(stats.avg_age_open_seconds) : '-',
            histKey: 'avg_age_open_seconds', sub: 'depuis création', goodDown: true, isTime: true },
          { key: 'wait_time',    label: 'Attente moy.',     color: '#f59e0b', filterKey: null,
            value: (stats?.avg_waiting_seconds_active > 0) ? formatDuration(stats.avg_waiting_seconds_active) : '-',
            histKey: 'avg_waiting_seconds_active', sub: 'tickets ayant attendu', goodDown: true, isTime: true },
          { key: 'resolve_time', label: 'Tps actif résolus',color: '#0891b2', filterKey: null,
            value: (stats?.avg_active_seconds_resolved_week > 0) ? formatDuration(stats.avg_active_seconds_resolved_week) : '-',
            histKey: 'avg_active_seconds_week',
            sub: `${stats?.resolved_week_count || 0} cette semaine`, goodDown: false, isTime: true },
          { key: 'live_chat',    label: 'Chat live',        color: '#22c55e', filterKey: null,
            value: liveStats?.active || 0, histKey: null,
            flowSource: 'live', flowLabel: 'Sessions par jour ouvré',
            sub: `${liveStats?.today || 0} aujourd'hui`, goodDown: false },
          // Téléphonie (supervision CCD) : une seule carte par centre — attente / libres + manqués du jour
          { key: 'ccd_live',     label: 'Appels : attente / libres · manqués', color: '#0284c7', filterKey: null, histKey: null,
            value: ccdKpi?.centres?.length ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {ccdKpi.centres.map(c => {
                  const petit = ccdKpi.centres.length > 1;
                  return (
                    <span key={c.groupeId} title={`${c.groupe} : ${c.enAttente} appel(s) en attente, ${c.libres} poste(s) libre(s) · ${c.manques} non répondu(s) aujourd'hui (dont ${c.perdus} perdu(s) en file, ${c.debordement} en débordement)`}>
                      <span style={{ fontSize: petit ? 15 : 22, fontWeight: 700, color: c.enAttente > 0 && c.libres === 0 ? '#dc2626' : '#0284c7' }}>{c.enAttente} / {c.libres}</span>
                      <span style={{ fontSize: petit ? 12 : 15, fontWeight: 700, color: '#b91c1c', marginLeft: 8 }}>· {c.manques} manqué{c.manques > 1 ? 's' : ''}</span>
                      {petit && <span style={{ fontSize: 10, fontWeight: 600, color: '#64748b' }}> {c.groupe}</span>}
                    </span>
                  );
                })}
              </div>
            ) : '-',
            sub: !ccdKpi ? 'supervision indisponible' : `${ccdKpi.centres.length === 1 ? ccdKpi.centres[0].groupe + ' · ' : ''}attente / libres · manqués auj. · ${ccdKpi.actif ? 'temps réel' : 'collecte arrêtée'}`, goodDown: true },
        ];

        const visibleCards = allCards.filter(c => selectedKpis.includes(c.key));
        const hiddenCards = allCards.filter(c => !selectedKpis.includes(c.key));

        const LIVE_TECH_ROLES = ['superadmin','admin','supervisor','superviseur','technician','tech'];
        const isLiveTech = LIVE_TECH_ROLES.includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim());

        return (
          <div style={{ marginBottom: 24 }}>
            {/* En-tête avec bouton config */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Indicateurs {selectedKpis.length < allCards.length && `(${selectedKpis.length}/${allCards.length})`}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                {['superadmin', 'superadmins', 'admin', 'supervisor', 'superviseur'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
                  <button onClick={() => setShowKpiConfig(!showKpiConfig)}
                    style={{ padding: '4px 12px', border: '1px solid #e2e8f0', borderRadius: 6, background: showKpiConfig ? '#eef2ff' : '#fff', cursor: 'pointer', fontSize: 11, fontWeight: 600, color: '#6366f1' }}>
                    {showKpiConfig ? '✓ Terminé' : 'Configurer les KPI'}
                  </button>
                )}
              </div>
            </div>

            {/* Panneau de configuration KPI */}
            {showKpiConfig && (
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 16px', marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 8 }}>
                  Afficher / masquer les indicateurs
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {allCards.map(c => {
                    const active = selectedKpis.includes(c.key);
                    return (
                      <button key={c.key} onClick={() => toggleKpi(c.key)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 5,
                          padding: '5px 12px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                          border: `1.5px solid ${active ? c.color : '#e2e8f0'}`,
                          background: active ? `${c.color}15` : '#fff',
                          color: active ? c.color : '#94a3b8',
                          cursor: 'pointer', transition: 'all 0.15s',
                        }}>
                        {active ? '✓' : '+'} {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Grille de cartes */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(148px, 1fr))', gap: 10 }}>
              {visibleCards.map(card => {
                // ── Tuiles à flux journalier (Nouveaux / Résolus / Clos / SLA /
                // Chat live) ──────────────────────────────────────────────────
                // La courbe représente le nombre d'événements de CHAQUE JOUR
                // ouvré (créations, résolutions, clôtures, dépassements SLA,
                // sessions live), sur les 14 derniers jours ouvrés — et non plus
                // un stock cumulé.
                // La journée en cours est écartée : elle est incomplète (un
                // ticket résolu à 9 h ferait chuter la courbe toute la journée) ;
                // sa valeur reste lisible dans le bandeau « X auj. | moy » sous
                // la tuile.
                const flowKey = (card as any).flowKey as string | undefined;
                const flowSource = (card as any).flowSource as 'live' | undefined;
                const isFlow = !!flowKey || flowSource === 'live';
                // Valeur d'une ligne de la série : colonne de la série KPI, ou
                // série journalière de /dashboard/live-stats (sessions live).
                const flowValue = (row: any): number => flowSource === 'live'
                  ? (liveDaily.get(row.snapshot_date) || 0)
                  : (flowKey ? (row[flowKey] || 0) : 0);
                // La série se termine par « aujourd'hui » (date Paris côté DB).
                const todaySnapshot = kpiHistory[kpiHistory.length - 1]?.snapshot_date;
                const flowRows = isFlow
                  ? kpiHistory
                      .filter(r => isBusinessDay(r))
                      .filter(r => r.snapshot_date !== todaySnapshot)
                      .slice(-FLOW_SPARK_DAYS)
                  : [];
                const sparkData = isFlow
                  ? flowRows.map(r => ({ v: flowValue(r), d: formatKpiDate(r.snapshot_date) }))
                  : kpiHistory.map(r => ({ v: (card.histKey ? r[card.histKey] : 0) || 0, d: formatKpiDate(r.snapshot_date) }));
                // Bornes de la courbe : elles définissent la période de référence
                // annoncée dans les infobulles (elle est nommée, sinon
                // « au début de la période » reste ambigu).
                const dFirst  = sparkData[0]?.d;
                const dLast   = sparkData[sparkData.length - 1]?.d;
                const nbJours = sparkData.length;

                // ── Pastille de tendance ───────────────────────────────────────
                // Flux : total des 7 derniers jours ouvrés vs total des 7 jours
                // ouvrés précédents (période fixe, robuste au bruit d'une journée).
                // Stock : dernière valeur vs première valeur de la période.
                let delta = 0;
                let deltaPct = 0;
                let trendTitle = '';
                if (isFlow) {
                  const sumFlow = (rows: any[]) => rows.reduce((s, r) => s + flowValue(r), 0);
                  const cur  = sumFlow(flowRows.slice(-FLOW_TREND_DAYS));
                  const prev = sumFlow(flowRows.slice(-FLOW_TREND_DAYS * 2, -FLOW_TREND_DAYS));
                  delta = cur - prev;
                  deltaPct = prev > 0 ? Math.round(Math.abs(delta) / prev * 100) : 0;
                  trendTitle = `${cur} sur les ${FLOW_TREND_DAYS} derniers jours ouvrés, ${prev} sur les ${FLOW_TREND_DAYS} jours ouvrés précédents`;
                } else {
                  const first = sparkData[0]?.v ?? 0;
                  const last  = sparkData[sparkData.length - 1]?.v ?? 0;
                  delta = last - first;
                  deltaPct = first > 0 ? Math.round(Math.abs(delta) / first * 100) : 0;
                  const isDurationCard = card.key === 'age' || card.key === 'wait_time' || card.key === 'resolve_time';
                  const fmt = (v: number) => isDurationCard ? formatDuration(v) : String(v);
                  const unit = isDurationCard ? '' : ' ticket(s)';
                  trendTitle = dFirst
                    ? `${fmt(last)} (dernier point)${unit}, ${fmt(first)} au ${dFirst}${isDurationCard ? '' : unit} — sur les ${nbJours} derniers jours calendaires`
                    : `${fmt(last)} (dernier point)${unit}, ${fmt(first)} au début de la période${isDurationCard ? '' : unit} — sur les ${nbJours} derniers jours calendaires`;
                }
                const trendColor = delta === 0 ? '#94a3b8'
                  : (card.goodDown ? (delta < 0 ? '#22c55e' : '#ef4444')
                                   : (delta > 0 ? '#22c55e' : '#ef4444'));
                const trendIcon = delta === 0 ? '→' : delta > 0 ? '↑' : '↓';
                const isActive = card.filterKey && activeFilter === card.filterKey;
                // Description de la courbe (plage couverte) : « flux » = jours
                // ouvrés, « stock » = jours calendaires.
                const flowRange = flowRows.length
                  ? `${formatKpiDate(flowRows[0].snapshot_date)} → ${formatKpiDate(flowRows[flowRows.length - 1].snapshot_date)}`
                  : '';
                const sparkTitle = isFlow
                  ? `${(card as any).flowLabel || `${card.label} par jour ouvré`} (${flowRange})`
                  : (dFirst && dLast ? `Évolution sur les ${nbJours} derniers jours (${dFirst} → ${dLast})` : undefined);

                // Tuiles « durée » (Âge moy. ouverts / Attente moy.) : la
                // sparkline est remplacée par la répartition en 5 tranches.
                // L'âge porte sur les tickets ouverts (1,2,3) ; l'attente sur
                // les tickets actifs ayant déjà attendu (1-4, attente cumulée),
                // soit exactement la population de la moyenne affichée.
                const isBucketCard = card.key === 'age' || card.key === 'wait_time';
                const bucketValues = isBucketCard
                  ? (card.key === 'age' ? durationBuckets?.age : durationBuckets?.waiting)
                  : null;
                const bucketData = bucketValues
                  ? [
                      { label: '0-1j',   v: bucketValues[0] || 0, color: '#22c55e' },
                      { label: '1-7j',   v: bucketValues[1] || 0, color: '#84cc16' },
                      { label: '7-30j',  v: bucketValues[2] || 0, color: '#f59e0b' },
                      { label: '1-3m',   v: bucketValues[3] || 0, color: '#f97316' },
                      { label: '>3m',    v: bucketValues[4] || 0, color: '#ef4444' },
                    ]
                  : [];
                const bucketTotal = bucketData.reduce((sum, b) => sum + b.v, 0);
                const bucketTitle = bucketData.length
                  ? `${card.key === 'age' ? 'Âge des tickets ouverts' : 'Attente cumulée des tickets ayant attendu'} — `
                    + bucketData.map(b => `${b.label}: ${b.v}`).join(' · ')
                    + ` (${bucketTotal} ticket${bucketTotal > 1 ? 's' : ''})`
                  : undefined;

                return (
                  <div key={card.key}
                    onClick={card.onClick || (card.filterKey ? () => handleFilterClick(card.filterKey as string) : undefined)}
                    title={isBucketCard ? bucketTitle : sparkTitle}
                    style={{
                      background: '#fff', border: `1px solid ${isActive ? card.color : '#e2e8f0'}`,
                      borderRadius: 12, padding: '12px 14px',
                      cursor: card.filterKey ? 'pointer' : 'default',
                      boxShadow: isActive ? `0 0 0 2px ${card.color}33` : 'none',
                      display: 'flex', flexDirection: 'column', gap: 0,
                      position: 'relative', overflow: 'hidden',
                    }}>
                    {/* Sparkline en fond (tuiles hors durée) */}
                    {!isBucketCard && sparkData.length >= 2 && (
                      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 44, opacity: 0.18, pointerEvents: 'none' }}>
                        <ResponsiveContainer width="100%" height={44}>
                          <LineChart data={sparkData} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                            <Line type="monotone" dataKey="v" stroke={card.color} strokeWidth={2} dot={false} isAnimationActive={false} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                    {/* Contenu au premier plan */}
                    <div style={{ position: 'relative', zIndex: 1 }}>
                      {/* En-tête label + trend */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.4px' }}>{card.label}</span>
                          {card.key === 'resolved_today' && (
                            <button type="button" title="Voir les résolus à une autre date"
                              onClick={e => { e.stopPropagation(); setShowResolvedDatePicker(v => !v); }}
                              style={{ border: 'none', background: resolvedOnDate ? '#dcfce7' : 'transparent', borderRadius: 4, padding: 2, cursor: 'pointer', color: resolvedOnDate ? '#16a34a' : '#94a3b8', display: 'flex' }}>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                            </button>
                          )}
                        </span>
                        {sparkData.length > 1 && (
                          <span title={trendTitle || undefined} style={{ fontSize: 10, fontWeight: 700, color: trendColor }}>
                            {trendIcon}{deltaPct > 0 ? ` ${deltaPct}%` : ''}
                          </span>
                        )}
                      </div>
                      {card.key === 'resolved_today' && showResolvedDatePicker && (
                        <div onClick={e => e.stopPropagation()}
                          style={{ display: 'flex', alignItems: 'center', gap: 4, margin: '2px 0 4px', flexWrap: 'wrap' }}>
                          <input type="date" value={resolvedOnDate || parisToday()} max={parisToday()}
                            onChange={e => changeResolvedOnDate(e.target.value)}
                            style={{ fontSize: 11, padding: '1px 4px', border: '1px solid #cbd5e1', borderRadius: 4, maxWidth: 120 }} />
                          {resolvedOnDate && (
                            <button type="button" onClick={() => changeResolvedOnDate(null)} title="Revenir à aujourd'hui"
                              style={{ fontSize: 10, border: '1px solid #e2e8f0', background: '#fff', borderRadius: 4, padding: '1px 5px', cursor: 'pointer', color: '#475569' }}>
                              Auj.
                            </button>
                          )}
                        </div>
                      )}
                      {/* Valeur principale (filtrée en gros + global en repère si filtre actif) */}
                      {(() => {
                        const hasFiltered = hasActiveListFilters && stats?.filtered && (card as any).fKey;
                        const fVal = hasFiltered ? (stats.filtered[(card as any).fKey] ?? 0) : null;
                        if (hasFiltered) {
                          return (
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                              <span style={{ fontSize: 24, fontWeight: 800, color: card.color, lineHeight: 1.1 }}>{fVal}</span>
                              <span style={{ fontSize: 13, fontWeight: 600, color: '#94a3b8' }} title="Total global (tous filtres ignorés)">/ {card.value}</span>
                            </div>
                          );
                        }
                        return <span style={{ fontSize: 24, fontWeight: 800, color: card.color, lineHeight: 1.1 }}>{card.value}</span>;
                      })()}
                      {card.sub && <div style={{ fontSize: 10, color: '#a1a1aa', marginTop: 2 }}>{card.sub}</div>}
                      {(card as any).split && (
                        <div title="Auteur de la résolution — SSD : groupe Support et Déploiement, hors F. Plichart et M. Badoud ; Autre : tous les autres (auteur inconnu compris)"
                          style={{ fontSize: 10, color: '#475569', fontWeight: 600, marginTop: 1 }}>{(card as any).split}</div>
                      )}
                      {dailyMetrics && (card.key === 'open' || card.key === 'in_progress' || card.key === 'waiting' || card.key === 'resolved' || card.key === 'resolved_today' || card.key === 'closed') && (() => {
                        // « X auj. » et « moy. » portent toujours sur le même flux :
                        // créations (Ouverts), passages en En cours, passages en
                        // En attente, résolutions (Résolus), clôtures (Clos).
                        const dayKey = card.key === 'open' ? 'today_created'
                                     : card.key === 'in_progress' ? 'today_in_progress'
                                     : card.key === 'waiting' ? 'today_waiting'
                                     : (card.key === 'resolved' || card.key === 'resolved_today') ? 'today_resolved'
                                     : card.key === 'closed' ? 'today_closed' : null;
                        const avgKey = card.key === 'open' ? 'avg_created_60d'
                                     : card.key === 'in_progress' ? 'avg_in_progress_60d'
                                     : card.key === 'waiting' ? 'avg_waiting_60d'
                                     : (card.key === 'resolved' || card.key === 'resolved_today') ? 'avg_resolved_60d'
                                     : card.key === 'closed' ? 'avg_closed_60d' : null;
                        // « Résolus auj. » sur une autre date : on compare le compte de cette date.
                        const todayVal = card.key === 'resolved_today' && resolvedOnDate
                          ? (resolvedOnStats?.date === resolvedOnDate ? resolvedOnStats.count : 0)
                          : (dayKey ? dailyMetrics[dayKey] || 0 : 0);
                        const avgVal = avgKey ? dailyMetrics[avgKey] || 0 : 0;
                        // La moyenne porte sur les jours ouvrés de la fenêtre de
                        // référence (les week-ends n'ont pas de flux, les inclure
                        // ferait annoncer une normale sous-estimée d'un tiers).
                        // L'affichage annonce la période — « moy 2 mois » — et non
                        // un compte de jours, qui prête à confusion ; le détail
                        // reste disponible au survol.
                        const bizDays = dailyMetrics.biz_days_count || 0;
                        const windowDays = dailyMetrics.window_days || 60;
                        const months = Math.max(1, Math.round(windowDays / 30));
                        const avgLabel = months > 1 ? `moy ${months} mois` : `moy ${windowDays} j`;
                        const avgTitle = `Moyenne journalière sur les ${bizDays} jours ouvrés des ${windowDays} derniers jours`;
                        if (!avgVal) {
                          // Aucune donnée sur la période : inutile d'annoncer un
                          // écart de 0 (0 %) qui ferait croire à une mesure.
                          return (
                            <div title={avgTitle} style={{ fontSize: 9, color: '#94a3b8', marginTop: 2, paddingTop: 2, borderTop: '1px solid #f1f5f9' }}>
                              <div>{card.key === 'resolved_today' ? `${avgLabel}: –/jour` : <>{todayVal} auj. | {avgLabel}: –/jour</>}</div>
                            </div>
                          );
                        }
                        const diff = todayVal - avgVal;
                        const diffPct = Math.round((diff / avgVal) * 100);
                        const diffColor = diff === 0 ? '#94a3b8' : (card.goodDown ? (diff < 0 ? '#22c55e' : '#ef4444') : (diff > 0 ? '#22c55e' : '#ef4444'));
                        return (
                          <div title={avgTitle} style={{ fontSize: 9, color: '#94a3b8', marginTop: 2, paddingTop: 2, borderTop: '1px solid #f1f5f9' }}>
                            <div>{card.key === 'resolved_today' ? `${avgLabel}: ${avgVal}/jour` : <>{todayVal} auj. | {avgLabel}: {avgVal}/jour</>}</div>
                            <div style={{ color: diffColor, fontWeight: 600 }}>{diff > 0 ? '+' : ''}{diff} ({diffPct > 0 ? '+' : ''}{diffPct}%)</div>
                          </div>
                        );
                      })()}
                      {/* Répartition en 5 tranches (tuiles durée) */}
                      {isBucketCard && bucketData.length > 0 && (
                        <div style={{ marginTop: 8, height: 54, display: 'flex', alignItems: 'flex-end', gap: 3 }} title={bucketTitle}>
                          {bucketData.map((b, i) => {
                            const total = bucketTotal || 1;
                            const h = Math.max(b.v > 0 ? 4 : 2, Math.round((b.v / total) * 36));
                            return (
                              <div key={i} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                                <div style={{ fontSize: 7, fontWeight: 700, color: '#475569', lineHeight: 1 }}>{b.v}</div>
                                <div style={{ width: '100%', height: h, background: b.color, borderRadius: '2px 2px 0 0', opacity: 0.9 }} />
                                <div style={{ fontSize: 6, color: '#94a3b8', lineHeight: 1, whiteSpace: 'nowrap' }}>{b.label}</div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

          </div>
        );
      })()}

      {/* ── Barre d'onglets + Live chat ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <div className="view-tabs">
          <button className={`view-tab ${viewMode === 'table' ? 'active' : ''}`} onClick={() => { setViewMode('table'); viewModeRef.current = 'table'; setSelectedInboxId(null); if (showResolved) { setShowResolved(false); showResolvedRef.current = false; } loadData(null, null, 1, search, activeCategory, activeSubcategory, activeSoftware); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{verticalAlign:'middle',marginRight:4}}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
            Tableau
          </button>
          <button className={`view-tab ${viewMode === 'kanban' ? 'active' : ''}`} onClick={() => { setViewMode('kanban'); viewModeRef.current = 'kanban'; setSelectedInboxId(null); if (!showResolved) { setShowResolved(true); showResolvedRef.current = true; } loadData(null, null, 1, search, activeCategory, activeSubcategory, activeSoftware); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{verticalAlign:'middle',marginRight:4}}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>
            Kanban
          </button>
          <button className={`view-tab ${viewMode === 'inbox' ? 'active' : ''}`} onClick={() => { setViewMode('inbox'); viewModeRef.current = 'inbox'; if (!showResolved) { setShowResolved(true); showResolvedRef.current = true; } setSelectedInboxId(null); loadData(null, null, 1, search, activeCategory, activeSubcategory, activeSoftware); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{verticalAlign:'middle',marginRight:4}}><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 12h7l2-3 2 6 2-3h7"/></svg>
            Boîte
          </button>
          {['superadmin','admin','supervisor','superviseur','technician','technician','tech'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim()) && (
            <button
              className={`view-tab ${viewMode === 'live' ? 'active' : ''}`}
              onClick={() => { setViewMode('live'); viewModeRef.current = 'live'; }}
              style={{ position: 'relative' }}
            >
              🟢 Live
              {liveNotif && liveNotif.count > 0 && (
                <span style={{
                  position: 'absolute', top: 2, right: 2,
                  width: 8, height: 8, borderRadius: '50%',
                  background: '#ef4444', border: '1.5px solid #fff',
                }} />
              )}
            </button>
          )}
        </div>

        {revalidating && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#64748b' }} aria-live="polite">
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#6366f1' }} />
            Mise à jour en arrière-plan…
          </span>
        )}

        {/* ── Tri ── */}
        <select value={SORT_OPTIONS.findIndex(o => o.sortKey === sortKey && o.sortDir === sortDir)}
          onChange={e => {
            const idx = parseInt(e.target.value);
            const opt = SORT_OPTIONS[idx];
            if (!opt) return;
            sortKeyRef.current = opt.sortKey;
            sortDirRef.current = opt.sortDir;
            setSortKey(opt.sortKey);
            setSortDir(opt.sortDir);
            setPage(1);
            loadData(activeFilter, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware);
          }}
          style={{
            padding: '7px 12px', border: `1px solid ${sortKey !== 'date_creation' || sortDir !== 'desc' ? '#6366f1' : '#e2e8f0'}`,
            borderRadius: 6, background: sortKey !== 'date_creation' || sortDir !== 'desc' ? '#eef2ff' : '#fff',
            cursor: 'pointer', fontSize: 12, fontWeight: 600,
            color: sortKey !== 'date_creation' || sortDir !== 'desc' ? '#4f46e5' : '#64748b',
            outline: 'none',
          }}>
          {SORT_OPTIONS.map((o, i) => (
            <option key={o.label} value={i}>{o.label}</option>
          ))}
        </select>

        {/* Live chat compact à droite */}
        {liveStats && (() => {
          const isLiveTech = ['superadmin','admin','supervisor','superviseur','technician','tech'].includes((resolvedRole ?? user?.role ?? '').toLowerCase().trim());
          if (!isLiveTech) return null;
          return (
            <div onClick={() => { setViewMode('live'); viewModeRef.current = 'live'; }}
              style={{
                marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12,
                background: '#fff', border: `1.5px solid ${liveStats.active > 0 ? '#86efac' : '#e2e8f0'}`,
                borderRadius: 10, padding: '6px 14px', cursor: 'pointer',
                boxShadow: liveStats.active > 0 ? '0 0 0 2px rgba(34,197,94,0.12)' : 'none',
              }}>
              <span style={{
                width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
                background: liveStats.active > 0 ? '#22c55e' : '#94a3b8',
                boxShadow: liveStats.active > 0 ? '0 0 0 3px rgba(34,197,94,0.25)' : 'none',
              }} />
              <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.3px' }}>Chat</span>
              <span style={{ fontSize: 14, fontWeight: 800, color: liveStats.active > 0 ? '#22c55e' : '#94a3b8' }}>{liveStats.active}</span>
              <span style={{ fontSize: 10, color: '#94a3b8' }}>Auj.</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#6366f1' }}>{liveStats.today}</span>
              <span style={{ fontSize: 10, color: '#94a3b8' }}>Sem.</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#8b5cf6' }}>{liveStats.this_week}</span>
            </div>
          );
        })()}

        {/* Boutons admin KPI */}
        {canViewKpi && ['superadmin','admin'].includes((resolvedRole ?? user?.role ?? '').toLowerCase()) && (
          <>
            <button disabled={!!kpiActionLoading} onClick={async () => {
              setKpiActionLoading('snapshot');
              try {
                const token = localStorage.getItem('token');
                await axios.post('/api/tickets/dashboard/kpi-snapshot/run', {}, { headers: { Authorization: `Bearer ${token}` } });
                loadKpiHistory(kpiDays);
              } catch { /**/ } finally { setKpiActionLoading(null); }
            }} style={{ fontSize: 11, padding: '4px 10px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', color: '#475569', opacity: kpiActionLoading ? 0.5 : 1 }}>
              {kpiActionLoading === 'snapshot' ? '⏳' : '📸'} Snapshot
            </button>
            <button disabled={!!kpiActionLoading} onClick={async () => {
              setKpiActionLoading('backfill');
              try {
                const token = localStorage.getItem('token');
                await axios.post(`/api/tickets/dashboard/kpi-backfill?days=${kpiDays}`, {}, { headers: { Authorization: `Bearer ${token}` } });
                loadKpiHistory(kpiDays);
              } catch { /**/ } finally { setKpiActionLoading(null); }
            }} style={{ fontSize: 11, padding: '4px 10px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', color: '#7c3aed', opacity: kpiActionLoading ? 0.5 : 1 }}>
              {kpiActionLoading === 'backfill' ? '⏳' : '🔄'} Rétro-calculer
            </button>
          </>
        )}
      </div>

      {viewMode === 'live' ? (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 24 }}>
          <div style={{ marginBottom: 14 }}>
            <button
              onClick={() => { setViewMode('table'); viewModeRef.current = 'table'; loadData(null, activeUserFilter, 1, search, activeCategory, activeSubcategory, activeSoftware); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#475569' }}
            >
              🏠 Retour aux tickets
            </button>
          </div>
          <LiveSessionsPanel />
        </div>
      ) : viewMode === 'table' ? (
        <TicketList
          tickets={tickets}
          loading={loading}
          sortKey={sortKey}
          sortDir={sortDir}
          onSort={handleSort}
          categories={categories}
          activeCategory={typeof activeCategory === 'number' ? activeCategory : null}
          activeSubcategory={activeSubcategory}
          onCategoryFilter={handleCategoryFilter}
          activeFilter={activeFilter}
        />
      ) : viewMode === 'kanban' ? (
        <TicketKanban
          tickets={tickets}
          loading={loading}
          total={total}
          totalPages={totalPages}
          page={page}
          onPageChange={goToPage}
          onRefresh={() => loadData(activeFilter, activeUserFilter, page, search, activeCategory, activeSubcategory, activeSoftware)}
        />
      ) : (
        <TicketInbox
          baseParams={inboxParams}
          selectedId={selectedInboxId}
          onTicketClick={setSelectedInboxId}
        />
      )}

      {viewMode !== 'inbox' && viewMode !== 'live' && (
      <div className="pagination">
        <button disabled={page <= 1} onClick={() => goToPage(page - 1)}>←</button>
        {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
          let p: number;
          if (totalPages <= 7) {
            p = i + 1;
          } else if (page <= 4) {
            p = i + 1;
          } else if (page >= totalPages - 3) {
            p = totalPages - 6 + i;
          } else {
            p = page - 3 + i;
          }
          return (
            <button key={p} className={page === p ? 'active' : ''} onClick={() => goToPage(p)}>{p}</button>
          );
        })}
        <button disabled={page >= totalPages} onClick={() => goToPage(page + 1)}>→</button>
        <span className="info">{total} tickets · page {page}/{totalPages}</span>
      </div>
      )}
    </div>

    {/* ── Modale Récupérer GLPI : avertissement + sauvegarde + progression ── */}
    {showResetModal && (
      <div style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}>
        <div style={{
          background: '#fff', borderRadius: 14, width: 'min(560px, 100%)',
          boxShadow: '0 20px 60px rgba(0,0,0,0.3)', overflow: 'hidden',
        }}>
          {/* En-tête */}
          <div style={{ padding: '18px 24px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 22 }}>⚠️</span>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#7c2d12' }}>
              Récupérer GLPI — Réinitialisation complète
            </h3>
          </div>

          <div style={{ padding: 24 }}>
            {/* Phase 1 : confirmation */}
            {!resetRunning && !(resetProgress && resetProgress.active === false) && (
              <>
                <div style={{
                  background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10,
                  padding: '12px 14px', color: '#991b1b', fontSize: 14, lineHeight: 1.5, marginBottom: 16,
                }}>
                  Cette opération <strong>efface définitivement</strong> tous les tickets, suivis,
                  observateurs, assignations, historiques, pièces jointes, liens, groupes/problèmes
                  et <strong>chats live</strong> du hub, puis réimporte tout depuis GLPI.
                  La base tickets devient un miroir exact de GLPI.
                  <br /><br />
                  La configuration (rôles, catégories, SLA, modèles, règles) et le niveau du
                  collecteur mail sont conservés.
                </div>

                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: 14, color: '#334155' }}>
                  <input
                    type="checkbox"
                    checked={backupBeforeReset}
                    onChange={(e) => setBackupBeforeReset(e.target.checked)}
                    style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer' }}
                  />
                  <span>
                    <strong>Effectuer une sauvegarde complète avant la réinitialisation</strong>
                    <br />
                    <span style={{ color: '#64748b', fontSize: 13 }}>
                      Sauvegarde globale (SQLite + PostgreSQL + fichiers), comme dans Sécurité &amp; Sauvegarde.
                      Recommandé — peut prendre plusieurs minutes.
                    </span>
                  </span>
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
                  <button
                    onClick={() => { setShowResetModal(false); setResetProgress(null); }}
                    style={{
                      padding: '10px 18px', border: '1px solid #cbd5e1', borderRadius: 8,
                      background: '#fff', color: '#475569', fontWeight: 600, fontSize: 14, cursor: 'pointer',
                    }}>
                    Annuler
                  </button>
                  <button
                    onClick={startGlpiReset}
                    style={{
                      padding: '10px 18px', border: 'none', borderRadius: 8,
                      background: '#dc2626', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                    }}>
                    Réinitialiser
                  </button>
                </div>
              </>
            )}

            {/* Phase 2 : progression */}
            {resetRunning && (
              <>
                <p style={{ margin: '0 0 14px', fontSize: 14, color: '#334155', minHeight: 20 }}>
                  {resetProgress?.message || 'Traitement en cours…'}
                </p>
                <div style={{ background: '#e2e8f0', borderRadius: 999, height: 12, overflow: 'hidden' }}>
                  <div style={{
                    width: `${Math.max(3, resetProgress?.percent || 0)}%`, height: '100%',
                    background: 'linear-gradient(90deg, #7c3aed, #a855f7)', borderRadius: 999,
                    transition: 'width 0.4s ease',
                  }} />
                </div>
                <div style={{ textAlign: 'right', marginTop: 6, fontSize: 13, fontWeight: 700, color: '#7c3aed' }}>
                  {resetProgress?.percent || 0}%
                </div>
              </>
            )}

            {/* Phase 3 : résultat / erreur */}
            {!resetRunning && resetProgress && resetProgress.active === false && (
              <>
                <div style={{
                  background: resetProgress.error ? '#fef2f2' : '#f0fdf4',
                  border: `1px solid ${resetProgress.error ? '#fecaca' : '#bbf7d0'}`,
                  borderRadius: 10, padding: '12px 14px',
                  color: resetProgress.error ? '#991b1b' : '#166534', fontSize: 14, lineHeight: 1.5,
                }}>
                  <strong>{resetProgress.error ? '❌ Échec' : '✅ Terminé'}</strong>
                  <br />
                  {resetProgress.message}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24 }}>
                  <button
                    onClick={() => { setShowResetModal(false); setResetProgress(null); }}
                    style={{
                      padding: '10px 18px', border: 'none', borderRadius: 8,
                      background: '#7c3aed', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                    }}>
                    Fermer
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    )}
    {/* ── Modal Actions ─────────────────────────────── */}
    {showAutoActions && createPortal(
      <div
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 2100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div style={{ background: '#fff', borderRadius: 16, width: 540, maxWidth: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>

          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '20px 24px 16px', borderBottom: '1px solid #f1f5f9' }}>
            {aaStep > 0 && (
              <button onClick={() => { setAaStep((aaStep === 4 || aaStep === 5) ? 0 : aaStep - 1); setAaError(''); setAaSuccess(''); setAaAdWarning(''); setAaShowSettings(false); }}
                style={{ background: 'none', border: '1px solid #e2e8f0', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 14, color: '#475569' }}>
                ← Retour
              </button>
            )}
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 16, color: '#0f172a' }}>
                {aaStep === 0 ? '⚡ Actions' : aaStep === 1 ? '🔑 Renouveler mot de passe par SMS' : aaStep === 2 ? '📱 Confirmation et envoi' : aaStep === 4 ? '🛡️ Analyse mail' : aaStep === 5 ? '🔐 Changement de mot de passe' : '🔁 Activer / Désactiver un compte AD'}
              </div>
              {aaStep === 1 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Sélectionnez le bénéficiaire</div>}
              {aaStep === 2 && aaSelected && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{aaSelected.prenom || ''} {aaSelected.nom}</div>}
              {aaStep === 4 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Détection de compromission d'une boîte mail</div>}
              {aaStep === 5 && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Recherche AD + création d'un ticket résolu</div>}
            </div>
            <button onClick={() => { setShowAutoActions(false); setAaStep(0); setAaShowSettings(false); setAaAdWarning(''); }}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: '#94a3b8', lineHeight: 1 }}>✕</button>
          </div>

          <div style={{ overflowY: 'auto', padding: '20px 24px', flex: 1 }}>

            {/* ── Étape 0 : liste des actions ── */}
            {aaStep === 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={{ margin: '0 0 4px', fontSize: 13, color: '#64748b' }}>Sélectionnez une action à exécuter.</p>
                <button onClick={async () => {
                  setAaStep(1); setAaBenefLoading(true); setAaError(''); setAaShowSettings(false);
                  try {
                    const tk = localStorage.getItem('token');
                    const r = await axios.get('/api/tickets/auto-actions/beneficiaires', { headers: { Authorization: `Bearer ${tk}` } });
                    setAaBeneficiaires(r.data || []);
                  } catch { setAaError('Impossible de charger la liste des bénéficiaires.'); }
                  finally { setAaBenefLoading(false); }
                }} style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
                  <span style={{ fontSize: 28, lineHeight: 1 }}>🔑</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Renouveler mot de passe par SMS</div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Génère un mot de passe sécurisé et l'envoie par SMS (Frizbi) à un élu ou un encadrant.</div>
                  </div>
                </button>

                <button onClick={() => { setAaStep(3); setAaAdSearchQuery(''); setAaAdSearchResults([]); setAaAdSelectedUser(null); setAaError(''); setAaSuccess(''); }}
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
                  <span style={{ fontSize: 28, lineHeight: 1 }}>🔁</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Activer / Désactiver un compte AD</div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Recherche un utilisateur dans l'AD et change son état (actif/désactivé) avec synchro Azure.</div>
                  </div>
                </button>

                <button onClick={async () => {
                  setAaError(''); setAaSuccess(''); setAaSyncing(true);
                  try {
                    const tk = localStorage.getItem('token');
                    const r = await axios.post('/api/tickets/auto-actions/trigger-sync', {}, { headers: { Authorization: `Bearer ${tk}` } });
                    setAaSuccess(r.data?.message || 'Synchro O365 déclenchée.');
                  } catch (e: any) {
                    setAaError(e.response?.data?.message || e.message || 'Erreur de synchro O365.');
                  } finally { setAaSyncing(false); }
                }} style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
                  <span style={{ fontSize: 28, lineHeight: 1 }}>🔄</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Déclencher synchro O365</div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Lance une synchro Azure AD Connect pour propager les changements AD vers O365.</div>
                  </div>
                </button>

                <button onClick={openMailAnalysis}
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = '#f87171')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
                  <span style={{ fontSize: 28, lineHeight: 1 }}>🛡️</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Analyse mail</div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Recherche un agent dans l'AD et évalue le risque de compromission de sa boîte mail.</div>
                  </div>
                </button>

                <button onClick={() => {
                  setAaStep(5); setPcSearchQuery(''); setPcSearchResults([]); setPcSelected(null);
                  setPcSubmitting(false); setPcError(''); setPcResult(null);
                }} style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '16px 18px', border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = '#fbbf24')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = '#e2e8f0')}>
                  <span style={{ fontSize: 28, lineHeight: 1 }}>🔐</span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>Changement de mot de passe</div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>Recherche un compte AD, réinitialise son mot de passe et crée automatiquement un ticket résolu.</div>
                  </div>
                </button>

                <RemoteControlAction everyone />

                <SophosQuarantineAction />

                {aaSyncing && <div style={{ textAlign: 'center', padding: 12, color: '#0369a1', fontSize: 13 }}>⏳ Synchro O365 en cours…</div>}
                {!aaSyncing && aaSuccess && <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '10px 14px', color: '#166534', fontSize: 13 }}>✅ {aaSuccess}</div>}
                {!aaSyncing && aaError && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', color: '#dc2626', fontSize: 13 }}>{aaError}</div>}

                {/* Paramétrage global */}
                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 14, marginTop: 6 }}>
                  <button onClick={() => { setAaShowSettings(!aaShowSettings); setAaSettingsDraft(aaSettings || { sms_message: '', sms_tuto_link: '', ad_sync_url: '', pwd_change_value: '' }); }}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, padding: 0, fontWeight: 600 }}>
                    ⚙️ Paramétrage {aaShowSettings ? '▲' : '▼'}
                  </button>
                  {aaShowSettings && (
                    <div style={{ marginTop: 12, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ fontSize: 12, color: '#94a3b8' }}>Ces paramètres s'appliquent à tous les envois de renouvellement de mot de passe.</div>
                      <div>
                        <label style={{ fontSize: 12, color: '#475569', display: 'block', marginBottom: 4, fontWeight: 600 }}>
                          Template du message SMS <span style={{ fontWeight: 400 }}>(variables : <code style={{ background: '#e2e8f0', padding: '1px 4px', borderRadius: 3 }}>{'{PRENOM}'}</code> <code style={{ background: '#e2e8f0', padding: '1px 4px', borderRadius: 3 }}>{'{MOT_DE_PASSE}'}</code> <code style={{ background: '#e2e8f0', padding: '1px 4px', borderRadius: 3 }}>{'{LIEN}'}</code>)</span>
                        </label>
                        <textarea value={aaSettingsDraft.sms_message} onChange={e => setAaSettingsDraft(d => ({ ...d, sms_message: e.target.value }))} rows={4}
                          style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', outline: 'none' }} />
                      </div>
                      <div>
                        <label style={{ fontSize: 12, color: '#475569', display: 'block', marginBottom: 4, fontWeight: 600 }}>Lien vers le tutoriel <span style={{ fontWeight: 400 }}>({'{LIEN}'})</span></label>
                        <input value={aaSettingsDraft.sms_tuto_link} onChange={e => setAaSettingsDraft(d => ({ ...d, sms_tuto_link: e.target.value }))} placeholder="https://…"
                          style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, outline: 'none' }} />
                      </div>
                      <div>
                        <label style={{ fontSize: 12, color: '#475569', display: 'block', marginBottom: 4, fontWeight: 600 }}>URL de synchro AD Connect <span style={{ fontWeight: 400 }}>(serveur listener)</span></label>
                        <input value={aaSettingsDraft.ad_sync_url || ''} onChange={e => setAaSettingsDraft(d => ({ ...d, ad_sync_url: e.target.value }))} placeholder="http://O365:8088/trigger-sync"
                          style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, outline: 'none' }} />
                      </div>
                      <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: '10px 12px', fontSize: 12, color: '#0369a1' }}>
                        🔐 Le mot de passe provisoire de l'action « Changement de mot de passe » se configure désormais dans <strong>/tickets/admin → ⚙️ Paramètres</strong> (valeur actuelle : <strong>{aaSettings?.pwd_change_value || '⚠️ non configurée'}</strong>).
                      </div>
                      {aaError && <div style={{ color: '#dc2626', fontSize: 12 }}>{aaError}</div>}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        <button onClick={() => { setAaShowSettings(false); setAaError(''); }} style={{ padding: '7px 14px', borderRadius: 6, border: '1px solid #e2e8f0', background: '#fff', cursor: 'pointer', fontSize: 13, color: '#64748b' }}>Annuler</button>
                        <button onClick={async () => {
                          try {
                            const tk = localStorage.getItem('token');
                            await axios.post('/api/tickets/auto-actions/settings', aaSettingsDraft, { headers: { Authorization: `Bearer ${tk}` } });
                            setAaSettings(aaSettingsDraft);
                            setAaShowSettings(false);
                            setAaError('');
                          } catch { setAaError('Erreur lors de la sauvegarde.'); }
                        }} style={{ padding: '7px 14px', borderRadius: 6, border: 'none', background: '#0f172a', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>Sauvegarder</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── Étape 1 : sélection bénéficiaire ── */}
            {aaStep === 1 && (
              <div>
                <input value={aaSearch} onChange={e => setAaSearch(e.target.value)} placeholder="🔍 Rechercher (nom, prénom, téléphone…)"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, marginBottom: 14, outline: 'none' }} />
                {aaBenefLoading && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8' }}>Chargement…</div>}
                {!aaBenefLoading && (() => {
                  const q = aaSearch.toLowerCase();
                  const filtered = aaBeneficiaires.filter(b =>
                    !q || `${b.prenom || ''} ${b.nom || ''} ${b.phone || ''} ${b.service || ''} ${b.fonction || ''}`.toLowerCase().includes(q)
                  );
                  const elus = filtered.filter(b => b.type === 'elu');
                  const encadrants = filtered.filter(b => b.type === 'encadrant');
                  const renderGroup = (label: string, items: any[], badgeColor: string) => items.length === 0 ? null : (
                    <div key={label} style={{ marginBottom: 14 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>{label}</div>
                      {items.map(b => (
                        <div key={b.id} onClick={() => setAaSelected(aaSelected?.id === b.id ? null : b)}
                          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 8, cursor: 'pointer', marginBottom: 4, border: `1px solid ${aaSelected?.id === b.id ? '#fbbf24' : '#e2e8f0'}`, background: aaSelected?.id === b.id ? '#fffbeb' : '#fff' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{[b.prenom, b.nom].filter(Boolean).join(' ') || '—'}</span>
                              <span style={{ fontSize: 11, fontWeight: 600, padding: '1px 7px', borderRadius: 10, background: badgeColor + '20', color: badgeColor }}>{label.slice(0, -1)}</span>
                            </div>
                            {(b.fonction || b.service) && <span style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.3 }}>{b.fonction}{b.service ? ` · ${b.service}` : ''}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                  return (
                    <div style={{ maxHeight: 340, overflowY: 'auto' }}>
                      {filtered.length === 0 && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8', fontSize: 13 }}>Aucun résultat.</div>}
                      {renderGroup('Élus', elus, '#0284c7')}
                      {renderGroup('Encadrants', encadrants, '#7c3aed')}
                    </div>
                  );
                })()}
                {aaError && <div style={{ color: '#dc2626', fontSize: 12, marginTop: 8 }}>{aaError}</div>}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
                  <button disabled={!aaSelected} onClick={async () => {
                    setAaStep(2); setAaError(''); setAaSuccess(''); setAaAdWarning('');
                    setAaSending(true); setAaStepStatus(1);
                    const pwd = generatePassword();
                    const msg = (aaSettings?.sms_message || 'Mot de passe : {MOT_DE_PASSE}')
                      .replace('{PRENOM}', aaSelected?.prenom || aaSelected?.nom || '')
                      .replace('{MOT_DE_PASSE}', pwd)
                      .replace('{LIEN}', aaSettings?.sms_tuto_link || '');
                    const t1 = setTimeout(() => setAaStepStatus(2), 2000);
                    const t2 = setTimeout(() => setAaStepStatus(3), 4000);
                    try {
                      const tk = localStorage.getItem('token');
                      const r = await axios.post('/api/tickets/auto-actions/password-sms', {
                        phone: aaSelected.phone, prenom: aaSelected.prenom || '', nom: aaSelected.nom || '',
                        password: pwd, message: msg,
                        ad_username: (aaSelected as any).ad_username || '',
                      }, { headers: { Authorization: `Bearer ${tk}` } });
                      const adLabel = r.data.ad_changed ? ' · Mot de passe changé dans l\'AD ✓' : r.data.ad_error ? '' : '';
                      const o365Label = r.data.o365_changed ? r.data.o365_error ? ` · ${r.data.o365_error}` : ' · Mot de passe synchronisé O365 ✓' : '';
                      setAaSuccess(`SMS envoyé${adLabel}${o365Label}`);
                      if (r.data.ad_error) setAaAdWarning(r.data.ad_error);
                    } catch (e: any) {
                      setAaStepStatus(4);
                      clearTimeout(t1); clearTimeout(t2);
                      setAaError(e.response?.data?.message || e.message || 'Erreur lors de l\'envoi du SMS.');
                    } finally { clearTimeout(t1); clearTimeout(t2); setAaStepStatus(4); setAaSending(false); }
                  }} style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: aaSelected ? '#f59e0b' : '#e2e8f0', color: aaSelected ? '#fff' : '#94a3b8', fontWeight: 700, fontSize: 14, cursor: aaSelected ? 'pointer' : 'default' }}>
                    📱 Envoyer SMS + changer MDP AD
                  </button>
                </div>
              </div>
            )}

            {/* ── Étape 2 : envoi en cours / résultat (pas de mot de passe affiché) ── */}
            {aaStep === 2 && aaSelected && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {aaError && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', color: '#dc2626', fontSize: 13 }}>{aaError}</div>}
                {aaSending && <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: '10px 14px', color: '#0369a1', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div>{aaStepStatus >= 1 ? '✅' : '⏳'} 1. Changement mot de passe AD{aaStepStatus > 1 ? ' ✓' : aaStepStatus === 1 ? '…' : ''}</div>
                  <div>{aaStepStatus >= 2 ? '✅' : '⏳'} 2. Envoi SMS{aaStepStatus > 2 ? ' ✓' : aaStepStatus === 2 ? '…' : ''}</div>
                  <div>{aaStepStatus >= 3 ? '✅' : '⏳'} 3. Synchro Azure AD Connect{aaStepStatus > 3 ? ' ✓' : aaStepStatus === 3 ? '…' : ''}</div>
                </div>}
                {aaSuccess && <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 14px', color: '#166534', fontSize: 13 }}>✅ {aaSuccess}</div>}
                {aaAdWarning && <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 14px', color: '#92400e', fontSize: 13 }}>⚠️ AD : {aaAdWarning}</div>}

                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                  {(aaSuccess || aaError) && (
                    <button onClick={() => { setShowAutoActions(false); setAaStep(0); setAaShowSettings(false); setAaAdWarning(''); }}
                      style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>Fermer</button>
                  )}
                </div>
              </div>
            )}

            {/* ── Étape 3 : Activer/Désactiver un compte AD ── */}
            {aaStep === 3 && (
              <div>
                <input value={aaAdSearchQuery} onChange={e => setAaAdSearchQuery(e.target.value)}
                  placeholder="🔍 Rechercher un utilisateur AD (nom, login, email…)"
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && aaAdSearchQuery.trim().length >= 2) {
                      setAaAdSearching(true); setAaError(''); setAaAdSelectedUser(null);
                      try {
                        const tk = localStorage.getItem('token');
                        const r = await axios.get(`/api/tickets/auto-actions/ad-search?q=${encodeURIComponent(aaAdSearchQuery.trim())}`, { headers: { Authorization: `Bearer ${tk}` } });
                        setAaAdSearchResults(r.data || []);
                        if (!r.data?.length) setAaError('Aucun utilisateur trouvé.');
                      } catch (e: any) { setAaError(e.response?.data?.message || 'Erreur de recherche.'); }
                      finally { setAaAdSearching(false); }
                    }
                  }}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, marginBottom: 14, outline: 'none' }} />
                {aaAdSearching && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8' }}>Recherche…</div>}

                {!aaAdSearching && aaAdSearchResults.length > 0 && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Résultats ({aaAdSearchResults.length})</div>
                    {aaAdSearchResults.map(u => (
                      <div key={u.sam} onClick={async () => {
                        setAaAdSelectedUser(u); setAaError('');
                        try {
                          const tk = localStorage.getItem('token');
                          const r = await axios.get(`/api/tickets/auto-actions/ad-user-status?sam=${encodeURIComponent(u.sam)}`, { headers: { Authorization: `Bearer ${tk}` } });
                          setAaAdSelectedUser(r.data);
                        } catch (e: any) { setAaError(e.response?.data?.message || 'Erreur de récupération du statut.'); }
                      }}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 8, cursor: 'pointer', marginBottom: 4, border: `1px solid ${aaAdSelectedUser?.sam === u.sam ? '#fbbf24' : '#e2e8f0'}`, background: aaAdSelectedUser?.sam === u.sam ? '#fffbeb' : '#fff' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{u.displayName || u.sam}</div>
                          <span style={{ fontSize: 11, color: '#64748b' }}>{u.sam}{u.mail ? ` · ${u.mail}` : ''}{u.department ? ` · ${u.department}` : ''}</span>
                        </div>
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, background: u.enabled ? '#dcfce7' : '#fee2e2', color: u.enabled ? '#166534' : '#991b1b', fontWeight: 600 }}>
                          {u.enabled ? 'ACTIF' : 'DÉSACTIVÉ'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {(() => {
                  function adDate(val: any) {
                    if (!val || val === '0') return null;
                    const n = Number(val);
                    if (isNaN(n) || n === 0) return val;
                    return new Date((n / 10000) - 11644473600000).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
                  }
                  function pwdAge(val: any) {
                    if (!val || val === '0') return '—';
                    const n = Number(val);
                    if (isNaN(n) || n === 0) return '—';
                    const d = new Date((n / 10000) - 11644473600000);
                    const days = Math.floor((Date.now() - d.getTime()) / 86400000);
                    if (days < 0) return '0 jour';
                    return `${days} jour${days > 1 ? 's' : ''}`;
                  }
                  function whenCreated(val: any) {
                    if (!val) return '—';
                    const s = String(val);
                    const m = s.match(/^(\d{4})(\d{2})(\d{2})/);
                    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
                  }
                  return aaAdSelectedUser?.dn ? (
                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '14px 16px', marginBottom: 12 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>{aaAdSelectedUser.displayName || aaAdSelectedUser.sam}</div>
                      <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{aaAdSelectedUser.sam}{aaAdSelectedUser.mail ? ` · ${aaAdSelectedUser.mail}` : ''}</div>
                      {aaAdSelectedUser.title && <div style={{ fontSize: 12, color: '#64748b' }}>{aaAdSelectedUser.title}</div>}
                      {aaAdSelectedUser.department && <div style={{ fontSize: 12, color: '#64748b' }}>{aaAdSelectedUser.department}</div>}
                      <div style={{ marginTop: 8, display: 'flex', gap: 10, alignItems: 'center', fontSize: 12, fontWeight: 600, flexWrap: 'wrap' }}>
                        <span>Statut : <span style={{ padding: '2px 8px', borderRadius: 10, background: aaAdSelectedUser.enabled ? '#dcfce7' : '#fee2e2', color: aaAdSelectedUser.enabled ? '#166534' : '#991b1b' }}>
                          {aaAdSelectedUser.enabled ? 'ACTIF' : 'DÉSACTIVÉ'}
                        </span></span>
                        {aaAdSelectedUser.locked && <span>🔒 <span style={{ padding: '2px 8px', borderRadius: 10, background: '#fef3c7', color: '#92400e' }}>VERROUILLÉ</span></span>}
                      </div>
                      <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#475569' }}>
                        <div>🕐 Dernière connexion : {adDate(aaAdSelectedUser.lastLogon) || '—'}</div>
                        <div>🔑 Âge du mot de passe : {pwdAge(aaAdSelectedUser.pwdLastSet)}</div>
                        <div>📅 Création : {whenCreated(aaAdSelectedUser.whenCreated)}</div>
                        <div>⏳ Expiration : {adDate(aaAdSelectedUser.accountExpires) || 'Jamais'}</div>
                      </div>
                    </div>
                  ) : null;
                })()}

                {aaError && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', color: '#991b1b', fontSize: 13, marginBottom: 12 }}>❌ {aaError}</div>}
                {aaSuccess && <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 14px', color: '#166534', fontSize: 13, marginBottom: 12 }}>✅ {aaSuccess}</div>}

                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                  {aaSuccess ? (
                    <button onClick={() => { setAaStep(0); setAaAdSearchQuery(''); setAaAdSearchResults([]); setAaAdSelectedUser(null); setAaError(''); setAaSuccess(''); }}
                      style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>Fermer</button>
                  ) : aaAdSelectedUser?.dn ? (
                    <>
                      <button onClick={() => { setAaAdSelectedUser(null); setAaAdSearchResults([]); setAaError(''); }}
                        style={{ padding: '10px 22px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#fff', cursor: 'pointer', fontSize: 13, color: '#64748b' }}>Retour</button>
                      <button disabled={aaAdToggling} onClick={async () => {
                        setAaAdToggling(true); setAaError(''); setAaSuccess('');
                        try {
                          const tk = localStorage.getItem('token');
                          const newState = !aaAdSelectedUser.enabled;
                          const r = await axios.post('/api/tickets/auto-actions/ad-user-toggle',
                            { sam: aaAdSelectedUser.sam, enable: newState },
                            { headers: { Authorization: `Bearer ${tk}` } }
                          );
                          setAaAdSelectedUser({ ...aaAdSelectedUser, enabled: newState });
                          const syncMsg = r.data.sync_triggered ? ' · Synchro Azure déclenchée ✓' : '';
                          setAaSuccess(`Compte ${aaAdSelectedUser.sam} ${newState ? 'activé' : 'désactivé'} avec succès${syncMsg}`);
                        } catch (e: any) { setAaError(e.response?.data?.message || 'Erreur lors du changement de statut.'); }
                        finally { setAaAdToggling(false); }
                      }} style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: aaAdToggling ? '#e2e8f0' : (aaAdSelectedUser.enabled ? '#ef4444' : '#22c55e'), color: aaAdToggling ? '#94a3b8' : '#fff', fontWeight: 700, fontSize: 14, cursor: aaAdToggling ? 'default' : 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                        {aaAdToggling ? '⏳ Patientez…' : `${aaAdSelectedUser.enabled ? '🔒 Désactiver' : '🔓 Activer'} le compte`}
                      </button>
                      {aaAdSelectedUser.locked && <button onClick={async () => {
                        setAaAdToggling(true); setAaError(''); setAaSuccess('');
                        try {
                          const tk = localStorage.getItem('token');
                          const r = await axios.post('/api/tickets/auto-actions/ad-user-unlock',
                            { sam: aaAdSelectedUser.sam },
                            { headers: { Authorization: `Bearer ${tk}` } }
                          );
                          setAaAdSelectedUser({ ...aaAdSelectedUser, locked: false });
                          const syncMsg = r.data.sync_triggered ? ' · Synchro Azure déclenchée ✓' : '';
                          setAaSuccess(`Compte ${aaAdSelectedUser.sam} déverrouillé avec succès${syncMsg}`);
                        } catch (e: any) { setAaError(e.response?.data?.message || 'Erreur lors du déverrouillage.'); }
                        finally { setAaAdToggling(false); }
                      }} style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: '#f59e0b', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                        🔓 Déverrouiller
                      </button>}
                      <button onClick={async () => {
                        setAaAdToggling(true); setAaError(''); setAaSuccess('');
                        try {
                          const tk = localStorage.getItem('token');
                          const r = await axios.post('/api/tickets/auto-actions/ad-user-force-pwd-change',
                            { sam: aaAdSelectedUser.sam },
                            { headers: { Authorization: `Bearer ${tk}` } }
                          );
                          setAaAdSelectedUser({ ...aaAdSelectedUser, pwdLastSet: '0' });
                          const syncMsg = r.data.sync_triggered ? ' · Synchro Azure déclenchée ✓' : '';
                          setAaSuccess(`Changement de mot de passe forcé pour ${aaAdSelectedUser.sam}${syncMsg}`);
                        } catch (e: any) { setAaError(e.response?.data?.message || 'Erreur.'); }
                        finally { setAaAdToggling(false); }
                      }} style={{ padding: '10px 22px', borderRadius: 8, border: '1px solid #94a3b8', background: '#fff', color: '#475569', fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                        🔑 Forcer changement mdp
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            )}

            {/* ── Étape 4 : Analyse mail ── */}
            {aaStep === 4 && (
              <div>
                <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                  <input value={amQuery} onChange={e => setAmQuery(e.target.value)}
                    placeholder="🔍 Rechercher un agent (nom, login, email…)"
                    onKeyDown={e => { if (e.key === 'Enter') searchMailAgent(); }}
                    style={{ flex: 1, boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, outline: 'none' }} />
                  <button onClick={searchMailAgent}
                    style={{ padding: '9px 18px', borderRadius: 8, border: 'none', background: '#6366f1', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>OK</button>
                </div>

                {amSearching && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8' }}>Recherche…</div>}

                {!amSearching && amResults.length > 0 && (
                  <div style={{ marginBottom: 14, maxHeight: 240, overflowY: 'auto' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Résultats ({amResults.length})</div>
                    {amResults.map(u => (
                      <div key={u.sam} onClick={() => { setAmSelected(u); setAmResult(null); setAmError(''); }}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 8, cursor: 'pointer', marginBottom: 4, border: `1px solid ${amSelected?.sam === u.sam ? '#f87171' : '#e2e8f0'}`, background: amSelected?.sam === u.sam ? '#fef2f2' : '#fff' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{u.displayName || u.sam}</div>
                          <span style={{ fontSize: 11, color: '#64748b' }}>{u.mail || "Pas d'email AD"}{u.department ? ` · ${u.department}` : ''}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {amError && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', color: '#dc2626', fontSize: 13, marginBottom: 12 }}>{amError}</div>}

                {amLoading && (
                  <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: 14, color: '#0369a1', fontSize: 13, textAlign: 'center', marginBottom: 12 }}>
                    ⏳ Analyse de la boîte en cours… (connexions, audit, règles — jusqu'à une minute)
                  </div>
                )}

                {amResult && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ textAlign: 'center', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 14px' }}>
                      <div style={{ fontSize: 13, color: '#64748b' }}>{amResult.email}</div>
                      <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.1, color: (AM_VERDICT[amResult.verdict]?.color) || '#64748b' }}>
                        {amResult.score}<span style={{ fontSize: 18, fontWeight: 600, color: '#94a3b8' }}>/10</span>
                      </div>
                      <div style={{ display: 'inline-block', marginTop: 8, fontSize: 13, fontWeight: 700, padding: '4px 12px', borderRadius: 12, background: `${(AM_VERDICT[amResult.verdict]?.color) || '#64748b'}18`, color: (AM_VERDICT[amResult.verdict]?.color) || '#64748b' }}>
                        {amResult.verdict_label || AM_VERDICT[amResult.verdict]?.label || amResult.verdict}
                      </div>
                      <div style={{ marginTop: 10, fontSize: 12, color: '#94a3b8' }}>
                        {amResult.nb_signins ?? 0} connexion(s) · {amResult.nb_audit ?? 0} audit · {amResult.nb_rules ?? 0} règle(s) — {amResult.days ?? 7} j
                      </div>
                    </div>

                    {Array.isArray(amResult.findings) && amResult.findings.length > 0 ? (
                      <div>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Signaux détectés ({amResult.findings.length})</div>
                        {amResult.findings.map((f: any, i: number) => (
                          <div key={i} style={{ border: '1px solid #e2e8f0', borderLeft: `3px solid ${AM_SEVERITY[f.severity] || '#64748b'}`, background: '#fff', borderRadius: 8, padding: '10px 12px', marginBottom: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', padding: '1px 7px', borderRadius: 8, background: `${AM_SEVERITY[f.severity] || '#64748b'}18`, color: AM_SEVERITY[f.severity] || '#64748b' }}>{f.severity}</span>
                              <span style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>{f.title}</span>
                            </div>
                            {f.description && <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{f.description}</div>}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 14px', color: '#166534', fontSize: 13 }}>✅ Aucun signal suspect détecté sur la période.</div>
                    )}

                    {Array.isArray(amResult.errors) && amResult.errors.length > 0 && (
                      <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 14px', color: '#92400e', fontSize: 12 }}>
                        ⚠️ Sources non lues : {amResult.errors.join(' · ')}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
                  {amResult ? (
                    <button onClick={() => { setAaStep(0); setAmQuery(''); setAmResults([]); setAmSelected(null); setAmResult(null); setAmError(''); }}
                      style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>Fermer</button>
                  ) : amSelected ? (
                    <button disabled={amLoading} onClick={runMailAnalysis}
                      style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: amLoading ? '#e2e8f0' : '#dc2626', color: amLoading ? '#94a3b8' : '#fff', fontWeight: 700, fontSize: 14, cursor: amLoading ? 'default' : 'pointer' }}>
                      {amLoading ? '⏳ Analyse en cours…' : `🛡️ Analyser ${amSelected.mail || amSelected.sam}`}
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {/* ── Étape 5 : Changement de mot de passe (ticket auto-résolu) ── */}
            {aaStep === 5 && (
              <div>
                {!pcResult && (
                  <>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                      <input value={pcSearchQuery} onChange={e => setPcSearchQuery(e.target.value)}
                        placeholder="🔍 Rechercher un compte AD (nom, login, email…)"
                        onKeyDown={async e => {
                          if (e.key === 'Enter' && pcSearchQuery.trim().length >= 2) {
                            setPcSearching(true); setPcError(''); setPcSelected(null);
                            try {
                              const tk = localStorage.getItem('token');
                              const r = await axios.get(`/api/tickets/auto-actions/ad-search?q=${encodeURIComponent(pcSearchQuery.trim())}`, { headers: { Authorization: `Bearer ${tk}` } });
                              setPcSearchResults(r.data || []);
                              if (!r.data?.length) setPcError('Aucun compte trouvé.');
                            } catch (e: any) { setPcError(e.response?.data?.message || 'Erreur de recherche.'); }
                            finally { setPcSearching(false); }
                          }
                        }}
                        style={{ flex: 1, boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, outline: 'none' }} />
                    </div>

                    {pcSearching && <div style={{ textAlign: 'center', padding: 24, color: '#94a3b8' }}>Recherche…</div>}

                    {!pcSearching && pcSearchResults.length > 0 && (
                      <div style={{ marginBottom: 14, maxHeight: 220, overflowY: 'auto' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Résultats ({pcSearchResults.length})</div>
                        {pcSearchResults.map(u => (
                          <div key={u.sam} onClick={() => { setPcSelected(u); setPcError(''); }}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 8, cursor: 'pointer', marginBottom: 4, border: `1px solid ${pcSelected?.sam === u.sam ? '#fbbf24' : '#e2e8f0'}`, background: pcSelected?.sam === u.sam ? '#fffbeb' : '#fff' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{u.displayName || u.sam}</div>
                              <span style={{ fontSize: 11, color: '#64748b' }}>{u.sam}{u.mail ? ` · ${u.mail}` : ' · Pas d\'email AD'}{u.department ? ` · ${u.department}` : ''}</span>
                            </div>
                            {!u.enabled && <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, background: '#fee2e2', color: '#991b1b', fontWeight: 600 }}>DÉSACTIVÉ</span>}
                          </div>
                        ))}
                      </div>
                    )}

                    {pcSelected && (
                      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '14px 16px', marginBottom: 14 }}>
                        <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>{pcSelected.displayName || pcSelected.sam}</div>
                        <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{pcSelected.sam}{pcSelected.mail ? ` · ${pcSelected.mail}` : ''}</div>
                        {!pcSelected.mail && (
                          <div style={{ fontSize: 12, color: '#92400e', marginTop: 6 }}>⚠️ Aucun email AD connu : le mail de rappel (messagerie mobile/tablette) ne pourra pas être envoyé.</div>
                        )}
                        <div style={{ marginTop: 12, background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 12px' }}>
                          <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>Mot de passe provisoire qui sera appliqué</div>
                          <div style={{ fontSize: 15, fontWeight: 700, color: '#92400e', marginTop: 2, fontFamily: 'monospace' }}>
                            {aaSettings?.pwd_change_value || '⚠️ non configuré'}
                          </div>
                          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
                            Le compte sera marqué « changement de mot de passe à l'ouverture de session suivante ». Communiquez ce mot de passe de vive voix à l'agent.
                          </div>
                        </div>
                      </div>
                    )}

                    {pcError && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', color: '#dc2626', fontSize: 13, marginBottom: 12 }}>{pcError}</div>}

                    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                      {pcSelected && (
                        <button disabled={pcSubmitting || !aaSettings?.pwd_change_value} onClick={async () => {
                          setPcSubmitting(true); setPcError('');
                          try {
                            const tk = localStorage.getItem('token');
                            const r = await axios.post('/api/tickets/auto-actions/password-change-ticket', {
                              sam: pcSelected.sam,
                              display_name: pcSelected.displayName,
                              mail: pcSelected.mail,
                            }, { headers: { Authorization: `Bearer ${tk}` } });
                            setPcResult(r.data);
                          } catch (e: any) { setPcError(e.response?.data?.message || 'Erreur lors du changement de mot de passe.'); }
                          finally { setPcSubmitting(false); }
                        }} style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: (pcSubmitting || !aaSettings?.pwd_change_value) ? '#e2e8f0' : '#0f172a', color: (pcSubmitting || !aaSettings?.pwd_change_value) ? '#94a3b8' : '#fff', fontWeight: 700, fontSize: 14, cursor: (pcSubmitting || !aaSettings?.pwd_change_value) ? 'default' : 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                          {pcSubmitting ? '⏳ Traitement…' : '🔐 Changer le mot de passe et créer le ticket'}
                        </button>
                      )}
                    </div>
                  </>
                )}

                {pcResult && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '14px 16px', color: '#166534', fontSize: 13 }}>
                      ✅ Mot de passe réinitialisé pour <strong>{pcSelected?.displayName || pcSelected?.sam}</strong> · Ticket <strong>#{pcResult.ticket_id}</strong> créé et résolu.
                    </div>
                    <div style={{ fontSize: 12, color: '#475569', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div>{pcResult.force_pwd_change ? '✅' : '⚠️'} Changement de mot de passe à l'ouverture de session {pcResult.force_pwd_change ? 'activé' : `— échec : ${pcResult.force_pwd_error || ''}`}</div>
                      <div>{pcResult.o365_changed ? '✅ Synchronisation O365 effectuée' : `ℹ️ O365 : ${pcResult.o365_error || 'non synchronisé'}`}</div>
                      <div>{pcResult.mail_sent ? '✅ Mail de rappel envoyé au demandeur' : `ℹ️ Mail non envoyé${pcResult.mail_error ? ` : ${pcResult.mail_error}` : ''}`}</div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button onClick={() => { setAaStep(0); setPcSearchQuery(''); setPcSearchResults([]); setPcSelected(null); setPcResult(null); setPcError(''); }}
                        style={{ padding: '10px 22px', borderRadius: 8, border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>Fermer</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>,
      document.body
    )}

    </>
  );
}
