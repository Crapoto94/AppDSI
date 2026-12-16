import React, { useState, useEffect } from 'react';
import { 
  Plus, Trash2, X, UserPlus, Users, Edit2, Edit3, 
  ChevronUp, ChevronDown, 
  Loader2, Search, ShieldCheck, Radio, Save,
  CheckCircle2, Activity, Database, Euro,
  ShieldAlert, Box, LayoutGrid, Brain, Sparkles,
  Globe, Key, Fingerprint, Check, AlertTriangle, BarChart3,
  Zap, History as HistoryIcon, Hash, Lock, Download, MessageSquare,
  Clock, Play, Mail, Landmark, Folder, FileText, Eye
} from 'lucide-react';
import * as LucideIcons from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import TilesAuthorizationPanel from '../components/TilesAuthorizationPanel';
import AgentSearch from '../components/AgentSearch';

interface TileLink {
  id: number;
  tile_id: number;
  label: string;
  url: string;
  is_internal: number;
}

interface TileData {
  id: number;
  title: string;
  icon: string;
  description: string;
  links: TileLink[];
  status: 'active' | 'maintenance' | 'soon' | 'inactive';
  sort_order: number;
  is_public?: number;
  is_module?: number;
  module_key?: string;
}

interface UserData {
  id: number;
  username: string;
  role: string;
  is_approved: number;
  last_activity: string | null;
  service_code: string | null;
  service_complement: string | null;
  email?: string | null;
  displayName?: string | null;
  authorized_tiles?: number[];
}

interface AdminProps {
  section?: 'main' | 'tiles' | 'users' | 'ad' | 'azure-ad' | 'glpi' | 'oracle' | 'mariadb' | 'transcript';
}

const FENCE = '```';
const DEFAULT_PROMPT_TEMPLATE_CONST = `Tu es un assistant spécialisé dans la synthèse de réunions de direction d'un service informatique (DSI) municipal.
Ta mission est de produire un compte-rendu clair, structuré et professionnel à partir de la transcription fournie.

REUNION : {REUNION}

TRANSCRIPTION :
{TRANSCRIPTION}

---

STRUCTURE DU COMPTE-RENDU (MARKDOWN) :
## Résumé exécutif
(3 à 5 phrases résumant l'essentiel de la réunion)

## Points abordés
(liste des sujets discutés avec une brève description)

## Décisions prises
(liste des décisions actées, ou « Aucune décision formelle » si applicable)

---

INSTRUCTIONS CRITIQUES :
1. Ne rédige PAS de section "Plan d'action" ou "Tâches" dans le texte Markdown.
2. Ne fais AUCUNE mention du bloc JSON à la fin.
3. Ajoute ENSUITE un bloc JSON délimité par ${FENCE}json contenant la liste des tâches.

FORMAT DU JSON :
${FENCE}json
[
  {"what": "Description", "who": "Responsable", "req": "Demandeur", "when": "Échéance", "ts": "HH:MM:SS"}
]
${FENCE}`;

// Consigne spécifique aux réunions tenues en présentiel (transcript mono-
// locuteur). Repli local du texte par défaut renvoyé par le backend
// (transcriptmanager.controller.js → __defaultPrompts.physical), pour que
// l'admin puisse toujours l'afficher même si l'API ne le fournit pas encore.
const DEFAULT_PHYSICAL_PROMPT_TEMPLATE_CONST = `CONSIGNE SPÉCIALE — TRANSCRIPTION À UN SEUL ORATEUR ÉTIQUETÉ, MAIS PLUSIEURS INTERLOCUTEURS RÉELS

SITUATION
La transcription ci-dessous attribue toutes les paroles à UNE SEULE personne. C'est un artefact technique : un seul micro (celui du compte Teams qui a lancé l'enregistrement, souvent posé dans une salle de réunion) a capté TOUS les échanges. En réalité, PLUSIEURS personnes ont parlé. L'étiquette d'orateur placée devant chaque ligne indique seulement qui a enregistré : elle ne dit RIEN de qui parle. Ignore-la pour attribuer les propos. Le découpage des lignes ne suit pas non plus forcément les changements d'interlocuteur : une même ligne peut contenir une question et sa réponse.

CONTEXTE FOURNI PAR L'UTILISATEUR (facultatif) :
{CONTEXTE}

PARTICIPANTS CONNUS OU AJOUTÉS (liste éventuellement incomplète ; certains n'ont peut-être pas parlé) :
{PARTICIPANTS}

MÉTHODE (raisonne ainsi avant de rédiger ; ne recopie pas ce raisonnement dans la réponse)
1. Reconstitue les tours de parole à partir des indices de changement d'interlocuteur :
   - une question suivie de sa réponse ; un « oui », « non », « d'accord », « alors » ou « justement » qui répond à ce qui précède ;
   - les formules d'adresse (« tu as vu… », « vous pouvez nous dire… », « Madame la Directrice », « merci Paul ») et les prénoms interpellés ;
   - un changement de point de vue (« chez nous, au service… », « de mon côté », « vous, à la DSI… ») ;
   - un désaccord, une objection ou une nuance apportée à ce qui vient d'être dit ;
   - un changement de ton, de registre ou de niveau de détail technique ; le passage du pilotage de la réunion (ordre du jour, relances, tours de table) à l'exposé d'un expert.
2. Regroupe ces tours en interlocuteurs distincts et stables. Donne à chacun un libellé neutre, cohérent d'un bout à l'autre du compte rendu : « Intervenant A », « Intervenant B »… ou un libellé de rôle quand il est plus parlant (« l'animateur de la réunion », « le référent technique », « la représentante des finances »).
3. Déduis le rôle de chacun d'après ce qu'il dit : qui anime et distribue la parole, qui arbitre et décide, qui présente un dossier, qui apporte une expertise (technique, juridique, budgétaire, RH…), qui exprime un besoin métier, qui s'engage à faire quelque chose.
4. Ne rattache un NOM à un interlocuteur que sur un indice explicite : il est appelé par son nom juste avant de répondre, il se présente, ou le contexte fourni ou la liste des participants associe sans ambiguïté ce rôle à ce nom (par exemple, une seule personne de la liste occupe la fonction dont l'interlocuteur parle manifestement). À défaut, garde le libellé neutre.
5. Attribue à chaque déduction un degré de certitude :
   - « certain » : nom ou rôle dit explicitement dans la transcription ;
   - « probable » : plusieurs indices concordants ;
   - « hypothèse » : un seul indice, ou un indice faible.

RÈGLES ABSOLUES
- N'invente AUCUN nom, prénom ni fonction. Un nom ne peut venir que de la transcription, du contexte fourni ou de la liste des participants.
- Ne présente jamais une déduction comme un fait : toute attribution déduite est signalée comme telle (« probablement », « semble-t-il », « (déduit) »).
- Quand une prise de parole ne peut pas être attribuée, écris « un participant » ou « l'assemblée » plutôt que de forcer une attribution.
- N'attribue pas la réunion à la personne nommée dans l'étiquette d'orateur : elle a pu parler peu, voire pas du tout.
- Le fond prime : sujets, arguments, décisions et actions doivent être complets et exacts, même si l'identité des intervenants reste incertaine.
- Le contexte fourni aide à interpréter la transcription (nature de la réunion, personnes attendues, vocabulaire) ; il ne la remplace pas. Ne rapporte aucun échange ni aucune décision qui n'y figure pas.

SECTIONS À AJOUTER AU COMPTE RENDU (en plus de la structure demandée plus bas)
Juste après « ## Résumé exécutif », insère :

## Participants supposés
> Transcription à un seul orateur étiqueté : les intervenants ci-dessous sont déduits du contenu des échanges et restent à vérifier.

puis un tableau Markdown : | Intervenant | Rôle supposé | Indices | Certitude |
- Intervenant : le nom s'il est établi selon le point 4 de la méthode, sinon le libellé neutre.
- Indices : justification courte, avec horodatage si possible (ex. « interpellé "Karim" à 00:12:40 », « répond aux questions techniques sur le réseau »).
- Certitude : certain, probable ou hypothèse.
Sous le tableau, si des personnes de la liste des participants ne semblent jamais intervenir, indique-le en une phrase (« présence non confirmée par les échanges »).

Dans « ## Points abordés » et « ## Décisions prises », reprends exactement les mêmes libellés d'intervenants que dans le tableau, pour que le lecteur suive qui porte quelle position.

À la fin du compte rendu Markdown, ajoute :

## Fiabilité de l'attribution
(2 à 4 phrases : ce qui est établi, ce qui est déduit, et les passages où l'attribution est la plus incertaine, avec leurs horodatages si possible.)

BLOC JSON DES TÂCHES
- "who" et "req" : le nom seulement s'il est établi ; sinon le libellé d'intervenant ou de rôle (ex. « Intervenant B (référent technique, déduit) ») ; chaîne vide si personne n'est identifiable. Jamais de nom deviné.
- "ts" : l'horodatage de la ligne où l'action est décidée ou acceptée.

`;

