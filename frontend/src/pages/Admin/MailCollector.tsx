import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import axios from 'axios';
import { ChevronLeft, ChevronRight, Play, Edit2, Trash2, ToggleLeft, ToggleRight, Plus, AlertCircle, CheckCircle, Clock, RotateCcw } from 'lucide-react';

interface MailCollector {
  id: number;
  name: string;
  mailbox: string;
  domain_filter: string | null;
  frequency: string;
  module: string;
  is_enabled: boolean;
  last_run: string | null;
  next_run: string | null;
  success_folder: string | null;
}

interface MailRule {
  id: number;
  name: string;
  type: 'demande' | 'incident';
  keywords: string;
  priority: number;
  is_active: boolean;
  category_id: number | null;
  category_name: string | null;
  software_id: number | null;
  software_name: string | null;
  usage_count: number;
}

interface CollectorLog {
  id: number;
  collector_id: number;
  run_at: string;
  emails_received: number;
  emails_imported: number;
  emails_skipped: number;
  emails_failed: number;
  tickets_created: number;
  tasks_created: number;
  comments_added: number;
  attachments_processed: number;
  errors: string | null;
  status: string;
}

const FREQUENCIES = [
  { value: 'every_minute',  label: 'Toutes les minutes' },
  { value: 'every_5_min',   label: 'Toutes les 5 minutes' },
  { value: 'every_15_min',  label: 'Toutes les 15 minutes' },
  { value: 'hourly',        label: 'Chaque heure' },
  { value: '4_hours',       label: 'Toutes les 4 heures' },
  { value: 'daily',         label: 'Quotidien (2h du matin)' },
  { value: 'manual',        label: 'Manuel uniquement' },
];

const MODULES = [
  { value: 'tickets',  label: 'Tickets (créer des tickets depuis les emails)' },
  { value: 'copieurs', label: 'Copieurs (importer les interventions SAV Koesio)' },
  { value: 'taches',   label: 'Tâches (transformer un mail en tâche personnelle)' },
  { value: 'entretiens', label: 'Entretiens (récupérer les CREP signés reçus en pièce jointe PDF)' },
  { value: 'consommables', label: 'Consommables (mails avec pièce jointe → demandes de consommables)' },
];

const DEFAULT_PER_PAGE = 50;