const Admin: React.FC<AdminProps> = ({ section = 'main' }) => {
  const { token, user: currentUser } = useAuth();
  const [tiles, setTiles] = useState<TileData[]>([]);
  const [appModules, setAppModules] = useState<{ key: string; title: string; icon: string; description: string; url: string; is_visible: boolean }[]>([]);
  const [users, setUsers] = useState<UserData[]>([]);
  const [showTileModal, setShowTileModal] = useState(false);
  const [iconSearch, setIconSearch] = useState('');
  const [newTile, setNewTile] = useState({ title: '', icon: 'Box', description: '', status: 'active' as any, is_public: false });
  const [editingTile, setEditingTile] = useState<TileData | null>(null);
  const [editingLinks, setEditingLinks] = useState<any[]>([]);
  const [originalLinks, setOriginalLinks] = useState<any[]>([]);
  const [newLink, setNewLink] = useState<Partial<TileLink>>({ label: '', url: '', is_internal: 0 });
  const [isAddingUser, setIsAddingUser] = useState(false);
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'user', service_code: '', service_complement: '', email: '', displayName: '', ad_account: false, authorized_tiles: [] as number[] });
  const [editingUser, setEditingUser] = useState<UserData | null>(null);
  const [editingUserPassword, setEditingUserPassword] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  
  const [adConfig, setAdConfig] = useState({ 
    is_enabled: false,
    host: '10.103.130.118', 
    port: 389,
    base_dn: 'DC=ivry,DC=local',
    required_group: 'gantto',
    bind_dn: 'CN=testo,OU=IRS,OU=IVRY,DC=ivry,DC=local',
    bind_password: ''
  });
  const [transcriptConfig, setTranscriptConfig] = useState({
    groq_api_key: '',
    default_model: 'llama-3.3-70b-versatile',
    ai_provider: 'groq',
    gemini_api_key: '',
    openrouter_api_key: '',
    anthropic_api_key: '',
    ollama_host: 'http://localhost:11434',
    anthropic_model: 'claude-3-5-sonnet-20240620',
    custom_prompt: '',
    max_chars_context: '',
    ai_reformulate_prompt: '',
    physical_prompt: '',
    ai_summary_source: 'apm',
    transcript_apm_default_model: '',
    transcript_ai_restrict_local: '',
    ticket_reformulate_ai_source: 'local',
    ticket_reformulate_apm_model: '',
    summary_notice_text: '',
    contrat_analyse_prompt: '',
    contrat_analyse_ai_source: 'apm',
    contrat_analyse_apm_model: ''
  });
  // Prompts par défaut fournis par le backend (lecture seule) : affichés quand
  // le réglage correspondant est vide, pour ne pas dupliquer leur texte ici.
  const [transcriptDefaults, setTranscriptDefaults] = useState({ custom: '', physical: '' });
  const [apmModelsList, setApmModelsList] = useState<string[]>([]);
  const [apmModelsError, setApmModelsError] = useState('');
  const [apmModelsLoading, setApmModelsLoading] = useState(false);

  const MAX_CHARS_BY_PROVIDER: Record<string, number> = {
    groq: 24000,
    openrouter: 80000,
    gemini: 80000,
    anthropic: 120000,
    ollama: 40000,
  };

  const DEFAULT_PROMPT_TEMPLATE = DEFAULT_PROMPT_TEMPLATE_CONST;
  const DEFAULT_SUMMARY_NOTICE_TEXT = [
    "La synthèse produite par l'IA peut comporter des erreurs : elle doit être vérifiée et corrigée si nécessaire avant toute utilisation.",
    "En cas de diffusion d'un compte rendu erroné, la responsabilité incombe à l'agent qui le diffuse, et non à l'IA.",
  ].join('\n');
  const [azureConfig, setAzureConfig] = useState({
    is_enabled: false,
    tenant_id: '',
    client_id: '',
    client_secret: '',
    redirect_uri: window.location.origin + '/api/auth/azure/callback',
    mailbox: ''
  });
  const [testUser, setTestUser] = useState({ username: '' });
  const [azureTestUser, setAzureTestUser] = useState({ username: '' });
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; data?: any } | null>(null);
  const [azureTestResult, setAzureTestResult] = useState<{ success: boolean; message: string; data?: any } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [computerQuery, setComputerQuery] = useState('');
  const [computerResult, setComputerResult] = useState<{ success: boolean; message: string; data?: any } | null>(null);
  const [isTestingComputer, setIsTestingComputer] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTestingTranscript, setIsTestingTranscript] = useState(false);
  const [transcriptTestResult, setTranscriptTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const [glpiConfig, setGlpiConfig] = useState({
    url: '',
    app_token: '',
    user_token: '',
    login: '',
    password: '',
    is_enabled: false
  });
  const [glpiTestResult, setGlpiTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [ticketsCount, setTicketsCount] = useState<number | null>(null);
  const [isLoadingTickets, setIsLoadingTickets] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [isSyncingRecent, setIsSyncingRecent] = useState(false);
  const [isSyncingObservers, setIsSyncingObservers] = useState(false);
  const [isSyncingFollowups, setIsSyncingFollowups] = useState(false);
  const [isSyncingDescriptions, setIsSyncingDescriptions] = useState(false);
  const [isSyncingNames, setIsSyncingNames] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ active: boolean; processed: number; total: number; phase?: string }>({ active: false, processed: 0, total: 0 });
  const [observersSyncStatus, setObserversSyncStatus] = useState({ active: false, processed: 0, total: 0 });
  const [followupsSyncStatus, setFollowupsSyncStatus] = useState({ active: false, processed: 0, total: 0 });
  const [descriptionsSyncStatus, setDescriptionsSyncStatus] = useState({ active: false, processed: 0, total: 0 });
  const [isImportingImages, setIsImportingImages] = useState(false);
  const [imagesImportStatus, setImagesImportStatus] = useState<any>({ active: false, processed: 0, total: 0, ok: 0, missing: 0, errors: 0, skipped: 0, message: '' });
  const [namesSyncStatus, setNamesSyncStatus] = useState<{ active: boolean; processed: number; total: number; resolved: number; source: string | null }>({ active: false, processed: 0, total: 0, resolved: 0, source: null });
  const [isSyncingGroups, setIsSyncingGroups] = useState(false);
  const [groupsSyncStatus, setGroupsSyncStatus] = useState<{ active: boolean; processed: number; total: number }>({ active: false, processed: 0, total: 0 });
  const [syncLogs, setSyncLogs] = useState<any[]>([]);
  const [syncLogsPage, setSyncLogsPage] = useState(1);
  const syncLogsPerPage = 10;
  const [syncLogFilters, setSyncLogFilters] = useState({ type: '', status: '', dateFrom: '', dateTo: '' });
  const [scheduledSyncs, setScheduledSyncs] = useState<any[]>([]);
  const [showScheduledModal, setShowScheduledModal] = useState(false);
  const [editingScheduledSync, setEditingScheduledSync] = useState<any>(null);
  const [newScheduledSync, setNewScheduledSync] = useState({
    sync_type: 'tickets',
    sync_mode: 'recent',
    frequency_type: 'minutes',
    frequency_value: 30,
    execution_time: '00:00',
    is_enabled: true
  });
  
  const [oracleConfigs, setOracleConfigs] = useState<any[]>([
    { type: 'FINANCES', host: '', port: 1521, service_name: '', username: '', password: '', is_enabled: 0 },
    { type: 'DELIB', host: '', port: 1521, service_name: '', username: '', password: '', is_enabled: 0 },
    { type: 'ASTECH', host: '', port: 1521, service_name: '', username: '', password: '', is_enabled: 0 },
    { type: 'CONCERTO', host: '', port: 1521, service_name: '', username: '', password: '', is_enabled: 0 }
  ]);
  const [mariadbConfigs, setMariadbConfigs] = useState<any[]>([
    { type: 'MAIN', host: '', port: 3306, user: '', password: '', database: '', is_enabled: 0 }
  ]);
  // Compte d'accès au partage de fichiers Sedit Finances (pièces jointes eGF/pjust — voir skill "sedit-finances")
  const [financeShareSettings, setFinanceShareSettings] = useState<{ root_path: string; login: string; domain: string; has_password: boolean; fallback_available: boolean; fallback_login: string | null; sedit_write_enabled?: boolean } | null>(null);
  const [financeShareForm, setFinanceShareForm] = useState({ root_path: '', login: '', password: '', domain: '', sedit_write_enabled: false });
  const [savingFinanceShare, setSavingFinanceShare] = useState(false);
  const [testingFinanceShare, setTestingFinanceShare] = useState<'pdf' | 'xml' | null>(null);
  const [financeShareTestResult, setFinanceShareTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [oracleTestResults, setOracleTestResults] = useState<Record<string, { success: boolean, message: string, details?: string[] }>>({});
  const [isTestingOracle, setIsTestingOracle] = useState<Record<string, boolean>>({});
  const [selectedTables, setSelectedTables] = useState<Record<string, string[]>>({});
  const [tableFilters, setTableFilters] = useState<Record<string, Record<string, string>>>({});
  const [tableSearch, setTableSearch] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState<Record<string, boolean>>({});
  const [importReports, setImportReports] = useState<Record<string, any[]>>({});
  const [tableColumns, setTableColumns] = useState<Record<string, string[]>>({});
  const [substitutions, setSubstitutions] = useState<Record<string, Record<string, any>>>({});
  
  const [activeSelectionModal, setActiveSelectionModal] = useState<{type: string, table: string} | null>(null);
  const [activeFieldConfig, setActiveFieldConfig] = useState<string | null>(null);
  const [allOracleTables, setAllOracleTables] = useState<Record<string, string[]>>({});
  // loadingCols intentionally unused; kept for future use
  const [searchTableRef, setSearchTableRef] = useState('');
  const [tablePreviews, setTablePreviews] = useState<Record<string, any>>({});
  const [selectedFields, setSelectedFields] = useState<Record<string, string[]>>({});
  const [primaryKeys, setPrimaryKeys] = useState<Record<string, string>>({});
  const [dateFields, setDateFields] = useState<Record<string, string[]>>({});
  const [joinPreviewResult, setJoinPreviewResult] = useState<string | null>(null);
  const [oracleActiveTab, setOracleActiveTab] = useState<'configuration' | 'automatisation' | 'logs'>('configuration');
  const [oracleAutomations, setOracleAutomations] = useState<Record<string, { enabled: boolean; frequency: string }>>({ FINANCES: { enabled: false, frequency: 'daily' }, DELIB: { enabled: false, frequency: 'daily' }, ASTECH: { enabled: false, frequency: 'daily' }, CONCERTO: { enabled: false, frequency: 'daily' } });
  const [isSavingAutomation, setIsSavingAutomation] = useState<Record<string, boolean>>({});
  const [isTestingAutomation, setIsTestingAutomation] = useState<Record<string, boolean>>({});
  const [oracleSyncLogs, setOracleSyncLogs] = useState<any[]>([]);
  const [isLoadingOracleLogs, setIsLoadingOracleLogs] = useState(false);
  const [nextSyncTimes, setNextSyncTimes] = useState<Record<string, Date>>({});
  const [countdowns, setCountdowns] = useState<Record<string, string>>({});

  const toggleDateField = (type: string, table: string, field: string) => {
    const key = `${type}:${table}`;
    const current = dateFields[key] || [];
    const updated = current.includes(field) 
      ? (current as string[]).filter(f => f !== field)
      : [...current, field];
    setDateFields({ ...dateFields, [key]: updated });
  };

  useEffect(() => {
    if (activeSelectionModal && activeFieldConfig) {
      const type = activeSelectionModal.type;
      const table = activeSelectionModal.table;
      const subst = substitutions[type]?.[table]?.[activeFieldConfig];
      const previewVal = tablePreviews[`${type}:${table}`]?.[activeFieldConfig];
      
      if (subst && subst.secondaryTable && subst.joinField && subst.labelField) {
        fetchJoinPreview(type, subst, previewVal);
      } else {
        setJoinPreviewResult(null);
      }
    }
  }, [activeFieldConfig, substitutions, activeSelectionModal, tablePreviews]);

  const fetchJoinPreview = async (type: string, subst: any, searchValue: any) => {
    if (!subst.secondaryTable || !subst.joinField || !subst.labelField || searchValue === null || searchValue === undefined) {
      setJoinPreviewResult(null);
      return;
    }
    try {
      const res = await axios.post('/api/oracle/test-join', {
        type,
        secondaryTable: subst.secondaryTable,
        joinField: subst.joinField,
        labelField: subst.labelField,
        searchValue
      }, { headers: { Authorization: `Bearer ${token}` } });
      setJoinPreviewResult(res.data.result || "XXXXX");
    } catch (e) {
      setJoinPreviewResult("ERREUR");
    }
  };

  const fetchTableColumns = async (type: string, tableName: string): Promise<string[]> => {
    try {
      const res = await axios.post('/api/oracle/table-columns', { type, tableName }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const columns: string[] = res.data.columns;
      setTableColumns(prev => ({ ...prev, [`${type}:${tableName}`]: columns }));
      return columns;
    } catch (error) {
      console.error('Erreur colonnes:', error);
      return [];
    }
  };

  const fetchTablePreview = async (type: string, tableName: string) => {
    try {
      const res = await axios.post('/api/oracle/table-preview', { type, tableName }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setTablePreviews(prev => ({ ...prev, [`${type}:${tableName}`]: res.data.preview }));
    } catch (error) {
      console.error('Erreur preview:', error);
    }
  };

  const handleOpenSelectionModal = async (type: string, tableName: string) => {
    setActiveSelectionModal({ type, table: tableName });
    setActiveFieldConfig(null);
    setSearchTableRef('');

    let columns = tableColumns[`${type}:${tableName}`];
    if (!columns) {
      columns = await fetchTableColumns(type, tableName);
    }
    if (!tablePreviews[`${type}:${tableName}`]) {
      await fetchTablePreview(type, tableName);
    }
    
    if (!allOracleTables[type]) {
      try {
        const res = await axios.post('/api/oracle/check-tables', { type }, {
          headers: { Authorization: `Bearer ${token}` }
        });
        setAllOracleTables(prev => ({ ...prev, [type]: res.data.details }));
      } catch (e) {}
    }

    if (!selectedFields[`${type}:${tableName}`]) {
      const cols = columns || tableColumns[`${type}:${tableName}`] || [];
      setSelectedFields(prev => ({ ...prev, [`${type}:${tableName}`]: [...cols] }));
    }
  };

  

  const toggleFieldSelection = (type: string, table: string, field: string) => {
    const key = `${type}:${table}`;
    const current = selectedFields[key] || [];
    const updated = current.includes(field) 
      ? current.filter(f => f !== field)
      : [...current, field];
    setSelectedFields({ ...selectedFields, [key]: updated });
  };

  const setTablePK = (type: string, table: string, field: string) => {
    setPrimaryKeys({ ...primaryKeys, [`${type}:${table}`]: field });
    // Si on choisit un champ comme PK, on s'assure qu'il est sélectionné pour l'import
    const key = `${type}:${table}`;
    const current = selectedFields[key] || [];
    if (!current.includes(field)) {
      setSelectedFields({ ...selectedFields, [key]: [...current, field] });
    }
  };

  const handleSelectRefTable = async (type: string, refTable: string, currentField: string) => {
    const table = activeSelectionModal?.table || '';
    const subst = substitutions[type]?.[table]?.[currentField] || {};
    updateSubstitution(type, table, currentField, { ...subst, secondaryTable: refTable });
    
    // Charger les colonnes de cette table de référence
    if (!tableColumns[`${type}:${refTable}`]) {
      await fetchTableColumns(type, refTable);
    }
  };

  const updateSubstitution = (type: string, table: string, field: string, data: any) => {
    setSubstitutions(prev => {
      const current = prev[type] || {};
      const tableSubst = { ...(current[table] || {}) };
      
      if (!data) {
        delete tableSubst[field];
      } else {
        tableSubst[field] = data;
      }

      return {
        ...prev,
        [type]: {
          ...current,
          [table]: tableSubst
        }
      };
    });
  };

  const toggleLabelField = (type: string, table: string, field: string, labelField: string) => {
    const current = substitutions[type] || {};
    const tableSubst = current[table] || {};
    const subst = tableSubst[field] || { labelFields: [] };
    
    let labels = subst.labelFields || [];
    if (labels.includes(labelField)) {
      labels = labels.filter((f: string) => f !== labelField);
    } else {
      labels = [...labels, labelField];
    }

    updateSubstitution(type, table, field, { ...subst, labelFields: labels });
  };


  const handleImportOracleTables = async (type: string) => {
    const tables = selectedTables[type] || [];
    if (tables.length === 0) return;
    
    if (!window.confirm(`Confirmer l'importation de ${tables.length} objet(s) (tables/vues) depuis Oracle ${type} vers la base locale ?\nLes tables locales seront préfixées par 'oracle_'.`)) return;

    setImporting(prev => ({ ...prev, [type]: true }));
    setImportReports(prev => ({ ...prev, [type]: [] }));

    // Préparer le mapping pour le backend
    const tableConfig: Record<string, string[]> = {};
    const pkConfig: Record<string, string> = {};
    
    tables.forEach(table => {
      const key = `${type}:${table}`;
      if (selectedFields[key]) tableConfig[table] = selectedFields[key];
      if (primaryKeys[key]) pkConfig[table] = primaryKeys[key];
    });

    try {
      const res = await axios.post('/api/oracle/import-tables', { 
        type, 
        tables,
        filters: tableFilters[type] || {},
        substitutions: substitutions[type] || {},
        tableConfig,
        primaryKeys: pkConfig,
        dateFields
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setImportReports(prev => ({ ...prev, [type]: res.data.report }));
      alert(res.data.message);
    } catch (error: any) {
      alert(error.response?.data?.message || "Erreur lors de l'importation");
    } finally {
      setImporting(prev => ({ ...prev, [type]: false }));
    }
  };

  const fetchTiles = async () => {
    try {
      const response = await fetch('/api/tiles-all', { headers: { 'Authorization': `Bearer ${token}` } });
      if (response.ok) {
        const data = await response.json();
        setTiles(Array.isArray(data) ? data.sort((a: any, b: any) => a.sort_order - b.sort_order) : []);
      }
    } catch (e) {}
  };

  const fetchModules = async () => {
    try {
      const response = await fetch('/api/admin/modules', { headers: { 'Authorization': `Bearer ${token}` } });
      if (response.ok) {
        const data = await response.json();
        setAppModules(Array.isArray(data) ? data : []);
      }
    } catch { /* ignore */ }
  };

  const toggleModuleVisibility = async (key: string, isVisible: boolean) => {
    // MAJ optimiste
    setAppModules(prev => prev.map(m => m.key === key ? { ...m, is_visible: isVisible } : m));
    try {
      const response = await fetch(`/api/admin/modules/${key}`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_visible: isVisible }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (err: any) {
      alert(`Erreur mise à jour module : ${err.message || 'échec'}`);
      // rollback en cas d'erreur
      setAppModules(prev => prev.map(m => m.key === key ? { ...m, is_visible: !isVisible } : m));
    }
  };

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const response = await axios.get('/api/users', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setUsers(response.data || []);
    } catch (error) {
      console.error('Error fetching users:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchADSettings = async () => {
    try {
      const response = await fetch('/api/ad-settings', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setAdConfig({ 
          is_enabled: !!data.is_enabled,
          host: data.host || '',
          port: data.port || 389,
          base_dn: data.base_dn || '',
          required_group: data.required_group || '',
          bind_dn: data.bind_dn || '',
          // Si un mot de passe est déjà enregistré, on affiche un masque
          // Le backend préserve le mdp existant si on renvoie '••••••••'
          bind_password: data.bind_password ? '••••••••' : ''
        });
      }
    } catch (error) {
      console.error('Erreur chargement AD:', error);
    }
  };

  const fetchAzureSettings = async () => {
    try {
      const response = await fetch('/api/azure-ad-settings', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setAzureConfig({
          is_enabled: !!data.is_enabled,
          tenant_id: data.tenant_id || '',
          client_id: data.client_id || '',
          client_secret: data.client_secret ? '••••••••' : '',
          redirect_uri: data.redirect_uri || (window.location.origin + '/api/auth/azure/callback'),
          mailbox: data.mailbox || ''
        });
      }
    } catch (error) {
      console.error('Erreur chargement Azure AD:', error);
    }
  };

  const fetchGLPISettings = async () => {
    try {
      const res = await fetch('/api/glpi/settings', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setGlpiConfig({ ...data, is_enabled: !!data.is_enabled });
      }
    } catch (e) {}
  };

  const fetchTranscriptSettings = async () => {
    try {
      const response = await fetch('/api/transcript-settings', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setTranscriptDefaults({
          custom: data.default_custom_prompt || '',
          physical: data.default_physical_prompt || '',
        });
        setTranscriptConfig({
          groq_api_key: data.groq_api_key ? '••••••••' : '',
          default_model: data.default_model || 'llama-3.3-70b-versatile',
          ai_provider: data.ai_provider || 'groq',
          gemini_api_key: data.gemini_api_key ? '••••••••' : '',
          openrouter_api_key: data.openrouter_api_key ? '••••••••' : '',
          anthropic_api_key: data.anthropic_api_key ? '••••••••' : '',
          ollama_host: data.ollama_host || 'http://localhost:11434',
          anthropic_model: data.anthropic_model || 'claude-3-5-sonnet-20240620',
          custom_prompt: data.custom_prompt || '',
          max_chars_context: data.max_chars_context || '',
          ai_reformulate_prompt: data.ai_reformulate_prompt || '',
          physical_prompt: data.physical_prompt || '',
          ai_summary_source: data.ai_summary_source === 'local' ? 'local' : 'apm',
          transcript_apm_default_model: data.transcript_apm_default_model || '',
          transcript_ai_restrict_local: data.transcript_ai_restrict_local === 'true' ? 'true' : '',
          ticket_reformulate_ai_source: data.ticket_reformulate_ai_source === 'apm' ? 'apm' : 'local',
          ticket_reformulate_apm_model: data.ticket_reformulate_apm_model || '',
          summary_notice_text: data.summary_notice_text || '',
          contrat_analyse_prompt: data.contrat_analyse_prompt || '',
          contrat_analyse_ai_source: data.contrat_analyse_ai_source === 'local' ? 'local' : 'apm',
          contrat_analyse_apm_model: data.contrat_analyse_apm_model || ''
        });
      }
    } catch (error) {
      console.error('Erreur chargement Transcript settings:', error);
    }
  };

  const fetchApmModelsList = async () => {
    setApmModelsLoading(true);
    setApmModelsError('');
    try {
      const response = await fetch('/api/transcript-settings/apm-models', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();
      if (response.ok) {
        setApmModelsList(Array.isArray(data.models) ? data.models : []);
      } else {
        setApmModelsError(data.message || "Impossible de charger les modèles API Ville.");
      }
    } catch {
      setApmModelsError("Impossible de charger les modèles API Ville.");
    } finally {
      setApmModelsLoading(false);
    }
  };

  const formatCountdown = (nextSyncTime: Date | null): string => {
    if (!nextSyncTime) return 'N/A';
    const now = new Date();
    const nextTime = new Date(nextSyncTime);
    const diff = nextTime.getTime() - now.getTime();

    // If time has passed but is within 1 minute, show "À peu près maintenant"
    if (diff <= 0 && diff > -60000) return 'À peu près maintenant';
    // If time is significantly in the past, return "Dépassé"
    if (diff < -60000) return 'Dépassé - en attente de mise à jour';

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    if (days > 0) return `${days}j ${hours}h ${minutes}m`;
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
  };

  const fetchOracleAutomationConfig = async () => {
    try {
      const res = await axios.get('/api/oracle-automation/config', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const automations: Record<string, any> = {};
      const nextTimes: Record<string, Date> = {};
      res.data.forEach((config: any) => {
        automations[config.sync_type] = {
          enabled: config.enabled,
          frequency: config.frequency
        };
        if (config.next_sync_at) {
          nextTimes[config.sync_type] = new Date(config.next_sync_at);
        }
      });
      setOracleAutomations(automations);
      setNextSyncTimes(nextTimes);
    } catch (err) {
      console.error('Error fetching oracle automation config:', err);
    }
  };

  const saveOracleAutomationConfig = async (syncType: string) => {
    setIsSavingAutomation({ ...isSavingAutomation, [syncType]: true });
    try {
      await axios.put('/api/oracle-automation/config', {
        sync_type: syncType,
        enabled: oracleAutomations[syncType]?.enabled || false,
        frequency: oracleAutomations[syncType]?.frequency || 'daily'
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      alert('Configuration de synchronisation enregistrée avec succès');

      // Reload the config to get updated next_sync_at
      setTimeout(fetchOracleAutomationConfig, 500);
    } catch (err: any) {
      console.error('Error saving oracle automation config:', err);
      alert(`Erreur lors de l'enregistrement: ${err.response?.data?.error || err.message}`);
    } finally {
      setIsSavingAutomation({ ...isSavingAutomation, [syncType]: false });
    }
  };

  const fetchOracleSyncLogs = async () => {
    setIsLoadingOracleLogs(true);
    try {
      const res = await axios.get('/api/oracle-automation/logs?limit=50', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setOracleSyncLogs(res.data.logs || []);
    } catch (err) {
      console.error('Error fetching oracle sync logs:', err);
    } finally {
      setIsLoadingOracleLogs(false);
    }
  };

  const testOracleSync = async (syncType: string) => {
    setIsTestingAutomation({ ...isTestingAutomation, [syncType]: true });
    try {
      const res = await axios.post(`/api/oracle-automation/test/${syncType}`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.data.success) {
        const detail = res.data.records_synced != null
          ? `${res.data.records_synced} enregistrement(s) synchronisé(s)`
          : (res.data.message || 'Synchronisation lancée — consultez les logs pour les détails.');
        alert(`Test de synchronisation ${syncType} réussi!\n${detail}`);
        // Recharger les logs
        setTimeout(fetchOracleSyncLogs, 1500);
      } else {
        alert(`Erreur lors du test de synchronisation ${syncType}:\n${res.data.error}`);
      }
    } catch (err: any) {
      alert(`Erreur lors du test: ${err.response?.data?.error || err.message}`);
    } finally {
      setIsTestingAutomation({ ...isTestingAutomation, [syncType]: false });
    }
  };

  const fetchOracleSettings = async () => {
    try {
      const res = await fetch('/api/oracle-settings', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        const types = ['FINANCES', 'DELIB', 'ASTECH', 'CONCERTO'];
        const syncedData = types.map(t => {
          const existing = data.find((d: any) => d.type === t);
          return existing || { type: t, host: '', port: 1521, service_name: '', username: '', password: '', is_enabled: 0 };
        });
        setOracleConfigs(syncedData);
        
        // Load permanent sync config for each type
        for (const type of types) {
          const configRes = await axios.get(`/api/oracle/sync-config/${type}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (configRes.data && Array.isArray(configRes.data)) {
            const tables = configRes.data.map((item: any) => item.table_name);
            const filters: Record<string, string> = {};

            const newSelectedFields: Record<string, string[]> = {};
            const newPrimaryKeys: Record<string, string> = {};
            const newSubstitutions: Record<string, any> = {};
            const newDateFields: Record<string, string[]> = {};

            configRes.data.forEach((item: any) => {
              filters[item.table_name] = item.where_clause || '';
              if (item.config_json) {
                try {
                  const config = JSON.parse(item.config_json);
                  const key = `${type}:${item.table_name}`;
                  if (config.selectedFields) newSelectedFields[key] = config.selectedFields;
                  if (config.primaryKey) newPrimaryKeys[key] = config.primaryKey;
                  if (config.substitutions) newSubstitutions[item.table_name] = config.substitutions;
                  if (config.dateFields) newDateFields[key] = config.dateFields;
                } catch (e) {}
              }
            });

            setSelectedTables(prev => ({ ...prev, [type]: tables }));
            setTableFilters(prev => ({ ...prev, [type]: filters }));
            setSelectedFields(prev => ({ ...prev, ...newSelectedFields }));
            setPrimaryKeys(prev => ({ ...prev, ...newPrimaryKeys }));
            setSubstitutions(prev => ({ ...prev, [type]: { ...(prev[type] || {}), ...newSubstitutions } }));
            setDateFields(prev => ({ ...prev, ...newDateFields }));
          }
        }      }
    } catch (e) {}
  };

  const handleSaveOracleSyncConfig = async (type: string) => {
    setIsSaving(true);
    
    // Préparer les configurations avancées pour chaque table
    const advancedConfigs: Record<string, any> = {};
    const tables = selectedTables[type] || [];
    
    tables.forEach(table => {
      const key = `${type}:${table}`;
      advancedConfigs[table] = {
        selectedFields: selectedFields[key] || [],
        primaryKey: primaryKeys[key] || null,
        substitutions: substitutions[type]?.[table] || {},
        dateFields: dateFields[key] || []
      };
    });

    try {
      await axios.post('/api/oracle/sync-config', {
        type,
        tables,
        filters: tableFilters[type] || {},
        advancedConfigs
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert('Configuration de synchronisation enregistrée');
    } catch (error) {
      alert('Erreur lors de la sauvegarde de la configuration');
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (section === 'tiles') { fetchTiles(); fetchModules(); }
    if (section === 'users') { fetchTiles(); fetchUsers(); }
    if (section === 'ad') fetchADSettings();
    if (section === 'azure-ad') fetchAzureSettings();
    if (section === 'glpi') { fetchGLPISettings(); fetchSyncLogs(); fetchScheduledSyncs(); }
    if (section === 'oracle') {
      fetchOracleSettings();
      fetchOracleAutomationConfig();
      fetchOracleSyncLogs();
      fetchFinanceShareSettings();
    }
    if (section === 'mariadb') fetchMariaDBSettings();
    if (section === 'transcript') { fetchTranscriptSettings(); fetchApmModelsList(); }
    if (section === 'main') { fetchTiles(); fetchUsers(); }
  }, [section, token]);

  useEffect(() => {
    const updateCountdowns = () => {
      const newCountdowns: Record<string, string> = {};
      Object.entries(nextSyncTimes).forEach(([type, nextTime]) => {
        newCountdowns[type] = formatCountdown(nextTime);
      });
      setCountdowns(newCountdowns);
    };

    updateCountdowns();
    const interval = setInterval(updateCountdowns, 1000);
    return () => clearInterval(interval);
  }, [nextSyncTimes]);

  const handleSaveGLPI = async () => {
    setIsSaving(true);
    try {
      await axios.post('/api/glpi/settings', glpiConfig, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert('paramètres GLPI enregistrés');
    } catch (error) {
      alert('Erreur lors de l\'enregistrement');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestGLPI = async () => {
    setIsTesting(true);
    setGlpiTestResult(null);
    try {
      const response = await axios.post('/api/glpi/test-connection', {
        url: glpiConfig.url,
        app_token: glpiConfig.app_token,
        user_token: glpiConfig.user_token,
        login: glpiConfig.login,
        password: glpiConfig.password
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setGlpiTestResult({ success: response.data.success, message: response.data.message });
    } catch (error: any) {
      const msg = error.response?.data?.message || 'Erreur lors du test';
      setGlpiTestResult({ success: false, message: msg });
    } finally {
      setIsTesting(false);
    }
  };

  const handleCountTickets = async () => {
    setIsLoadingTickets(true);
    try {
      const res = await fetch('/api/glpi/tickets-count', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setTicketsCount(data.count);
      } else {
        const data = await res.json();
        alert(data.message);
      }
    } catch (e) {
      alert('Erreur lors de la récupération du nombre de tickets');
    } finally {
      setIsLoadingTickets(false);
    }
  };

  const handleFetchRecentTickets = async () => {
    setIsSyncingRecent(true);
    try {
      const res = await axios.post('/api/glpi/sync-recent', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`Synchronisation réussie : ${res.data.count} tickets importés.`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation');
    } finally {
      setIsSyncingRecent(false);
    }
  };

  const fetchSyncLogs = async () => {
    try {
      const params = new URLSearchParams();
      if (syncLogFilters.type) params.set('type', syncLogFilters.type);
      if (syncLogFilters.status) params.set('status', syncLogFilters.status);
      if (syncLogFilters.dateFrom) params.set('date_from', syncLogFilters.dateFrom);
      if (syncLogFilters.dateTo) params.set('date_to', syncLogFilters.dateTo);
      const res = await axios.get(`/api/glpi/sync-logs?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setSyncLogs(res.data);
    } catch (e) {
      console.error('Erreur chargement logs:', e);
    }
  };

  useEffect(() => {
    fetchSyncLogs();
    setSyncLogsPage(1);
  }, [syncLogFilters]);

  const fetchScheduledSyncs = async () => {
    try {
      const res = await axios.get('/api/glpi/scheduled-syncs', {
        headers: { Authorization: `Bearer ${token}` }
      });
      setScheduledSyncs(res.data);
    } catch (e) {
      console.error('Erreur chargement synchros programmées:', e);
    }
  };

  const handleSaveScheduledSync = async () => {
    try {
      const payload = {
        frequency_type: newScheduledSync.frequency_type,
        frequency_value: newScheduledSync.frequency_value,
        execution_time: newScheduledSync.frequency_type === 'days' ? newScheduledSync.execution_time : '00:00',
        is_enabled: newScheduledSync.is_enabled
      };
      if (editingScheduledSync) {
        await axios.put(`/api/glpi/scheduled-syncs/${editingScheduledSync.id}`, payload, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } else {
        await axios.post('/api/glpi/scheduled-syncs', {
          ...newScheduledSync,
          execution_time: newScheduledSync.frequency_type === 'days' ? newScheduledSync.execution_time : '00:00'
        }, {
          headers: { Authorization: `Bearer ${token}` }
        });
      }
      setShowScheduledModal(false);
      setEditingScheduledSync(null);
      setNewScheduledSync({ sync_type: 'tickets', sync_mode: 'recent', frequency_type: 'minutes', frequency_value: 30, execution_time: '00:00', is_enabled: true });
      fetchScheduledSyncs();
      fetchSyncLogs();
    } catch (e) {
      console.error('Erreur sauvegarde synchro programmée:', e);
      alert('Erreur lors de la sauvegarde');
    }
  };

  const handleDeleteScheduledSync = async (id: number) => {
    if (!window.confirm('Supprimer cette synchro programmée ?')) return;
    try {
      await axios.delete(`/api/glpi/scheduled-syncs/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchScheduledSyncs();
    } catch (e) {
      console.error('Erreur suppression synchro programmée:', e);
    }
  };

  const handleRunScheduledSync = async (id: number) => {
    try {
      await axios.post(`/api/glpi/scheduled-syncs/${id}/run`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchSyncLogs();
    } catch (e) {
      console.error('Erreur lancement synchro:', e);
    }
  };

  const handleToggleScheduledSync = async (sync: any) => {
    try {
      await axios.put(`/api/glpi/scheduled-syncs/${sync.id}`, {
        is_enabled: !sync.is_enabled
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchScheduledSyncs();
    } catch (e) {
      console.error('Erreur toggle synchro:', e);
    }
  };

  const handleSyncAllTickets = async () => {
    if (!window.confirm("Synchronisation COMPLÈTE en une seule passe : tickets + descriptions + traitements (suivis), récupérés en parallèle. Sur l'intégralité de la base GLPI (+36 000 tickets), cela peut prendre plusieurs minutes. Continuer ?")) return;

    setIsSyncingAll(true);
    setSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      pollInterval = setInterval(async () => {
        try {
          const res = await axios.get('/api/glpi/sync-status', {
            headers: { Authorization: `Bearer ${token}` }
          });
          setSyncStatus(res.data);
          if (!res.data.active) {
            clearInterval(pollInterval!);
            setIsSyncingAll(false);
          }
        } catch (e: unknown) {
          const err = e as { response?: { status: number }; message?: string };
          console.error('[GLPI Polling] Erreur:', err.response?.status, err.message);
        }
      }, 1000);
    };

    startPolling();

    try {
      const response = await axios.post('/api/glpi/sync-full', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const d = response.data;
      alert(`Synchronisation complète réussie : ${d.count} / ${d.total} tickets, ${d.descriptions ?? 0} descriptions, ${d.followups ?? 0} traitements.`);
    } catch (error: any) {
      if (pollInterval) clearInterval(pollInterval);
      setSyncStatus(prev => ({ ...prev, active: false }));
      setIsSyncingAll(false);
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation totale');
    }
  };

  const handleCancelSync = async () => {
    if (!window.confirm('Voulez-vous vraiment annuler la synchronisation en cours ?')) return;
    try {
      await axios.post('/api/glpi/sync-cancel', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert('Annulation demandée. La synchronisation s\'arrêtera bientôt.');
    } catch (e) {
      console.error('Erreur lors de l\'annulation:', e);
    }
  };

  const handleSyncObservers = async () => {
    if (!window.confirm('Synchroniser les observateurs GLPI ? Cette opération peut prendre plusieurs minutes.')) return;
    
    setIsSyncingObservers(true);
    setObserversSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-observers-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        setObserversSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling observers:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-observers', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`Synchronisation des observateurs réussie : ${response.data.count} observateurs importés.`);
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation des observateurs');
    } finally {
      setIsSyncingObservers(false);
      setObserversSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleCancelObserversSync = async () => {
    if (!window.confirm('Voulez-vous vraiment annuler la synchronisation des observateurs ?')) return;
    try {
      await axios.post('/api/glpi/sync-observers-cancel', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert('Annulation demandée. La synchronisation s\'arrêtera bientôt.');
    } catch (e) {
      console.error('Erreur lors de l\'annulation:', e);
    }
  };

  const handleSyncObserversRecent = async () => {
    setIsSyncingObservers(true);
    setObserversSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-observers-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        setObserversSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling observers:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-observers-recent', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`Synchronisation réussie : ${response.data.count} observateurs importés.`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation');
    } finally {
      setIsSyncingObservers(false);
      setObserversSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleSyncFollowups = async () => {
    if (!window.confirm('Synchroniser tous les traitements de tickets ? Cette opération peut prendre plusieurs minutes.')) return;
    
    setIsSyncingFollowups(true);
    setFollowupsSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-followups-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        setFollowupsSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling followups:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-followups', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`Synchronisation réussie : ${response.data.count} traitements importés.`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation des traitements');
    } finally {
      setIsSyncingFollowups(false);
      setFollowupsSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleSyncFollowupsRecent = async () => {
    setIsSyncingFollowups(true);
    setFollowupsSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-followups-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        setFollowupsSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling followups:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-followups-recent', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`Synchronisation réussie : ${response.data.count} traitements importés.`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation');
    } finally {
      setIsSyncingFollowups(false);
      setFollowupsSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleCancelFollowupsSync = async () => {
    try {
      await axios.post('/api/glpi/sync-followups-cancel', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (e) {
      console.error('Erreur annulation followups:', e);
    }
  };

  const handleSyncDescriptions = async () => {
    if (!window.confirm('Synchroniser les descriptions (content) des tickets sans description ? Cette opération interroge GLPI ticket par ticket.')) return;

    setIsSyncingDescriptions(true);
    setDescriptionsSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-descriptions-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        setDescriptionsSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling descriptions:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-descriptions', {}, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const msg = response.data.message || `${response.data.count} description(s) synchronisée(s).`;
      alert(`Synchronisation réussie : ${msg}`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation des descriptions');
    } finally {
      setIsSyncingDescriptions(false);
      setDescriptionsSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleImportImages = async () => {
    if (!window.confirm('Importer en local toutes les images/documents GLPI référencés dans les tickets ?\nÀ lancer avant le décommissionnement de GLPI. L\'opération est reprenable (les documents déjà en cache sont ignorés).')) return;

    setIsImportingImages(true);
    setImagesImportStatus({ active: true, processed: 0, total: 0, ok: 0, missing: 0, errors: 0, skipped: 0, message: 'Analyse…' });

    const pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/import-images-status', { headers: { Authorization: `Bearer ${token}` } });
        setImagesImportStatus(res.data);
        if (!res.data.active) { clearInterval(pollInterval); setIsImportingImages(false); }
      } catch (e) { console.error('Erreur polling images:', e); }
    }, 1500);

    try {
      await axios.post('/api/glpi/import-images', {}, { headers: { Authorization: `Bearer ${token}` } });
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors du démarrage de l\'import des images');
      clearInterval(pollInterval);
      setIsImportingImages(false);
      setImagesImportStatus((prev: any) => ({ ...prev, active: false }));
    }
  };

  const handleSyncUserNames = async () => {
    if (!window.confirm('Résoudre les noms/prénoms des demandeurs et observateurs via l\'API GLPI (+ fallback AD) ? Cette opération peut prendre quelques minutes.')) return;

    setIsSyncingNames(true);
    setNamesSyncStatus({ active: true, processed: 0, total: 0, resolved: 0, source: 'glpi' });

    const pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-names-status', { headers: { Authorization: `Bearer ${token}` } });
        setNamesSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling names:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-user-names', {}, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 600000
      });
      const msg = response.data.message || `${response.data.resolved} noms résolus sur ${response.data.total}.`;
      alert(`Synchronisation des noms réussie : ${msg}`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation des noms');
    } finally {
      setIsSyncingNames(false);
      setNamesSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleCancelNamesSync = async () => {
    try {
      await axios.post('/api/glpi/sync-names-cancel', {}, { headers: { Authorization: `Bearer ${token}` } });
    } catch (e) {
      console.error('Erreur annulation names:', e);
    }
  };

  const handleSyncGroups = async () => {
    if (!window.confirm('Synchroniser les groupes GLPI ? Les noms des groupes seront mis à jour depuis GLPI.')) return;

    setIsSyncingGroups(true);
    setGroupsSyncStatus({ active: true, processed: 0, total: 0 });

    let pollInterval = setInterval(async () => {
      try {
        const res = await axios.get('/api/glpi/sync-groups-status', {
          headers: { Authorization: `Bearer ${token}` }
        });
        setGroupsSyncStatus(res.data);
        if (!res.data.active) clearInterval(pollInterval);
      } catch (e) {
        console.error('Erreur polling groups:', e);
      }
    }, 1500);

    try {
      const response = await axios.post('/api/glpi/sync-groups', {}, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 600000
      });
      alert(`Synchronisation des groupes réussie : ${response.data.count} assignation(s), ${response.data.groups} groupe(s) trouvé(s).`);
      fetchSyncLogs();
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la synchronisation des groupes');
    } finally {
      setIsSyncingGroups(false);
      setGroupsSyncStatus(prev => ({ ...prev, active: false }));
      clearInterval(pollInterval);
    }
  };

  const handleCancelGroupsSync = async () => {
    try {
      await axios.post('/api/glpi/sync-groups-cancel', {}, { headers: { Authorization: `Bearer ${token}` } });
    } catch (e) {
      console.error('Erreur annulation groups:', e);
    }
  };

  const handleTestCreateTicket = async () => {
    const title = prompt('Titre du ticket de test :');
    if (!title) return;
    const content = prompt('Description du ticket :') || title;
    const typeStr = prompt('Type (1=Incident, 2=Demande) :') || '1';
    const type = parseInt(typeStr) || 1;
    
    try {
      const response = await axios.post('/api/glpi/tickets', {
        title,
        content,
        type,
        urgency: 3
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`Ticket créé avec succès ! ID: ${response.data.ticket?.id || 'N/A'}`);
    } catch (error: any) {
      alert(error.response?.data?.message || 'Erreur lors de la création du ticket');
    }
  };

  const handleSaveOracle = async (config: any) => {
    setIsSaving(true);
    try {
      await axios.post('/api/oracle-settings', config, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`paramètres Oracle ${config.type} enregistrés`);
      fetchOracleSettings();
    } catch (error) {
      alert('Erreur lors de la sauvegarde');
    } finally {
      setIsSaving(false);
    }
  };

  const fetchFinanceShareSettings = async () => {
    try {
      const res = await axios.get('/api/finance/pj-share/settings', { headers: { Authorization: `Bearer ${token}` } });
      setFinanceShareSettings(res.data);
      setFinanceShareForm({ root_path: res.data.root_path || '', login: res.data.login || '', password: '', domain: res.data.domain || '', sedit_write_enabled: !!res.data.sedit_write_enabled });
    } catch (e) {
      // paramètres pas encore disponibles (API pas encore déployée côté backend) — ignoré silencieusement
    }
  };

  const handleSaveFinanceShare = async () => {
    setSavingFinanceShare(true);
    try {
      await axios.post('/api/finance/pj-share/settings', financeShareForm, {
        headers: { Authorization: `Bearer ${token}` }
      });
      await fetchFinanceShareSettings();
      alert('Compte d\'accès au partage de pièces jointes Sedit Finances enregistré.');
    } catch (error: any) {
      alert(error.response?.data?.error || 'Erreur lors de la sauvegarde du compte de partage.');
    } finally {
      setSavingFinanceShare(false);
    }
  };

  const handleTestFinanceShareFile = async (which: 'pdf' | 'xml') => {
    setTestingFinanceShare(which);
    setFinanceShareTestResult(null);
    try {
      const res = await axios.get(`/api/finance/pj-share/test-file?file=${which}`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: 'blob'
      });
      const source = res.headers['x-finance-share-source'];
      const login = res.headers['x-finance-share-login'];
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener');
      setFinanceShareTestResult({
        success: true,
        message: `Fichier de test (facture F26008278) affiché avec succès via le compte "${login}" (${source === 'finance' ? 'compte dédié Finance' : 'repli sur le compte de sauvegarde'}).`
      });
    } catch (error: any) {
      let message = 'Erreur lors du test d\'affichage.';
      try {
        const text = await (error.response?.data as Blob)?.text?.();
        if (text) message = JSON.parse(text).error || message;
      } catch (e) { /* ignore */ }
      setFinanceShareTestResult({ success: false, message });
    } finally {
      setTestingFinanceShare(null);
    }
  };

  const handleTestOracle = async (type: string) => {
    const config = oracleConfigs.find(c => c.type === type);
    if (!config) return;
    
    setIsTestingOracle(prev => ({ ...prev, [type]: true }));
    setOracleTestResults(prev => ({ ...prev, [type]: { success: false, message: 'Test en cours...' } }));
    
    try {
        const res = await axios.post('/api/oracle/test-connection', { host: config.host, type }, {
            headers: { Authorization: `Bearer ${token}` }
        });
        setOracleTestResults(prev => ({ ...prev, [type]: { success: res.data.success, message: res.data.message } }));
    } catch (error: any) {
        setOracleTestResults(prev => ({ ...prev, [type]: { success: false, message: error.response?.data?.message || 'Erreur de connexion' } }));
    } finally {
        setIsTestingOracle(prev => ({ ...prev, [type]: false }));
    }
  };

  const fetchMariaDBSettings = async () => {
    try {
      const res = await fetch('/api/mariadb-settings', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        const types = ['MAIN'];
        const syncedData = types.map(t => {
          const existing = data.find((d: any) => d.type === t);
          return existing || { type: t, host: '', port: 3306, user: '', password: '', database: '', is_enabled: 0 };
        });
        setMariadbConfigs(syncedData);
      }
    } catch (e) {}
  };

  const handleSaveMariaDB = async (config: any) => {
    setIsSaving(true);
    try {
      await axios.post('/api/mariadb-settings', config, {
        headers: { Authorization: `Bearer ${token}` }
      });
      alert(`paramètres MariaDB ${config.type} enregistrés`);
      fetchMariaDBSettings();
    } catch (error) {
      alert('Erreur lors de la sauvegarde');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestMariaDB = async (type: string) => {
    const config = mariadbConfigs.find(c => c.type === type);
    if (!config) return;
    
    setIsTestingOracle(prev => ({ ...prev, [`MARIADB_${type}`]: true }));
    
    try {
        const res = await axios.post('/api/mariadb/test-connection', { type }, {
            headers: { Authorization: `Bearer ${token}` }
        });
        alert(res.data.message);
    } catch (error: any) {
        alert(error.response?.data?.message || 'Erreur de connexion MariaDB');
    } finally {
        setIsTestingOracle(prev => ({ ...prev, [`MARIADB_${type}`]: false }));
    }
  };

  const handleCheckMariaDBTables = async (type: string) => {
    setIsTestingOracle(prev => ({ ...prev, [`MARIADB_${type}`]: true }));
    try {
        const res = await axios.post('/api/mariadb/check-tables', { type }, {
            headers: { Authorization: `Bearer ${token}` }
        });
        setOracleTestResults(prev => ({ 
            ...prev, 
            [`MARIADB_${type}`]: { success: true, message: res.data.message, details: res.data.details } 
        }));
    } catch (error: any) {
        setOracleTestResults(prev => ({ 
            ...prev, 
            [`MARIADB_${type}`]: { success: false, message: error.response?.data?.message || 'Erreur lors du listage des tables' } 
        }));
    } finally {
        setIsTestingOracle(prev => ({ ...prev, [`MARIADB_${type}`]: false }));
    }
  };

  const handleCheckOracleTables = async (type: string) => {
    setIsTestingOracle(prev => ({ ...prev, [type]: true }));
    try {
        const res = await axios.post('/api/oracle/check-tables', { type }, {
            headers: { Authorization: `Bearer ${token}` }
        });
        setOracleTestResults(prev => ({ ...prev, [type]: { success: res.data.success, message: res.data.message, details: res.data.details } }));
    } catch (error: any) {
        setOracleTestResults(prev => ({ ...prev, [type]: { success: false, message: 'Erreur lors de la vérification' } }));
    } finally {
        setIsTestingOracle(prev => ({ ...prev, [type]: false }));
    }
  };

  const handleSaveAD = async () => {
    setIsSaving(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/ad-settings', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(adConfig)
      });
      if (response.ok) {
        setTestResult({ success: true, message: 'Configuration enregistrée avec succès.' });
      } else {
        setTestResult({ success: false, message: 'Erreur lors de l\'enregistrement.' });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAzure = async () => {
    setIsSaving(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/azure-ad-settings', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(azureConfig)
      });
      if (response.ok) {
        setTestResult({ success: true, message: 'Configuration Azure AD enregistrée avec succès.' });
      } else {
        setTestResult({ success: false, message: 'Erreur lors de l\'enregistrement Azure AD.' });
      }
    } catch (error) {
      setTestResult({ success: false, message: 'Erreur de connexion Azure AD.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveTranscript = async () => {
    setIsSaving(true);
    try {
      const response = await fetch('/api/transcript-settings', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(transcriptConfig)
      });
      if (response.ok) {
        alert('Configuration Transcript enregistrée');
        fetchTranscriptSettings();
      } else {
        alert('Erreur lors de l\'enregistrement');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestTranscript = async () => {
    setIsTestingTranscript(true);
    setTranscriptTestResult(null);
    try {
      const response = await fetch('/api/transcript-settings/test', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        setTranscriptTestResult(data);
      } catch {
        setTranscriptTestResult({ success: false, message: `Réponse inattendue du serveur: ${text.substring(0, 300)}` });
      }
    } catch (err: any) {
      setTranscriptTestResult({ success: false, message: err.message });
    } finally {
      setIsTestingTranscript(false);
    }
  };

  const handlePingAD = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/auth/ad-ping', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(adConfig)
      });
      const data = await response.json();
      setTestResult({ success: response.ok, message: data.message });
    } catch (error) {
      setTestResult({ success: false, message: 'Erreur de liaison au serveur AD.' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleVerifyUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testUser.username) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const response = await fetch('/api/auth/ad-test', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...adConfig, username: testUser.username })
      });
      const data = await response.json();
      setTestResult({ success: response.ok, message: data.message, data: data.data });
    } catch (error) {
      setTestResult({ success: false, message: 'Erreur de recherche.' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleVerifyComputer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!computerQuery) return;
    setIsTestingComputer(true);
    setComputerResult(null);
    try {
      const response = await fetch('/api/auth/ad-computer-lookup', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...adConfig, computerName: computerQuery })
      });
      const data = await response.json();
      setComputerResult({ success: response.ok, message: data.message, data: data.data });
    } catch (error) {
      setComputerResult({ success: false, message: 'Erreur de recherche.' });
    } finally {
      setIsTestingComputer(false);
    }
  };

  const handleVerifyAzureUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!azureTestUser.username) return;
    setIsTesting(true);
    setAzureTestResult(null);
    try {
      const response = await fetch('/api/admin/azure/lookup', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: azureTestUser.username })
      });
      const data = await response.json();
      setAzureTestResult({ success: data.success, message: data.message, data: data.data });
    } catch (error) {
      setAzureTestResult({ success: false, message: 'Erreur lors de la recherche Azure AD.' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleDeleteTile = async (id: number) => {
    const tile = tiles.find(t => t.id === id);
    if (tile?.is_module) { alert('Les tuiles module ne peuvent pas être supprimées.'); return; }
    if (window.confirm('Supprimer cette tuile ?')) {
      await fetch(`/api/tiles/${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${token}` } });
      fetchTiles();
    }
  };

  const handleMoveTile = async (index: number, direction: 'up' | 'down') => {
    const newTiles = [...tiles];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newTiles.length) return;
    [newTiles[index], newTiles[targetIndex]] = [newTiles[targetIndex], newTiles[index]];
    setTiles(newTiles);
    for (let i = 0; i < newTiles.length; i++) {
      await fetch(`/api/tiles/${newTiles[i].id}`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...newTiles[i], sort_order: i })
      });
    }
  };

  const handleSaveTile = async () => {
    try {
      let tileId: number;
      if (editingTile) {
        // Édition d'une tuile existante
        tileId = editingTile.id;
        const response = await fetch(`/api/tiles/${editingTile.id}`, {
          method: 'PUT',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: editingTile.title,
            icon: editingTile.icon || 'Box',
            description: editingTile.description || '',
            sort_order: editingTile.sort_order ?? 0,
            status: editingTile.status || 'active',
            is_public: editingTile.is_public ? 1 : 0
          })
        });
        if (!response.ok) { const e = await response.json().catch(() => ({})); throw new Error(e.error || e.message || `Erreur ${response.status}`); }
      } else if (newTile.title) {
        // Création d'une nouvelle tuile
        const response = await fetch('/api/tiles', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: newTile.title,
            icon: newTile.icon || 'Box',
            description: newTile.description || '',
            status: newTile.status || 'active',
            is_public: newTile.is_public ? 1 : 0,
            sort_order: tiles.length
          })
        });
        if (!response.ok) { const e = await response.json().catch(() => ({})); throw new Error(e.error || e.message || `Erreur ${response.status}`); }
        const result = await response.json();
        tileId = result.id;
      } else {
        throw new Error('Le titre de la tuile est requis');
      }

      // Sauvegarder les liens
      // Ajouter les nouveaux liens
      for (const link of editingLinks) {
        if (link.isNew) {
          const lr = await fetch(`/api/tiles/${tileId}/links`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              label: link.label,
              url: link.url,
              is_internal: link.is_internal
            })
          });
          if (!lr.ok) { const e = await lr.json().catch(() => ({})); throw new Error(e.error || e.message || `Erreur ${lr.status} sur le lien « ${link.label} »`); }
        }
      }

      // Supprimer les liens qui ont été retirés
      for (const originalLink of originalLinks) {
        const stillExists = editingLinks.some(l => l.id === originalLink.id);
        if (!stillExists && originalLink.id && typeof originalLink.id === 'number') {
          await fetch(`/api/links/${originalLink.id}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
          });
        }
      }

      setEditingTile(null);
      setEditingLinks([]);
      setOriginalLinks([]);
      setNewLink({ label: '', url: '', is_internal: 0 });
      setNewTile({ title: '', icon: 'Box', description: '', status: 'active', is_public: false });
      setShowTileModal(false);
      fetchTiles();
    } catch (error) {
      console.error('Erreur lors de la sauvegarde:', error);
      alert('Erreur lors de la sauvegarde de la tuile : ' + ((error as Error)?.message || 'erreur inconnue'));
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, unknown> = { ...newUser };
    if (newUser.ad_account) delete payload.password;
    const response = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (response.ok) {
      setNewUser({ username: '', password: '', role: 'user', service_code: '', service_complement: '', email: '', displayName: '', ad_account: false, authorized_tiles: [] });
      setIsAddingUser(false);
      fetchUsers();
    } else {
      let msg = `Erreur ${response.status}`;
      try { const d = await response.json(); msg = d.message || msg; } catch { /* ignore */ }
      alert(msg);
    }
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      const { role, is_approved, service_code, service_complement } = editingUser;
      const updatePayload: Record<string, any> = { role, is_approved, service_code, service_complement };
      if (editingUserPassword.trim()) updatePayload.password = editingUserPassword.trim();
      console.log('[DEBUG ADMIN] Saving user tiles:', JSON.stringify(editingUser.authorized_tiles));
      await axios.put(`/api/users/${editingUser.id}`, updatePayload, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const tilesRes = await axios.put(`/api/users/${editingUser.id}/tiles`, { tiles: editingUser.authorized_tiles || [] }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      console.log('[DEBUG ADMIN] Tiles save response:', tilesRes.data);
      setEditingUser(null);
      setEditingUserPassword('');
      fetchUsers();
    } catch (error: any) {
      console.error('Erreur mise à jour utilisateur:', error?.response?.data || error);
      alert(`Erreur lors de la mise à jour : ${error?.response?.data?.message || error?.message || 'Erreur inconnue'}`);
    }
  };

  const handleDeleteUser = async (id: number) => {
    if (window.confirm('Supprimer cet utilisateur ?')) {
      await axios.delete(`/api/users/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      fetchUsers();
    }
  };

  const formatActivityDate = (dateStr?: string | null) => {
    if (!dateStr) return 'Jamais';
    try {
      return new Intl.DateTimeFormat('fr-FR', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      }).format(new Date(dateStr));
    } catch (e) { return dateStr; }
  };

  const filteredUsers = (users || []).filter(u => 
    u.username?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    u.displayName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    u.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (u.service_code && u.service_code.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  if (loading && users.length === 0) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="animate-spin text-blue-500" size={48} />
      </div>
    );
  }

  return (
    <div className="admin-page-content animate-in fade-in duration-500">
        {/* Modal Synchro Programmée */}
        {showScheduledModal && (
          <div className="modal-overlay">
            <div className="modal-container" style={{ maxWidth: '500px' }}>
              <div className="modal-header">
                <div className="modal-header-info">
                  <div className="modal-icon-box emerald">
                    <Clock size={24} />
                  </div>
                  <div>
                    <h3 className="modal-title">{editingScheduledSync ? 'Modifier la synchro' : 'Nouvelle synchro programmée'}</h3>
                    <p className="modal-subtitle">Configurez la fréquence d'exécution automatique</p>
                  </div>
                </div>
                <button onClick={() => setShowScheduledModal(false)} className="icon-btn">
                  <X size={24} />
                </button>
              </div>
              <div className="modal-body padding">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', width: '100%' }}>
                  <div className="form-field">
                    <label className="field-label">Type de synchronisation</label>
                    <select 
                      className="admin-input"
                      value={newScheduledSync.sync_type}
                      onChange={e => setNewScheduledSync({...newScheduledSync, sync_type: e.target.value})}
                      disabled={!!editingScheduledSync}
                      style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                    >
                      <option value="tickets">Tickets</option>
                      <option value="observers">Observateurs</option>
                      <option value="followups">Traitements</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="field-label">Mode de synchronisation</label>
                    <select 
                      className="admin-input"
                      value={newScheduledSync.sync_mode}
                      onChange={e => setNewScheduledSync({...newScheduledSync, sync_mode: e.target.value})}
                      disabled={!!editingScheduledSync}
                      style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                    >
                      <option value="recent">Récents</option>
                      <option value="full">Totale</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="field-label">Fréquence</label>
                    <div style={{ display: 'flex', gap: '10px' }}>
                      <input
                        type="number"
                        className="admin-input"
                        value={newScheduledSync.frequency_value}
                        onChange={e => setNewScheduledSync({...newScheduledSync, frequency_value: parseInt(e.target.value) || 1})}
                        min={1}
                        style={{ width: '100px', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                      />
                      <select 
                        className="admin-input"
                        value={newScheduledSync.frequency_type}
                        onChange={e => setNewScheduledSync({...newScheduledSync, frequency_type: e.target.value})}
                        style={{ flex: 1, padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                      >
                        <option value="minutes">Minutes</option>
                        <option value="hours">Heures</option>
                        <option value="days">Jours</option>
                      </select>
                    </div>
                  </div>
                  {newScheduledSync.frequency_type === 'days' && (
                    <div className="form-field">
                      <label className="field-label">Heure d'exécution</label>
                      <input
                        type="time"
                        className="admin-input"
                        value={newScheduledSync.execution_time}
                        onChange={e => setNewScheduledSync({...newScheduledSync, execution_time: e.target.value})}
                        style={{ padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                      />
                    </div>
                  )}
                  <div className="form-field">
                    <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={newScheduledSync.is_enabled}
                        onChange={e => setNewScheduledSync({...newScheduledSync, is_enabled: e.target.checked})}
                      />
                      <span style={{ fontWeight: 600 }}>Activée</span>
                    </label>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <div></div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button onClick={() => setShowScheduledModal(false)} className="btn-admin-outline">Annuler</button>
                  <button onClick={handleSaveScheduledSync} className="btn-admin-primary" style={{ background: '#059669' }}>
                    <Save size={18} />
                    {editingScheduledSync ? 'Modifier' : 'Créer'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal Substitutions Oracle Assistée */}
        {/* Modal Super-Configuration Oracle (Structure + Jointures + Preview) */}
        {activeSelectionModal && (
          <div className="modal-overlay">
            <div className="modal-container large" style={{ maxWidth: '1400px', height: '90vh' }}>
              
              <div className="modal-header">
                <div className="modal-header-info">
                  <div className="modal-icon-box blue">
                    <Database size={24} />
                  </div>
                  <div>
                    <h3 className="modal-title">Configuration de l'import : {activeSelectionModal.table}</h3>
                    <p className="modal-subtitle">Définissez la structure, l'identifiant et les transformations de libellés.</p>
                  </div>
                </div>
                <button onClick={() => setActiveSelectionModal(null)} className="icon-btn">
                  <X size={24} />
                </button>
              </div>

              <div className="modal-body" style={{ display: 'flex', overflow: 'hidden' }}>
                {/* PARTIE GAUCHE : TABLEAU DE STRUCTURE */}
                <div style={{ flex: 1, overflow: 'auto', borderRight: '1px solid #f1f5f9', background: 'white' }}>
                  <table className="structure-table">
                    <thead>
                      <tr>
                        <th>Colonne</th>
                        <th>Aperçu</th>
                        <th style={{ textAlign: 'center' }}>Import</th>
                        <th style={{ textAlign: 'center' }}>Index</th>
                        <th style={{ textAlign: 'center' }}>Date</th>
                        <th style={{ textAlign: 'center' }}>Jointure</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(tableColumns[`${activeSelectionModal.type}:${activeSelectionModal.table}`] || []).map(col => {
                        const isSelected = (selectedFields[`${activeSelectionModal.type}:${activeSelectionModal.table}`] || []).includes(col);
                        const isPK = primaryKeys[`${activeSelectionModal.type}:${activeSelectionModal.table}`] === col;
                        const isDate = (dateFields[`${activeSelectionModal.type}:${activeSelectionModal.table}`] || []).includes(col);
                        const hasSubst = !!substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[col];
                        const isActive = activeFieldConfig === col;
                        const previewVal = tablePreviews[`${activeSelectionModal.type}:${activeSelectionModal.table}`]?.[col];

                        return (
                          <tr key={col} style={{ 
                            background: isActive ? '#eff6ff' : (isPK ? '#f0f9ff' : 'transparent'),
                            transition: 'all 0.2s'
                          }}>
                            <td onClick={() => setActiveFieldConfig(col)} style={{ cursor: 'pointer' }}>
                              <div style={{ display: 'flex', flexDirection: 'column' }}>
                                <span style={{ fontFamily: 'monospace', fontWeight: 'bold', fontSize: '12px', color: isActive ? '#2563eb' : '#334155' }}>{col}</span>
                                <span style={{ fontSize: '9px', color: '#94a3b8' }}>→ {activeSelectionModal.table.toUpperCase()}_{col}</span>
                              </div>
                            </td>
                            <td>
                              <div className="preview-box" style={{ maxWidth: '150px' }}>
                                {previewVal !== null && previewVal !== undefined ? String(previewVal) : <span style={{ opacity: 0.3, fontStyle: 'italic' }}>NULL</span>}
                              </div>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <input 
                                type="checkbox" 
                                style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                                checked={isSelected}
                                onChange={() => toggleFieldSelection(activeSelectionModal.type, activeSelectionModal.table, col)}
                              />
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <button 
                                onClick={() => setTablePK(activeSelectionModal.type, activeSelectionModal.table, col)}
                                className={`icon-btn ${isPK ? 'active' : ''}`}
                                style={isPK ? { background: '#2563eb', color: 'white' } : { background: '#f1f5f9' }}
                              >
                                <Key size={14} />
                              </button>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <button 
                                onClick={() => toggleDateField(activeSelectionModal.type, activeSelectionModal.table, col)}
                                className={`icon-btn ${isDate ? 'active' : ''}`}
                                style={isDate ? { background: '#f59e0b', color: 'white' } : { background: '#f1f5f9' }}
                                title="Marquer comme champ Date"
                              >
                                <HistoryIcon size={14} />
                              </button>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <button 
                                onClick={() => { setActiveFieldConfig(col); setSearchTableRef(''); }}
                                className={`icon-btn ${hasSubst ? 'active' : ''}`}
                                style={{ 
                                  background: hasSubst ? '#10b981' : '#f1f5f9', 
                                  color: hasSubst ? 'white' : '#94a3b8',
                                  border: isActive ? '2px solid #2563eb' : 'none'
                                }}
                              >
                                <Activity size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* PARTIE DROITE : ASSISTANT DE JOINTURE */}
                <div style={{ width: '400px', background: '#f8fafc', padding: '30px', overflowY: 'auto' }}>
                  {!activeFieldConfig ? (
                    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', opacity: 0.4 }}>
                      <div style={{ width: '60px', height: '60px', background: '#e2e8f0', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '15px' }}>
                        <Box size={30} />
                      </div>
                      <p style={{ fontSize: '12px', fontWeight: 'bold' }}>Cliquez sur un champ ou sur l'icône <Activity size={12} /> pour configurer une jointure.</p>
                    </div>
                  ) : (
                    <div className="animate-in slide-in-from-right-4 duration-300">
                      <div style={{ marginBottom: '25px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <h4 style={{ margin: 0, fontSize: '16px', fontWeight: '900' }}>Jointure : <span style={{ color: '#2563eb' }}>{activeFieldConfig}</span></h4>
                        {substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig] && (
                          <button onClick={() => updateSubstitution(activeSelectionModal.type, activeSelectionModal.table, activeFieldConfig, null)} style={{ fontSize: '10px', color: '#ef4444', fontWeight: 'bold', border: 'none', background: 'none', cursor: 'pointer' }}>Supprimer</button>
                        )}
                      </div>

                      <div className="config-section-title"><div className="step-badge">1</div> Table de référence</div>
                      <div className="search-input-wrapper">
                        <Search className="search-icon-inside" size={16} />
                        <input 
                          style={{ padding: '12px 12px 12px 40px', fontSize: '12px' }}
                          placeholder="Rechercher (ex: SERVICE...)"
                          value={searchTableRef}
                          onChange={(e) => setSearchTableRef(e.target.value.toUpperCase())}
                        />
                      </div>

                      {searchTableRef && (
                        <div className="table-ref-list" style={{ gridTemplateColumns: '1fr' }}>
                          {(allOracleTables[activeSelectionModal.type] || [])
                            .filter(t => t.includes(searchTableRef))
                            .map(t => (
                              <button key={t} onClick={() => { handleSelectRefTable(activeSelectionModal.type, t, activeFieldConfig); setSearchTableRef(''); }} className="table-ref-item">{t}</button>
                            ))
                          }
                        </div>
                      )}

                      {substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig]?.secondaryTable && (
                        <>
                          <div style={{ padding: '12px', background: '#eff6ff', borderRadius: '12px', border: '1px solid #dbeafe', marginBottom: '20px' }}>
                            <span className="stat-label-mini">Table liée</span>
                            <div style={{ fontWeight: 'bold', fontSize: '12px', fontFamily: 'monospace' }}>{substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig].secondaryTable}</div>
                          </div>

                          <div className="config-section-title"><div className="step-badge">2</div> Champ ID</div>
                          <select 
                            className="luxe-select" style={{ padding: '10px', fontSize: '12px', marginBottom: '20px' }}
                            value={substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig]?.joinField || ''}
                            onChange={(e) => updateSubstitution(activeSelectionModal.type, activeSelectionModal.table, activeFieldConfig, { ...substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig], joinField: e.target.value })}
                          >
                            <option value="">-- Choisir ID --</option>
                            {(tableColumns[`${activeSelectionModal.type}:${substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig].secondaryTable}`] || []).map(c => <option key={c} value={c}>{c}</option>)}
                          </select>

                          <div className="config-section-title"><div className="step-badge">3</div> Champs Libellés (Multi)</div>
                          <div className="table-ref-list" style={{ gridTemplateColumns: '1fr', maxHeight: '150px' }}>
                            {(tableColumns[`${activeSelectionModal.type}:${substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig].secondaryTable}`] || []).map(c => {
                              const isChecked = (substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig]?.labelFields || []).includes(c);
                              return (
                                <label key={c} className="table-checkbox-label" style={{ padding: '5px 10px' }}>
                                  <input 
                                    type="checkbox" 
                                    checked={isChecked}
                                    onChange={() => toggleLabelField(activeSelectionModal.type, activeSelectionModal.table, activeFieldConfig, c)}
                                  />
                                  <span style={{ fontSize: '11px', fontFamily: 'monospace' }}>{c}</span>
                                </label>
                              );
                            })}
                          </div>

                          <div className="sql-preview" style={{ padding: '15px', fontSize: '9px', marginTop: '20px', border: '1px solid #10b981' }}>
                            <div style={{ color: '#64748b', marginBottom: '8px', textTransform: 'uppercase', fontWeight: '900' }}>Résultat de la jointure (Concaténé) :</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <span style={{ color: '#94a3b8' }}>{String(tablePreviews[`${activeSelectionModal.type}:${activeSelectionModal.table}`]?.[activeFieldConfig])}</span>
                              <span style={{ color: '#10b981' }}>→</span>
                              <span style={{ color: joinPreviewResult === "XXXXX" ? '#ef4444' : '#10b981', fontWeight: 'bold', fontSize: '11px' }}>
                                {joinPreviewResult || "Choisir des champs..."}
                              </span>
                            </div>
                          </div>

                          <div className="sql-preview" style={{ padding: '15px', fontSize: '9px', marginTop: '10px', opacity: 0.6 }}>
                            <div style={{ color: '#10b981' }}>REF.{substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig].labelField} AS {activeFieldConfig}</div>
                            <div style={{ opacity: 0.5 }}>ON T1.{activeFieldConfig} = REF.{substitutions[activeSelectionModal.type]?.[activeSelectionModal.table]?.[activeFieldConfig].joinField}</div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="modal-footer">
                <div className="footer-stats">
                  <div className="stat-item">
                    <span className="stat-label-mini">Colonnes</span>
                    <span className="stat-value-mini">{(selectedFields[`${activeSelectionModal.type}:${activeSelectionModal.table}`] || []).length} sélectionnés</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label-mini">Transformations</span>
                    <span className="stat-value-mini" style={{ color: '#10b981' }}>{Object.keys(substitutions[activeSelectionModal.type]?.[activeSelectionModal.table] || {}).length} actives</span>
                  </div>
                </div>
                <button onClick={() => setActiveSelectionModal(null)} className="btn btn-primary" style={{ borderRadius: '12px' }}>
                  <CheckCircle2 size={18} /> Valider la configuration
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Substitutions Oracle Assistée (Retirée car fusionnée) */}

        {section === 'main' && (
          <div className="space-y-8">
            <div className="welcome-banner">
              <div className="banner-content">
                <h2>Vue d'ensemble</h2>
                <p>Bienvenue dans votre console d'administration. Gérez les paramètres globaux du DSI Hub.</p>
              </div>
              <ShieldCheck size={80} className="banner-icon" />
            </div>

            <div className="stats-cards">
              <div className="stat-card">
                <div className="stat-icon users"><Users size={20} /></div>
                <div className="stat-info">
                  <span className="stat-value">{users.length}</span>
                  <span className="stat-label">Utilisateurs</span>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-icon tiles"><LayoutGrid size={20} /></div>
                <div className="stat-info">
                  <span className="stat-value">{tiles.length}</span>
                  <span className="stat-label">Briques actives</span>
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-icon status"><Activity size={20} /></div>
                <div className="stat-info">
                  <span className="stat-value">OK</span>
                  <span className="stat-label">Statut Système</span>
                </div>
              </div>
            </div>

            <div className="kpi-placeholder bg-white p-12 rounded-[2rem] border-2 border-dashed border-gray-200 text-center">
               <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-4 text-gray-300">
                  <Activity size={32} />
               </div>
               <h3 className="text-xl font-bold text-gray-400">KPIs et Statistiques</h3>
               <p className="text-gray-400">Cet espace sera prochainement dédié aux indicateurs de performance.</p>
            </div>
          </div>
        )}

        {section === 'users' && (
          <div className="users-section">
            {/* ── Rangée de statistiques ── */}
            <div className="users-stats">
              <div className="ustat">
                <div className="ustat-icon total"><Users size={20} /></div>
                <div className="ustat-body">
                  <span className="ustat-value">{users.length}</span>
                  <span className="ustat-label">Utilisateurs</span>
                </div>
              </div>
              <div className="ustat">
                <div className="ustat-icon ok"><ShieldCheck size={20} /></div>
                <div className="ustat-body">
                  <span className="ustat-value">{users.filter(u => u.is_approved === 1).length}</span>
                  <span className="ustat-label">Approuvés</span>
                </div>
              </div>
              <div className="ustat">
                <div className="ustat-icon pending"><ShieldAlert size={20} /></div>
                <div className="ustat-body">
                  <span className="ustat-value">{users.filter(u => u.is_approved !== 1).length}</span>
                  <span className="ustat-label">En attente</span>
                </div>
              </div>
              <div className="ustat">
                <div className="ustat-icon admin"><ShieldCheck size={20} /></div>
                <div className="ustat-body">
                  <span className="ustat-value">{users.filter(u => u.role === 'admin' || u.role === 'superadmin').length}</span>
                  <span className="ustat-label">Administrateurs</span>
                </div>
              </div>
            </div>

            <div className="section-container">
              <div className="users-toolbar">
                <div className="users-title-block">
                  <h2 className="users-title">Gestion des utilisateurs</h2>
                  <p className="users-subtitle">Comptes, rôles et accès aux tuiles applicatives</p>
                </div>
                <div className="users-toolbar-actions">
                  <div className="search-bar">
                    <Search size={18} className="search-icon" />
                    <input
                      type="text"
                      placeholder="Rechercher un utilisateur, un service..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                    />
                  </div>
                  <button
                    className="btn-new-user"
                    onClick={() => { setIsAddingUser(!isAddingUser); setEditingUser(null); }}
                  >
                    <UserPlus size={18} /> Nouvel utilisateur
                  </button>
                </div>
              </div>

             {(isAddingUser || editingUser) && (
               <div className="modal-overlay">
                 <div className="modal-container" style={{ maxWidth: '680px', maxHeight: '85vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
                  <div className="form-header flex justify-between items-center">
                    <h3 className="flex items-center gap-3">
                      <span className="p-2 bg-blue-50 text-blue-600 rounded-xl"><Edit2 size={20} /></span>
                      {editingUser ? `Modifier le profil de ${editingUser.username}` : 'Nouvel utilisateur'}
                    </h3>
                    <button onClick={() => { setIsAddingUser(false); setEditingUser(null); setEditingUserPassword(''); }} className="icon-btn"><X size={20} /></button>
                  </div>
                  <form onSubmit={editingUser ? handleUpdateUser : handleAddUser} className="admin-form">
                    <div className="form-grid">
                      {!editingUser && (
                        <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                          <label>Ajouter un agent depuis l'Active Directory</label>
                          <AgentSearch
                            placeholder="Rechercher un agent par nom, email ou identifiant…"
                            onSelect={(a) => setNewUser(prev => ({
                              ...prev,
                              username: a.username || prev.username,
                              email: a.email || prev.email,
                              displayName: a.displayName || prev.displayName,
                              service_code: a.direction || prev.service_code,
                              service_complement: a.service || prev.service_complement,
                              ad_account: true,
                              password: '',
                            }))}
                            onClear={() => setNewUser(prev => ({ ...prev, ad_account: false }))}
                          />
                          <p style={{ margin: '8px 0 0 0', fontSize: 12, color: newUser.ad_account ? '#0f766e' : '#94a3b8', fontWeight: 500 }}>
                            {newUser.ad_account
                              ? `Compte AD sélectionné${newUser.displayName ? ` : ${newUser.displayName}` : ''}${newUser.email ? ` (${newUser.email})` : ''} — nom, email et service pré-remplis.`
                              : "Optionnel : sélectionnez un agent de l'annuaire pour remplir automatiquement son identifiant, son nom, son email et son service."}
                          </p>
                        </div>
                      )}
                      <div className="form-group">
                        <label>Identifiant</label>
                        <input disabled={!!editingUser} value={editingUser ? editingUser.username : newUser.username} onChange={e => editingUser ? setEditingUser({...editingUser, username: e.target.value}) : setNewUser({ ...newUser, username: e.target.value, ...(newUser.ad_account ? { ad_account: false } : {}) })} required />
                      </div>
                      <div className="form-group">
                        <label>Rôle</label>
                        <select value={editingUser ? editingUser.role : newUser.role} onChange={e => editingUser ? setEditingUser({...editingUser, role: e.target.value}) : setNewUser({...newUser, role: e.target.value})}>
                          <option value="user">Utilisateur standard</option>
                          <option value="finances">Direction Finances</option>
                          <option value="compta">Comptabilité</option>
                          <option value="magapp">Magasin d'Apps</option>
                          <option value="admin">Administrateur</option>
                          {currentUser?.role === 'superadmin' && <option value="superadmin">Super Administrateur</option>}
                        </select>
                      </div>
                      {!editingUser ? (
                        newUser.ad_account ? (
                          <div className="form-group">
                            <label>Mot de passe</label>
                            <div style={{ padding: '14px 18px', borderRadius: 16, background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#047857', fontSize: '0.85rem', fontWeight: 600 }}>
                              Compte Active Directory — l'agent se connecte avec son mot de passe AD, aucun mot de passe local n'est requis.
                            </div>
                          </div>
                        ) : (
                          <div className="form-group">
                            <label>Mot de passe</label>
                            <input type="password" value={newUser.password} onChange={e => setNewUser({...newUser, password: e.target.value})} required />
                          </div>
                        )
                      ) : (
                        <div className="form-group">
                          <label>Nouveau mot de passe <span style={{fontSize:11,color:'#94a3b8',fontWeight:400}}>(laisser vide pour ne pas changer)</span></label>
                          <input type="password" value={editingUserPassword} onChange={e => setEditingUserPassword(e.target.value)} placeholder="••••••••" autoComplete="new-password" />
                        </div>
                      )}
                      <div className="form-group">
                        <label>Statut Approbation</label>
                        <div className="approval-toggle flex gap-3">
                          <button type="button" onClick={() => editingUser && setEditingUser({...editingUser, is_approved: 1})} className={`toggle-btn approved ${editingUser?.is_approved === 1 ? 'active' : ''}`}>
                            <CheckCircle2 size={16} /> Approuvé
                          </button>
                          <button type="button" onClick={() => editingUser && setEditingUser({...editingUser, is_approved: 0})} className={`toggle-btn pending ${editingUser?.is_approved === 0 ? 'active' : ''}`}>
                            <ShieldAlert size={16} /> En attente
                          </button>
                        </div>
                      </div>
                      <div className="form-group">
                        <label>Code Service</label>
                        <input placeholder="ex: DSI" value={editingUser ? editingUser.service_code || '' : newUser.service_code} onChange={e => editingUser ? setEditingUser({...editingUser, service_code: e.target.value}) : setNewUser({...newUser, service_code: e.target.value})} />
                      </div>
                      <div className="form-group">
                        <label>Complément Service</label>
                        <input placeholder="Description longue..." value={editingUser ? editingUser.service_complement || '' : newUser.service_complement} onChange={e => editingUser ? setEditingUser({...editingUser, service_complement: e.target.value}) : setNewUser({...newUser, service_complement: e.target.value})} />
                      </div>
                      {(editingUser || isAddingUser) && (
                        <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                          <label>Tuiles Autorisées & Permissions</label>
                          <div className="tiles-grid-compact grid grid-cols-2 lg:grid-cols-3 gap-3 mt-2">
                            {tiles.filter(t => t.is_public !== 1).map(tile => {
                              const currentTiles = editingUser ? (editingUser.authorized_tiles || []) : (newUser.authorized_tiles || []);
                              const isAuth = currentTiles.includes(tile.id);
                              return (
                                <label key={tile.id} className={`tile-checkbox-card ${isAuth ? 'selected' : ''}`}>
                                  <input 
                                    type="checkbox" 
                                    checked={!!isAuth}
                                    onChange={(e) => {
                                      const nextTiles = e.target.checked
                                        ? [...currentTiles, tile.id]
                                        : currentTiles.filter(id => id !== tile.id);
                                      if (editingUser) {
                                        setEditingUser({ ...editingUser, authorized_tiles: nextTiles });
                                      } else {
                                        setNewUser({ ...newUser, authorized_tiles: nextTiles });
                                      }
                                    }}
                                  />
                                  <span className="tile-checkbox-title">{tile.title}{tile.is_module ? <span style={{marginLeft:4,fontSize:9,fontWeight:600,padding:'1px 4px',borderRadius:3,background:'#f0f0ff',color:'#6366f1',border:'1px solid #c7d2fe'}}>module</span> : ''}</span>
                                  <span className="tile-checkbox-icon">{isAuth ? '✓' : ''}</span>
                                </label>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="form-footer mt-8 pt-6 border-t border-gray-100 flex justify-end">
                      <button type="submit" className="btn btn-primary" style={{ borderRadius: '14px', padding: '12px 30px', fontWeight: '800',  boxShadow: '0 4px 12px rgba(227, 6, 19, 0.2)' }}>
                        <Save size={18} className="mr-2 inline-block" /> {editingUser ? 'Sauvegarder le profil' : 'Créer le compte'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

              <div className="data-table-container">
                <table className="admin-table users-table">
                  <thead>
                    <tr>
                      <th>Utilisateur</th>
                      <th>Rôle</th>
                      <th>Statut</th>
                      <th>Accès aux tuiles</th>
                      <th>Dernière activité</th>
                      <th className="actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td colSpan={6} className="users-empty">
                          <Users size={32} />
                          <span>Aucun utilisateur ne correspond à la recherche.</span>
                        </td>
                      </tr>
                    )}
                    {filteredUsers.map(user => {
                      const isAdminRole = user.role === 'superadmin' || user.role === 'admin';
                      const userTiles = tiles.filter(t => user.authorized_tiles?.includes(t.id));
                      const MAX_CHIPS = 4;
                      return (
                        <tr key={user.id}>
                          <td className="user-cell">
                            <div className={`avatar role-${user.role}`}>{user.username?.substring(0, 2).toUpperCase() || '??'}</div>
                            <div className="user-ident">
                              <span className="username" title={user.username}>{user.displayName || user.username}</span>
                              <span className="user-service-sub">
                                {user.service_code || 'Aucun service'}
                                {user.service_complement ? ` · ${user.service_complement}` : ''}
                              </span>
                            </div>
                          </td>
                          <td>
                            <span className={`role-badge ${user.role}`}>{user.role}</span>
                          </td>
                          <td>
                            {user.is_approved === 1 ? (
                              <span className="status-pill approved"><ShieldCheck size={13} /> Approuvé</span>
                            ) : (
                              <span className="status-pill pending"><ShieldAlert size={13} /> En attente</span>
                            )}
                          </td>
                          <td>
                            {isAdminRole ? (
                              <span className="access-full"><ShieldCheck size={13} /> Accès complet</span>
                            ) : userTiles.length === 0 ? (
                              <span className="access-none">Aucun accès</span>
                            ) : (
                              <div className="access-chips">
                                {userTiles.slice(0, MAX_CHIPS).map(t => (
                                  <span key={t.id} className="access-chip">{t.title}</span>
                                ))}
                                {userTiles.length > MAX_CHIPS && (
                                  <span className="access-chip more" title={userTiles.slice(MAX_CHIPS).map(t => t.title).join(', ')}>
                                    +{userTiles.length - MAX_CHIPS}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="activity-cell">{formatActivityDate(user.last_activity)}</td>
                          <td className="actions">
                            <button className="icon-btn edit" title="Modifier" onClick={() => setEditingUser(user)}><Edit2 size={16} /></button>
                            <button className="icon-btn delete" title="Supprimer" onClick={() => handleDeleteUser(user.id)} disabled={user.username === 'admin' || user.username === 'adminhub'}><Trash2 size={16} /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {section === 'ad' && (
          <div className="admin-ad-container">
            <div className="ad-layout-grid">
                <div className="ad-main-column">
                    <div className="admin-card ad-config-card">
                        <div className="card-banner">
                            <div className="banner-info">
                                <h3 className="banner-title">paramètres Active Directory</h3>
                                <p className="banner-subtitle">Liaison avec l'annuaire LDAP de la Ville d'Ivry-sur-Seine.</p>
                            </div>
                            <div className="banner-controls">
                                <span className={`status-pill ${adConfig.is_enabled ? 'active' : 'inactive'}`}>
                                    {adConfig.is_enabled ? 'Activé' : 'Désactivé'}
                                </span>
                                <label className="switch">
                                    <input type="checkbox" checked={adConfig.is_enabled} onChange={e => setAdConfig({...adConfig, is_enabled: e.target.checked})} />
                                    <span className="slider round"></span>
                                </label>
                            </div>
                        </div>
                        
                        <div className={`card-content ${!adConfig.is_enabled ? 'is-disabled' : ''}`}>
                            <div className="form-responsive-grid">
                                <div className="form-field">
                                    <label className="field-label"><Globe size={14} /> Hôte (Serveur ou IP)</label>
                                    <input 
                                        className="admin-input"
                                        value={adConfig.host} 
                                        onChange={e => setAdConfig({...adConfig, host: e.target.value})} 
                                        placeholder="10.103.130.118" 
                                    />
                                </div>
                                <div className="form-field">
                                    <label className="field-label"><Hash size={14} /> Port</label>
                                    <input 
                                        type="number"
                                        className="admin-input"
                                        value={adConfig.port} 
                                        onChange={e => setAdConfig({...adConfig, port: parseInt(e.target.value) || 389})} 
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><ShieldCheck size={14} /> Base DN (Recherche)</label>
                                    <input 
                                        className="admin-input font-mono text-xs"
                                        value={adConfig.base_dn} 
                                        onChange={e => setAdConfig({...adConfig, base_dn: e.target.value})} 
                                        placeholder="DC=ivry,DC=local" 
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><Key size={14} /> Bind DN (Compte technique)</label>
                                    <input 
                                        className="admin-input font-mono text-xs"
                                        value={adConfig.bind_dn} 
                                        onChange={e => setAdConfig({...adConfig, bind_dn: e.target.value})} 
                                        placeholder="CN=user,OU=..." 
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><Lock size={14} /> Mot de passe Liaison</label>
                                    <input 
                                        type="password"
                                        className="admin-input"
                                        value={adConfig.bind_password} 
                                        onChange={e => setAdConfig({...adConfig, bind_password: e.target.value})} 
                                    />
                                </div>
                            </div>

                            <div className="card-footer-btns">
                                <button className="btn-admin-primary" onClick={handleSaveAD} disabled={isSaving}>
                                    {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                                    Enregistrer la configuration
                                </button>
                                <button className="btn-admin-outline" onClick={handlePingAD} disabled={isTesting}>
                                    <Radio size={18} className={isTesting ? "animate-pulse" : ""} />
                                    Tester la liaison
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="ad-side-column">
                    <div className="admin-side-card lookup-card">
                        <h3 className="side-card-title"><Search size={18} /> Outil de Lookup AD</h3>
                        <p className="side-card-desc">Vérifiez si un utilisateur est correctement identifié par l'AD.</p>
                        
                        <form onSubmit={handleVerifyUser} className="lookup-search-form">
                            <input 
                                placeholder="Login windows..." 
                                className="admin-input" 
                                value={testUser.username} 
                                onChange={e => setTestUser({...testUser, username: e.target.value})} 
                            />
                            <button type="submit" className="btn-admin-primary" disabled={isTesting || !testUser.username}>
                                {isTesting ? <Loader2 className="animate-spin" size={18} /> : <Search size={18} />}
                            </button>
                        </form>

                        {testResult && (
                            <div className={`lookup-result-box ${testResult.success ? 'is-success' : 'is-error'}`}>
                                <div className="result-header">
                                    {testResult.success ? <Check size={16} /> : <AlertTriangle size={16} />}
                                    <span>{testResult.message}</span>
                                </div>
                                {testResult.data && (
                                    <div className="result-details">
                                        <div className="detail-item"><strong>Nom :</strong> {testResult.data.displayName}</div>
                                        <div className="detail-item"><strong>Email :</strong> {testResult.data.mail || 'N/A'}</div>
                                        <div className="detail-item"><strong>Dept :</strong> {testResult.data.department || 'N/A'}</div>
                                        <div className="detail-item"><strong>DN :</strong> <span className="font-mono text-[9px]">{testResult.data.dn}</span></div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="admin-side-card lookup-card" style={{ marginTop: '16px' }}>
                        <h3 className="side-card-title"><Search size={18} /> Lookup Ordinateur AD</h3>
                        <p className="side-card-desc">Vérifiez l'existence d'un ordinateur dans l'AD et sa dernière connexion. Ex : PO25201</p>

                        <form onSubmit={handleVerifyComputer} className="lookup-search-form">
                            <input
                                placeholder="Nom machine (ex: PO25201)..."
                                className="admin-input"
                                value={computerQuery}
                                onChange={e => setComputerQuery(e.target.value)}
                            />
                            <button type="submit" className="btn-admin-primary" disabled={isTestingComputer || !computerQuery}>
                                {isTestingComputer ? <Loader2 className="animate-spin" size={18} /> : <Search size={18} />}
                            </button>
                        </form>

                        {computerResult && (
                            <div className={`lookup-result-box ${computerResult.success ? 'is-success' : 'is-error'}`}>
                                <div className="result-header">
                                    {computerResult.success ? <Check size={16} /> : <AlertTriangle size={16} />}
                                    <span>{computerResult.message}</span>
                                </div>
                                {computerResult.data && (
                                    <div className="result-details">
                                        <div className="detail-item"><strong>Nom :</strong> {computerResult.data.name}</div>
                                        <div className="detail-item"><strong>DNS :</strong> {computerResult.data.dnsHostName || 'N/A'}</div>
                                        <div className="detail-item"><strong>OS :</strong> {computerResult.data.os || 'N/A'}{computerResult.data.osVersion ? ` (${computerResult.data.osVersion})` : ''}</div>
                                        <div className="detail-item">
                                            <strong>Dernière connexion :</strong>{' '}
                                            {computerResult.data.lastLogon
                                                ? new Date(computerResult.data.lastLogon).toLocaleString('fr-FR')
                                                : 'Inconnue'}
                                        </div>
                                        <div className="detail-item">
                                            <strong>État :</strong>{' '}
                                            <span style={{ color: computerResult.data.enabled ? '#16a34a' : '#dc2626', fontWeight: 700 }}>
                                                {computerResult.data.enabled ? 'Actif' : 'Désactivé'}
                                            </span>
                                        </div>
                                        {computerResult.data.description && (
                                            <div className="detail-item"><strong>Description :</strong> {computerResult.data.description}</div>
                                        )}
                                        <div className="detail-item"><strong>DN :</strong> <span className="font-mono text-[9px]">{computerResult.data.dn}</span></div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
          </div>
        )}

        {section === 'azure-ad' && (
          <div className="admin-ad-container">
            <div className="ad-layout-grid">
                <div className="ad-main-column">
                    <div className="admin-card ad-config-card">
                        <div className="card-banner" style={{ background: 'linear-gradient(135deg, #0078d4 0%, #28a8ea 100%)' }}>
                            <div className="banner-info">
                                <h3 className="banner-title">paramètres Azure AD (Entra ID)</h3>
                                <p className="banner-subtitle">Authentification OAuth2 / OpenID Connect avec Microsoft 365.</p>
                            </div>
                            <div className="banner-controls">
                                <span className={`status-pill ${azureConfig.is_enabled ? 'active' : 'inactive'}`}>
                                    {azureConfig.is_enabled ? 'Activé' : 'Désactivé'}
                                </span>
                                <label className="switch">
                                    <input type="checkbox" checked={azureConfig.is_enabled} onChange={e => setAzureConfig({...azureConfig, is_enabled: e.target.checked})} />
                                    <span className="slider round"></span>
                                </label>
                            </div>
                        </div>
                        
                        <div className={`card-content ${!azureConfig.is_enabled ? 'is-disabled' : ''}`}>
                            <div className="form-responsive-grid">
                                <div className="form-field full-width">
                                    <label className="field-label"><Fingerprint size={14} /> ID de l'annuaire (Tenant)</label>
                                    <input 
                                        className="admin-input font-mono text-xs"
                                        value={azureConfig.tenant_id} 
                                        onChange={e => setAzureConfig({...azureConfig, tenant_id: e.target.value})} 
                                        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" 
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><Box size={14} /> ID d'application (Client)</label>
                                    <input 
                                        className="admin-input font-mono text-xs"
                                        value={azureConfig.client_id} 
                                        onChange={e => setAzureConfig({...azureConfig, client_id: e.target.value})} 
                                        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" 
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><Lock size={14} /> Secret Client</label>
                                    <input 
                                        type="password"
                                        className="admin-input font-mono text-xs"
                                        value={azureConfig.client_secret} 
                                        onChange={e => setAzureConfig({...azureConfig, client_secret: e.target.value})} 
                                        placeholder="••••••••••••••••"
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><Globe size={14} /> URI de redirection</label>
                                    <input 
                                        className="admin-input font-mono text-[10px]"
                                        value={azureConfig.redirect_uri} 
                                        onChange={e => setAzureConfig({...azureConfig, redirect_uri: e.target.value})} 
                                        placeholder="https://votre-hub.fr/api/auth/azure/callback"
                                    />
                                </div>
                                <div className="form-field full-width">
                                    <label className="field-label"><Mail size={14} /> BAL par défaut (collecteurs/copieurs)</label>
                                    <input 
                                        className="admin-input font-mono text-xs"
                                        value={azureConfig.mailbox} 
                                        onChange={e => setAzureConfig({...azureConfig, mailbox: e.target.value})} 
                                        placeholder="dsia@ivry94.fr"
                                    />
                                </div>
                            </div>

                            <div className="card-footer-btns">
                                <button className="btn-admin-primary" onClick={handleSaveAzure} disabled={isSaving} style={{ backgroundColor: '#0078d4' }}>
                                    {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                                    Enregistrer la configuration Azure
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="ad-side-column">
                    <div className="admin-side-card lookup-card">
                        <h3 className="side-card-title"><Search size={18} /> Outil de Lookup Azure AD</h3>
                        <p className="side-card-desc">Vérifiez si un utilisateur est correctement identifié par Entra ID (Graph API).</p>
                        
                        <form onSubmit={handleVerifyAzureUser} className="lookup-search-form">
                            <input 
                                placeholder="Email ou Nom d'affichage..." 
                                className="admin-input" 
                                value={azureTestUser.username} 
                                onChange={e => setAzureTestUser({...azureTestUser, username: e.target.value})} 
                            />
                            <button type="submit" className="btn-admin-primary" disabled={isTesting || !azureTestUser.username} style={{ backgroundColor: '#0078d4' }}>
                                {isTesting ? <Loader2 className="animate-spin" size={18} /> : <Search size={18} />}
                            </button>
                        </form>

                        {azureTestResult && (
                            <div className={`lookup-result-box ${azureTestResult.success ? 'is-success' : 'is-error'}`}>
                                <div className="result-header">
                                    {azureTestResult.success ? <Check size={16} /> : <AlertTriangle size={16} />}
                                    <span>{azureTestResult.message}</span>
                                </div>
                                {azureTestResult.data && (
                                    <div className="result-details">
                                        <div className="detail-item"><strong>Nom :</strong> {azureTestResult.data.displayName}</div>
                                        <div className="detail-item"><strong>Email :</strong> {azureTestResult.data.mail || 'N/A'}</div>
                                        <div className="detail-item"><strong>Dept/Job :</strong> {azureTestResult.data.department || 'N/A'}</div>
                                        <div className="detail-item"><strong>UPN :</strong> <span className="font-mono text-[9px]">{azureTestResult.data.dn}</span></div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
          </div>
        )}

        {section === 'transcript' && (
          <div className="admin-ad-container">
            <div className="ad-layout-grid">
              <div className="ad-main-column">
                <div className="admin-card ad-config-card">
                  <div className="card-banner" style={{ background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)' }}>
                    <div className="banner-info">
                      <h3 className="banner-title">Intelligence Artificielle</h3>
                      <p className="banner-subtitle">Configuration des services de transcription et d'analyse.</p>
                    </div>
                    <div className="banner-controls">
                       <Brain size={24} color="white" />
                    </div>
                  </div>

                  <div className="card-content">
                    <div className="form-field full-width" style={{ marginBottom: '1.25rem' }}>
                      <label className="field-label"><Zap size={14} /> Source IA pour les résumés de réunion (Transcript Manager)</label>
                      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                        {([
                          { value: 'apm', label: 'API Ville (APM)' },
                          { value: 'local', label: 'IA locale AppDSI' },
                        ] as const).map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setTranscriptConfig({ ...transcriptConfig, ai_summary_source: opt.value })}
                            style={{
                              flex: 1, padding: '10px 0', borderRadius: 8, border: '1.5px solid',
                              borderColor: transcriptConfig.ai_summary_source === opt.value ? '#6366f1' : '#e2e8f0',
                              background: transcriptConfig.ai_summary_source === opt.value ? '#eef2ff' : 'white',
                              color: transcriptConfig.ai_summary_source === opt.value ? '#4338ca' : '#64748b',
                              fontWeight: 700, fontSize: 13, cursor: 'pointer'
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <p style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 6 }}>
                        {transcriptConfig.ai_summary_source === 'apm' ? (
                          <>Utilise l'<strong>API IA Ville (APM)</strong>, configurée dans <code>/admin/infra</code> (clé <code>apm_ai</code>) — modèle par défaut ci-dessous, modifiable lors de chaque génération.</>
                        ) : (
                          <>Utilise le <strong>fournisseur d'IA</strong> ci-dessous — un seul modèle, pas de choix à la génération.</>
                        )}
                      </p>
                      {transcriptConfig.ai_summary_source === 'apm' && (
                        <div style={{ marginTop: 10 }}>
                          <label className="field-label" style={{ fontSize: 12 }}>Modèle par défaut (API Ville)</label>
                          <select
                            className="admin-input"
                            value={transcriptConfig.transcript_apm_default_model}
                            onChange={e => setTranscriptConfig({ ...transcriptConfig, transcript_apm_default_model: e.target.value })}
                            disabled={apmModelsLoading}
                          >
                            <option value="">— Automatique (premier modèle actif) —</option>
                            {apmModelsList.map(m => <option key={m} value={m}>{m}</option>)}
                          </select>
                          {apmModelsError && <p style={{ fontSize: '0.75rem', color: '#DC2626', marginTop: 4 }}>{apmModelsError}</p>}
                        </div>
                      )}
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 12, padding: '10px 12px', background: transcriptConfig.transcript_ai_restrict_local === 'true' ? '#F0FDF4' : '#F8FAFC', border: `1px solid ${transcriptConfig.transcript_ai_restrict_local === 'true' ? '#BBF7D0' : '#E2E8F0'}`, borderRadius: 8, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={transcriptConfig.transcript_ai_restrict_local === 'true'}
                          onChange={e => setTranscriptConfig({ ...transcriptConfig, transcript_ai_restrict_local: e.target.checked ? 'true' : '' })}
                          style={{ marginTop: 2 }}
                        />
                        <span style={{ fontSize: '0.8rem', color: '#334155', lineHeight: 1.5 }}>
                          <strong>Restreindre ce module aux modèles locaux (Llama, hors Groq/Nvidia)</strong>
                          <br />
                          Quel que soit le réglage ci-dessus : en mode API Ville, seuls les modèles Llama non hébergés par Groq/Nvidia restent proposés ; en mode « IA locale AppDSI », toute génération est refusée si le fournisseur configuré n'est pas Ollama.
                        </span>
                      </label>
                    </div>

                    <div className="form-field full-width" style={{ marginBottom: '1.25rem' }}>
                      <label className="field-label"><Zap size={14} /> Source IA pour la reformulation de tickets</label>
                      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                        {([
                          { value: 'local', label: 'IA locale AppDSI' },
                          { value: 'apm', label: 'API Ville (APM)' },
                        ] as const).map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setTranscriptConfig({ ...transcriptConfig, ticket_reformulate_ai_source: opt.value })}
                            style={{
                              flex: 1, padding: '10px 0', borderRadius: 8, border: '1.5px solid',
                              borderColor: transcriptConfig.ticket_reformulate_ai_source === opt.value ? '#6366f1' : '#e2e8f0',
                              background: transcriptConfig.ticket_reformulate_ai_source === opt.value ? '#eef2ff' : 'white',
                              color: transcriptConfig.ticket_reformulate_ai_source === opt.value ? '#4338ca' : '#64748b',
                              fontWeight: 700, fontSize: 13, cursor: 'pointer'
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <p style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 6 }}>
                        {transcriptConfig.ticket_reformulate_ai_source === 'apm' ? (
                          <>Utilise l'<strong>API IA Ville (APM)</strong> — modèle par défaut ci-dessous (pas de choix à l'usage, contrairement au Transcript Manager).</>
                        ) : (
                          <>Utilise le <strong>fournisseur d'IA</strong> ci-dessous — comportement actuel, inchangé.</>
                        )}
                      </p>
                      {transcriptConfig.ticket_reformulate_ai_source === 'apm' && (
                        <div style={{ marginTop: 10 }}>
                          <label className="field-label" style={{ fontSize: 12 }}>Modèle par défaut (API Ville)</label>
                          <select
                            className="admin-input"
                            value={transcriptConfig.ticket_reformulate_apm_model}
                            onChange={e => setTranscriptConfig({ ...transcriptConfig, ticket_reformulate_apm_model: e.target.value })}
                            disabled={apmModelsLoading}
                          >
                            <option value="">— Automatique (premier modèle actif) —</option>
                            {apmModelsList.map(m => <option key={m} value={m}>{m}</option>)}
                          </select>
                          {apmModelsError && <p style={{ fontSize: '0.75rem', color: '#DC2626', marginTop: 4 }}>{apmModelsError}</p>}
                        </div>
                      )}
                    </div>

                    <div className="form-responsive-grid">
                      <div className="form-field full-width">
                        <label className="field-label"><Zap size={14} /> Fournisseur d'IA par défaut (IA locale AppDSI)</label>
                        <p style={{ fontSize: '0.75rem', color: '#94A3B8', margin: '2px 0 6px' }}>
                          Utilisé quand l'une des sources ci-dessus est réglée sur « IA locale AppDSI ».
                        </p>
                        <select 
                          className="admin-input"
                          value={transcriptConfig.ai_provider}
                          onChange={e => setTranscriptConfig({...transcriptConfig, ai_provider: e.target.value})}
                        >
                          <option value="groq">Groq (Llama 3 / Mixtral)</option>
                          <option value="gemini">Google Gemini</option>
                          <option value="openrouter">OpenRouter (Tous modèles)</option>
                          <option value="anthropic">Anthropic (Claude)</option>
                          <option value="ollama">Ollama (Local)</option>
                        </select>
                        <div style={{ marginTop: '0.6rem', padding: '10px 12px', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 8, fontSize: '0.78rem', color: '#0C4A6E', lineHeight: 1.5 }}>
                          <strong>Types d'IA utilisables pour les comptes rendus de réunion :</strong>
                          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                            <li><strong>API Ville (APM)</strong> — modèles hébergés par la collectivité : 100 % souverain (<strong>recommandé</strong>).</li>
                            <li><strong>Ollama</strong> — inférence locale (ex. GPU <strong>Nvidia</strong>) : 100 % local et souverain.</li>
                            <li><strong>Groq</strong> — cloud, rapide (les données sortent de la collectivité).</li>
                            <li><strong>Gemini / OpenRouter / Anthropic</strong> — cloud (données chez un tiers).</li>
                          </ul>
                          <div style={{ marginTop: 4 }}>Pour le respect du RGPD / la souveraineté, préférez <strong>API Ville (APM)</strong> ou <strong>Ollama</strong>.</div>
                        </div>
                      </div>

                      {transcriptConfig.ai_provider === 'groq' && (
                        <>
                          <div className="form-field full-width">
                            <label className="field-label"><Key size={14} /> Clé API Groq</label>
                            <input 
                              type="password"
                              className="admin-input font-mono text-xs"
                              value={transcriptConfig.groq_api_key}
                              onChange={e => setTranscriptConfig({...transcriptConfig, groq_api_key: e.target.value})}
                              placeholder="gsk_..."
                            />
                          </div>
                          <div className="form-field full-width">
                            <label className="field-label"><Sparkles size={14} /> Modèle Groq</label>
                            <input 
                              className="admin-input font-mono text-xs"
                              value={transcriptConfig.default_model}
                              onChange={e => setTranscriptConfig({...transcriptConfig, default_model: e.target.value})}
                              placeholder="llama-3.3-70b-versatile"
                            />
                          </div>
                        </>
                      )}

                      {transcriptConfig.ai_provider === 'gemini' && (
                        <div className="form-field full-width">
                          <label className="field-label"><Key size={14} /> Clé API Gemini</label>
                          <input 
                            type="password"
                            className="admin-input font-mono text-xs"
                            value={transcriptConfig.gemini_api_key}
                            onChange={e => setTranscriptConfig({...transcriptConfig, gemini_api_key: e.target.value})}
                            placeholder="AIza..."
                          />
                        </div>
                      )}

                      {transcriptConfig.ai_provider === 'openrouter' && (
                        <div className="form-field full-width">
                          <label className="field-label"><Key size={14} /> Clé API OpenRouter</label>
                          <input 
                            type="password"
                            className="admin-input font-mono text-xs"
                            value={transcriptConfig.openrouter_api_key}
                            onChange={e => setTranscriptConfig({...transcriptConfig, openrouter_api_key: e.target.value})}
                            placeholder="sk-or-v1-..."
                          />
                        </div>
                      )}

                      {transcriptConfig.ai_provider === 'anthropic' && (
                        <>
                          <div className="form-field full-width">
                            <label className="field-label"><Key size={14} /> Clé API Anthropic</label>
                            <input 
                              type="password"
                              className="admin-input font-mono text-xs"
                              value={transcriptConfig.anthropic_api_key}
                              onChange={e => setTranscriptConfig({...transcriptConfig, anthropic_api_key: e.target.value})}
                              placeholder="sk-ant-..."
                            />
                          </div>
                          <div className="form-field full-width">
                            <label className="field-label"><Sparkles size={14} /> Modèle Anthropic</label>
                            <input 
                              className="admin-input font-mono text-xs"
                              value={transcriptConfig.anthropic_model}
                              onChange={e => setTranscriptConfig({...transcriptConfig, anthropic_model: e.target.value})}
                              placeholder="claude-3-5-sonnet-20240620"
                            />
                          </div>
                        </>
                      )}

                      {transcriptConfig.ai_provider === 'ollama' && (
                        <div className="form-field full-width">
                          <label className="field-label"><Globe size={14} /> Hôte Ollama</label>
                          <input 
                            className="admin-input font-mono text-xs"
                            value={transcriptConfig.ollama_host}
                            onChange={e => setTranscriptConfig({...transcriptConfig, ollama_host: e.target.value})}
                            placeholder="http://localhost:11434"
                          />
                        </div>
                      )}
                    </div>

                    {/* Limite de caractères */}
                    <div className="form-field full-width" style={{ marginTop: '0.5rem' }}>
                      <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span>📏</span> Limite de contexte envoyée à l'IA (caractères)
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <input
                          type="number"
                          className="admin-input"
                          style={{ width: '160px', fontWeight: 700, fontSize: '1rem' }}
                          min={1000}
                          max={500000}
                          step={1000}
                          value={transcriptConfig.max_chars_context || MAX_CHARS_BY_PROVIDER[transcriptConfig.ai_provider] || 24000}
                          onChange={e => setTranscriptConfig({ ...transcriptConfig, max_chars_context: e.target.value })}
                        />
                        <span style={{ fontSize: '0.85rem', color: '#6d28d9' }}>
                          ≈ {Math.round(parseInt(transcriptConfig.max_chars_context || String(MAX_CHARS_BY_PROVIDER[transcriptConfig.ai_provider] || 24000)) / 4).toLocaleString('fr-FR')} tokens
                          {!transcriptConfig.max_chars_context && (
                            <span style={{ marginLeft: '0.5rem', fontSize: '0.75rem', color: '#94A3B8' }}>(défaut {transcriptConfig.ai_provider})</span>
                          )}
                        </span>
                        {transcriptConfig.max_chars_context && (
                          <button
                            type="button"
                            style={{ fontSize: '0.75rem', color: '#94A3B8', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                            onClick={() => setTranscriptConfig({ ...transcriptConfig, max_chars_context: '' })}
                          >
                            Réinitialiser
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Éditeur de prompt */}
                    <div className="form-field full-width" style={{ marginTop: '1rem' }}>
                      <label className="field-label">
                        📝 Prompt d'instruction envoyé à l'IA
                      </label>
                      <p style={{ fontSize: '0.78rem', color: '#7c3aed', marginBottom: '0.5rem' }}>
                        Utilisez <code style={{ background: '#ede9fe', padding: '1px 4px', borderRadius: '3px' }}>{'{REUNION}'}</code> pour le titre et <code style={{ background: '#ede9fe', padding: '1px 4px', borderRadius: '3px' }}>{'{TRANSCRIPTION}'}</code> pour le contenu. Laissez vide pour utiliser le prompt par défaut.
                      </p>
                      <textarea
                        className="admin-input"
                        rows={18}
                        style={{ fontFamily: 'monospace', fontSize: '0.8rem', resize: 'vertical', lineHeight: 1.5 }}
                        value={transcriptConfig.custom_prompt || transcriptDefaults.custom || DEFAULT_PROMPT_TEMPLATE}
                        onChange={e => setTranscriptConfig({ ...transcriptConfig, custom_prompt: e.target.value })}
                        spellCheck={false}
                      />
                      {transcriptConfig.custom_prompt && transcriptConfig.custom_prompt !== DEFAULT_PROMPT_TEMPLATE && (
                        <button
                          type="button"
                          style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: '#7c3aed', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                          onClick={() => setTranscriptConfig({ ...transcriptConfig, custom_prompt: '' })}
                        >
                          Réinitialiser au prompt par défaut
                        </button>
                      )}
                    </div>

                    {/* Prompt spécifique aux réunions tenues en PRÉSENTIEL (transcript
                        mono-locuteur) : consigne ajoutée automatiquement en tête du
                        prompt d'analyse dans ce cas de figure. */}
                    <div className="form-field full-width" style={{ marginTop: '1rem', padding: '12px 14px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10 }}>
                      <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        🏛️ Prompt IA — réunions tenues en présentiel (transcript mono-locuteur)
                      </label>
                      <p style={{ fontSize: '0.78rem', color: '#92400e', marginBottom: '0.5rem', lineHeight: 1.5 }}>
                        Appliqué <strong>automatiquement</strong> aux réunions dont la transcription ne comporte
                        qu'un seul locuteur (enregistrement Teams lancé par une personne présente dans la salle) :
                        l'IA considère alors que plusieurs personnes étaient présentes, ne s'appuie pas sur les
                        étiquettes de locuteur et cherche à identifier l'assistance.
                        Le marqueur <code style={{ background: '#fef3c7', padding: '1px 4px', borderRadius: '3px' }}>{'{PARTICIPANTS}'}</code> est
                        remplacé par la liste des personnes présentes/ajoutées, et <code style={{ background: '#fef3c7', padding: '1px 4px', borderRadius: '3px' }}>{'{CONTEXTE}'}</code> par le contexte facultatif saisi avant l'analyse (ajouté en fin de consigne si le marqueur est absent). Laissez vide pour utiliser la consigne par défaut.
                      </p>
                      <textarea
                        className="admin-input"
                        rows={16}
                        style={{ fontFamily: 'monospace', fontSize: '0.8rem', resize: 'vertical', lineHeight: 1.5, background: 'white' }}
                        value={transcriptConfig.physical_prompt || transcriptDefaults.physical || DEFAULT_PHYSICAL_PROMPT_TEMPLATE_CONST}
                        onChange={e => setTranscriptConfig({ ...transcriptConfig, physical_prompt: e.target.value })}
                        spellCheck={false}
                      />
                      {transcriptConfig.physical_prompt && (
                        <button
                          type="button"
                          style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: '#92400e', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                          onClick={() => setTranscriptConfig({ ...transcriptConfig, physical_prompt: '' })}
                        >
                          Réinitialiser à la consigne par défaut
                        </button>
                      )}
                    </div>

                    {/* Texte d'information affiché avec les comptes rendus générés par IA */}
                    <div className="form-field full-width" style={{ marginTop: '1rem' }}>
                      <label className="field-label">
                        ⚠️ Texte d'information des comptes rendus IA (affiché dans l'app et envoyé par mail)
                      </label>
                      <p style={{ fontSize: '0.78rem', color: '#7c3aed', marginBottom: '0.5rem' }}>
                        Une ligne = un point. Laissez vide pour le texte par défaut (IA locale/souveraine, RGPD, vérification obligatoire, responsabilité de l'agent).
                      </p>
                      <textarea
                        className="admin-input"
                        rows={5}
                        style={{ resize: 'vertical', lineHeight: 1.5 }}
                        value={transcriptConfig.summary_notice_text || ''}
                        onChange={e => setTranscriptConfig({ ...transcriptConfig, summary_notice_text: e.target.value })}
                        placeholder={DEFAULT_SUMMARY_NOTICE_TEXT}
                      />
                      {transcriptConfig.summary_notice_text && (
                        <button
                          type="button"
                          style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: '#7c3aed', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                          onClick={() => setTranscriptConfig({ ...transcriptConfig, summary_notice_text: '' })}
                        >
                          Réinitialiser au texte par défaut
                        </button>
                      )}
                    </div>

                    {/* Prompt de reformulation */}
                    <div className="form-field full-width" style={{ marginTop: '1rem' }}>
                      <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        ✨ Prompt de reformulation (tickets)
                      </label>
                      <p style={{ fontSize: '0.78rem', color: '#7c3aed', marginBottom: '0.5rem' }}>
                        Utilisé par le bouton "Reformuler" dans les tickets. Utilisez <code style={{ background: '#ede9fe', padding: '1px 4px', borderRadius: '3px' }}>{'{{text}}'}</code> pour insérer le texte original. Laissez vide pour le prompt par défaut.
                      </p>
                      <textarea
                        className="admin-input"
                        rows={5}
                        style={{ fontFamily: 'monospace', fontSize: '0.8rem', resize: 'vertical', lineHeight: 1.5 }}
                        placeholder={`Reformule ce commentaire de manière professionnelle et claire, en conservant le sens exact. Réponds uniquement avec le texte reformulé, sans introduction ni commentaire.\n\nTexte original:\n{{text}}`}
                        value={transcriptConfig.ai_reformulate_prompt}
                        onChange={e => setTranscriptConfig({ ...transcriptConfig, ai_reformulate_prompt: e.target.value })}
                        spellCheck={false}
                      />
                      {transcriptConfig.ai_reformulate_prompt && (
                        <button
                          type="button"
                          style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: '#7c3aed', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                          onClick={() => setTranscriptConfig({ ...transcriptConfig, ai_reformulate_prompt: '' })}
                        >
                          Réinitialiser au prompt par défaut
                        </button>
                      )}
                    </div>

                    {/* Source IA + prompt d'analyse de contrats */}
                    <div className="form-field full-width" style={{ marginBottom: '1.25rem', marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px dashed #e2e8f0' }}>
                      <label className="field-label"><Zap size={14} /> Source IA pour l'analyse de contrats (module Contrats)</label>
                      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                        {([
                          { value: 'local', label: 'IA locale AppDSI' },
                          { value: 'apm', label: 'API Ville (APM)' },
                        ] as const).map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setTranscriptConfig({ ...transcriptConfig, contrat_analyse_ai_source: opt.value })}
                            style={{
                              flex: 1, padding: '10px 0', borderRadius: 8, border: '1.5px solid',
                              borderColor: transcriptConfig.contrat_analyse_ai_source === opt.value ? '#6366f1' : '#e2e8f0',
                              background: transcriptConfig.contrat_analyse_ai_source === opt.value ? '#eef2ff' : 'white',
                              color: transcriptConfig.contrat_analyse_ai_source === opt.value ? '#4338ca' : '#64748b',
                              fontWeight: 700, fontSize: 13, cursor: 'pointer'
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <p style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 6 }}>
                        {transcriptConfig.contrat_analyse_ai_source === 'apm' ? (
                          <>Utilise l'<strong>API IA Ville (APM)</strong> — modèle par défaut ci-dessous.</>
                        ) : (
                          <>Utilise le <strong>fournisseur d'IA</strong> ci-dessus (« Fournisseur d'IA par défaut »).</>
                        )}
                      </p>
                      {transcriptConfig.contrat_analyse_ai_source === 'apm' && (
                        <div style={{ marginTop: 10 }}>
                          <label className="field-label" style={{ fontSize: 12 }}>Modèle par défaut (API Ville)</label>
                          <select
                            className="admin-input"
                            value={transcriptConfig.contrat_analyse_apm_model}
                            onChange={e => setTranscriptConfig({ ...transcriptConfig, contrat_analyse_apm_model: e.target.value })}
                            disabled={apmModelsLoading}
                          >
                            <option value="">— Automatique (premier modèle actif) —</option>
                            {apmModelsList.map(m => <option key={m} value={m}>{m}</option>)}
                          </select>
                          {apmModelsError && <p style={{ fontSize: '0.75rem', color: '#DC2626', marginTop: 4 }}>{apmModelsError}</p>}
                        </div>
                      )}
                    </div>

                    <div className="form-field full-width" style={{ marginTop: '1rem' }}>
                      <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        📄 Prompt d'analyse de contrats (module Contrats)
                      </label>
                      <p style={{ fontSize: '0.78rem', color: '#7c3aed', marginBottom: '0.5rem' }}>
                        Utilisé par le bouton "Analyser avec l'IA" dans la vue de documents d'un contrat. Utilisez{' '}
                        <code style={{ background: '#ede9fe', padding: '1px 4px', borderRadius: '3px' }}>{'{NOM_FICHIER}'}</code> pour le nom du fichier et{' '}
                        <code style={{ background: '#ede9fe', padding: '1px 4px', borderRadius: '3px' }}>{'{CONTENU}'}</code> pour le texte du document (natif ou OCRisé).
                        Laissez vide pour le prompt par défaut, structuré en 3 parties (données d'identification, résumé, avis) afin de préparer une future mise à jour automatique des champs du contrat. N'importe quel champ supplémentaire renvoyé par un prompt personnalisé s'affiche aussi dans la modale de résultat (rien n'est ignoré silencieusement). Un prompt personnalisé qui expose un champ <code style={{ background: '#ede9fe', padding: '1px 4px', borderRadius: '3px' }}>score_global</code> (entier 0-100) alimente la colonne "Score IA" de la liste des contrats — sans lui, la colonne reste vide même si l'analyse existe.
                      </p>
                      <textarea
                        className="admin-input"
                        rows={16}
                        style={{ fontFamily: 'monospace', fontSize: '0.8rem', resize: 'vertical', lineHeight: 1.5 }}
                        placeholder={`Analyse le contenu du contrat ci-dessous et réponds en JSON avec :\n- fournisseur, date_debut, duree_annees, nb_reconductions, reconduction, date_fin, montant_2022, gti, gtr, indice_revision\n- resume (texte libre)\n- avis : { points_de_vigilance: [...], recommandations: [...], notes: "..." }\n- score_global : entier 0-100 (note globale du contrat, alimente la colonne "Score IA" de la liste)\n\nContenu du contrat ({NOM_FICHIER}) :\n{CONTENU}`}
                        value={transcriptConfig.contrat_analyse_prompt}
                        onChange={e => setTranscriptConfig({ ...transcriptConfig, contrat_analyse_prompt: e.target.value })}
                        spellCheck={false}
                      />
                      {transcriptConfig.contrat_analyse_prompt && (
                        <button
                          type="button"
                          style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: '#7c3aed', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                          onClick={() => setTranscriptConfig({ ...transcriptConfig, contrat_analyse_prompt: '' })}
                        >
                          Réinitialiser au prompt par défaut
                        </button>
                      )}
                    </div>

                    {transcriptTestResult && (
                      <div className={`status-box ${transcriptTestResult.success ? 'success' : 'error'} mb-4`}>
                        <div className="status-icon">
                          {transcriptTestResult.success ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                        </div>
                        <div className="status-content">
                          <p>{transcriptTestResult.message}</p>
                        </div>
                      </div>
                    )}
                    <div className="card-footer-btns">
                      <button className="btn-admin-outline" onClick={handleTestTranscript} disabled={isTestingTranscript} style={{ borderColor: '#6366f1', color: '#6366f1' }}>
                        {isTestingTranscript ? <Loader2 className="animate-spin" size={18} /> : <Play size={18} />}
                        Tester la connexion
                      </button>
                      <button className="btn-admin-primary" onClick={handleSaveTranscript} disabled={isSaving} style={{ backgroundColor: '#6366f1' }}>
                        {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                        Enregistrer la configuration IA
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="ad-side-column">
                <div className="admin-side-card info-card" style={{ background: '#f5f3ff', border: '1px solid #ddd6fe' }}>
                  <h3 className="side-card-title" style={{ color: '#5b21b6' }}><Sparkles size={18} /> Aide</h3>
                  <p className="side-card-desc" style={{ color: '#6d28d9' }}>
                    Ces paramètres configurent l'intelligence artificielle utilisée pour résumer les réunions et identifier les intervenants.
                  </p>
                  <ul style={{ fontSize: '0.8rem', color: '#7c3aed', paddingLeft: '20px', marginTop: '10px' }}>
                    <li style={{ marginBottom: '8px' }}><strong>Groq :</strong> Très rapide, idéal pour le temps réel.</li>
                    <li style={{ marginBottom: '8px' }}><strong>Gemini :</strong> Excellente compréhension du contexte long.</li>
                    <li style={{ marginBottom: '8px' }}><strong>Anthropic :</strong> Modèles Claude très qualitatifs.</li>
                    <li style={{ marginBottom: '8px' }}><strong>Ollama :</strong> Solution locale (RGPD compliant).</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'oracle' && (
          <div className="admin-oracle-section">
            <div className="section-header luxe-header">
              <div className="header-icon-container">
                <Database size={32} strokeWidth={1.5} />
              </div>
              <div className="header-content">
                <h2>Synchronisation Oracle</h2>
                <p>Paramétrez les flux de données entre les bases Oracle FINANCES/DELIB/ASTECH/CONCERTO et la base locale. Le référentiel RH est lu via l'API SEDIT RH.</p>
              </div>
            </div>

            {/* Onglets Oracle */}
            <div style={{ display: 'flex', gap: '1rem', marginBottom: '2rem', borderBottom: '2px solid #f1f5f9', paddingBottom: '1rem' }}>
              {(['configuration', 'automatisation', 'logs'] as const).map(tab => (
                <button
                  key={tab}
                  onClick={() => setOracleActiveTab(tab)}
                  style={{
                    padding: '0.75rem 1.5rem',
                    border: 'none',
                    background: oracleActiveTab === tab ? '#0284c7' : 'transparent',
                    color: oracleActiveTab === tab ? 'white' : '#64748b',
                    borderRadius: '0.375rem',
                    cursor: 'pointer',
                    fontWeight: oracleActiveTab === tab ? '600' : '500',
                    fontSize: '0.95rem',
                    transition: 'all 0.2s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (oracleActiveTab !== tab) {
                      e.currentTarget.style.background = '#f1f5f9';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (oracleActiveTab !== tab) {
                      e.currentTarget.style.background = 'transparent';
                    }
                  }}
                >
                  {tab === 'configuration' && 'Configuration'}
                  {tab === 'automatisation' && 'Automatisation'}
                  {tab === 'logs' && 'Logs'}
                </button>
              ))}
            </div>

            {/* Contenu Configuration */}
            {oracleActiveTab === 'configuration' && (
            <div className="oracle-grid">
              {['FINANCES', 'DELIB', 'ASTECH', 'CONCERTO'].map(type => {
                const config = oracleConfigs.find(c => c.type === type) || { type, host: '', port: 1521, service_name: '', username: '', password: '', is_enabled: 0 };
                const result = oracleTestResults[type];
                const testing = isTestingOracle[type];

                return (
                  <div key={type} className="oracle-card glass-card">
                    <div className="card-header">
                      <div className="header-info">
                        <div className="type-icon">
                          {type === 'FINANCES' ? <Euro size={20} /> : type === 'DELIB' ? <Landmark size={20} /> : <Users size={20} />}
                        </div>
                        <h3>{type === 'DELIB' ? 'Oracle Delib' : `Oracle ${type}`}</h3>
                      </div>
                      <div className={`status-badge ${config.is_enabled ? 'active' : 'inactive'}`}>
                        {config.is_enabled ? 'Activé' : 'Désactivé'}
                      </div>
                    </div>

                    <div className="card-body">
                      <div className="form-grid">
                        <div className="input-group">
                          <label><Globe size={14} /> Hôte / IP</label>
                          <input 
                            type="text" 
                            placeholder="ex: 10.1.x.x"
                            value={config.host || ''} 
                            onChange={(e) => {
                              const updated = oracleConfigs.map(c => c.type === type ? { ...c, host: e.target.value } : c);
                              setOracleConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group">
                          <label><Hash size={14} /> Port</label>
                          <input 
                            type="number" 
                            value={config.port || 1521} 
                            onChange={(e) => {
                              const updated = oracleConfigs.map(c => c.type === type ? { ...c, port: parseInt(e.target.value) } : c);
                              setOracleConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group full">
                          <label><Box size={14} /> Service Name / SID</label>
                          <input 
                            type="text" 
                            placeholder="ex: XE, ORCL, PROD..."
                            value={config.service_name || ''} 
                            onChange={(e) => {
                              const updated = oracleConfigs.map(c => c.type === type ? { ...c, service_name: e.target.value } : c);
                              setOracleConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group">
                          <label><UserPlus size={14} /> Utilisateur</label>
                          <input 
                            type="text" 
                            value={config.username || ''} 
                            onChange={(e) => {
                              const updated = oracleConfigs.map(c => c.type === type ? { ...c, username: e.target.value } : c);
                              setOracleConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group">
                          <label><Lock size={14} /> Mot de passe</label>
                          <input 
                            type="password" 
                            value={config.password || ''} 
                            onChange={(e) => {
                              const updated = oracleConfigs.map(c => c.type === type ? { ...c, password: e.target.value } : c);
                              setOracleConfigs(updated);
                            }}
                          />
                        </div>
                      </div>

                      <div className="toggle-container">
                        <label className="luxe-toggle">
                          <input 
                            type="checkbox" 
                            checked={!!config.is_enabled}
                            onChange={(e) => {
                              const updated = oracleConfigs.map(c => c.type === type ? { ...c, is_enabled: e.target.checked ? 1 : 0 } : c);
                              setOracleConfigs(updated);
                            }}
                          />
                          <span className="slider"></span>
                          <span className="label-text">Activer cette liaison</span>
                        </label>
                      </div>

                      <div className="card-actions">
                      <button className="btn-save-luxe" onClick={() => handleSaveOracle(config)} disabled={isSaving}>
                        <Save size={18} /> Enregistrer paramètres Connexion
                      </button>
                      <div className="btn-group">
                        <button className="btn-test-luxe" onClick={() => handleTestOracle(type)} disabled={testing}>
                          {testing ? <Loader2 className="animate-spin" size={18} /> : <Zap size={18} />}
                          Tester Connexion
                        </button>
                        <button className="btn-test-luxe" onClick={() => handleCheckOracleTables(type)} disabled={testing}>
                          <LayoutGrid size={18} /> Lister Tables & Vues Oracle
                        </button>
                      </div>
                      </div>

                      {type === 'FINANCES' && (
                        <div className="mt-4" style={{ borderTop: '2px solid #f1f5f9', paddingTop: '1rem', marginTop: '1.5rem' }}>
                          <h4 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                            <Folder size={16} /> Accès au partage des pièces jointes (eGF/pjust)
                          </h4>
                          <p style={{ fontSize: '0.85rem', color: '#64748b', marginBottom: '1rem' }}>
                            Compte utilisé pour lire les fichiers (PDF/XML) des factures et mandats Sedit Finances
                            sur le partage réseau. Si aucun compte n'est renseigné ici, l'application utilise
                            automatiquement le compte de sauvegarde/stockage déjà configuré dans /admin/ged
                            {financeShareSettings?.fallback_login ? ` (actuellement "${financeShareSettings.fallback_login}")` : ''}.
                          </p>

                          <div className="form-grid">
                            <div className="input-group full">
                              <label><Folder size={14} /> Racine du partage (UNC)</label>
                              <input
                                type="text"
                                placeholder="\\\\serveur\\partage\\..."
                                value={financeShareForm.root_path}
                                onChange={(e) => setFinanceShareForm({ ...financeShareForm, root_path: e.target.value })}
                              />
                            </div>
                            <div className="input-group">
                              <label><UserPlus size={14} /> Compte dédié (nom d'utilisateur)</label>
                              <input
                                type="text"
                                placeholder={financeShareSettings?.fallback_login ? `vide = repli sur "${financeShareSettings.fallback_login}"` : 'ex: svc-sedit'}
                                value={financeShareForm.login}
                                onChange={(e) => setFinanceShareForm({ ...financeShareForm, login: e.target.value })}
                              />
                            </div>
                            <div className="input-group">
                              <label><Lock size={14} /> Mot de passe</label>
                              <input
                                type="password"
                                placeholder={financeShareSettings?.has_password ? '••••••••' : ''}
                                value={financeShareForm.password}
                                onChange={(e) => setFinanceShareForm({ ...financeShareForm, password: e.target.value })}
                              />
                            </div>
                            <div className="input-group">
                              <label><Globe size={14} /> Domaine</label>
                              <input
                                type="text"
                                placeholder="ex: IVRY"
                                value={financeShareForm.domain}
                                onChange={(e) => setFinanceShareForm({ ...financeShareForm, domain: e.target.value })}
                              />
                            </div>
                          </div>

                          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', marginTop: '1rem', cursor: 'pointer', background: financeShareForm.sedit_write_enabled ? '#f0fdf4' : '#f8fafc', border: `1px solid ${financeShareForm.sedit_write_enabled ? '#bbf7d0' : '#e2e8f0'}`, borderRadius: 10, padding: '0.75rem 0.9rem' }}>
                            <input
                              type="checkbox"
                              checked={financeShareForm.sedit_write_enabled}
                              onChange={(e) => setFinanceShareForm({ ...financeShareForm, sedit_write_enabled: e.target.checked })}
                              style={{ marginTop: 3 }}
                            />
                            <span style={{ fontSize: '0.85rem', color: '#475569', lineHeight: 1.5 }}>
                              <strong>Pousser le PV de service fait scellé dans Sedit.</strong> Lors d'une validation positive,
                              AppDSI passe l'étape « service fait » de la facture à VALIDE et y attache un procès-verbal scellé
                              (signature PAdES par l'AC interne) reprenant le valideur, la date, le commentaire et la pièce jointe source.
                              Chaque écriture Oracle est journalisée et peut être annulée (undo).
                            </span>
                          </label>

                          <div className="card-actions">
                            <button className="btn-save-luxe" onClick={handleSaveFinanceShare} disabled={savingFinanceShare}>
                              <Save size={18} /> Enregistrer le compte de partage
                            </button>
                            <div className="btn-group">
                              <button className="btn-test-luxe" onClick={() => handleTestFinanceShareFile('pdf')} disabled={testingFinanceShare !== null}>
                                {testingFinanceShare === 'pdf' ? <Loader2 className="animate-spin" size={18} /> : <Eye size={18} />}
                                Tester l'affichage (PDF facture F26008278)
                              </button>
                              <button className="btn-test-luxe" onClick={() => handleTestFinanceShareFile('xml')} disabled={testingFinanceShare !== null}>
                                {testingFinanceShare === 'xml' ? <Loader2 className="animate-spin" size={18} /> : <FileText size={18} />}
                                Tester l'affichage (XML facture F26008278)
                              </button>
                            </div>
                          </div>

                          {financeShareTestResult && (
                            <div className={`status-badge ${financeShareTestResult.success ? 'active' : 'inactive'}`} style={{ marginTop: '0.75rem', display: 'inline-block' }}>
                              {financeShareTestResult.message}
                            </div>
                          )}
                        </div>
                      )}

                      {result && result.details && result.details.length > 0 && (
                      <div className="oracle-tables-selector mt-4">
                        <div className="selector-header flex justify-between items-center mb-4">
                          <h4 className="selector-title mb-0">Sélection des objets (tables/vues) à synchroniser :</h4>
                          <div className="search-mini">
                            <Search size={14} />
                            <input 
                              type="text" 
                              placeholder="Chercher table ou vue..." 
                              value={tableSearch[type] || ''}
                              onChange={(e) => setTableSearch({ ...tableSearch, [type]: e.target.value })}
                            />
                          </div>
                        </div>

                        <div className="tables-grid">
                          {result.details
                            .filter((name: string) => !tableSearch[type] || name.toLowerCase().includes(tableSearch[type].toLowerCase()))
                            .sort((a: string, b: string) => {
                              const aSel = selectedTables[type]?.includes(a) ? 1 : 0;
                              const bSel = selectedTables[type]?.includes(b) ? 1 : 0;
                              if (aSel !== bSel) return bSel - aSel;
                              return a.localeCompare(b);
                            })
                            .map((tableName: string) => {
                              const isSelected = selectedTables[type]?.includes(tableName);
                              return (
                                <div key={tableName} className={`table-row-config ${isSelected ? 'selected' : ''}`}>
                                  <label className="table-checkbox-label">
                                    <input 
                                      type="checkbox" 
                                      checked={isSelected || false}
                                      onChange={(e) => {
                                        const current = selectedTables[type] || [];
                                        const updated = e.target.checked 
                                          ? [...current, tableName]
                                          : current.filter(t => t !== tableName);
                                        setSelectedTables({ ...selectedTables, [type]: updated });
                                      }}
                                    />
                                    <span className="table-name">{tableName}</span>
                                    {isSelected && (
                                      <div className="flex gap-2 ml-auto pr-4">
                                        <span className="text-[9px] font-black bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded uppercase">
                                          {(selectedFields[`${type}:${tableName}`] || []).length} champs
                                        </span>
                                        {Object.keys(substitutions[type]?.[tableName] || {}).length > 0 && (
                                          <span className="text-[9px] font-black bg-emerald-100 text-emerald-600 px-1.5 py-0.5 rounded uppercase">
                                            {Object.keys(substitutions[type]?.[tableName] || {}).length} joints
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </label>

                                  {isSelected && (
                                    <div className="table-filter-input animate-in slide-in-from-left-2 duration-200">
                                      <div className="flex items-center gap-2 mb-2">
                                        <input 
                                          type="text"
                                          className="flex-1"
                                          placeholder="Clause WHERE (ex: ANNEE=2024)"
                                          value={tableFilters[type]?.[tableName] || ''}
                                          onChange={(e) => {
                                            const currentFilters = tableFilters[type] || {};
                                            setTableFilters({
                                              ...tableFilters,
                                              [type]: { ...currentFilters, [tableName]: e.target.value }
                                            });
                                          }}
                                        />
                                        <div className="flex items-center gap-2">
                                          <button 
                                            type="button"
                                            className="btn-champs-config px-3 py-1 bg-white border border-gray-200 hover:bg-gray-50 rounded-md text-[10px] font-bold flex items-center gap-1 transition-colors shadow-sm"
                                            onClick={(e) => {
                                              e.preventDefault();
                                              handleOpenSelectionModal(type, tableName);
                                            }}
>
                                             <Fingerprint size={12} className="text-blue-600" /> Structure
                                           </button>
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                        </div>

                        <div className="selector-footer mt-4 pt-4 border-t border-gray-200 flex flex-col gap-3">
                          <button 
                            className="btn-save-luxe bg-blue-600 hover:bg-blue-700" 
                            onClick={() => handleSaveOracleSyncConfig(type)} 
                            disabled={isSaving}
                          >
                            <Save size={18} /> Enregistrer la configuration
                          </button>

                          <button 
                            className="btn-import-oracle" 
                            disabled={importing[type] || !(selectedTables[type]?.length > 0)}
                            onClick={() => handleImportOracleTables(type)}
                          >
                            {importing[type] ? <Loader2 className="animate-spin" size={18} /> : <Download size={18} />}
                            Lancer l'Import (Tables & Vues)
                          </button>

                          <p className="text-[10px] text-gray-400 mt-1 italic text-center">
                            La synchronisation supprimera et recréera les tables locales sélectionnées.
                          </p>
                        </div>
                      </div>
                      )}

                      {/* Default import button (when tables list is NOT visible) but config is saved */}
                      {(!result || !result.details) && selectedTables[type]?.length > 0 && (
                      <div className="mt-4 p-4 bg-gray-50 rounded-xl border border-gray-100">
                        <p className="text-xs font-bold text-gray-500 mb-3 flex items-center gap-2">
                           <Check size={14} className="text-green-500" /> 
                           {selectedTables[type].length} objet(s) configuré(s) pour synchronisation.
                        </p>
                        <button 
                          className="btn-import-oracle" 
                          disabled={importing[type]}
                          onClick={() => handleImportOracleTables(type)}
                        >
                          {importing[type] ? <Loader2 className="animate-spin" size={18} /> : <Download size={18} />}
                          Synchroniser maintenant
                        </button>
                      </div>
                      )}

                      {result && !result.details && (
                      <div className={`result-feedback ${result.success ? 'success' : 'error'}`}>
                        {result.success ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                        <div className="result-content">
                          <span className="result-title">{result.message}</span>
                        </div>
                      </div>
                      )}

                      {importReports[type] && (
                      <div className="import-report mt-4">
                        <h4 className="report-title">Rapport d'import {type} :</h4>
                        <div className="report-list">
                          {importReports[type]?.map((item: any, idx: number) => (
                            <div key={idx} className={`report-item ${item.status.toLowerCase()}`}>
                              <span className="item-table">{item.table}</span>
                              <span className="item-status">{item.status}</span>
                              {item.count !== undefined && <span className="item-count">{item.count} lignes</span>}
                              {item.message && <span className="item-msg">{item.message}</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                      )}
                      </div>                  </div>
                );
              })}
            </div>
            )}

            {/* Contenu Automatisation */}
            {oracleActiveTab === 'automatisation' && (
              <div>
                <div style={{ marginBottom: '2rem' }}>
                  <h3 style={{ margin: '0 0 0.5rem 0', color: '#1e293b', fontSize: '1.25rem', fontWeight: '600' }}>Automatisation des synchronisations</h3>
                  <p style={{ color: '#64748b', margin: 0, fontSize: '0.95rem' }}>Configurez la fréquence de synchronisation pour chaque base Oracle. Les tâches s'exécuteront automatiquement selon le calendrier défini.</p>
                </div>

                <div className="oracle-grid">
                  {['FINANCES', 'DELIB', 'ASTECH', 'CONCERTO'].map(type => (
                    <div key={type} className="oracle-card glass-card">
                      <div className="card-header">
                        <div className="header-info">
                          <div className="type-icon">
                            {type === 'FINANCES' ? <Euro size={20} /> : type === 'DELIB' ? <Landmark size={20} /> : <Users size={20} />}
                          </div>
                          <h3>Automatisation {type === 'DELIB' ? 'Delib' : type}</h3>
                        </div>
                        <label className="luxe-toggle">
                          <input
                            type="checkbox"
                            checked={oracleAutomations[type]?.enabled || false}
                            onChange={(e) => setOracleAutomations({
                              ...oracleAutomations,
                              [type]: { ...oracleAutomations[type], enabled: e.target.checked }
                            })}
                          />
                          <span style={{ fontSize: '0.85rem' }}>
                            {oracleAutomations[type]?.enabled ? 'Activée' : 'Désactivée'}
                          </span>
                        </label>
                      </div>

                      <div className="card-body">
                        <div style={{ padding: '1rem', background: '#f8fafc', borderRadius: '0.5rem', marginBottom: '1rem' }}>
                          <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '500', color: '#475569', fontSize: '0.9rem' }}>
                            <Clock size={14} style={{ marginRight: '0.5rem', display: 'inline' }} />
                            Fréquence de synchronisation
                          </label>
                          <select
                            value={oracleAutomations[type]?.frequency || 'daily'}
                            onChange={(e) => setOracleAutomations({
                              ...oracleAutomations,
                              [type]: { ...oracleAutomations[type], frequency: e.target.value }
                            })}
                            disabled={!oracleAutomations[type]?.enabled}
                            style={{
                              width: '100%',
                              padding: '0.625rem 0.75rem',
                              border: '1px solid #cbd5e1',
                              borderRadius: '0.375rem',
                              fontSize: '0.9rem',
                              cursor: oracleAutomations[type]?.enabled ? 'pointer' : 'not-allowed',
                              opacity: oracleAutomations[type]?.enabled ? 1 : 0.6,
                              transition: 'all 0.2s ease'
                            }}
                          >
                            <option value="every_10_minutes">Toutes les 10 minutes</option>
                            <option value="hourly">Toutes les heures</option>
                            <option value="daily">Une fois par jour</option>
                            <option value="weekly">Une fois par semaine</option>
                            <option value="monthly">Une fois par mois</option>
                          </select>
                        </div>

                        <div style={{ padding: '1rem', background: '#eff6ff', borderRadius: '0.5rem', marginBottom: '1rem', fontSize: '0.9rem', color: '#0284c7', display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                          <Zap size={16} style={{ marginTop: '0.125rem', flexShrink: 0 }} />
                          <div>
                            <strong>Automatisation active</strong>
                            <br />
                            {oracleAutomations[type]?.enabled
                              ? `Les synchronisations s'exécuteront ${oracleAutomations[type]?.frequency === 'hourly' ? 'toutes les heures' : oracleAutomations[type]?.frequency === 'daily' ? 'une fois par jour' : oracleAutomations[type]?.frequency === 'weekly' ? 'une fois par semaine' : 'une fois par mois'} automatiquement.`
                              : 'Activez l\'automatisation pour démarrer les synchronisations planifiées.'}
                          </div>
                        </div>

                        {oracleAutomations[type]?.enabled && nextSyncTimes[type] && (
                          <div style={{ padding: '1rem', background: '#f0fdf4', borderRadius: '0.5rem', marginBottom: '1rem', fontSize: '0.9rem', color: '#16a34a', display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                            <Clock size={16} style={{ marginTop: '0.125rem', flexShrink: 0 }} />
                            <div>
                              <strong>Prochaine synchronisation</strong>
                              <br />
                              {nextSyncTimes[type]?.toLocaleString('fr-FR')}
                              <br />
                              <strong style={{ fontSize: '1.1rem', color: '#15803d' }}>
                                {countdowns[type] || 'Calcul...'}
                              </strong>
                            </div>
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                          <button
                            onClick={() => testOracleSync(type)}
                            disabled={isTestingAutomation[type]}
                            style={{
                              flex: 1,
                              padding: '0.75rem 1rem',
                              background: '#f59e0b',
                              color: 'white',
                              border: 'none',
                              borderRadius: '0.375rem',
                              cursor: isTestingAutomation[type] ? 'not-allowed' : 'pointer',
                              fontWeight: '500',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.5rem',
                              opacity: isTestingAutomation[type] ? 0.7 : 1,
                              transition: 'all 0.2s ease',
                              fontSize: '0.9rem'
                            }}
                          >
                            {isTestingAutomation[type] ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
                            {isTestingAutomation[type] ? 'Test...' : 'Test'}
                          </button>
                          <button
                            onClick={() => saveOracleAutomationConfig(type)}
                            disabled={isSavingAutomation[type]}
                            style={{
                              flex: 1,
                              padding: '0.75rem 1rem',
                              background: '#10b981',
                              color: 'white',
                              border: 'none',
                              borderRadius: '0.375rem',
                              cursor: isSavingAutomation[type] ? 'not-allowed' : 'pointer',
                              fontWeight: '500',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.5rem',
                              opacity: isSavingAutomation[type] ? 0.7 : 1,
                              transition: 'all 0.2s ease',
                              fontSize: '0.9rem'
                            }}
                          >
                            {isSavingAutomation[type] ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                            {isSavingAutomation[type] ? 'Sauvegarde...' : 'Sauvegarder'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Contenu Logs */}
            {oracleActiveTab === 'logs' && (
              <div>
                <div style={{ marginBottom: '2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <h3 style={{ margin: '0 0 0.5rem 0', color: '#1e293b', fontSize: '1.25rem', fontWeight: '600' }}>Historique des synchronisations</h3>
                    <p style={{ color: '#64748b', margin: 0, fontSize: '0.95rem' }}>Consultez les détails de toutes les synchronisations Oracle effectuées.</p>
                  </div>
                  <button
                    onClick={() => fetchOracleSyncLogs()}
                    disabled={isLoadingOracleLogs}
                    style={{
                      padding: '0.625rem 1rem',
                      background: '#0284c7',
                      color: 'white',
                      border: 'none',
                      borderRadius: '0.375rem',
                      cursor: isLoadingOracleLogs ? 'not-allowed' : 'pointer',
                      fontWeight: '500',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      opacity: isLoadingOracleLogs ? 0.7 : 1
                    }}
                  >
                    {isLoadingOracleLogs ? <Loader2 size={16} className="animate-spin" /> : <HistoryIcon size={16} />}
                    {isLoadingOracleLogs ? 'Chargement...' : 'Actualiser'}
                  </button>
                </div>

                <div style={{ background: 'white', borderRadius: '0.75rem', overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                  {oracleSyncLogs.length === 0 ? (
                    <div style={{
                      padding: '3rem 2rem',
                      textAlign: 'center'
                    }}>
                      <HistoryIcon size={48} style={{ color: '#cbd5e1', marginBottom: '1rem', opacity: 0.5 }} />
                      <p style={{ color: '#94a3b8', margin: 0, fontSize: '0.95rem' }}>Aucun log de synchronisation disponible pour le moment.</p>
                    </div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                          <th style={{ padding: '1rem', textAlign: 'left', fontWeight: '600', color: '#475569' }}>Date/Heure</th>
                          <th style={{ padding: '1rem', textAlign: 'left', fontWeight: '600', color: '#475569' }}>Type</th>
                          <th style={{ padding: '1rem', textAlign: 'left', fontWeight: '600', color: '#475569' }}>Statut</th>
                          <th style={{ padding: '1rem', textAlign: 'left', fontWeight: '600', color: '#475569' }}>Enregistrements</th>
                          <th style={{ padding: '1rem', textAlign: 'left', fontWeight: '600', color: '#475569' }}>Durée</th>
                          <th style={{ padding: '1rem', textAlign: 'left', fontWeight: '600', color: '#475569' }}>Message</th>
                        </tr>
                      </thead>
                      <tbody>
                        {oracleSyncLogs.map((log, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9', transition: 'background 0.2s' }}
                            onMouseEnter={(e) => e.currentTarget.style.background = '#f8fafc'}
                            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                          >
                            <td style={{ padding: '1rem', color: '#1e293b', fontFamily: 'monospace', fontSize: '0.85rem' }}>
                              {new Date(log.started_at).toLocaleString('fr-FR')}
                            </td>
                            <td style={{ padding: '1rem', color: '#1e293b' }}>
                              <span style={{
                                display: 'inline-block',
                                padding: '0.25rem 0.75rem',
                                background: log.sync_type === 'RH' ? '#dbeafe' : '#fef3c7',
                                color: log.sync_type === 'RH' ? '#0284c7' : '#92400e',
                                borderRadius: '0.25rem',
                                fontSize: '0.85rem',
                                fontWeight: '500'
                              }}>
                                {log.sync_type}
                              </span>
                            </td>
                            <td style={{ padding: '1rem' }}>
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                padding: '0.25rem 0.75rem',
                                background: log.status === 'success' ? '#dcfce7' : log.status === 'running' ? '#fef3c7' : '#fee2e2',
                                color: log.status === 'success' ? '#166534' : log.status === 'running' ? '#92400e' : '#991b1b',
                                borderRadius: '0.25rem',
                                fontSize: '0.85rem',
                                fontWeight: '500'
                              }}>
                                {log.status === 'success' && <CheckCircle2 size={14} />}
                                {log.status === 'running' && <Loader2 size={14} className="animate-spin" />}
                                {log.status === 'failed' && <AlertTriangle size={14} />}
                                {log.status === 'success' ? 'Succès' : log.status === 'running' ? 'En cours' : 'Erreur'}
                              </span>
                            </td>
                            <td style={{ padding: '1rem', color: '#1e293b', textAlign: 'center' }}>
                              <span style={{ fontWeight: '500' }}>{log.records_synced || 0}</span>
                            </td>
                            <td style={{ padding: '1rem', color: '#64748b', fontSize: '0.85rem' }}>
                              {log.duration_ms ? `${(log.duration_ms / 1000).toFixed(2)}s` : '-'}
                            </td>
                            <td style={{ padding: '1rem', color: '#64748b', maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={log.error_message}>
                              {log.error_message || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'mariadb' && (
          <div className="admin-oracle-section">
            <div className="section-header luxe-header">
              <div className="header-icon-container">
                <Database size={32} strokeWidth={1.5} />
              </div>
              <div className="header-content">
                <h2>Liaison MariaDB</h2>
                <p>Paramétrez les flux de données entre les bases MariaDB RH/FINANCES et la base locale.</p>
              </div>
            </div>

            <div className="oracle-grid">
              {['MAIN'].map(type => {
                const config = mariadbConfigs.find(c => c.type === type) || { type, host: '', port: 3306, user: '', password: '', database: '', is_enabled: 0 };
                const testing = isTestingOracle[`MARIADB_${type}`];
                const result = oracleTestResults[`MARIADB_${type}`];

                return (
                  <div key={type} className="oracle-card glass-card">
                    <div className="card-header">
                      <div className="header-info">
                        <div className="type-icon">
                          <Database size={20} />
                        </div>
                        <h3>Connexion Centrale MariaDB</h3>
                      </div>
                      <div className={`status-badge ${config.is_enabled ? 'active' : 'inactive'}`}>
                        {config.is_enabled ? 'Activé' : 'Désactivé'}
                      </div>
                    </div>

                    <div className="card-body">
                      <div className="form-grid">
                        <div className="input-group">
                          <label><Globe size={14} /> Hôte / IP</label>
                          <input 
                            type="text" 
                            placeholder="ex: 10.1.x.x"
                            value={config.host || ''} 
                            onChange={(e) => {
                              const updated = mariadbConfigs.map(c => c.type === type ? { ...c, host: e.target.value } : c);
                              setMariadbConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group">
                          <label><Hash size={14} /> Port</label>
                          <input 
                            type="number" 
                            value={config.port || 3306} 
                            onChange={(e) => {
                              const updated = mariadbConfigs.map(c => c.type === type ? { ...c, port: parseInt(e.target.value) } : c);
                              setMariadbConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group">
                          <label><UserPlus size={14} /> Utilisateur</label>
                          <input 
                            type="text" 
                            value={config.user || ''} 
                            onChange={(e) => {
                              const updated = mariadbConfigs.map(c => c.type === type ? { ...c, user: e.target.value } : c);
                              setMariadbConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group">
                          <label><Lock size={14} /> Mot de passe</label>
                          <input 
                            type="password" 
                            value={config.password || ''} 
                            onChange={(e) => {
                              const updated = mariadbConfigs.map(c => c.type === type ? { ...c, password: e.target.value } : c);
                              setMariadbConfigs(updated);
                            }}
                          />
                        </div>
                        <div className="input-group full">
                          <label><Database size={14} /> Base de données</label>
                          <input 
                            type="text" 
                            placeholder="Nom de la base..."
                            value={config.database || ''} 
                            onChange={(e) => {
                              const updated = mariadbConfigs.map(c => c.type === type ? { ...c, database: e.target.value } : c);
                              setMariadbConfigs(updated);
                            }}
                          />
                        </div>
                      </div>

                      <div className="toggle-container">
                        <label className="luxe-toggle">
                          <input 
                            type="checkbox" 
                            checked={!!config.is_enabled}
                            onChange={(e) => {
                              const updated = mariadbConfigs.map(c => c.type === type ? { ...c, is_enabled: e.target.checked ? 1 : 0 } : c);
                              setMariadbConfigs(updated);
                            }}
                          />
                          <span className="slider"></span>
                          <span className="label-text">Activer cette liaison</span>
                        </label>
                      </div>

                      <div className="card-actions">
                        <button className="btn-save-luxe" onClick={() => handleSaveMariaDB(config)} disabled={isSaving}>
                          <Save size={18} /> Enregistrer paramètres
                        </button>
                        <div className="btn-group">
                          <button className="btn-test-luxe" onClick={() => handleTestMariaDB(type)} disabled={testing}>
                            {testing ? <Loader2 className="animate-spin" size={18} /> : <Zap size={18} />}
                            Tester
                          </button>
                          <button className="btn-test-luxe" onClick={() => handleCheckMariaDBTables(type)} disabled={testing}>
                            <LayoutGrid size={18} /> Lister Tables
                          </button>
                        </div>
                      </div>

                      {result && result.details && result.details.length > 0 && (
                        <div className="mt-4">
                          <h4 className="text-sm font-semibold mb-2">Tables trouvées ({result.details.length}) :</h4>
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 max-h-60 overflow-y-auto w-full p-2 bg-gray-50 border rounded text-xs font-mono">
                             {result.details.map((t: string) => (
                               <div key={t} className="p-1 bg-white border shadow-sm rounded truncate">
                                   {t}
                               </div>
                             ))}
                          </div>
                        </div>
                      )}
                      
                      {result && !result.details && (
                        <div className={`result-feedback ${result.success ? 'success' : 'error'} mt-4`}>
                          {result.success ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                          <div className="result-content">
                            <span className="result-title">{result.message}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {section === 'glpi' && (
          <div className="admin-glpi-container">
            <div className="glpi-layout-grid">
                <div className="glpi-main-column">
                    <div className="admin-card glpi-config-card">
                        <div className="card-banner">
                            <div className="banner-info">
                                <h3 className="banner-title">Configuration GLPI</h3>
                                <p className="banner-subtitle">Liaison temps réel avec l'écosystème de tickets DSI.</p>
                            </div>
                            <div className="banner-controls">
                                <span className={`status-pill ${glpiConfig.is_enabled ? 'active' : 'inactive'}`}>
                                    {glpiConfig.is_enabled ? 'Activé' : 'Désactivé'}
                                </span>
                                <label className="switch">
                                    <input type="checkbox" checked={glpiConfig.is_enabled} onChange={e => setGlpiConfig({...glpiConfig, is_enabled: e.target.checked})} />
                                    <span className="slider round"></span>
                                </label>
                            </div>
                        </div>

                        <div className={`card-content ${!glpiConfig.is_enabled ? 'is-disabled' : ''}`}>
                            <div className="form-responsive-grid">
                                <div className="form-field full-width">
                                    <label className="field-label"><Globe size={14} /> URL de l'API GLPI</label>
                                    <input 
                                        className="admin-input"
                                        value={glpiConfig.url}
                                        onChange={e => setGlpiConfig({...glpiConfig, url: e.target.value})}
                                        placeholder="https://glpi-prod.../apirest.php"
                                    />
                                    <span className="field-tip">Conseil : privilégiez le HTTPS pour une session stable.</span>
                                </div>
                                <div className="form-field">
                                    <label className="field-label"><Key size={14} /> App-Token</label>
                                    <input 
                                        className="admin-input font-mono"
                                        value={glpiConfig.app_token}
                                        onChange={e => setGlpiConfig({...glpiConfig, app_token: e.target.value})}
                                        placeholder="Token application"
                                    />
                                </div>
                                <div className="form-field">
                                    <label className="field-label"><ShieldCheck size={14} /> User-Token</label>
                                    <input 
                                        type="password"
                                        className="admin-input font-mono"
                                        value={glpiConfig.user_token}
                                        onChange={e => setGlpiConfig({...glpiConfig, user_token: e.target.value})}
                                        placeholder="••••••••••••"
                                    />
                                </div>
                            </div>

                            <div className="auth-alt-box">
                                <h4 className="box-title"><Fingerprint size={14} /> Authentification Alternative</h4>
                                <div className="box-fields">
                                    <input 
                                        className="admin-input small"
                                        value={glpiConfig.login}
                                        onChange={e => setGlpiConfig({...glpiConfig, login: e.target.value})}
                                        placeholder="Identifiant"
                                    />
                                    <input 
                                        type="password"
                                        className="admin-input small"
                                        value={glpiConfig.password}
                                        onChange={e => setGlpiConfig({...glpiConfig, password: e.target.value})}
                                        placeholder="Mot de passe"
                                    />
                                </div>
                                <p className="box-note">L'identifiant/password est prioritaire sur le User-Token si renseigné.</p>
                            </div>

                            <div className="card-footer-btns">
                                <button className="btn-admin-primary" onClick={handleSaveGLPI} disabled={isSaving}>
                                    {isSaving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                                    Enregistrer
                                </button>
                                <button className="btn-admin-outline" onClick={handleTestGLPI} disabled={isTesting}>
                                    <Radio size={18} className={isTesting ? "animate-pulse" : ""} />
                                    Tester la connexion
                                </button>
                            </div>
                            
                            {glpiTestResult && (
                                <div className={`admin-result-alert ${glpiTestResult.success ? 'is-success' : 'is-error'}`}>
                                    {glpiTestResult.success ? <Check size={18} /> : <AlertTriangle size={18} />}
                                    <span>{glpiTestResult.message}</span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                <div className="glpi-side-column">
                    <div className="admin-side-card monitor-card">
                        <h3 className="side-card-title"><BarChart3 size={18} /> Moniteur GLPI</h3>
                        
                        <div className="counter-display">
                            {isLoadingTickets ? (
                                <Loader2 className="animate-spin" size={30} />
                            ) : ticketsCount !== null ? (
                                <div className="counter-body">
                                    <div className="counter-value">{ticketsCount.toLocaleString()}</div>
                                    <div className="counter-label">Tickets en base locale</div>
                                </div>
                            ) : (
                                <div className="counter-empty">Non testé</div>
                            )}
                        </div>

                        <div className="action-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                            <button onClick={handleCountTickets} className="action-tile" disabled={isLoadingTickets || !glpiConfig.is_enabled}>
                                <Activity size={18} />
                                <span>Actualiser</span>
                            </button>
                            
                            <button onClick={handleFetchRecentTickets} className="action-tile" disabled={isSyncingRecent || !glpiConfig.is_enabled}>
                                <HistoryIcon size={18} />
                                <span>{isSyncingRecent ? '...' : 'Tickets Récents'}</span>
                            </button>

                            <button onClick={handleSyncAllTickets} className="action-tile danger" disabled={isSyncingAll || !glpiConfig.is_enabled}>
                                <Zap size={18} />
                                <span>Totale</span>
                            </button>

                            <button onClick={handleTestCreateTicket} className="action-tile success" disabled={!glpiConfig.is_enabled}>
                                <Plus size={18} />
                                <span>Créer Ticket</span>
                            </button>

                            <button onClick={handleSyncObservers} className="action-tile info" disabled={isSyncingObservers || !glpiConfig.is_enabled}>
                                <Users size={18} />
                                <span>Obs. Total</span>
                            </button>

                            <button onClick={handleSyncObserversRecent} className="action-tile info" disabled={isSyncingObservers || !glpiConfig.is_enabled}>
                                <Users size={18} />
                                <span>Obs. Récents</span>
                            </button>

                            <button onClick={handleSyncFollowups} className="action-tile warning" disabled={isSyncingFollowups || !glpiConfig.is_enabled}>
                                <MessageSquare size={18} />
                                <span>Traitements</span>
                            </button>

                            <button onClick={handleSyncFollowupsRecent} className="action-tile warning" disabled={isSyncingFollowups || !glpiConfig.is_enabled}>
                                <MessageSquare size={18} />
                                <span>Trait. Récents</span>
                            </button>

                            <button onClick={handleSyncDescriptions} className="action-tile" disabled={isSyncingDescriptions || !glpiConfig.is_enabled} style={{ background: '#ede9fe', color: '#6d28d9', border: '1px solid #c4b5fd' }}>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                                <span>{isSyncingDescriptions ? `${descriptionsSyncStatus.processed}/${descriptionsSyncStatus.total}` : 'Descriptions'}</span>
                            </button>

                            <button onClick={handleSyncUserNames} className="action-tile" disabled={isSyncingNames || !glpiConfig.is_enabled} style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #6ee7b7' }}>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>
                                <span>{isSyncingNames ? `${namesSyncStatus.resolved}/${namesSyncStatus.total}` : 'Noms/Prénoms'}</span>
                            </button>

                            <button onClick={handleSyncGroups} className="action-tile" disabled={isSyncingGroups || !glpiConfig.is_enabled} style={{ background: '#ffedd5', color: '#9a3412', border: '1px solid #fdba74' }}>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                                <span>{isSyncingGroups ? `${groupsSyncStatus.processed}/${groupsSyncStatus.total}` : 'Groupes'}</span>
                            </button>

                            <button onClick={handleImportImages} className="action-tile" disabled={isImportingImages || !glpiConfig.is_enabled} title="Rapatrie en local toutes les images des tickets (avant arrêt de GLPI)" style={{ background: '#e0f2fe', color: '#075985', border: '1px solid #7dd3fc' }}>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                                <span>{isImportingImages ? `${imagesImportStatus.processed}/${imagesImportStatus.total}` : 'Images GLPI'}</span>
                            </button>

                        </div>

                        {namesSyncStatus.active && (
                            <div className="sync-progress-box" style={{ marginTop: '10px', borderColor: '#059669' }}>
                                <div className="progress-header">
                                    <div className="progress-label">
                                        <span className="progress-spinner">⟳</span>
                                        {namesSyncStatus.source === 'ad' ? 'Fallback AD (LDAP)...' : 'Résolution noms via GLPI...'}
                                    </div>
                                    <div className="progress-percent">
                                        {namesSyncStatus.total > 0 ? Math.round((namesSyncStatus.processed / namesSyncStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div className="progress-bar-fill" style={{ width: `${namesSyncStatus.total > 0 ? (namesSyncStatus.processed / namesSyncStatus.total) * 100 : 0}%`, transition: 'width 0.3s ease', backgroundColor: '#059669' }}>
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <span>{namesSyncStatus.resolved.toLocaleString()} résolus · {namesSyncStatus.processed.toLocaleString()} / {namesSyncStatus.total.toLocaleString()}</span>
                                    <button className="btn-cancel-sync" onClick={handleCancelNamesSync}>Annuler</button>
                                </div>
                            </div>
                        )}

                        {groupsSyncStatus.active && (
                            <div className="sync-progress-box" style={{ marginTop: '10px', borderColor: '#fdba74' }}>
                                <div className="progress-header">
                                    <div className="progress-label">
                                        <span className="progress-spinner">⟳</span>
                                        Synchronisation groupes...
                                    </div>
                                    <div className="progress-percent">
                                        {groupsSyncStatus.total > 0 ? Math.round((groupsSyncStatus.processed / groupsSyncStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div className="progress-bar-fill" style={{ width: `${groupsSyncStatus.total > 0 ? (groupsSyncStatus.processed / groupsSyncStatus.total) * 100 : 0}%`, transition: 'width 0.3s ease', backgroundColor: '#fdba74' }}>
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <span>{groupsSyncStatus.processed.toLocaleString()} / {groupsSyncStatus.total.toLocaleString()}</span>
                                    <button className="btn-cancel-sync" onClick={handleCancelGroupsSync}>Annuler</button>
                                </div>
                            </div>
                        )}

                        {observersSyncStatus.active && (
                            <div className="sync-progress-box" style={{ marginTop: '10px', borderColor: '#17a2b8' }}>
                                <div className="progress-header">
                                    <div className="progress-label">
                                        <span className="progress-spinner">⟳</span>
                                        Synchronisation observateurs...
                                    </div>
                                    <div className="progress-percent">
                                        {observersSyncStatus.total > 0 ? Math.round((observersSyncStatus.processed / observersSyncStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div
                                        className="progress-bar-fill"
                                        style={{
                                            width: `${observersSyncStatus.total > 0 ? (observersSyncStatus.processed / observersSyncStatus.total) * 100 : 0}%`,
                                            transition: 'width 0.3s ease',
                                            backgroundColor: '#17a2b8'
                                        }}
                                    >
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <span>{observersSyncStatus.processed.toLocaleString()} / {observersSyncStatus.total.toLocaleString()}</span>
                                        <button className="btn-cancel-sync" onClick={handleCancelObserversSync}>Annuler</button>
                                </div>
                            </div>
                        )}

                        {descriptionsSyncStatus.active && (
                            <div className="sync-progress-box" style={{ marginTop: '10px', borderColor: '#7c3aed' }}>
                                <div className="progress-header">
                                    <div className="progress-label">
                                        <span className="progress-spinner">⟳</span>
                                        Synchronisation descriptions...
                                    </div>
                                    <div className="progress-percent">
                                        {descriptionsSyncStatus.total > 0 ? Math.round((descriptionsSyncStatus.processed / descriptionsSyncStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div
                                        className="progress-bar-fill"
                                        style={{
                                            width: `${descriptionsSyncStatus.total > 0 ? (descriptionsSyncStatus.processed / descriptionsSyncStatus.total) * 100 : 0}%`,
                                            transition: 'width 0.3s ease',
                                            backgroundColor: '#7c3aed'
                                        }}
                                    >
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <span>{descriptionsSyncStatus.processed.toLocaleString()} / {descriptionsSyncStatus.total.toLocaleString()}</span>
                                    <button className="btn-cancel-sync" onClick={() => axios.post('/api/glpi/sync-descriptions-cancel', {}, { headers: { Authorization: `Bearer ${token}` } })}>Annuler</button>
                                </div>
                            </div>
                        )}

                        {(imagesImportStatus.active || (imagesImportStatus.message && imagesImportStatus.processed > 0)) && (
                            <div className="sync-progress-box" style={{ marginTop: '10px', borderColor: '#0284c7' }}>
                                <div className="progress-header">
                                    <div className="progress-label">
                                        {imagesImportStatus.active && <span className="progress-spinner">⟳</span>}
                                        Import des images GLPI {imagesImportStatus.phase === 'scan' ? '(analyse…)' : ''}
                                    </div>
                                    <div className="progress-percent">
                                        {imagesImportStatus.total > 0 ? Math.round((imagesImportStatus.processed / imagesImportStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div className="progress-bar-fill" style={{ width: `${imagesImportStatus.total > 0 ? (imagesImportStatus.processed / imagesImportStatus.total) * 100 : 0}%`, transition: 'width 0.3s ease', backgroundColor: '#0284c7' }}>
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <span>{(imagesImportStatus.processed || 0).toLocaleString()} / {(imagesImportStatus.total || 0).toLocaleString()} — ✅ {imagesImportStatus.ok || 0} · ⏭️ {imagesImportStatus.skipped || 0} · ∅ {imagesImportStatus.missing || 0} · ⚠️ {imagesImportStatus.errors || 0}</span>
                                    {imagesImportStatus.active && <button className="btn-cancel-sync" onClick={() => axios.post('/api/glpi/import-images-cancel', {}, { headers: { Authorization: `Bearer ${token}` } })}>Annuler</button>}
                                </div>
                                {imagesImportStatus.message && <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>{imagesImportStatus.message}</div>}
                            </div>
                        )}

                        {followupsSyncStatus.active && (
                            <div className="sync-progress-box" style={{ marginTop: '10px', borderColor: '#f59e0b' }}>
                                <div className="progress-header">
                                    <div className="progress-label">
                                        <span className="progress-spinner">⟳</span>
                                        Synchronisation traitements...
                                    </div>
                                    <div className="progress-percent">
                                        {followupsSyncStatus.total > 0 ? Math.round((followupsSyncStatus.processed / followupsSyncStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div
                                        className="progress-bar-fill"
                                        style={{
                                            width: `${followupsSyncStatus.total > 0 ? (followupsSyncStatus.processed / followupsSyncStatus.total) * 100 : 0}%`,
                                            transition: 'width 0.3s ease',
                                            backgroundColor: '#f59e0b'
                                        }}
                                    >
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <span>{followupsSyncStatus.processed.toLocaleString()} / {followupsSyncStatus.total.toLocaleString()}</span>
                                    <button className="btn-cancel-sync" onClick={handleCancelFollowupsSync}>Annuler</button>
                                </div>
                            </div>
                        )}

                        {syncStatus.active && (
                            <div className="sync-progress-box">
                                <div className="progress-header">
                                    <div className="progress-label">
                                        <span className="progress-spinner">⟳</span>
                                        {syncStatus.phase === 'details'
                                          ? 'Synchronisation des descriptions + traitements...'
                                          : syncStatus.phase === 'tickets'
                                          ? 'Synchronisation des tickets...'
                                          : 'Synchronisation en cours...'}
                                    </div>
                                    <div className="progress-percent">
                                        {syncStatus.total > 0 ? Math.round((syncStatus.processed / syncStatus.total) * 100) : 0}%
                                    </div>
                                </div>
                                <div className="progress-bar-container">
                                    <div
                                        className="progress-bar-fill"
                                        style={{
                                            width: `${syncStatus.total > 0 ? (syncStatus.processed / syncStatus.total) * 100 : 0}%`,
                                            transition: 'width 0.3s ease'
                                        }}
                                    >
                                        <div className="progress-bar-shimmer"></div>
                                    </div>
                                </div>
                                <div className="progress-stats">
                                    <div className="stats-items">
                                        <span className="stat-item">
                                            <strong>{syncStatus.processed.toLocaleString()}</strong> / {syncStatus.total.toLocaleString()}
                                        </span>
                                        <span className="stat-item">
                                            {syncStatus.total > 0 ? ((syncStatus.processed / syncStatus.total) * 100).toFixed(1) : '0'}% complété
                                        </span>
                                    </div>
                                    <button className="btn-cancel-sync" onClick={handleCancelSync}>
                                        Annuler
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="admin-card scheduled-syncs-card" style={{ marginTop: '20px' }}>
                    <div className="card-banner" style={{ background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)' }}>
                        <div className="banner-info">
                            <h3 className="banner-title" style={{ color: 'white' }}><Clock size={20} /> Synchronisations Programmées</h3>
                            <p className="banner-subtitle" style={{ color: 'rgba(255,255,255,0.8)' }}>{scheduledSyncs.length} synchros actives</p>
                        </div>
                        <button 
                            className="btn-schedule-add"
                            onClick={() => { setEditingScheduledSync(null); setNewScheduledSync({ sync_type: 'tickets', sync_mode: 'recent', frequency_type: 'minutes', frequency_value: 30, execution_time: '00:00', is_enabled: true }); setShowScheduledModal(true); }}
                            style={{ background: 'rgba(255,255,255,0.2)', border: 'none', borderRadius: '8px', padding: '10px 16px', color: 'white', cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                            <Plus size={16} /> Ajouter
                        </button>
                    </div>
                    <div className="card-content">
                        {scheduledSyncs.length === 0 ? (
                            <p style={{ color: '#64748b', textAlign: 'center', padding: '20px' }}>Aucune synchro programmée</p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                {scheduledSyncs.map(sync => (
                                    <div key={sync.id} style={{ 
                                        display: 'flex', 
                                        alignItems: 'center', 
                                        justifyContent: 'space-between',
                                        padding: '16px',
                                        background: sync.is_enabled ? '#f0fdf4' : '#f1f5f9',
                                        borderRadius: '12px',
                                        border: '1px solid #e2e8f0'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                                            <label className="switch">
                                                <input type="checkbox" checked={sync.is_enabled === 1} onChange={() => handleToggleScheduledSync(sync)} />
                                                <span className="slider round"></span>
                                            </label>
                                            <div>
                                                <div style={{ fontWeight: 600, color: '#1e293b' }}>
                                                    {sync.sync_type === 'tickets' ? 'Tickets' : sync.sync_type === 'observers' ? 'Observateurs' : 'Traitements'}
                                                    {' - '}
                                                    {sync.sync_mode === 'recent' ? 'Récents' : 'Totale'}
                                                </div>
                                                <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                                                    Toutes les {sync.frequency_value} {sync.frequency_type}
                                                    {sync.next_run && ` • Prochain: ${new Date(sync.next_run).toLocaleString('fr-FR')}`}
                                                </div>
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', gap: '8px' }}>
                                            <button 
                                                onClick={() => handleRunScheduledSync(sync.id)}
                                                style={{ padding: '8px 12px', background: '#3b82f6', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}
                                                title="Lancer maintenant"
                                            >
                                                <Play size={14} />
                                            </button>
                                            <button 
                                                onClick={() => { setEditingScheduledSync(sync); setNewScheduledSync({ sync_type: sync.sync_type, sync_mode: sync.sync_mode, frequency_type: sync.frequency_type, frequency_value: sync.frequency_value, execution_time: sync.execution_time || '00:00', is_enabled: sync.is_enabled === 1 }); setShowScheduledModal(true); }}
                                                style={{ padding: '8px 12px', background: '#f59e0b', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}
                                                title="Modifier"
                                            >
                                                <Edit3 size={14} />
                                            </button>
                                            <button 
                                                onClick={() => handleDeleteScheduledSync(sync.id)}
                                                style={{ padding: '8px 12px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}
                                                title="Supprimer"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <div className="admin-card" style={{ marginTop: '20px' }}>
                <div className="card-banner" style={{ background: 'linear-gradient(135deg, #1e293b 0%, #334155 100%)' }}>
                    <div className="banner-info">
                        <h3 className="banner-title" style={{ color: 'white' }}><HistoryIcon size={20} /> Historique des Synchronisations</h3>
                        <p className="banner-subtitle" style={{ color: '#cbd5e1' }}>{syncLogs.length} entrées</p>
                    </div>
                    <button 
                        onClick={fetchSyncLogs} 
                        style={{ padding: '8px 16px', fontSize: '0.85rem', background: 'rgba(255,255,255,0.1)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '8px', cursor: 'pointer' }}
                    >
                        ↻ Rafraîchir
                    </button>
                </div>
                <div style={{ display: 'flex', gap: '12px', padding: '12px 16px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', flexWrap: 'wrap', alignItems: 'center' }}>
                    <select value={syncLogFilters.type} onChange={e => setSyncLogFilters(f => ({ ...f, type: e.target.value }))} style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '0.8rem', background: 'white', color: '#475569' }}>
                        <option value="">Tous les types</option>
                        <option value="tickets">Tickets</option>
                        <option value="observers">Observateurs</option>
                        <option value="followups">Traitements</option>
                        <option value="ticket">Ticket unique</option>
                    </select>
                    <select value={syncLogFilters.status} onChange={e => setSyncLogFilters(f => ({ ...f, status: e.target.value }))} style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '0.8rem', background: 'white', color: '#475569' }}>
                        <option value="">Tous les statuts</option>
                        <option value="completed">Terminé</option>
                        <option value="running">En cours</option>
                        <option value="error">Erreur</option>
                    </select>
                    <input type="date" value={syncLogFilters.dateFrom} onChange={e => setSyncLogFilters(f => ({ ...f, dateFrom: e.target.value }))} style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '0.8rem', color: '#475569' }} placeholder="Du" />
                    <input type="date" value={syncLogFilters.dateTo} onChange={e => setSyncLogFilters(f => ({ ...f, dateTo: e.target.value }))} style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: '6px', fontSize: '0.8rem', color: '#475569' }} placeholder="Au" />
                    {(syncLogFilters.type || syncLogFilters.status || syncLogFilters.dateFrom || syncLogFilters.dateTo) && (
                        <button onClick={() => setSyncLogFilters({ type: '', status: '', dateFrom: '', dateTo: '' })} style={{ padding: '6px 12px', background: '#fee2e2', color: '#dc2626', border: 'none', borderRadius: '6px', fontSize: '0.8rem', cursor: 'pointer', fontWeight: 600 }}>✕ Réinitialiser</button>
                    )}
                </div>
                
                <div className="card-body" style={{ padding: '0' }}>
                    {syncLogs.length === 0 ? (
                        <div style={{ color: '#94a3b8', fontSize: '0.9rem', textAlign: 'center', padding: '40px' }}>
                            Aucune synchronisation effectuée
                        </div>
                    ) : (
                        <>
                            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                <thead>
                                    <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                                        <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>TYPE</th>
                                        <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>STATUT</th>
                                        <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>DATE</th>
                                        <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>TICKETS</th>
                                        <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>UTILISATEUR</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {syncLogs.slice((syncLogsPage - 1) * syncLogsPerPage, syncLogsPage * syncLogsPerPage).map(log => (
                                        <tr key={log.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                            <td style={{ padding: '12px 16px', fontSize: '0.85rem' }}>
                                                <span style={{ 
                                                    padding: '4px 8px', 
                                                    borderRadius: '4px', 
                                                    fontSize: '0.75rem', 
                                                    fontWeight: 600,
                                                    background: log.sync_type === 'tickets' ? '#dbeafe' : log.sync_type === 'observers' ? '#dcfce7' : log.sync_type === 'followups' ? '#fef3c7' : '#f3e8ff',
                                                    color: log.sync_type === 'tickets' ? '#1e40af' : log.sync_type === 'observers' ? '#166534' : log.sync_type === 'followups' ? '#92400e' : '#7c3aed'
                                                }}>
                                                    {(log.sync_type === 'tickets' ? 'Tickets' : log.sync_type === 'observers' ? 'Observateurs' : log.sync_type === 'followups' ? 'Traitements' : log.sync_type === 'ticket' ? 'Ticket' : log.sync_type) + ' - ' + (log.sync_mode === 'recent' ? 'Récents' : log.sync_mode === 'partial' ? 'Partielle' : log.sync_mode === 'full' ? 'Totale' : log.sync_mode === 'auto' ? 'Auto' : log.sync_mode === 'close' ? 'Clôture' : log.sync_mode)}
                                                </span>
                                            </td>
                                            <td style={{ padding: '12px 16px', fontSize: '0.85rem' }}>
                                                <span style={{ 
                                                    display: 'flex', alignItems: 'center', gap: '6px',
                                                    color: log.status === 'error' ? '#ef4444' : log.status === 'running' ? '#3b82f6' : '#22c55e'
                                                }}>
                                                    {log.status === 'error' ? '✗' : log.status === 'running' ? '⟳' : '✓'}
                                                    {log.status === 'error' ? 'Erreur' : log.status === 'running' ? 'En cours' : 'Terminé'}
                                                </span>
                                                {log.status === 'error' && (
                                                    <span style={{ fontSize: '0.75rem', color: '#ef4444', display: 'block', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {log.error_message}
                                                    </span>
                                                )}
                                            </td>
                                            <td style={{ padding: '12px 16px', fontSize: '0.85rem', color: '#64748b' }}>
                                                {new Date(log.started_at).toLocaleString('fr-FR')}
                                            </td>
                                            <td style={{ padding: '12px 16px', fontSize: '0.85rem' }}>
                                                {log.status === 'running' ? (
                                                    <span>{log.processed_tickets}/{log.total_tickets}</span>
                                                ) : (
                                                    <span style={{ fontWeight: 600 }}>{log.processed_tickets || 0}</span>
                                                )}
                                            </td>
                                            <td style={{ padding: '12px 16px', fontSize: '0.85rem', color: '#64748b' }}>
                                                {log.triggered_by}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            
                            {syncLogs.length > syncLogsPerPage && (
                                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', padding: '16px', borderTop: '1px solid #e2e8f0' }}>
                                    <button 
                                        onClick={() => setSyncLogsPage(p => Math.max(1, p - 1))}
                                        disabled={syncLogsPage === 1}
                                        style={{ padding: '8px 12px', background: syncLogsPage === 1 ? '#f1f5f9' : '#e2e8f0', border: 'none', borderRadius: '6px', cursor: syncLogsPage === 1 ? 'not-allowed' : 'pointer', color: syncLogsPage === 1 ? '#94a3b8' : '#475569' }}
                                    >
                                        ← Précédent
                                    </button>
                                    <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
                                        Page {syncLogsPage} / {Math.ceil(syncLogs.length / syncLogsPerPage)}
                                    </span>
                                    <button 
                                        onClick={() => setSyncLogsPage(p => Math.min(Math.ceil(syncLogs.length / syncLogsPerPage), p + 1))}
                                        disabled={syncLogsPage >= Math.ceil(syncLogs.length / syncLogsPerPage)}
                                        style={{ padding: '8px 12px', background: syncLogsPage >= Math.ceil(syncLogs.length / syncLogsPerPage) ? '#f1f5f9' : '#e2e8f0', border: 'none', borderRadius: '6px', cursor: syncLogsPage >= Math.ceil(syncLogs.length / syncLogsPerPage) ? 'not-allowed' : 'pointer', color: syncLogsPage >= Math.ceil(syncLogs.length / syncLogsPerPage) ? '#94a3b8' : '#475569' }}
                                    >
                                        Suivant →
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
          </div>
        )}

        {section === 'tiles' && (
          <div className="section-container">
            <div className="section-header">
              <div className="flex flex-col">
                <h3 className="text-xl font-black">Configuration du Hub</h3>
                <p className="text-sm text-gray-500">Gérez les tuiles de services et leur ordre d'affichage.</p>
              </div>
              <button className="btn btn-primary" onClick={() => { setEditingTile(null); setNewTile({ title: '', icon: 'Box', description: '', status: 'active', is_public: false }); setShowTileModal(true); }}>
                <Plus size={18} /> Ajouter une tuile
              </button>
            </div>

            {/* ── Modules de l'application ── */}
            <div style={{ padding: '24px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0f172a', margin: 0 }}>Modules de l'application</h3>
                  <p style={{ fontSize: '0.85rem', color: '#94a3b8', margin: '4px 0 0' }}>
                    Cochez les modules à afficher sous forme de tuile sur la page d'accueil.
                  </p>
                </div>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#7c3aed', background: '#f5f3ff', border: '1px solid #ede9fe', borderRadius: 999, padding: '6px 12px' }}>
                  Un module décoché est masqué pour tout le monde
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
                {appModules.map(m => (
                  <label key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', border: `2px solid ${m.is_visible ? '#bfdbfe' : '#e2e8f0'}`, background: m.is_visible ? '#eff6ff' : '#f8fafc', borderRadius: 14, cursor: 'pointer', transition: 'all .15s ease' }}>
                    <input
                      type="checkbox"
                      checked={m.is_visible}
                      onChange={e => toggleModuleVisibility(m.key, e.target.checked)}
                      style={{ width: 18, height: 18, cursor: 'pointer', accentColor: '#2563eb', flexShrink: 0 }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.9rem' }}>{m.title}</div>
                      <div style={{ fontSize: '0.72rem', color: '#94a3b8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.url}</div>
                    </div>
                  </label>
                ))}
                {appModules.length === 0 && (
                  <p style={{ fontSize: '0.85rem', color: '#cbd5e1', fontStyle: 'italic' }}>Aucun module détecté.</p>
                )}
              </div>
            </div>

            {/* ── Autorisations par tuile ── */}
            <TilesAuthorizationPanel />

            {showTileModal && (
              <div className="modal-overlay">
                <div className="modal-container" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-header">
                    <div className="modal-header-info">
                      <div className="modal-icon-box blue"><Box size={24} /></div>
                      <div>
                        <h3 className="modal-title">{editingTile ? 'Éditer la tuile' : 'Créer une tuile'}</h3>
                        <p className="modal-subtitle">{editingTile?.title || 'Nouvelle tuile'}</p>
                      </div>
                    </div>
                    <button onClick={() => { setEditingTile(null); setNewTile({ title: '', icon: 'Box', description: '', status: 'active', is_public: false }); setShowTileModal(false); }} className="icon-btn" style={{ background: '#f1f5f9', border: 'none', cursor: 'pointer' }}>
                      <X size={20} />
                    </button>
                  </div>

                  <div className="modal-body padding">
                    {/* Section principale de la tuile */}
                    <div style={{ background: 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)', borderRadius: '16px', padding: '24px', marginBottom: '24px', border: '2px solid #bfdbfe' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                        {/* Colonne 1: Titre */}
                        <div>
                          <label style={{ fontSize: '0.85rem', fontWeight: '700', color: '#0c4a6e', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '8px' }}>Titre de la tuile</label>
                          <input
                            type="text"
                            value={editingTile?.title || newTile.title}
                            onChange={(e) => {
                              if (editingTile) {
                                setEditingTile({ ...editingTile, title: e.target.value });
                              } else {
                                setNewTile({ ...newTile, title: e.target.value });
                              }
                            }}
                            style={{
                              width: '100%',
                              padding: '12px 14px',
                              border: '2px solid #7dd3fc',
                              borderRadius: '10px',
                              fontSize: '1rem',
                              fontWeight: '600',
                              color: '#0c4a6e',
                              boxSizing: 'border-box',
                              transition: 'all 0.2s',
                              background: 'white'
                            }}
                            onFocus={(e) => {
                              e.target.style.borderColor = '#0284c7';
                              e.target.style.boxShadow = '0 0 0 3px rgba(2, 132, 199, 0.1)';
                            }}
                            onBlur={(e) => {
                              e.target.style.borderColor = '#7dd3fc';
                              e.target.style.boxShadow = 'none';
                            }}
                            placeholder="ex: Gestion Budgétaire"
                          />
                        </div>

                        {/* Colonne 2: Statut */}
                        <div>
                          <label style={{ fontSize: '0.85rem', fontWeight: '700', color: '#0c4a6e', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '8px' }}>Statut</label>
                          <select
                            value={editingTile?.status || newTile.status}
                            onChange={(e) => {
                              if (editingTile) {
                                setEditingTile({ ...editingTile, status: e.target.value as any });
                              } else {
                                setNewTile({ ...newTile, status: e.target.value as any });
                              }
                            }}
                            style={{
                              width: '100%',
                              padding: '12px 14px',
                              border: '2px solid #7dd3fc',
                              borderRadius: '10px',
                              fontSize: '0.95rem',
                              fontWeight: '600',
                              color: editingTile?.status === 'active' || newTile.status === 'active' ? '#059669' : '#dc2626',
                              boxSizing: 'border-box',
                              background: 'white',
                              cursor: 'pointer',
                              transition: 'all 0.2s'
                            }}
                            onFocus={(e) => {
                              e.target.style.borderColor = '#0284c7';
                              e.target.style.boxShadow = '0 0 0 3px rgba(2, 132, 199, 0.1)';
                            }}
                            onBlur={(e) => {
                              e.target.style.borderColor = '#7dd3fc';
                              e.target.style.boxShadow = 'none';
                            }}
                          >
                            <option value="active">✓ Actif</option>
                            <option value="inactive">Inactif</option>
                            <option value="soon">Bientôt</option>
                            <option value="maintenance">Maintenance</option>
                          </select>
                        </div>
                      </div>

                      {/* Icône */}
                      <div style={{ marginBottom: '20px' }}>
                        <label style={{ fontSize: '0.85rem', fontWeight: '700', color: '#0c4a6e', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '8px' }}>Icône (lucide-react)</label>
                        {(() => {
                          const ICON_LIST = ['Activity','AlertCircle','AlertTriangle','Archive','Award','BarChart','BarChart2','BarChart3','Bell','Book','Bookmark','Box','Brain','Briefcase','Building','Bulb','Bug','Calendar','Camera','Check','CheckCircle','Clock','Code','Command','Copy','Database','Delete','Download','Edit','Edit2','Eye','File','Filter','Folder','FormInput','GitBranch','GitCommit','Globe','Grid','Hash','Heart','Home','Image','Info','Key','Layers','Layout','Link','List','Lock','LogOut','Mail','Menu','MessageSquare','Minus','Monitor','Moon','MoreHorizontal','MoreVertical','Music','Package','PauseCircle','Pencil','Phone','PlayCircle','Plus','PlusCircle','Power','Printer','Protect','Radio','RefreshCw','Repeat','Settings','Share2','Shield','ShieldAlert','ShoppingCart','Smartphone','Star','Sun','Tag','Target','Trash','Trash2','TrendingDown','TrendingUp','Upload','User','Users','Video','Volume2','Wifi','X','Zap'];
                          const currentIcon = editingTile ? editingTile.icon || 'Box' : newTile.icon || 'Box';
                          const filtered = ICON_LIST.filter(n => n.toLowerCase().includes(iconSearch.toLowerCase()));
                          const setIcon = (name: string) => {
                            if (editingTile) {
                              setEditingTile({ ...editingTile, icon: name });
                            } else {
                              setNewTile({ ...newTile, icon: name });
                            }
                          };
                          return (
                            <div>
                              <input
                                type="text"
                                  value={iconSearch}
                                  onChange={e => setIconSearch(e.target.value)}
                                style={{
                                  width: '100%', padding: '10px 14px', marginBottom: '12px',
                                  border: '2px solid #7dd3fc', borderRadius: '10px',
                                  fontSize: '0.9rem', color: '#0c4a6e',
                                  boxSizing: 'border-box', background: 'white',
                                  outline: 'none'
                                }}
                                placeholder="Rechercher une icône..."
                              />
                              <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(10, 1fr)',
                                gap: '6px',
                                maxHeight: '320px',
                                overflowY: 'auto',
                                padding: '4px',
                                border: '2px solid #e2e8f0',
                                borderRadius: '10px',
                                background: 'white'
                              }}>
                                {filtered.map(name => {
                                  const isSelected = currentIcon === name;
                                  return (
                                    <div
                                      key={name}
                                      onClick={() => setIcon(name)}
                                      title={name}
                                      style={{
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        width: '100%', aspectRatio: '1', minHeight: '44px',
                                        background: isSelected ? '#e0f2fe' : '#f8fafc',
                                        border: isSelected ? '2px solid #0284c7' : '2px solid transparent',
                                        borderRadius: '8px', cursor: 'pointer',
                                        transition: 'all 0.15s',
                                        boxSizing: 'border-box'
                                      }}
                                      onMouseEnter={e => { if (!isSelected) { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.borderColor = '#bae6fd'; } }}
                                      onMouseLeave={e => { if (!isSelected) { e.currentTarget.style.background = '#f8fafc'; e.currentTarget.style.borderColor = 'transparent'; } }}
                                    >
                                      {(() => { const Ic = LucideIcons[name as keyof typeof LucideIcons]; // @ts-expect-error Lucide icons dynamically loaded
                                        return React.createElement(Ic || LucideIcons.Box, { size: 20, color: isSelected ? '#0284c7' : '#475569' }); })()}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      <div style={{ marginBottom: '20px' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', background: 'white', padding: '12px', borderRadius: '10px', border: '2px solid #7dd3fc' }}>
                          <input 
                            type="checkbox"
                            checked={editingTile ? !!editingTile.is_public : !!newTile.is_public}
                            onChange={(e) => {
                              if (editingTile) {
                                setEditingTile({ ...editingTile, is_public: e.target.checked ? 1 : 0 });
                              } else {
                                setNewTile({ ...newTile, is_public: e.target.checked });
                              }
                            }}
                            style={{ width: '20px', height: '20px' }}
                          />
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.95rem', fontWeight: '700', color: '#0c4a6e' }}>Tuile publique</span>
                            <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Accessible à tous les utilisateurs identifiés (pas besoin d'autorisation individuelle)</span>
                          </div>
                        </label>
                      </div>

                      {/* Description */}
                      <div>
                        <label style={{ fontSize: '0.85rem', fontWeight: '700', color: '#0c4a6e', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: '8px' }}>Description</label>
                        <textarea
                          value={editingTile?.description || newTile.description}
                          onChange={(e) => {
                            if (editingTile) {
                              setEditingTile({ ...editingTile, description: e.target.value });
                            } else {
                              setNewTile({ ...newTile, description: e.target.value });
                            }
                          }}
                          style={{
                            width: '100%',
                            padding: '12px 14px',
                            border: '2px solid #7dd3fc',
                            borderRadius: '10px',
                            fontSize: '0.95rem',
                            color: '#0c4a6e',
                            boxSizing: 'border-box',
                            resize: 'vertical',
                            minHeight: '80px',
                            fontFamily: 'inherit',
                            transition: 'all 0.2s',
                            background: 'white'
                          }}
                          onFocus={(e) => {
                            e.target.style.borderColor = '#0284c7';
                            e.target.style.boxShadow = '0 0 0 3px rgba(2, 132, 199, 0.1)';
                          }}
                          onBlur={(e) => {
                            e.target.style.borderColor = '#7dd3fc';
                            e.target.style.boxShadow = 'none';
                          }}
                          placeholder="Description courte de la tuile (ex: Suivi des budgets et engagements)"
                          rows={3}
                        />
                      </div>
                    </div>

                    <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '20px', marginTop: '20px' }}>
                      <h3 style={{ fontSize: '1rem', fontWeight: 'bold', color: '#1e293b', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Liens associés à  cette tuile</span>
                        <span style={{ fontSize: '0.85rem', background: '#dbeafe', color: '#1e40af', padding: '4px 8px', borderRadius: '4px', fontWeight: '600' }}>{editingLinks.length} lien{editingLinks.length !== 1 ? 's' : ''}</span>
                      </h3>

                      {/* Liste des liens existants */}
                      {editingLinks.length > 0 && (
                        <div style={{ marginBottom: '20px', background: '#f0f9ff', border: '1px solid #bfdbfe', borderRadius: '12px', padding: '0', overflow: 'hidden' }}>
                          <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
                            {editingLinks.map((link, idx) => (
                              <div key={idx} style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '12px 16px',
                                borderBottom: idx < editingLinks.length - 1 ? '1px solid #bfdbfe' : 'none',
                                backgroundColor: link.isNew ? '#fef3c7' : 'transparent',
                                transition: 'background-color 0.2s'
                              }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ fontSize: '0.95rem', fontWeight: '600', color: '#1e293b', marginBottom: '4px', wordBreak: 'break-word' }}>
                                    {link.label}
                                    {link.isNew && <span style={{ marginLeft: '8px', fontSize: '0.7rem', background: '#fbbf24', color: '#78350f', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold' }}>NOUVEAU</span>}
                                  </div>
                                  <div style={{ fontSize: '0.8rem', color: '#64748b', wordBreak: 'break-all', marginBottom: '4px' }}>{link.url}</div>
                                  <div style={{ fontSize: '0.75rem', color: '#94a3b8', display: 'flex', gap: '12px' }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                      <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: link.is_internal ? '#10b981' : '#f97316' }}></span>
                                      {link.is_internal ? 'Interne' : 'Externe'}
                                    </span>
                                  </div>
                                </div>
                                <button
                                  onClick={() => setEditingLinks(editingLinks.filter((_, i) => i !== idx))}
                                  style={{
                                    marginLeft: '12px',
                                    padding: '8px 10px',
                                    background: '#fee2e2',
                                    color: '#dc2626',
                                    border: 'none',
                                    borderRadius: '6px',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '0.85rem',
                                    fontWeight: '600',
                                    transition: 'all 0.2s',
                                    flexShrink: 0
                                  }}
                                  onMouseEnter={(e) => {
                                    e.currentTarget.style.background = '#fca5a5';
                                    e.currentTarget.style.color = '#991b1b';
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.style.background = '#fee2e2';
                                    e.currentTarget.style.color = '#dc2626';
                                  }}
                                  title="Supprimer ce lien"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Formulaire pour ajouter un lien */}
                      <div style={{ background: 'white', border: '2px dashed #3b82f6', borderRadius: '12px', padding: '20px' }}>
                        <h4 style={{ fontSize: '0.95rem', fontWeight: '700', color: '#1e293b', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <Plus size={18} color="#3b82f6" />
                          Ajouter un nouveau lien
                        </h4>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                          <div>
                            <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#475569', display: 'block', marginBottom: '6px' }}>Libellé du lien *</label>
                            <input
                              type="text"
                              placeholder="ex: Gérer le parc"
                              value={newLink.label || ''}
                              onChange={(e) => setNewLink({ ...newLink, label: e.target.value })}
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                border: '1px solid #cbd5e1',
                                borderRadius: '8px',
                                fontSize: '0.9rem',
                                fontFamily: 'inherit',
                                boxSizing: 'border-box',
                                transition: 'border-color 0.2s',
                              }}
                              onFocus={(e) => e.target.style.borderColor = '#3b82f6'}
                              onBlur={(e) => e.target.style.borderColor = '#cbd5e1'}
                            />
                          </div>
                          <div>
                            <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#475569', display: 'block', marginBottom: '6px' }}>URL du lien *</label>
                            <input
                              type="text"
                              placeholder="ex: /telecom ou https://..."
                              value={newLink.url || ''}
                              onChange={(e) => setNewLink({ ...newLink, url: e.target.value })}
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                border: '1px solid #cbd5e1',
                                borderRadius: '8px',
                                fontSize: '0.9rem',
                                fontFamily: 'inherit',
                                boxSizing: 'border-box',
                                transition: 'border-color 0.2s',
                              }}
                              onFocus={(e) => e.target.style.borderColor = '#3b82f6'}
                              onBlur={(e) => e.target.style.borderColor = '#cbd5e1'}
                            />
                          </div>
                        </div>

                        <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '10px', padding: '10px', background: '#f3f4f6', borderRadius: '8px' }}>
                          <input
                            type="checkbox"
                            checked={newLink.is_internal === 1}
                            onChange={(e) => setNewLink({ ...newLink, is_internal: e.target.checked ? 1 : 0 })}
                            id="is-internal-checkbox"
                            style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#3b82f6' }}
                          />
                          <label htmlFor="is-internal-checkbox" style={{ fontSize: '0.9rem', color: '#1e293b', cursor: 'pointer', margin: 0, fontWeight: '500' }}>
                            ✓ Lien interne (application interne)
                          </label>
                          <span style={{ fontSize: '0.75rem', color: '#6b7280', marginLeft: 'auto' }}>
                            {newLink.is_internal ? 'Ouverture interne' : 'Ouverture dans un nouvel onglet'}
                          </span>
                        </div>

                        <button
                          onClick={() => {
                            if (newLink.label && newLink.url) {
                              setEditingLinks([...editingLinks, { id: Math.random(), tile_id: editingTile?.id || 0, label: newLink.label, url: newLink.url, is_internal: newLink.is_internal || 0, isNew: true }]);
                              setNewLink({ label: '', url: '', is_internal: 0 });
                            }
                          }}
                          style={{
                            width: '100%',
                            padding: '12px 16px',
                            background: newLink.label && newLink.url ? '#3b82f6' : '#cbd5e1',
                            color: 'white',
                            border: 'none',
                            borderRadius: '8px',
                            cursor: newLink.label && newLink.url ? 'pointer' : 'not-allowed',
                            fontWeight: '600',
                            fontSize: '0.95rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            transition: 'all 0.2s',
                          }}
                          onMouseEnter={(e) => {
                            if (newLink.label && newLink.url) {
                              e.currentTarget.style.background = '#2563eb';
                              e.currentTarget.style.boxShadow = '0 4px 12px rgba(59, 130, 246, 0.3)';
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (newLink.label && newLink.url) {
                              e.currentTarget.style.background = '#3b82f6';
                              e.currentTarget.style.boxShadow = 'none';
                            }
                          }}
                          disabled={!newLink.label || !newLink.url}
                        >
                          <Plus size={18} />
                          Ajouter ce lien à la tuile
                        </button>

                        {(!newLink.label || !newLink.url) && (
                          <div style={{ marginTop: '8px', fontSize: '0.85rem', color: '#ea580c', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <AlertTriangle size={14} />
                            Remplissez le libellé et l'URL pour ajouter un lien
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="modal-footer">
                    <button
                      onClick={() => { setEditingTile(null); setNewTile({ title: '', icon: 'Box', description: '', status: 'active', is_public: false }); setShowTileModal(false); }}
                      className="btn btn-secondary"
                      style={{ background: '#e2e8f0', color: '#1e293b', border: 'none', cursor: 'pointer', padding: '10px 20px', borderRadius: '8px', fontWeight: '700' }}
                    >
                      Annuler
                    </button>
                    <button
                      onClick={handleSaveTile}
                      className="btn btn-primary"
                      style={{ background: '#2563eb', color: 'white', border: 'none', cursor: 'pointer', padding: '10px 20px', borderRadius: '8px', fontWeight: '700' }}
                    >
                      {editingTile ? 'Mettre à jour' : 'Créer'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="data-table-container">
                <table className="admin-table">
                    <thead>
                        <tr>
                            <th style={{ width: '80px' }}>Ordre</th>
                            <th style={{ width: '60px' }}>Icône</th>
                            <th>Service</th>
                            <th>Description</th>
                            <th>Liens</th>
                            <th>Statut</th>
                            <th className="actions">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {tiles.map((tile, index) => (
                            <tr key={tile.id}>
                                <td>
                                    <div className="order-controls flex items-center gap-1">
                                        <button className="icon-btn small" onClick={() => handleMoveTile(index, 'up')} disabled={index === 0}><ChevronUp size={12} /></button>
                                        <button className="icon-btn small" onClick={() => handleMoveTile(index, 'down')} disabled={index === tiles.length - 1}><ChevronDown size={12} /></button>
                                    </div>
                                </td>
                                <td><div className="avatar bg-gray-100">{(() => { const n = tile.icon?.charAt(0).toUpperCase() + tile.icon?.slice(1); const Ic = LucideIcons[n as keyof typeof LucideIcons]; // @ts-expect-error Lucide icons dynamically loaded
                                  return React.createElement(Ic || LucideIcons.Box, { size: 18 }); })()}</div></td>
                                <td><span className="font-bold text-gray-900">{tile.title}{tile.is_module ? <span style={{marginLeft:6,fontSize:10,fontWeight:600,padding:'1px 6px',borderRadius:4,background:'#f0f0ff',color:'#6366f1',border:'1px solid #c7d2fe'}}>module</span> : ''}{tile.is_public ? <span style={{marginLeft:4,fontSize:10,fontWeight:600,padding:'1px 6px',borderRadius:4,background:'#f0fdf4',color:'#16a34a',border:'1px solid #bbf7d0'}}>public</span> : ''}</span></td>
                                <td><span className="text-sm text-gray-500 line-clamp-1">{tile.description}</span></td>
                                <td>
                                  {tile.links && tile.links.length > 0 ? (
                                    <div style={{ fontSize: '0.85rem' }}>
                                      <span style={{ background: '#eff6ff', color: '#1d4ed8', padding: '4px 10px', borderRadius: '6px', fontWeight: '600', display: 'inline-block' }}>
                                        {tile.links.length} lien{tile.links.length > 1 ? 's' : ''}
                                      </span>
                                      <div style={{ marginTop: '6px', fontSize: '0.75rem', color: '#64748b' }}>
                                        {tile.links.slice(0, 2).map((link, idx) => (
                                          <div key={idx} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            • {link.label}
                                          </div>
                                        ))}
                                        {tile.links.length > 2 && <div>+{tile.links.length - 2} plus</div>}
                                      </div>
                                    </div>
                                  ) : (
                                    <span style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Aucun lien</span>
                                  )}
                                </td>
                                <td><span className={`status-tag ${tile.status}`}>{tile.status}</span></td>
                                <td className="actions">
                                    <button className="icon-btn edit" onClick={() => { setEditingTile(tile); setEditingLinks(tile.links || []); setOriginalLinks(tile.links || []); setNewLink({ label: '', url: '', is_internal: 0 }); setShowTileModal(true); }}><Edit2 size={16} /></button>
                                    {!tile.is_module && <button className="icon-btn delete" onClick={() => handleDeleteTile(tile.id)}><Trash2 size={16} /></button>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
          </div>
        )}

      <style>{`
        .admin-page-content { color: #1e293b; }
        .welcome-banner { background: linear-gradient(135deg, #1e40af 0%, #3b82f6 100%); color: white; padding: 40px; border-radius: 24px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px; }
        
        /* Modal Backdrop & Container */
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.6); backdrop-filter: blur(8px); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 20px; animation: fadeIn 0.3s ease; }
        .modal-container { background: white; border-radius: 30px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.25); width: 100%; max-width: 1000px; max-height: 85vh; overflow: hidden; display: flex; flex-direction: column; animation: zoomIn 0.3s ease; }
        .modal-container.large { max-width: 1200px; }
        
        /* Modal Header */
        .modal-header { padding: 30px; border-bottom: 1px solid #f1f5f9; display: flex; justify-content: space-between; align-items: center; background: #f8fafc; }
        .modal-header-info { display: flex; align-items: center; gap: 15px; }
        .modal-icon-box { width: 50px; height: 50px; border-radius: 15px; display: flex; align-items: center; justify-content: center; color: white; box-shadow: 0 10px 15px -3px rgba(59, 130, 246, 0.3); }
        .modal-icon-box.blue { background: #2563eb; }
        .modal-icon-box.emerald { background: #10b981; }
        .modal-title { font-size: 1.5rem; font-weight: 900; color: #0f172a; margin: 0; }
        .modal-subtitle { font-size: 0.85rem; color: #64748b; margin-top: 4px; font-weight: 500; }
        
        /* Modal Content & Layout */
        .modal-body { flex: 1; overflow: auto; padding: 0; display: flex; }
        .modal-body.padding { padding: 30px; }
        .modal-sidebar { width: 30%; border-right: 1px solid #f1f5f9; background: #f8fafc; overflow-y: auto; padding: 20px; }
        .modal-main { flex: 1; padding: 30px; overflow-y: auto; background: white; }
        
        /* Modal Footer */
        .modal-footer { padding: 25px 30px; border-top: 1px solid #f1f5f9; background: #f8fafc; display: flex; justify-content: space-between; align-items: center; }
        .footer-stats { display: flex; gap: 30px; }
        .stat-item { display: flex; flex-direction: column; }
        .stat-label-mini { font-size: 10px; font-weight: 900; text-transform: uppercase; color: #94a3b8; letter-spacing: 1px; }
        .stat-value-mini { font-size: 14px; font-weight: 700; color: #1e293b; }

        /* Tables & Lists inside Modals */
        .structure-table { width: 100%; border-collapse: collapse; }
        .structure-table th { position: sticky; top: 0; background: #f8fafc; padding: 15px 20px; font-size: 10px; font-weight: 900; text-transform: uppercase; color: #94a3b8; text-align: left; border-bottom: 1px solid #e2e8f0; z-index: 5; }
        .structure-table td { padding: 15px 20px; border-bottom: 1px solid #f1f5f9; }
        .preview-box { background: #f1f5f9; padding: 6px 12px; border-radius: 8px; font-size: 11px; color: #64748b; font-family: monospace; max-width: 250px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border: 1px solid #e2e8f0; }
        
        .field-list-btn { width: 100%; text-align: left; padding: 15px; border-radius: 12px; margin-bottom: 8px; border: 1px solid transparent; transition: all 0.2s; display: flex; align-items: center; justify-content: space-between; }
        .field-list-btn.active { background: #2563eb; color: white; box-shadow: 0 10px 15px -3px rgba(37, 99, 235, 0.2); }
        .field-list-btn.configured { background: #eff6ff; border-color: #dbeafe; color: #1e40af; }
        .field-list-btn:not(.active):hover { background: #f1f5f9; }

        /* Assistant Styles */
        .step-badge { width: 24px; height: 24px; background: #dbeafe; color: #2563eb; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 900; }
        .config-section-title { font-size: 11px; font-weight: 900; text-transform: uppercase; color: #94a3b8; letter-spacing: 1px; margin-bottom: 15px; display: flex; align-items: center; gap: 10px; }
        .search-input-wrapper { position: relative; margin-bottom: 20px; }
        .search-input-wrapper input { width: 100%; padding: 15px 15px 15px 45px; background: #f8fafc; border: 2px solid transparent; border-radius: 15px; font-weight: 700; transition: all 0.2s; }
        .search-input-wrapper input:focus { background: white; border-color: #2563eb; outline: none; box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.1); }
        .search-icon-inside { position: absolute; left: 15px; top: 50%; transform: translateY(-50%); color: #94a3b8; }
        
        .table-ref-list { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; max-height: 200px; overflow-y: auto; padding: 10px; background: #f8fafc; border-radius: 15px; margin-bottom: 20px; }
        .table-ref-item { padding: 10px; border-radius: 8px; font-size: 11px; font-family: monospace; font-weight: 700; text-align: left; transition: all 0.2s; }
        .table-ref-item:hover { background: #2563eb; color: white; }

        .luxe-select { width: 100%; padding: 15px; background: #f8fafc; border: 2px solid transparent; border-radius: 15px; font-weight: 700; font-size: 13px; outline: none; appearance: none; cursor: pointer; }
        .luxe-select:focus { border-color: #2563eb; background: white; }

        .sql-preview { background: #0f172a; padding: 20px; border-radius: 20px; color: #38bdf8; font-family: monospace; font-size: 11px; line-height: 1.6; border: 1px solid #1e293b; margin-top: 25px; }

        @keyframes zoomIn { from { transform: scale(0.95); opacity: 0; } to { transform: scale(1); opacity: 1; } }
        
        .welcome-banner h2 { font-size: 2rem; font-weight: 800; margin: 0 0 10px 0; }
        .banner-icon { opacity: 0.2; }

        .stats-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; margin-bottom: 30px; }
        .stat-card { background: white; padding: 20px; border-radius: 16px; display: flex; align-items: center; gap: 15px; border: 1px solid #e2e8f0; }
        .stat-icon { width: 44px; height: 44px; border-radius: 12px; display: flex; align-items: center; justify-content: center; }
        .stat-icon.users { background: #e0e7ff; color: #4338ca; }
        .stat-icon.tiles { background: #dbeafe; color: #1d4ed8; }
        .stat-icon.status { background: #dcfce7; color: #15803d; }
        .stat-value { font-size: 1.5rem; font-weight: 800; display: block; color: #0f172a; }
        .stat-label { font-size: 0.75rem; color: #64748b; font-weight: 600; text-transform: uppercase; }

        .section-container { background: white; border-radius: 24px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 40px -10px rgba(0,0,0,0.05); }
        .section-header { padding: 30px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #f8fafc; background: #ffffff; }
        .search-bar { position: relative; width: 350px; }
        .search-icon { position: absolute; left: 16px; top: 50%; transform: translateY(-50%); color: #94a3b8; }
        .search-bar input { width: 100%; padding: 12px 20px 12px 48px; background: #f8fafc; border: 2px solid transparent; border-radius: 16px; font-size: 0.95rem; font-weight: 500; outline: none; transition: all 0.2s ease; }
        .search-bar input:focus { border-color: #3b82f6; background: white; box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1); }

        .data-table-container { overflow-x: auto; }
        .admin-table { width: 100%; border-collapse: separate; border-spacing: 0; text-align: left; background: white; }
        .admin-table th { padding: 18px 25px; background: #f8fafc; color: #64748b; font-weight: 800; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #e2e8f0; }
        .admin-table td { padding: 20px 25px; border-bottom: 1px solid #f1f5f9; font-size: 0.95rem; transition: background 0.2s ease; vertical-align: middle; }
        .admin-table tr { transition: all 0.2s ease; }
        .admin-table tbody tr:hover td { background: #f8fafc; }
        .admin-table tbody tr:last-child td { border-bottom: none; }

        /* ───── Section Utilisateurs (redesign) ───── */
        .users-section { display: flex; flex-direction: column; gap: 24px; }

        .users-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 18px; }
        .ustat { background: white; border: 1px solid #e9eef5; border-radius: 18px; padding: 18px 20px; display: flex; align-items: center; gap: 16px; box-shadow: 0 1px 3px rgba(15,23,42,0.04); transition: transform .2s ease, box-shadow .2s ease; }
        .ustat:hover { transform: translateY(-2px); box-shadow: 0 10px 24px -12px rgba(15,23,42,0.18); }
        .ustat-icon { width: 46px; height: 46px; border-radius: 14px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .ustat-icon.total { background: #eef2ff; color: #4338ca; }
        .ustat-icon.ok { background: #dcfce7; color: #15803d; }
        .ustat-icon.pending { background: #fff7ed; color: #ea580c; }
        .ustat-icon.admin { background: #fef2f2; color: #dc2626; }
        .ustat-body { display: flex; flex-direction: column; line-height: 1.1; }
        .ustat-value { font-size: 1.6rem; font-weight: 800; color: #0f172a; }
        .ustat-label { font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #94a3b8; margin-top: 4px; }

        .users-toolbar { padding: 24px 28px; display: flex; justify-content: space-between; align-items: center; gap: 20px; border-bottom: 1px solid #f1f5f9; flex-wrap: wrap; }
        .users-title-block { display: flex; flex-direction: column; gap: 4px; }
        .users-title { font-size: 1.25rem; font-weight: 800; color: #0f172a; margin: 0; }
        .users-subtitle { font-size: 0.85rem; color: #94a3b8; margin: 0; font-weight: 500; }
        .users-toolbar-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
        .btn-new-user { display: inline-flex; align-items: center; gap: 8px; padding: 12px 22px; border: none; border-radius: 14px; background: linear-gradient(135deg, #2563eb, #4f46e5); color: white; font-weight: 700; font-size: 0.9rem; cursor: pointer; box-shadow: 0 8px 18px -6px rgba(37,99,235,0.5); transition: transform .15s ease, box-shadow .15s ease; white-space: nowrap; }
        .btn-new-user:hover { transform: translateY(-1px); box-shadow: 0 12px 22px -6px rgba(37,99,235,0.55); }

        .users-table th:last-child, .users-table td.actions { text-align: right; }
        .users-empty { text-align: center !important; padding: 50px 20px !important; color: #cbd5e1; }
        .users-empty span { display: block; margin-top: 12px; font-size: 0.9rem; font-weight: 600; color: #94a3b8; }

        .user-cell { display: flex; align-items: center; gap: 14px; }
        .user-ident { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .username { font-weight: 700; color: #0f172a; font-size: 0.95rem; }
        .user-service-sub { font-size: 0.75rem; color: #94a3b8; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }

        .avatar { width: 44px; height: 44px; background: linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%); color: #2563eb; border-radius: 13px; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 0.9rem; flex-shrink: 0; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.12); }
        .avatar.role-superadmin { background: linear-gradient(135deg, #fef2f2, #fee2e2); color: #dc2626; }
        .avatar.role-admin { background: linear-gradient(135deg, #fffbeb, #fef3c7); color: #d97706; }
        .avatar.role-finances { background: linear-gradient(135deg, #f0fdf4, #dcfce7); color: #16a34a; }
        .avatar.role-magapp { background: linear-gradient(135deg, #eff6ff, #dbeafe); color: #2563eb; }

        /* Statut */
        .status-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 700; padding: 6px 12px; border-radius: 999px; }
        .status-pill.approved { color: #15803d; background: #dcfce7; }
        .status-pill.pending { color: #c2410c; background: #ffedd5; }

        /* Accès aux tuiles */
        .access-full { display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 700; padding: 6px 12px; border-radius: 999px; background: #f5f3ff; color: #7c3aed; border: 1px solid #ede9fe; }
        .access-none { font-size: 0.8rem; color: #cbd5e1; font-style: italic; }
        .access-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; max-width: 320px; }
        .access-chip { padding: 4px 11px; border-radius: 8px; font-size: 0.76rem; font-weight: 600; background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; white-space: nowrap; }
        .access-chip.more { background: #e0e7ff; color: #4338ca; border-color: #c7d2fe; cursor: default; }

        .role-badge { padding: 6px 14px; border-radius: 20px; font-size: 0.75rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; display: inline-flex; align-items: center; justify-content: center; }
        .role-badge.admin { background: #fef3c7; color: #d97706; border: 1px solid #fcd34d; }
        .role-badge.superadmin { background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; }
        .role-badge.magapp { background: #eff6ff; color: #2563eb; border: 1px solid #bfdbfe; }
        .role-badge.finances { background: #f0fdf4; color: #16a34a; border: 1px solid #bbf7d0; }
        .role-badge.compta { background: #fefce8; color: #ca8a04; border: 1px solid #fef08a; }
        .role-badge.user { background: #f8fafc; color: #64748b; border: 1px solid #e2e8f0; }
        
        .status-badge { display: inline-flex; align-items: center; gap: 6px; font-size: 0.75rem; font-weight: 800; padding: 4px 10px; border-radius: 8px; }
        .status-badge.approved { color: #15803d; background: #dcfce7; }
        .status-badge.pending { color: #c2410c; background: #ffedd5; }

        .status-tag { padding: 4px 12px; border-radius: 6px; font-size: 11px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.5px; }
        .status-tag.active { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0;}
        .status-tag.maintenance { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca;}

        .icon-btn { width: 36px; height: 36px; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; border: none; background: transparent; cursor: pointer; transition: all 0.2s ease; color: #94a3b8; }
        .icon-btn:hover { background: #f1f5f9; transform: scale(1.05); }
        .icon-btn.edit:hover { color: #2563eb; background: #eff6ff; }
        .icon-btn.delete:hover { color: #ef4444; background: #fef2f2; }
        .icon-btn:disabled { opacity: 0.3; cursor: not-allowed; transform: none; }

        .edit-form-card { margin: 25px; border-radius: 24px; background: white; border: 1px solid #e2e8f0; box-shadow: 0 20px 40px -10px rgba(0,0,0,0.08); overflow: hidden; }
        .form-header { padding: 25px 30px; border-bottom: 1px solid #f1f5f9; background: #f8fafc; }
        .form-header h3 { margin: 0; color: #0f172a; font-weight: 900; font-size: 1.25rem; }
        .admin-form { padding: 30px; }
        .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 25px; }
        .form-group label { font-size: 0.75rem; font-weight: 800; color: #475569; text-transform: uppercase; margin-bottom: 8px; display: block; letter-spacing: 0.05em; }
        .form-group input, .form-group select { width: 100%; padding: 14px 18px; border: 2px solid transparent; border-radius: 16px; background: #f1f5f9; font-size: 0.95rem; font-weight: 600; color: #1e293b; transition: all 0.2s ease; outline: none; }
        .form-group input:focus, .form-group select:focus { border-color: #3b82f6; background: white; box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.1); }
        .form-group input:disabled { opacity: 0.5; cursor: not-allowed; }
        
        .toggle-btn { flex: 1; padding: 12px; border-radius: 12px; font-weight: 800; font-size: 0.85rem; display: flex; align-items: center; justify-content: center; gap: 8px; transition: all 0.2s ease; border: 2px solid transparent; }
        .toggle-btn.approved.active { background: #16a34a; color: white; box-shadow: 0 4px 12px rgba(22, 163, 74, 0.2); }
        .toggle-btn.pending.active { background: #ea580c; color: white; box-shadow: 0 4px 12px rgba(234, 88, 12, 0.2); }
        .toggle-btn:not(.active) { background: #f8fafc; color: #64748b; border-color: #e2e8f0; }
        .toggle-btn:not(.active):hover { background: #f1f5f9; border-color: #cbd5e1; }

        .tiles-grid-compact .tile-checkbox-card { padding: 14px 16px; border-radius: 16px; border: 2px solid #e2e8f0; transition: all 0.2s ease; background: #f8fafc; cursor: pointer; display: flex; align-items: center; gap: 10px; position: relative; overflow: hidden; }
        .tiles-grid-compact .tile-checkbox-card:hover { background: #f1f5f9; border-color: #cbd5e1; transform: translateY(-1px); }
        .tiles-grid-compact .tile-checkbox-card.selected { background: linear-gradient(135deg, #eff6ff, #dbeafe); border-color: #3b82f6; box-shadow: 0 4px 14px rgba(59, 130, 246, 0.15); }
        .tiles-grid-compact .tile-checkbox-card.selected .tile-checkbox-title { color: #1d4ed8; font-weight: 700; }
        .tiles-grid-compact .tile-checkbox-card input[type="checkbox"] { width: 18px; height: 18px; border-radius: 6px; cursor: pointer; accent-color: #2563eb; flex-shrink: 0; }
        .tiles-grid-compact .tile-checkbox-title { font-size: 0.85rem; font-weight: 600; color: #475569; }
        .tiles-grid-compact .tile-checkbox-icon { margin-left: auto; width: 22px; height: 22px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 800; }
        .tiles-grid-compact .tile-checkbox-card.selected .tile-checkbox-icon { background: #3b82f6; color: white; }
        .tiles-grid-compact .tile-checkbox-card:not(.selected) .tile-checkbox-icon { display: none; }
        
        .admin-glpi-container { padding: 20px; color: #333; }
        .glpi-layout-grid { display: grid; grid-template-columns: 2fr 1fr; gap: 30px; }
        @media (max-width: 1024px) { .glpi-layout-grid { grid-template-columns: 1fr; } }
        .scheduled-syncs-card .card-content { padding: 0; }
        .btn-schedule-add:hover { background: rgba(255,255,255,0.3) !important; }

        /* General Card Styles */
        .admin-card { background: white; border-radius: 12px; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); overflow: hidden; }
        .card-banner { background: var(--secondary-color, #003366); color: white; padding: 25px; display: flex; justify-content: space-between; align-items: center; }
        .card-banner .banner-title { font-size: 1.4rem; font-weight: 800; margin: 0; }
        .card-banner .banner-subtitle { font-size: 0.85rem; opacity: 0.8; margin-top: 4px; }
        
        .card-content { padding: 30px; }
        .card-content.is-disabled { pointer-events: none; opacity: 0.5; filter: grayscale(1); }

        .banner-controls { display: flex; align-items: center; gap: 15px; }
        .status-pill { padding: 4px 12px; border-radius: 20px; font-size: 0.7rem; font-weight: 800; text-transform: uppercase; background: rgba(0,0,0,0.2); }
        .status-pill.active { color: #4ade80; border: 1px solid #4ade80; }
        .status-pill.inactive { color: #94a3b8; border: 1px solid #94a3b8; }

        /* Form Styles */
        .form-responsive-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
        .form-responsive-grid .full-width { grid-column: 1 / -1; }
        .form-field { display: flex; flex-direction: column; gap: 8px; }
        .field-label { font-size: 0.75rem; font-weight: 800; color: #475569; display: flex; align-items: center; gap: 6px; text-transform: uppercase; }
        .admin-input { width: 100%; padding: 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 0.95rem; background: #f8fafc; transition: border-color 0.2s; }
        .admin-input:focus { border-color: var(--primary-color, #E30613); outline: none; background: white; }
        .admin-input.small { padding: 8px 12px; font-size: 0.85rem; }
        .field-tip { font-size: 0.7rem; color: #64748b; font-style: italic; }

        .auth-alt-box { margin-top: 30px; padding: 20px; background: #f1f5f9; border-radius: 10px; }
        .box-title { font-size: 0.75rem; font-weight: 800; color: #0f172a; margin-bottom: 12px; display: flex; align-items: center; gap: 6px; text-transform: uppercase; }
        .box-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .box-note { font-size: 0.7rem; color: #64748b; margin-top: 10px; font-weight: 600; }

        .card-footer-btns { margin-top: 30px; display: flex; gap: 12px; padding-top: 20px; border-top: 1px solid #f1f5f9; }
        
        /* Side Cards */
        .admin-side-card { background: white; border-radius: 12px; border: 1px solid #e2e8f0; padding: 25px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); margin-bottom: 30px; }
        .side-card-title { font-size: 1rem; font-weight: 800; border-bottom: 2px solid #f1f5f9; padding-bottom: 15px; margin-bottom: 20px; display: flex; align-items: center; gap: 10px; }
        
        .counter-display { background: #f8fafc; padding: 25px; border-radius: 12px; text-align: center; border: 1px solid #e2e8f0; margin-bottom: 20px; }
        .counter-value { font-size: 2.5rem; font-weight: 900; color: var(--secondary-color, #003366); }
        .counter-label { font-size: 0.7rem; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; margin-top: 5px; }

        .action-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .action-tile { background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 10px; padding: 15px; display: flex; flex-direction: column; align-items: center; gap: 8px; transition: all 0.2s; }
        .action-tile span { font-size: 0.75rem; font-weight: 700; }
        .action-tile:hover:not(:disabled) { transform: translateY(-2px); background: white; border-color: var(--primary-color, #E30613); color: var(--primary-color, #E30613); cursor: pointer; }
        .action-tile.warning { color: #f59e0b; }
        .action-tile.danger { color: #ef4444; }
        .action-tile.info { color: #6366f1; }
        .action-tile.full-width { grid-column: 1 / -1; }

        /* Buttons Style */
        .btn-admin-primary { background: var(--primary-color, #E30613); color: white; padding: 12px 24px; border-radius: 8px; font-weight: 700; display: flex; align-items: center; gap: 10px; flex: 1; justify-content: center; }
        .btn-admin-outline { background: white; border: 2px solid #e2e8f0; color: #475569; padding: 12px 24px; border-radius: 8px; font-weight: 700; display: flex; align-items: center; gap: 10px; flex: 1; justify-content: center; }
        .btn-admin-primary:hover:not(:disabled) { opacity: 0.9; transform: scale(1.02); }
        .btn-admin-outline:hover:not(:disabled) { border-color: #94a3b8; }

        /* Progress Bar */
        .sync-progress-box {
            margin-top: 25px;
            padding: 20px;
            border: 2px solid #e0e7ff;
            border-radius: 16px;
            background: linear-gradient(135deg, #f0f4ff 0%, #f8fafc 100%);
            box-shadow: 0 4px 12px rgba(79, 70, 229, 0.08);
        }

        .progress-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
        }

        .progress-label {
            display: flex;
            align-items: center;
            gap: 10px;
            font-size: 0.95rem;
            font-weight: 700;
            color: #0f172a;
        }

        .progress-spinner {
            display: inline-block;
            animation: spin 1s linear infinite;
            font-size: 1.2rem;
        }

        @keyframes spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }

        .progress-percent {
            font-size: 1.1rem;
            font-weight: 900;
            color: #4f46e5;
            min-width: 50px;
            text-align: right;
        }

        .progress-bar-container {
            height: 14px;
            background: #e2e8f0;
            border-radius: 14px;
            overflow: hidden;
            box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.06);
            margin-bottom: 12px;
        }

        .progress-bar-fill {
            height: 100%;
            background: linear-gradient(90deg, #3b82f6 0%, #4f46e5 50%, #7c3aed 100%);
            position: relative;
            overflow: hidden;
        }

        .progress-bar-shimmer {
            position: absolute;
            top: 0;
            left: -100%;
            height: 100%;
            width: 100%;
            background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.4), transparent);
            animation: shimmer 1.5s infinite;
        }

        @keyframes shimmer {
            0% { left: -100%; }
            100% { left: 100%; }
        }

        .progress-stats {
            display: flex;
            flex-direction: column;
            gap: 8px;
            font-size: 0.85rem;
            color: #475569;
        }

        .stats-items {
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .stat-item {
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .stat-item strong {
            color: #4f46e5;
            font-size: 1rem;
        }

        .btn-cancel-sync {
            margin-top: 12px;
            width: 100%;
            padding: 10px 16px;
            background: #fee2e2;
            color: #dc2626;
            border: 1px solid #fca5a5;
            border-radius: 8px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.2s;
        }

        .btn-cancel-sync:hover {
            background: #fecaca;
        }

        /* History */
        .history-section { margin-top: 20px; padding-top: 20px; border-top: 1px solid #e2e8f0; }
        .history-section h4 { margin: 0 0 12px 0; font-size: 0.9rem; font-weight: 800; color: #334155; }
        .history-list { display: flex; flex-direction: column; gap: 8px; }
        .history-item { background: #f8fafc; padding: 10px 12px; border-radius: 8px; border-left: 4px solid var(--secondary-color, #003366); }
        .item-header { display: flex; justify-content: space-between; font-size: 0.7rem; font-weight: 800; margin-bottom: 4px; color: #94a3b8; }
        .item-title { font-size: 0.8rem; font-weight: 700; color: #334155; }

        /* Results / Profile */
        .admin-result-alert { margin-top: 20px; padding: 15px; border-radius: 8px; display: flex; align-items: center; gap: 10px; font-size: 0.85rem; font-weight: 700; }
        .admin-result-alert.is-success { background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; }
        .admin-result-alert.is-error { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
        .profile-content { margin-top: 15px; padding: 15px; background: #0f172a; color: #38bdf8; border-radius: 8px; font-size: 11px; max-height: 200px; overflow: auto; }

        /* Switches & Rest */
        .switch { position: relative; display: inline-block; width: 44px; height: 22px; }
        .switch input { opacity: 0; width: 0; height: 0; }
        .slider { position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: #cbd5e1; transition: .4s; }
        .slider:before { position: absolute; content: ""; height: 16px; width: 16px; left: 3px; bottom: 3px; background-color: white; transition: .4s; }
        input:checked + .slider { background-color: #22c55e; }
        input:checked + .slider:before { transform: translateX(22px); }
        .slider.round { border-radius: 34px; }
        .slider.round:before { border-radius: 50%; }
        /* Styles Oracle */
        .admin-oracle-section { padding: 30px; animation: fadeIn 0.5s ease-out; }
        .oracle-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(450px, 1fr)); gap: 25px; margin-top: 25px; }
        .oracle-card { background: rgba(255, 255, 255, 0.7); backdrop-filter: blur(10px); border-radius: 20px; border: 1px solid rgba(250, 250, 250, 0.5); overflow: hidden; transition: transform 0.3s ease, box-shadow 0.3s ease; }
        .oracle-card:hover { transform: translateY(-5px); box-shadow: 0 15px 35px rgba(0,0,0,0.1); }
        .card-header { padding: 20px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #f1f5f9; background: rgba(255,255,255,0.4); }
        .header-info { display: flex; align-items: center; gap: 15px; }
        .type-icon { width: 40px; height: 40px; border-radius: 12px; background: linear-gradient(135deg, #6366f1, #a855f7); color: white; display: flex; align-items: center; justify-content: center; }
        .status-badge { padding: 5px 12px; border-radius: 20px; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; }
        .status-badge.active { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
        .status-badge.inactive { background: #f1f5f9; color: #64748b; border: 1px solid #e2e8f0; }
        .card-body { padding: 25px; }
        .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
        .form-grid .full { grid-column: span 2; }
        .input-group label { display: flex; align-items: center; gap: 8px; font-size: 0.85rem; font-weight: 600; color: #64748b; margin-bottom: 8px; }
        .input-group input { width: 100%; padding: 12px; border: 2px solid #f1f5f9; border-radius: 12px; font-size: 0.95rem; transition: border-color 0.2s, box-shadow 0.2s; background: white; }
        .input-group input:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.1); }
        .toggle-container { margin: 20px 0; }
        .luxe-toggle { display: flex; align-items: center; gap: 12px; cursor: pointer; }
        .luxe-toggle input { display: none; }
        .luxe-toggle .slider { width: 44px; height: 24px; background: #e2e8f0; border-radius: 24px; position: relative; transition: 0.3s; }
        .luxe-toggle .slider:before { content: ""; position: absolute; width: 18px; height: 18px; left: 3px; bottom: 3px; background: white; border-radius: 50%; transition: 0.3s; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
        .luxe-toggle input:checked + .slider { background: #6366f1; }
        .luxe-toggle input:checked + .slider:before { transform: translateX(20px); }
        .card-actions { display: flex; flex-direction: column; gap: 12px; margin-top: 25px; }
        .btn-save-luxe { width: 100%; background: #1e293b; color: white; border: none; padding: 12px; border-radius: 12px; font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 10px; cursor: pointer; transition: 0.2s; }
        .btn-save-luxe:hover { background: #0f172a; }
        .btn-group { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .btn-test-luxe { background: #f8fafc; color: #475569; border: 2px solid #f1f5f9; padding: 10px; border-radius: 12px; font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; transition: 0.2s; }
        .btn-test-luxe:hover { background: #f1f5f9; border-color: #e2e8f0; }
        .result-feedback { margin-top: 20px; padding: 15px; border-radius: 15px; display: flex; gap: 12px; align-items: flex-start; animation: slideInUp 0.3s ease-out; }
        .result-feedback.success { background: #f0fdf4; color: #166534; border: 1px solid #dcfce7; }
        .result-feedback.error { background: #fef2f2; color: #991b1b; border: 1px solid #fee2e2; }
        .result-title { font-weight: 600; font-size: 0.9rem; display: block; }
        .result-details { font-size: 0.8rem; margin-top: 5px; opacity: 0.9; }
        
        /* Oracle Import UI Styles */
        .oracle-tables-selector { background: #f8fafc; padding: 20px; border-radius: 16px; border: 1px solid #e2e8f0; }
        .selector-title { font-size: 0.9rem; font-weight: 700; color: #1e293b; margin-bottom: 15px; }
        .tables-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; max-height: 250px; overflow-y: auto; padding: 10px; background: white; border-radius: 10px; border: 1px solid #f1f5f9; }
        .table-checkbox-label { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; cursor: pointer; transition: background 0.2s; }
        .table-checkbox-label:hover { background: #f1f5f9; }
        .table-checkbox-label input { width: 18px; height: 18px; cursor: pointer; }
        .table-name { font-size: 0.85rem; font-family: monospace; color: #475569; overflow: hidden; text-overflow: ellipsis; }
        
        /* New Table Config Styles */
        .search-mini { position: relative; display: flex; align-items: center; background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 4px 10px; gap: 8px; }
        .search-mini input { border: none; outline: none; font-size: 0.8rem; width: 120px; }
        .table-row-config { border-bottom: 1px solid #f1f5f9; padding: 10px; transition: 0.2s; border-radius: 8px; }
        .table-row-config.selected { background: #f0f9ff; border-color: #bae6fd; }
        .table-filter-input { margin-top: 8px; padding-left: 28px; }
        .table-filter-input input { width: 100%; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 0.75rem; background: white; color: #1e293b; font-family: monospace; }
        .table-filter-input input:focus { border-color: #6366f1; outline: none; box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.1); }
        .tables-grid { display: flex; flex-direction: column; gap: 4px; max-height: 350px; overflow-y: auto; padding: 10px; background: white; border-radius: 10px; border: 1px solid #f1f5f9; }

        .btn-import-oracle { width: 100%; background: #6366f1; color: white; border: none; padding: 12px; border-radius: 12px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 10px; cursor: pointer; transition: 0.2s; }
        .btn-import-oracle:hover:not(:disabled) { background: #4f46e5; transform: translateY(-2px); }
        .btn-import-oracle:disabled { background: #cbd5e1; cursor: not-allowed; }

        .import-report { background: #1e293b; color: white; padding: 20px; border-radius: 16px; }
        .report-title { font-size: 0.9rem; font-weight: 700; margin-bottom: 15px; color: #94a3b8; }
        .report-list { display: flex; flex-direction: column; gap: 8px; max-height: 200px; overflow-y: auto; }
        .report-item { display: flex; align-items: center; gap: 15px; padding: 10px; border-radius: 8px; background: rgba(255,255,255,0.05); font-size: 0.8rem; }
        .report-item.ok { border-left: 4px solid #22c55e; }
        .report-item.error { border-left: 4px solid #ef4444; }
        .report-item.skip { border-left: 4px solid #f59e0b; }
        .item-table { font-weight: 700; font-family: monospace; min-width: 120px; }
        .item-status { font-weight: 800; font-size: 0.7rem; text-transform: uppercase; padding: 2px 6px; border-radius: 4px; }
        .ok .item-status { background: rgba(34, 197, 94, 0.2); color: #4ade80; }
        .error .item-status { background: rgba(239, 68, 68, 0.2); color: #f87171; }
        .item-count { color: #94a3b8; font-style: italic; }
        .item-msg { color: #f87171; font-size: 0.75rem; }

        .status-box { padding: 12px 16px; border-radius: 12px; display: flex; gap: 12px; align-items: center; font-size: 0.85rem; }
        .status-box.success { background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534; }
        .status-box.error { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
        .status-icon { flex-shrink: 0; display: flex; align-items: center; }
        .status-content p { margin: 0; }
        .mb-4 { margin-bottom: 16px; }

        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes slideInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
      
    </div>
  );
};

export default Admin;