export default function MailCollector() {
  const { user } = useAuth();
  const [collectors, setCollectors] = useState<MailCollector[]>([]);
  const [rules, setRules] = useState<MailRule[]>([]);
  const [categories, setCategories] = useState<{id: number; name: string}[]>([]);
  const [apps, setApps] = useState<{id: number; name: string}[]>([]);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [collectorsError, setCollectorsError] = useState<string | null>(null);
  const [catsError, setCatsError] = useState<string | null>(null);
  const [logs, setLogs] = useState<CollectorLog[]>([]);
  const [selectedTab, setSelectedTab] = useState<'collectors' | 'rules' | 'logs'>('collectors');
  const [selectedCollectorId, setSelectedCollectorId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [showNewCollector, setShowNewCollector] = useState(false);
  const [editingCollectorId, setEditingCollectorId] = useState<number | null>(null);
  const [showNewRule, setShowNewRule] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);
  const [formData, setFormData] = useState<Partial<MailCollector>>({ frequency: 'hourly', module: 'tickets' });
  const [ruleData, setRuleData] = useState<Partial<MailRule>>({});
  const [logPage, setLogPage] = useState(1);
  const [logsPerPage, setLogsPerPage] = useState(DEFAULT_PER_PAGE);
  const [logsTotal, setLogsTotal] = useState(0);
  const [hideZeros, setHideZeros] = useState(false);

  const getHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

  useEffect(() => {
    if (selectedTab === 'collectors') loadCollectors();
    else if (selectedTab === 'rules') loadRules();
    else if (selectedTab === 'logs') {
      if (collectors.length === 0) loadCollectors();
      if (selectedCollectorId) loadLogs(selectedCollectorId);
    }
  }, [selectedTab, selectedCollectorId]);

  const loadCollectors = async () => {
    setLoading(true);
    setCollectorsError(null);
    try {
      const res = await axios.get('/api/mail-collector', { headers: getHeaders() });
      setCollectors(res.data);
      if (!selectedCollectorId && res.data.length > 0) setSelectedCollectorId(res.data[0].id);
    } catch (error: any) {
      console.error(error);
      // Ne pas afficher « Aucune boîte » quand c'est le chargement qui a échoué
      const d = error?.response?.data;
      setCollectorsError(`${d?.message || 'Erreur de chargement des collecteurs'}${d?.error ? ` : ${d.error}` : (!d && error?.message ? ` : ${error.message}` : '')}`);
    }
    finally { setLoading(false); }
  };

  const loadRules = async () => {
    setLoading(true);
    setRulesError(null);
    setCatsError(null);
    try {
      const rulesRes = await axios.get('/api/mail-collector/rules', { headers: getHeaders() });
      setRules(rulesRes.data);
    } catch (error: any) {
      console.error(error);
      setRulesError('Impossible de charger les règles');
    }
    try {
      const catsRes = await axios.get('/api/tickets/admin/categories', { headers: getHeaders() });
      setCategories((catsRes.data || []).map((c: any) => ({ id: c.id, name: c.name })));
    } catch (error: any) {
      console.error(error);
      setCatsError('Impossible de charger les catégories');
    }
    try {
      const appsRes = await axios.get('/api/magapp/apps', { headers: getHeaders() });
      setApps((appsRes.data || []).map((a: any) => ({ id: a.id, name: a.name })));
    } catch (error: any) {
      console.error(error);
    }
    setLoading(false);
  };

  const loadLogs = async (collectorId: number, page = logPage, perPage = logsPerPage, zeros = hideZeros) => {
    setLoading(true);
    try {
      const params: Record<string, string> = {
        limit: String(perPage),
        offset: String((page - 1) * perPage),
      };
      if (zeros) params.hide_zeros = '1';
      const res = await axios.get(`/api/mail-collector/${collectorId}/logs`, { headers: getHeaders(), params });
      setLogs(res.data.data ?? res.data);
      setLogsTotal(res.data.total ?? (res.data.data ?? res.data).length);
    } catch (error) { console.error(error); }
    finally { setLoading(false); }
  };

  const saveCollector = async () => {
    try {
      if (editingCollectorId) {
        await axios.put(`/api/mail-collector/${editingCollectorId}`, formData, { headers: getHeaders() });
      } else {
        await axios.post('/api/mail-collector', formData, { headers: getHeaders() });
      }
      setFormData({ frequency: 'hourly', module: 'tickets' });
      setShowNewCollector(false);
      setEditingCollectorId(null);
      loadCollectors();
    } catch (error: any) {
      alert('Erreur sauvegarde: ' + (error.response?.data?.message || error.message));
    }
  };

  const resetRuleForm = () => {
    setRuleData({});
    setShowNewRule(false);
    setEditingRuleId(null);
  };

  const createRule = async () => {
    try {
      if (editingRuleId) {
        await axios.put(`/api/mail-collector/rules/${editingRuleId}`, ruleData, { headers: getHeaders() });
      } else {
        await axios.post('/api/mail-collector/rules', ruleData, { headers: getHeaders() });
      }
      resetRuleForm();
      loadRules();
    } catch (error: any) {
      alert('Erreur création: ' + (error.response?.data?.message || error.message));
    }
  };

  const runCollector = async (id: number, since?: string) => {
    try {
      const res = await axios.post(`/api/mail-collector/${id}/run`, since ? { since } : {}, { headers: getHeaders() });
      alert(`Collecte exécutée${since ? ` depuis le ${new Date(since).toLocaleString('fr-FR')}` : ''}: ${res.data.log.emails_imported}/${res.data.log.emails_received} importés`);
      loadCollectors();
      if (selectedTab === 'logs' && selectedCollectorId === id) loadLogs(id);
    } catch (error: any) {
      const errorData = error.response?.data;
      let msg = errorData?.message || error.message;
      if (errorData?.detail) msg += '\n\nDétail: ' + errorData.detail;
      if (errorData?.error) msg += '\n\nErreur: ' + errorData.error;
      alert('Erreur collecte:\n' + msg);
    }
  };

  // Reprise : rescanne la boîte depuis une date (mails restés sans ticket après un incident).
  const rescanCollector = (id: number) => {
    const d = new Date(); d.setDate(d.getDate() - 7);
    const def = d.toISOString().slice(0, 10);
    const input = prompt('Reprendre la collecte depuis le (AAAA-MM-JJ) :\nLes mails déjà importés sont ignorés.', def);
    if (!input) return;
    const since = new Date(`${input.trim()}T00:00:00`);
    if (isNaN(since.getTime())) { alert('Date invalide'); return; }
    runCollector(id, since.toISOString());
  };

  const toggleCollector = async (id: number, enabled: boolean) => {
    try {
      await axios.put(`/api/mail-collector/${id}`, { is_enabled: !enabled }, { headers: getHeaders() });
      loadCollectors();
    } catch (error: any) { alert('Erreur: ' + (error.response?.data?.message || error.message)); }
  };

  const deleteCollector = async (id: number) => {
    if (!confirm('Confirmer la suppression?')) return;
    try {
      await axios.delete(`/api/mail-collector/${id}`, { headers: getHeaders() });
      loadCollectors();
    } catch (error: any) { alert('Erreur: ' + (error.response?.data?.message || error.message)); }
  };

  const deleteRule = async (id: number) => {
    if (!confirm('Confirmer la suppression?')) return;
    try {
      await axios.delete(`/api/mail-collector/rules/${id}`, { headers: getHeaders() });
      loadRules();
    } catch (error: any) { alert('Erreur: ' + (error.response?.data?.message || error.message)); }
  };

  const toggleRule = async (id: number, currentActive: boolean) => {
    try {
      await axios.put(`/api/mail-collector/rules/${id}`, { is_active: !currentActive }, { headers: getHeaders() });
      loadRules();
    } catch (error: any) { alert('Erreur: ' + (error.response?.data?.message || error.message)); }
  };

  const toggleAllRules = async (active: boolean) => {
    try {
      await axios.put('/api/mail-collector/rules/toggle-all', { is_active: active }, { headers: getHeaders() });
      loadRules();
    } catch (error: any) { alert('Erreur: ' + (error.response?.data?.message || error.message)); }
  };

  const freqLabel = (v: string) => FREQUENCIES.find(f => f.value === v)?.label || v;
  // Libellé du module d'un collecteur (le module réel vient de la base ; ne
  // jamais retomber sur « Tickets » pour un module inconnu).
  const modLabel = (v: string) => {
    const found = MODULES.find(m => m.value === v);
    return found ? found.label.split(' (')[0] : (v || '—');
  };

  const statusColor = (s: string) => s === 'success' ? '#10b981' : s === 'partial_error' ? '#f59e0b' : '#ef4444';
  const statusIcon = (s: string) => s === 'success' ? '✓' : s === 'partial_error' ? '⚠' : '✕';

  const purgeInvalidTickets = async () => {
    if (!confirm('Supprimer tous les tickets sans numéro (glpi_id null ou 0) et les mappings orphelins ?')) return;
    try {
      const res = await axios.post('/api/mail-collector/purge-invalid-tickets', {}, { headers: getHeaders() });
      alert(res.data.message);
    } catch (error: any) {
      alert('Erreur: ' + (error.response?.data?.message || error.message));
    }
  };

  const clearLogs = async (onlyInvalid: boolean) => {
    if (!selectedCollectorId) return;
    const msg = onlyInvalid
      ? 'Supprimer uniquement les entrées sans date valide (affichées 01/01/1970) ?'
      : "Effacer TOUT l'historique d'import de cette boîte mail ?";
    if (!confirm(msg)) return;
    try {
      const res = await axios.delete(`/api/mail-collector/${selectedCollectorId}/logs${onlyInvalid ? '?only_invalid=1' : ''}`, { headers: getHeaders() });
      alert(`${res.data.deleted ?? 0} entrée(s) supprimée(s).`);
      loadLogs(selectedCollectorId);
    } catch (error: any) {
      alert('Erreur: ' + (error.response?.data?.message || error.message));
    }
  };

  // Affichage défensif : un run_at nul/invalide donne 01/01/1970 → on affiche « — ».
  const fmtRunAt = (v: any) => {
    const d = new Date(v);
    if (!v || isNaN(d.getTime()) || d.getFullYear() < 2000) return '—';
    return d.toLocaleString('fr', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const paginatedLogs = logs; // server-side pagination — logs is already the current page
  const totalPages = Math.ceil(logsTotal / logsPerPage);

  const s = {
    container: { padding: '24px', maxWidth: '1400px', margin: '0 auto' },
    header: { marginBottom: '32px' },
    title: { fontSize: '28px', fontWeight: '700', color: '#1f2937', margin: '0 0 8px 0' },
    subtitle: { fontSize: '14px', color: '#6b7280', margin: '0' },
    tabs: { display: 'flex', gap: '0', marginBottom: '24px', borderBottom: '2px solid #e5e7eb' },
    tab: (active: boolean): React.CSSProperties => ({
      padding: '12px 24px', backgroundColor: 'transparent', color: active ? '#0ea5e9' : '#6b7280',
      border: 'none', borderBottom: active ? '2px solid #0ea5e9' : '2px solid transparent',
      cursor: 'pointer', fontWeight: active ? '600' : '500', marginBottom: '-2px', fontSize: '15px', transition: 'all 0.2s'
    }),
    btn: (variant: 'primary' | 'success' | 'danger' | 'warning' | 'secondary' = 'primary'): React.CSSProperties => {
      const colors = {
        primary: { bg: '#0ea5e9', text: 'white' },
        success: { bg: '#10b981', text: 'white' },
        danger: { bg: '#ef4444', text: 'white' },
        warning: { bg: '#f59e0b', text: 'white' },
        secondary: { bg: '#6b7280', text: 'white' }
      };
      const c = colors[variant];
      return { padding: '8px 16px', marginRight: '8px', borderRadius: '6px', border: 'none', backgroundColor: c.bg, color: c.text, cursor: 'pointer', fontSize: '14px', fontWeight: '500', transition: 'all 0.2s' };
    },
    form: { marginBottom: '24px', padding: '20px', border: '1px solid #e5e7eb', borderRadius: '8px', background: '#f9fafb' },
    row: { marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '16px' },
    label: { minWidth: '180px', fontWeight: '600', fontSize: '14px', color: '#374151' },
    input: { padding: '8px 12px', width: '100%', maxWidth: '350px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '14px', boxSizing: 'border-box' as const },
    table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: '13px', border: '1px solid #e5e7eb', borderRadius: '8px', overflow: 'hidden' },
    th: { padding: '12px 16px', backgroundColor: '#f3f4f6', border: 'none', textAlign: 'left' as const, fontWeight: '600', color: '#374151', borderBottom: '1px solid #e5e7eb' },
    td: { padding: '12px 16px', border: 'none', borderBottom: '1px solid #f3f4f6', verticalAlign: 'middle' as const, color: '#111827' },
    badge: (color: string): React.CSSProperties => ({
      display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px', borderRadius: '16px',
      fontSize: '12px', fontWeight: '600', backgroundColor: color + '20', color: color
    }),
    pagination: { display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'center', marginTop: '24px' },
    pageBtn: (active: boolean): React.CSSProperties => ({
      padding: '8px 12px', borderRadius: '6px', border: '1px solid ' + (active ? '#0ea5e9' : '#e5e7eb'),
      backgroundColor: active ? '#0ea5e9' : 'white', color: active ? 'white' : '#374151', cursor: 'pointer', fontSize: '13px', fontWeight: '500'
    })
  };

  return (
    <div style={s.container}>
      <div style={s.header}>
        <h1 style={s.title}>Collecteur d'Emails</h1>
        <p style={s.subtitle}>
          Configurez vos boîtes mail pour la collecte automatique de tickets ou d'interventions.
        </p>
      </div>

      <div style={s.tabs}>
        {(['collectors', 'rules', 'logs'] as const).map(tab => (
          <button key={tab} style={s.tab(selectedTab === tab)} onClick={() => setSelectedTab(tab)}>
            {tab === 'collectors' ? '📬 Boîtes mail' : tab === 'rules' ? '📋 Règles de classification' : '📊 Logs d\'import'}
          </button>
        ))}
      </div>

      {/* ── COLLECTORS ── */}
      {selectedTab === 'collectors' && (
        <>
          <div style={{ display: 'flex', gap: '12px', marginBottom: '24px' }}>
            <button style={s.btn(showNewCollector ? 'secondary' : 'success')} onClick={() => {
              if (showNewCollector) {
                setShowNewCollector(false);
                setEditingCollectorId(null);
                setFormData({ frequency: 'hourly', module: 'tickets' });
              } else {
                setShowNewCollector(true);
              }
            }}>
              {showNewCollector ? '✕ Annuler' : <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={16} /> Nouvelle boîte</span>}
            </button>
            <button style={s.btn('danger')} onClick={purgeInvalidTickets}>
              Supprimer tickets sans numéro
            </button>
          </div>

          {showNewCollector && (
            <div style={s.form}>
              <div style={s.row}>
                <span style={s.label}>Nom</span>
                <input style={s.input} value={formData.name || ''} onChange={e => setFormData({...formData, name: e.target.value})} placeholder="Ex: Support DSI" />
              </div>
              <div style={s.row}>
                <span style={s.label}>Email (mailbox)</span>
                <input style={s.input} value={formData.mailbox || ''} onChange={e => setFormData({...formData, mailbox: e.target.value})} placeholder="support@ivry94.fr" />
              </div>
              <div style={s.row}>
                <span style={s.label}>Filtrer par domaine</span>
                <input style={s.input} value={formData.domain_filter || ''} onChange={e => setFormData({...formData, domain_filter: e.target.value})} placeholder="ivry94.fr (optionnel)" />
              </div>
              <div style={s.row}>
                <span style={s.label}>Dossier après collecte</span>
                <div>
                  <input style={s.input} value={(formData as any).success_folder || ''} onChange={e => setFormData({...formData, success_folder: e.target.value} as any)} placeholder="Collect_ok (optionnel)" />
                  <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>
                    Nom du dossier O365 où déplacer les emails après import. Laissez vide pour ne pas déplacer.
                  </div>
                </div>
              </div>
              <div style={s.row}>
                <span style={s.label}>Module</span>
                <select style={s.input} value={formData.module || 'tickets'} onChange={e => setFormData({...formData, module: e.target.value})}>
                  {MODULES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>
              <div style={s.row}>
                <span style={s.label}>Fréquence</span>
                <select style={s.input} value={formData.frequency || 'hourly'} onChange={e => setFormData({...formData, frequency: e.target.value})}>
                  {FREQUENCIES.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </div>
              <button style={s.btn('primary')} onClick={saveCollector}>
                {editingCollectorId ? 'Enregistrer' : 'Créer'}
              </button>
            </div>
          )}

          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>Boîte mail</th>
                <th style={s.th}>Module</th>
                <th style={s.th}>Fréquence</th>
                <th style={s.th}>Dernier import</th>
                <th style={s.th}>État</th>
                <th style={s.th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {collectors.map(c => (
                <tr key={c.id} style={{ background: c.is_enabled ? 'white' : '#f9fafb' }}>
                  <td style={s.td}>
                    <div style={{ fontWeight: '600', color: '#111827' }}>{c.name}</div>
                    <code style={{ fontSize: '12px', color: '#6b7280' }}>{c.mailbox}</code>
                    {c.domain_filter && <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '2px' }}>🌐 {c.domain_filter}</div>}
                    {c.success_folder && <div style={{ fontSize: '12px', color: '#059669', marginTop: '2px' }}>📁 → {c.success_folder}</div>}
                  </td>
                  <td style={s.td}>{modLabel(c.module || 'tickets')}</td>
                  <td style={s.td}><span style={s.badge('#8b5cf6')}>{freqLabel(c.frequency)}</span></td>
                  <td style={s.td}>
                    <div style={{ fontSize: '13px' }}>
                      {c.last_run ? new Date(c.last_run).toLocaleString('fr', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : <span style={{ color: '#9ca3af' }}>jamais</span>}
                    </div>
                  </td>
                  <td style={s.td}>
                    <span style={s.badge(c.is_enabled ? '#10b981' : '#ef4444')}>
                      {c.is_enabled ? '✓ Actif' : '✕ Inactif'}
                    </span>
                  </td>
                  <td style={{ ...s.td, display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button style={{ ...s.btn('primary'), padding: '6px 10px', fontSize: '12px' }} onClick={() => toggleCollector(c.id, c.is_enabled)} title={c.is_enabled ? 'Désactiver' : 'Activer'}>
                      {c.is_enabled ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                    </button>
                    <button style={{ ...s.btn('warning'), padding: '6px 10px', fontSize: '12px' }} onClick={() => {
                      setFormData(c);
                      setEditingCollectorId(c.id);
                      setShowNewCollector(true);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }} title="Éditer">
                      <Edit2 size={16} />
                    </button>
                    <button style={{ ...s.btn('primary'), padding: '6px 10px', fontSize: '12px' }} onClick={() => runCollector(c.id)} title="Lancer la collecte">
                      <Play size={16} />
                    </button>
                    <button style={{ ...s.btn('secondary'), padding: '6px 10px', fontSize: '12px' }} onClick={() => rescanCollector(c.id)} title="Reprendre la collecte depuis une date (mails non importés)">
                      <RotateCcw size={16} />
                    </button>
                    <button style={{ ...s.btn('secondary'), padding: '6px 10px', fontSize: '12px' }} onClick={() => { setSelectedCollectorId(c.id); setSelectedTab('logs'); }} title="Voir les logs">
                      📊
                    </button>
                    <button style={{ ...s.btn('danger'), padding: '6px 10px', fontSize: '12px' }} onClick={() => deleteCollector(c.id)} title="Supprimer">
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {collectors.length === 0 && (
                collectorsError
                  ? <tr><td colSpan={6} style={{ ...s.td, textAlign: 'center', color: '#b91c1c', padding: '40px' }}>{collectorsError}</td></tr>
                  : <tr><td colSpan={6} style={{ ...s.td, textAlign: 'center', color: '#9ca3af', padding: '40px' }}>Aucune boîte mail configurée</td></tr>
              )}
            </tbody>
          </table>
        </>
      )}

      {/* ── RULES ── */}
      {selectedTab === 'rules' && (
        <>
          <div style={{ display: 'flex', gap: '12px', marginBottom: '24px', flexWrap: 'wrap' }}>
            <button style={s.btn('success')} onClick={() => setShowNewRule(true)}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={16} /> Nouvelle règle</span>
            </button>
            <button style={s.btn('primary')} onClick={() => toggleAllRules(true)} title="Activer toutes les règles">
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><ToggleRight size={16} /> Tout activer</span>
            </button>
            <button style={s.btn('secondary')} onClick={() => toggleAllRules(false)} title="Désactiver toutes les règles">
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><ToggleLeft size={16} /> Tout désactiver</span>
            </button>
            <button style={s.btn('warning')} onClick={async () => {
              if (!confirm('Recréer toutes les règles par défaut ? Les règles existantes seront supprimées.')) return;
              try {
                await axios.post('/api/mail-collector/rules/recreate', {}, { headers: getHeaders() });
                loadRules();
              } catch (err: any) {
                alert('Erreur: ' + (err.response?.data?.message || err.message));
              }
            }}>
              🔄 Recréer les règles
            </button>
          </div>

          {/* Modale création / édition de règle */}
          {showNewRule && (
            <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
              <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '28px', width: '100%', maxWidth: '600px', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#111827' }}>
                    {editingRuleId ? '✏️ Modifier la règle' : '➕ Nouvelle règle'}
                  </h3>
                  <button onClick={resetRuleForm} style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '22px', color: '#6b7280', lineHeight: 1 }}>✕</button>
                </div>
                <div style={s.row}>
                  <span style={s.label}>Nom</span>
                  <input style={s.input} value={ruleData.name || ''} onChange={e => setRuleData({...ruleData, name: e.target.value})} placeholder="Règle incidents" />
                </div>
                <div style={s.row}>
                  <span style={s.label}>Type</span>
                  <select style={s.input} value={ruleData.type || 'demande'} onChange={e => setRuleData({...ruleData, type: e.target.value as any})}>
                    <option value="demande">Demande</option>
                    <option value="incident">Incident</option>
                  </select>
                </div>
                <div style={s.row}>
                  <span style={s.label}>Mots-clés (séparés par |)</span>
                  <textarea style={{ ...s.input, minHeight: '80px' }} value={ruleData.keywords || ''} onChange={e => setRuleData({...ruleData, keywords: e.target.value})} placeholder="bug|erreur|panne|crash" />
                </div>
                <div style={s.row}>
                  <span style={s.label}>Priorité</span>
                  <input type="number" style={s.input} value={ruleData.priority || 100} onChange={e => setRuleData({...ruleData, priority: parseInt(e.target.value)})} />
                </div>
                <div style={s.row}>
                  <span style={s.label}>Actif</span>
                  <select style={s.input} value={ruleData.is_active === false ? 'false' : 'true'} onChange={e => setRuleData({...ruleData, is_active: e.target.value === 'true'})}>
                    <option value="true">Oui</option>
                    <option value="false">Non</option>
                  </select>
                </div>
                <div style={s.row}>
                  <span style={s.label}>Catégorie auto</span>
                  <div>
                    <select style={s.input} value={(ruleData as any).category_id || ''} onChange={e => setRuleData({...ruleData, category_id: e.target.value ? parseInt(e.target.value) : null} as any)}>
                      <option value="">— Aucune —</option>
                      {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    {catsError && <div style={{ fontSize: 12, color: '#ef4444', marginTop: 4 }}>{catsError}</div>}
                  </div>
                </div>
                <div style={s.row}>
                  <span style={s.label}>Logiciel auto</span>
                  <select style={s.input} value={(ruleData as any).software_id || ''} onChange={e => setRuleData({...ruleData, software_id: e.target.value ? parseInt(e.target.value) : null} as any)}>
                    <option value="">— Aucun —</option>
                    {apps.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
                  <button style={s.btn('primary')} onClick={createRule}>{editingRuleId ? 'Enregistrer' : 'Créer'}</button>
                  <button style={s.btn('secondary')} onClick={resetRuleForm}>Annuler</button>
                </div>
              </div>
            </div>
          )}

          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>Nom de la règle</th>
                <th style={s.th}>Type</th>
                <th style={s.th}>Mots-clés</th>
                <th style={s.th}>Catégorie auto</th>
                <th style={s.th}>Logiciel auto</th>
                <th style={{ ...s.th, textAlign: 'center' as const }}>Utilisée</th>
                <th style={s.th}>Priorité</th>
                <th style={{ ...s.th, textAlign: 'center' as const }}>État</th>
                <th style={s.th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rules.map(r => (
                <tr key={r.id} style={{ background: r.is_active ? 'white' : '#fafafa', opacity: r.is_active ? 1 : 0.7 }}>
                  <td style={s.td}><strong>{r.name}</strong></td>
                  <td style={s.td}>
                    <span style={s.badge(r.type === 'incident' ? '#ef4444' : '#0ea5e9')}>{r.type === 'incident' ? '⚠ Incident' : '📋 Demande'}</span>
                  </td>
                  <td style={{ ...s.td, maxWidth: '300px', whiteSpace: 'normal' }}>
                    <details style={{ cursor: 'pointer' }}>
                      <summary style={{ color: '#6b7280', fontSize: '13px' }}>{r.keywords.substring(0, 40)}{r.keywords.length > 40 ? '…' : ''}</summary>
                      <div style={{ marginTop: '8px', padding: '8px', backgroundColor: '#f3f4f6', borderRadius: '4px', fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {r.keywords}
                      </div>
                    </details>
                  </td>
                  <td style={s.td}>
                    {r.category_name
                      ? <span style={s.badge('#0ea5e9')}>{r.category_name}</span>
                      : <span style={{ color: '#d1d5db', fontSize: '12px' }}>—</span>}
                  </td>
                  <td style={s.td}>
                    {r.software_name
                      ? <span style={s.badge('#8b5cf6')}>{r.software_name}</span>
                      : <span style={{ color: '#d1d5db', fontSize: '12px' }}>—</span>}
                  </td>
                  <td style={{ ...s.td, textAlign: 'center' as const }}>
                    <span style={s.badge(Number(r.usage_count) > 0 ? '#10b981' : '#9ca3af')}>
                      {r.usage_count ?? 0}
                    </span>
                  </td>
                  <td style={s.td}><span style={s.badge('#8b5cf6')}>{r.priority}</span></td>
                  <td style={{ ...s.td, textAlign: 'center' as const }}>
                    <button style={{ ...s.btn(r.is_active ? 'primary' : 'secondary'), padding: '5px 10px', fontSize: '12px' }}
                      title={r.is_active ? 'Désactiver' : 'Activer'}
                      onClick={() => toggleRule(r.id, r.is_active)}>
                      {r.is_active ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                    </button>
                  </td>
                  <td style={{ ...s.td, display: 'flex', gap: '6px' }}>
                    <button style={{ ...s.btn('warning'), padding: '6px 10px', fontSize: '12px' }} title="Modifier" onClick={() => {
                      setRuleData(r);
                      setEditingRuleId(r.id);
                      setShowNewRule(true);
                    }}><Edit2 size={16} /></button>
                    <button style={{ ...s.btn('danger'), padding: '6px 10px', fontSize: '12px' }} onClick={() => deleteRule(r.id)}><Trash2 size={16} /></button>
                  </td>
                </tr>
              ))}
              {rules.length === 0 && (
                <tr><td colSpan={9} style={{ ...s.td, textAlign: 'center', color: '#9ca3af', padding: '40px' }}>Aucune règle configurée</td></tr>
              )}
            </tbody>
          </table>
        </>
      )}

      {/* ── LOGS ── */}
      {selectedTab === 'logs' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
            <select
              style={{ ...s.input, maxWidth: '320px' }}
              value={selectedCollectorId || ''}
              onChange={e => {
                const id = parseInt(e.target.value);
                setSelectedCollectorId(id);
                setLogPage(1);
                loadLogs(id);
              }}
            >
              <option value="">— Sélectionner une boîte mail —</option>
              {collectors.length === 0
                ? null
                : collectors.map(c => <option key={c.id} value={c.id}>{c.name} ({c.mailbox})</option>)
              }
            </select>
            {selectedCollectorId && (
              <>
                <button style={{ ...s.btn('secondary'), display: 'flex', alignItems: 'center', gap: '6px' }} onClick={() => loadLogs(selectedCollectorId)}>
                  <Clock size={16} /> Actualiser
                </button>
                <button
                  onClick={() => {
                    const next = !hideZeros;
                    setHideZeros(next);
                    setLogPage(1);
                    loadLogs(selectedCollectorId, 1, logsPerPage, next);
                  }}
                  style={{ ...s.btn(hideZeros ? 'primary' : 'secondary'), display: 'flex', alignItems: 'center', gap: '6px' }}
                  title="Masquer les exécutions sans aucun email reçu"
                >
                  {hideZeros ? '👁 Afficher les 0' : '🚫 Masquer les 0'}
                </button>
                <select
                  value={logsPerPage}
                  onChange={e => {
                    const n = Number(e.target.value);
                    setLogsPerPage(n);
                    setLogPage(1);
                    loadLogs(selectedCollectorId, 1, n, hideZeros);
                  }}
                  style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', fontSize: '13px', color: '#374151', cursor: 'pointer' }}
                >
                  {[25, 50, 100, 200, 500].map(n => <option key={n} value={n}>{n} / page</option>)}
                </select>
                <button style={{ ...s.btn('secondary'), display: 'flex', alignItems: 'center', gap: '6px' }} onClick={() => clearLogs(true)} title="Supprimer les entrées datées 01/01/1970">
                  🧹 Nettoyer les 1970
                </button>
                <button style={{ ...s.btn('danger'), display: 'flex', alignItems: 'center', gap: '6px' }} onClick={() => clearLogs(false)}>
                  <Trash2 size={16} /> Effacer l'historique
                </button>
              </>
            )}
          </div>

          {collectors.length === 0 && (
            <button style={s.btn('primary')} onClick={() => loadCollectors().then(() => {})}>Charger les boîtes</button>
          )}

          {selectedCollectorId && logs.length === 0 ? (
            <div style={{ padding: '60px 20px', textAlign: 'center', color: '#9ca3af' }}>
              <Clock size={48} style={{ margin: '0 auto 16px', opacity: '0.5' }} />
              <p style={{ fontSize: '16px', margin: '0' }}>Aucun log pour cette boîte mail</p>
            </div>
          ) : selectedCollectorId ? (
            <>
              <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '14px', color: '#6b7280' }}>
                  <strong>{logsTotal}</strong> exécution(s){hideZeros ? ' (zéros masqués)' : ''} — page {logPage} sur {totalPages || 1}
                  {logsTotal > 0 && <span style={{ marginLeft: 8 }}>({((logPage - 1) * logsPerPage) + 1}–{Math.min(logPage * logsPerPage, logsTotal)})</span>}
                </span>
              </div>
              <table style={s.table}>
                <thead>
                  <tr>
                    <th style={s.th}>Date (dernières en premier)</th>
                    <th style={s.th}>Statut</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Reçus</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Importés</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Ignorés</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Échoués</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Tickets</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Tâches</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>Commentaires</th>
                    <th style={{ ...s.th, textAlign: 'center' as const }}>PJ</th>
                    <th style={s.th}>Détails</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedLogs.map(log => {
                    let errors: string[] = [];
                    try { errors = log.errors ? JSON.parse(log.errors) : []; } catch { errors = log.errors ? [log.errors] : []; }
                    return (
                      <tr key={log.id}>
                        <td style={s.td}>
                          <div style={{ fontWeight: '500' }}>{fmtRunAt(log.run_at)}</div>
                        </td>
                        <td style={s.td}>
                          <span style={s.badge(statusColor(log.status))}>
                            {statusIcon(log.status)} {log.status}
                          </span>
                        </td>
                        <td style={{ ...s.td, textAlign: 'center' as const, fontWeight: '500' }}>{log.emails_received}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, color: log.emails_imported > 0 ? '#10b981' : '#6b7280', fontWeight: log.emails_imported > 0 ? '600' : '400' }}>{log.emails_imported}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, color: '#6b7280' }}>{log.emails_skipped}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, color: log.emails_failed > 0 ? '#ef4444' : '#6b7280', fontWeight: log.emails_failed > 0 ? '600' : '400' }}>{log.emails_failed}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, fontWeight: '500' }}>{log.tickets_created}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, fontWeight: '500' }}>{log.tasks_created || 0}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, fontWeight: '500' }}>{log.comments_added}</td>
                        <td style={{ ...s.td, textAlign: 'center' as const, fontSize: '12px' }}>{log.attachments_processed}</td>
                        <td style={s.td}>
                          {errors.length > 0 ? (
                            <details style={{ cursor: 'pointer' }}>
                              <summary style={{ cursor: 'pointer', color: '#ef4444', fontSize: '12px', fontWeight: '600' }}>
                                <AlertCircle size={14} style={{ display: 'inline', marginRight: '4px' }} />{errors.length} erreur(s)
                              </summary>
                              <ul style={{ margin: '8px 0 0 0', paddingLeft: '20px', fontSize: '12px', backgroundColor: '#fef2f2', padding: '8px', borderRadius: '4px', marginTop: '6px' }}>
                                {errors.map((e, i) => <li key={i} style={{ marginBottom: '4px', color: '#b91c1c' }}>{e}</li>)}
                              </ul>
                            </details>
                          ) : (
                            <span style={{ color: '#d1d5db', fontSize: '12px' }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {totalPages > 1 && (
                <div style={s.pagination}>
                  <button
                    style={{ ...s.pageBtn(false), cursor: logPage === 1 ? 'not-allowed' : 'pointer', opacity: logPage === 1 ? 0.5 : 1 }}
                    onClick={() => { setLogPage(1); loadLogs(selectedCollectorId!, 1); }}
                    disabled={logPage === 1}
                    title="Première page"
                  >«</button>
                  <button
                    style={{ ...s.pageBtn(false), cursor: logPage === 1 ? 'not-allowed' : 'pointer', opacity: logPage === 1 ? 0.5 : 1 }}
                    onClick={() => { const p = Math.max(1, logPage - 1); setLogPage(p); loadLogs(selectedCollectorId!, p); }}
                    disabled={logPage === 1}
                  ><ChevronLeft size={16} /></button>

                  {(() => {
                    const pages: (number | '…')[] = [];
                    if (totalPages <= 7) {
                      for (let i = 1; i <= totalPages; i++) pages.push(i);
                    } else {
                      pages.push(1);
                      if (logPage > 4) pages.push('…');
                      const start = Math.max(2, logPage - 2);
                      const end   = Math.min(totalPages - 1, logPage + 2);
                      for (let i = start; i <= end; i++) pages.push(i);
                      if (logPage < totalPages - 3) pages.push('…');
                      pages.push(totalPages);
                    }
                    return pages.map((p, i) =>
                      p === '…'
                        ? <span key={`el${i}`} style={{ padding: '0 4px', color: '#9ca3af' }}>…</span>
                        : <button key={p} style={s.pageBtn(p === logPage)} onClick={() => { setLogPage(p as number); loadLogs(selectedCollectorId!, p as number); }}>{p}</button>
                    );
                  })()}

                  <button
                    style={{ ...s.pageBtn(false), cursor: logPage === totalPages ? 'not-allowed' : 'pointer', opacity: logPage === totalPages ? 0.5 : 1 }}
                    onClick={() => { const p = Math.min(totalPages, logPage + 1); setLogPage(p); loadLogs(selectedCollectorId!, p); }}
                    disabled={logPage === totalPages}
                  ><ChevronRight size={16} /></button>
                  <button
                    style={{ ...s.pageBtn(false), cursor: logPage === totalPages ? 'not-allowed' : 'pointer', opacity: logPage === totalPages ? 0.5 : 1 }}
                    onClick={() => { setLogPage(totalPages); loadLogs(selectedCollectorId!, totalPages); }}
                    disabled={logPage === totalPages}
                    title="Dernière page"
                  >»</button>
                </div>
              )}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
