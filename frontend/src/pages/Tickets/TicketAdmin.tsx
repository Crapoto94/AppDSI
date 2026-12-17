import React, { useState, useEffect } from 'react';
import axios from 'axios';
import ReactQuill from 'react-quill-new';
import 'react-quill-new/dist/quill.snow.css';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import AutoResolution from '../Admin/AutoResolution';
import ResponseTemplatesAdmin from './ResponseTemplatesAdmin';
import KnowledgeBaseAdmin from './KnowledgeBaseAdmin';
import GuideDocsEditor from './GuideDocsEditor';
import RequestFormFieldRenderer from '../../components/RequestFormFieldRenderer';
import { FIELD_TYPE_LABELS, REQUEST_FORM_ICON_PRESETS } from '../../components/requestFormTypes';
import type { FormFieldDef, FormFieldType, ServiceDirectionDef } from '../../components/requestFormTypes';
import DynamicIcon from '../../components/DynamicIcon';
import AgentSearch from '../../components/AgentSearch';
import type { AgentOption } from '../../components/AgentSearch';
type Tab = 'categories' | 'category_mapping' | 'sla' | 'rules' | 'vip' | 'journal' | 'templates' | 'triggers' | 'technicians' | 'groups' | 'group_mapping' | 'escalade' | 'roles' | 'params' | 'closure' | 'live_config' | 'satisfaction' | 'auto_resolution' | 'response_auto' | 'knowledge_base' | 'teams' | 'form_requests' | 'guide' | 'directions';

const btn = (active: boolean): React.CSSProperties => ({
  padding: '8px 16px', border: 'none', borderRadius: 8, cursor: 'pointer',
  fontSize: 13, fontWeight: 500,
  background: active ? '#6366f1' : '#f1f5f9',
  color: active ? '#fff' : '#475569',
});

export default function TicketAdmin() {
  // ?tab=guide (lien depuis la visionneuse du guide) ouvre directement l'onglet
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('tab') as Tab) || 'categories');
  const [categories, setCategories] = useState<any[]>([]);
  const [slas, setSlas] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [triggers, setTriggers] = useState<any[]>([]);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [liveEnabled, setLiveEnabled] = useState<boolean | null>(null);
  const [liveToggling, setLiveToggling] = useState(false);
  const [liveUseSchedule, setLiveUseSchedule] = useState(false);
  const [liveCalendarId, setLiveCalendarId] = useState<number | null>(null);
  const [liveCalendars, setLiveCalendars] = useState<any[]>([]);
  const [liveScheduleToggling, setLiveScheduleToggling] = useState(false);
  const [liveStats, setLiveStats] = useState<any>(null);
  const [closingMessage, setClosingMessage] = useState('');
  const [closingMessageSaving, setClosingMessageSaving] = useState(false);
  const [oncallPhone, setOncallPhone] = useState('');
  const [oncallSaving, setOncallSaving] = useState(false);
  const [oncallMsg, setOncallMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [waEnabled, setWaEnabled] = useState(false);
  const [waPhoneNumberId, setWaPhoneNumberId] = useState('');
  const [waAccessToken, setWaAccessToken] = useState('');
  const [waSaving, setWaSaving] = useState(false);

  const DAY_NAMES: Record<number, string> = { 1: 'Lun', 2: 'Mar', 3: 'Mer', 4: 'Jeu', 5: 'Ven', 6: 'Sam', 7: 'Dim' };

  // Calendriers relus à chaque ouverture de l'onglet Live : un calendrier créé entre-temps
  // dans l'onglet SLA doit être proposé sans recharger la page.
  useEffect(() => {
    if (tab !== 'live_config') return;
    const token = localStorage.getItem('token');
    axios.get('/api/live/calendars', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setLiveCalendars(r.data || []))
      .catch(() => {});
  }, [tab]);

  // Load live config once
  useEffect(() => {
    const token = localStorage.getItem('token');
    axios.get('/api/live/config', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => {
        setLiveEnabled(r.data.live_enabled);
        setLiveUseSchedule(!!r.data.live_use_schedule);
        setLiveCalendarId(r.data.live_calendar_id ?? null);
        setClosingMessage(r.data.closing_message || '');
        setOncallPhone(r.data.live_oncall_phone || '');
        setWaEnabled(!!r.data.whatsapp_enabled);
        setWaPhoneNumberId(r.data.whatsapp_phone_number_id || '');
        setWaAccessToken(r.data.whatsapp_access_token || '');
      })
      .catch(() => setLiveEnabled(true));
    axios.get('/api/live/stats', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setLiveStats(r.data))
      .catch(() => {});
  }, []);

  async function toggleLive() {
    if (liveUseSchedule) return; // controlled by schedule
    const token = localStorage.getItem('token');
    const next = !liveEnabled;
    setLiveToggling(true);
    try {
      const r = await axios.put('/api/live/config', { live_enabled: next }, { headers: { Authorization: `Bearer ${token}` } });
      setLiveEnabled(r.data.live_enabled);
    } catch (e) { console.error(e); }
    finally { setLiveToggling(false); }
  }

  async function toggleSchedule() {
    const token = localStorage.getItem('token');
    const next = !liveUseSchedule;
    setLiveScheduleToggling(true);
    try {
      const r = await axios.put('/api/live/config', { live_use_schedule: next, live_calendar_id: liveCalendarId }, { headers: { Authorization: `Bearer ${token}` } });
      setLiveUseSchedule(next);
      setLiveEnabled(r.data.live_enabled);
    } catch (e) { console.error(e); }
    finally { setLiveScheduleToggling(false); }
  }

  async function changeCalendar(calId: number) {
    const token = localStorage.getItem('token');
    setLiveCalendarId(calId);
    try {
      const r = await axios.put('/api/live/config', { live_calendar_id: calId }, { headers: { Authorization: `Bearer ${token}` } });
      setLiveEnabled(r.data.live_enabled);
    } catch (e) { console.error(e); }
  }

  async function saveOncallPhone() {
    const token = localStorage.getItem('token');
    setOncallSaving(true);
    setOncallMsg(null);
    try {
      await axios.put('/api/live/config', { live_oncall_phone: oncallPhone }, { headers: { Authorization: `Bearer ${token}` } });
      setOncallMsg({ ok: true, text: oncallPhone.trim() ? "Numéro enregistré." : "Messages d'urgence désactivés (aucun numéro)." });
    } catch (e: any) {
      setOncallMsg({ ok: false, text: e.response?.data?.message || "Erreur lors de l'enregistrement" });
    } finally { setOncallSaving(false); }
  }

  async function saveClosingMessage() {
    const token = localStorage.getItem('token');
    setClosingMessageSaving(true);
    try {
      await axios.put('/api/live/config', { closing_message: closingMessage }, { headers: { Authorization: `Bearer ${token}` } });
    } catch (e) { console.error(e); }
    finally { setClosingMessageSaving(false); }
  }

  async function saveWhatsAppConfig() {
    const token = localStorage.getItem('token');
    setWaSaving(true);
    try {
      await axios.put('/api/live/config', {
        whatsapp_enabled: waEnabled,
        whatsapp_phone_number_id: waPhoneNumberId,
        whatsapp_access_token: waAccessToken,
      }, { headers: { Authorization: `Bearer ${token}` } });
    } catch (e) { console.error(e); }
    finally { setWaSaving(false); }
  }

  useEffect(() => {
    switch (tab) {
      case 'categories': loadData('/api/tickets/admin/categories', setCategories); break;
      case 'sla':        loadData('/api/tickets/admin/sla', setSlas); break;
      case 'rules':      loadData('/api/tickets/admin/assignment-rules', setRules); break;
      case 'templates':  loadData('/api/tickets/admin/notification-templates', setTemplates); break;
      case 'triggers':   loadData('/api/tickets/admin/notification-triggers', setTriggers); break;
      case 'technicians':loadData('/api/tickets/admin/technicians', setTechnicians); break;
    }
  }, [tab]);

  // Export statistique : réservé aux rôles tickets admin / superadmin (contrôlé aussi côté serveur).
  const [adminRole, setAdminRole] = useState('');
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const token = localStorage.getItem('token');
    axios.get('/api/tickets/my-role', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setAdminRole(String(r.data?.role || '').toLowerCase()))
      .catch(() => {});
  }, []);
  async function exportStats() {
    setExporting(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/export/stats.md', { headers: { Authorization: `Bearer ${token}` }, responseType: 'blob' });
      const name = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1] || 'statistiques-tickets.md';
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      let msg = e.message;
      try { msg = JSON.parse(await e.response?.data?.text?.())?.message || msg; } catch {}
      alert('Export impossible : ' + msg);
    } finally { setExporting(false); }
  }

  async function loadData(url: string, setter: Function) {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(url, { headers: { Authorization: `Bearer ${token}` } });
      setter(res.data);
    } catch (e) { console.error(e); }
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'categories',  label: 'Catégories' },
    { key: 'category_mapping', label: '🗂️ Transposition' },
    { key: 'sla',         label: 'SLA' },
    { key: 'rules',       label: 'Règles' },
    { key: 'vip',         label: '⭐ VIP' },
    { key: 'journal',     label: '📜 Journal' },
    { key: 'templates',   label: 'Templates' },
    { key: 'triggers',    label: 'Déclencheurs' },
    { key: 'technicians', label: 'Équipe' },
    { key: 'groups',      label: '👥 Groupes' },
    { key: 'group_mapping', label: '🔄 Transposition groupes' },
    { key: 'escalade',    label: '⬆️ Escalade' },
    { key: 'roles',       label: '🔐 Rôles' },
    { key: 'params',      label: '⚙️ Paramètres' },
    { key: 'closure',     label: '🔒 Clôture' },
    { key: 'live_config',  label: '🟢 Live' },
    { key: 'auto_resolution', label: '🤖 Résolution auto' },
    { key: 'satisfaction', label: '⭐ Satisfaction' },
    { key: 'response_auto', label: '💬 Réponses auto' },
    { key: 'knowledge_base', label: '📚 Base documentaire' },
    { key: 'guide',          label: '📘 Guide du support' },
    { key: 'teams',          label: '🔄 Teams' },
    { key: 'form_requests',  label: '📋 Formulaires de demande' },
    ...(['admin', 'superadmin'].includes(adminRole) ? [{ key: 'directions' as Tab, label: '🏢 Directions' }] : []),
  ];

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 24 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Administration des tickets</h1>
        {['admin', 'superadmin'].includes(adminRole) && (
          <button onClick={exportStats} disabled={exporting}
            title="Nombres clés sur 3 ans glissants, avec la moyenne annuelle (fichier Markdown)"
            style={{ padding: '7px 14px', border: '1px solid #c7d2fe', borderRadius: 8, background: '#eef2ff', color: '#4338ca', fontWeight: 600, fontSize: 13, cursor: exporting ? 'wait' : 'pointer' }}>
            {exporting ? 'Export en cours…' : '📊 Export statistiques (.md)'}
          </button>
        )}
      </div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 24, flexWrap: 'wrap' }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} style={btn(tab === t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 24 }}>
        {tab === 'categories'  && <CategoryManager data={categories} onUpdate={() => loadData('/api/tickets/admin/categories', setCategories)} />}
        {tab === 'category_mapping' && <CategoryMappingManager />}
        {tab === 'sla'         && <SLAManager data={slas} categories={categories} onUpdate={() => loadData('/api/tickets/admin/sla', setSlas)} />}
        {tab === 'rules'       && <RuleManager data={rules} onUpdate={() => loadData('/api/tickets/admin/assignment-rules', setRules)} />}
        {tab === 'vip'         && <VipManager />}
        {tab === 'journal'     && <JournalTab />}
        {tab === 'templates'   && <TemplateManager data={templates} onUpdate={() => loadData('/api/tickets/admin/notification-templates', setTemplates)} />}
        {tab === 'triggers'    && <TriggerManager data={triggers} onUpdate={() => loadData('/api/tickets/admin/notification-triggers', setTriggers)} />}
        {tab === 'technicians' && <TeamManager data={technicians} onUpdate={() => loadData('/api/tickets/admin/technicians', setTechnicians)} />}
        {tab === 'groups'      && <GroupManager />}
        {tab === 'group_mapping' && <GroupMappingManager />}
        {tab === 'escalade'    && <EscaladeManager />}
        {tab === 'roles'       && <RolePermissionsManager />}
        {tab === 'params'       && <TicketParamsManager />}
        {tab === 'closure'      && <ClosureManager />}
        {tab === 'satisfaction' && <SatisfactionTab />}
        {tab === 'directions' && <DirectionsTab />}
        {tab === 'auto_resolution' && <div style={{ margin: -24 }}><AutoResolution /></div>}
        {tab === 'response_auto' && <ResponseTemplatesAdmin />}
        {tab === 'knowledge_base' && <KnowledgeBaseAdmin />}
        {tab === 'guide' && <GuideDocsEditor />}
        {tab === 'teams' && <TeamsConfig />}
        {tab === 'form_requests' && <FormRequestsManager />}
        {tab === 'live_config' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

            {/* ── Toggle manuel ─────────────────────────────────────── */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              background: liveEnabled ? '#f0fdf4' : '#f8fafc',
              border: `1px solid ${liveEnabled ? '#bbf7d0' : '#e2e8f0'}`,
              borderRadius: 12, padding: '14px 20px',
              opacity: liveUseSchedule ? 0.55 : 1,
            }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: '#1e293b', marginBottom: 2 }}>
                  {liveEnabled ? '🟢 Chat live activé' : '⚫ Chat live désactivé'}
                </div>
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  {liveUseSchedule
                    ? 'Contrôlé automatiquement par les horaires du calendrier ci-dessous.'
                    : liveEnabled
                      ? 'Le widget de chat est visible pour tous les utilisateurs.'
                      : 'Le widget de chat est masqué pour tous les utilisateurs.'}
                </div>
              </div>
              <button
                onClick={toggleLive}
                disabled={liveToggling || liveEnabled === null || liveUseSchedule}
                style={{
                  width: 52, height: 28, borderRadius: 14, border: 'none',
                  cursor: liveUseSchedule ? 'not-allowed' : 'pointer',
                  background: liveEnabled ? '#22c55e' : '#cbd5e1',
                  position: 'relative', transition: 'background 0.2s',
                  opacity: liveToggling ? 0.6 : 1,
                }}
                title={liveUseSchedule ? 'Désactiver les horaires automatiques pour contrôler manuellement' : liveEnabled ? 'Désactiver' : 'Activer'}
              >
                <span style={{
                  position: 'absolute', top: 3, left: liveEnabled ? 27 : 3,
                  width: 22, height: 22, borderRadius: '50%', background: '#fff',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.2)', transition: 'left 0.2s', display: 'block',
                }} />
              </button>
            </div>

            {/* ── Ouverture automatique par horaires ───────────────── */}
            <div style={{
              background: liveUseSchedule ? '#eff6ff' : '#f8fafc',
              border: `1px solid ${liveUseSchedule ? '#bfdbfe' : '#e2e8f0'}`,
              borderRadius: 12, padding: '16px 20px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: liveUseSchedule ? 16 : 0 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#1e293b', marginBottom: 2 }}>
                    🕐 Ouverture automatique par horaires
                  </div>
                  <div style={{ fontSize: 12, color: '#64748b' }}>
                    Le live s'ouvre et se ferme automatiquement selon les plages horaires du calendrier SLA sélectionné.
                  </div>
                </div>
                <button
                  onClick={toggleSchedule}
                  disabled={liveScheduleToggling}
                  style={{
                    width: 52, height: 28, borderRadius: 14, border: 'none', cursor: 'pointer',
                    background: liveUseSchedule ? '#6366f1' : '#cbd5e1',
                    position: 'relative', transition: 'background 0.2s',
                    opacity: liveScheduleToggling ? 0.6 : 1, flexShrink: 0, marginLeft: 16,
                  }}
                >
                  <span style={{
                    position: 'absolute', top: 3, left: liveUseSchedule ? 27 : 3,
                    width: 22, height: 22, borderRadius: '50%', background: '#fff',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.2)', transition: 'left 0.2s', display: 'block',
                  }} />
                </button>
              </div>

              {liveUseSchedule && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {/* Calendar selector */}
                  <div>
                    <label style={{ fontSize: 12, fontWeight: 600, color: '#475569', display: 'block', marginBottom: 4 }}>
                      Calendrier utilisé
                    </label>
                    <select
                      value={liveCalendarId ?? ''}
                      onChange={e => changeCalendar(Number(e.target.value))}
                      style={{ padding: '6px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: '#fff', minWidth: 200 }}
                    >
                      <option value="">— Calendrier par défaut —</option>
                      {liveCalendars.map(c => (
                        <option key={c.id} value={c.id}>{c.name}{c.is_default ? ' (défaut)' : ''}</option>
                      ))}
                    </select>
                  </div>

                  {/* Show hours for selected calendar */}
                  {liveCalendars.filter(c => liveCalendarId ? c.id === liveCalendarId : c.is_default).map(cal => (
                    <div key={cal.id}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 6 }}>
                        Plages horaires — {cal.name} ({cal.timezone})
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {[1,2,3,4,5,6,7].map(d => {
                          const slots = (cal.hours || []).filter((h: any) => h.day_of_week === d);
                          return (
                            <div key={d} style={{
                              background: slots.length ? '#fff' : '#f1f5f9',
                              border: `1px solid ${slots.length ? '#bfdbfe' : '#e2e8f0'}`,
                              borderRadius: 8, padding: '6px 10px', minWidth: 80, textAlign: 'center',
                            }}>
                              <div style={{ fontSize: 11, fontWeight: 700, color: slots.length ? '#1d4ed8' : '#94a3b8', marginBottom: 2 }}>
                                {DAY_NAMES[d]}
                              </div>
                              {slots.length ? slots.map((s: any, i: number) => (
                                <div key={i} style={{ fontSize: 10, color: '#374151' }}>
                                  {s.start_time.substring(0,5)}–{s.end_time.substring(0,5)}
                                </div>
                              )) : (
                                <div style={{ fontSize: 10, color: '#94a3b8' }}>Fermé</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <div style={{ fontSize: 12, color: '#6366f1', background: '#e0e7ff', borderRadius: 8, padding: '8px 12px' }}>
                    💡 Le statut est vérifié toutes les minutes. Les sessions en cours ne sont pas interrompues lors d'une fermeture automatique.
                  </div>
                </div>
              )}
            </div>

            {/* ── Message de fermeture ──────────────────────────────── */}
            <div style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 12, padding: '16px 20px',
            }}>
              <div style={{ fontWeight: 700, fontSize: 14, color: '#1e293b', marginBottom: 4 }}>
                💬 Message affiché lorsque le chat est fermé
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
                Ce message est affiché aux utilisateurs quand le live chat est désactivé (hors horaires ou fermé manuellement).
              </div>
              <textarea
                value={closingMessage}
                onChange={e => setClosingMessage(e.target.value)}
                placeholder="Ex : Le support live est actuellement fermé. Nos horaires sont du lundi au vendredi de 8h à 17h. Vous pouvez créer un ticket ou nous contacter par email."
                rows={3}
                style={{
                  width: '100%', padding: '10px 12px',
                  border: '1.5px solid #e2e8f0', borderRadius: 8,
                  fontSize: 13, fontFamily: 'inherit', resize: 'vertical',
                  outline: 'none', boxSizing: 'border-box', color: '#1e293b',
                }}
                onFocus={e => (e.target.style.borderColor = '#6366f1')}
                onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
              />
              <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  onClick={saveClosingMessage}
                  disabled={closingMessageSaving}
                  style={{
                    padding: '8px 20px',
                    background: closingMessageSaving ? '#a5b4fc' : '#6366f1',
                    color: '#fff', border: 'none', borderRadius: 8,
                    fontWeight: 600, cursor: 'pointer', fontSize: 13,
                    opacity: closingMessageSaving ? 0.7 : 1,
                  }}
                >
                  {closingMessageSaving ? '⏳ Enregistrement…' : '💾 Enregistrer'}
                </button>
              </div>
            </div>

            {/* ── Messages d'urgence hors horaires ──────────────────── */}
            <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 12, padding: '16px 20px' }}>
              <div style={{ fontWeight: 700, fontSize: 14, color: '#1e293b', marginBottom: 4 }}>
                🚨 Messages d'urgence (hors horaires)
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
                Hors horaires d'ouverture, la bulle du chat reste visible et permet d'envoyer un message d'urgence (nom, problème, mobile de rappel).
                Saisissez le numéro de mobile qui reçoit ces messages ; laissez vide pour désactiver (la bulle est alors grisée).
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="tel"
                  value={oncallPhone}
                  onChange={e => setOncallPhone(e.target.value)}
                  placeholder="06 12 34 56 78"
                  style={{ padding: '8px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, width: 220, outline: 'none' }}
                />
                <button
                  onClick={saveOncallPhone}
                  disabled={oncallSaving}
                  style={{ padding: '8px 20px', background: oncallSaving ? '#a5b4fc' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer', fontSize: 13 }}
                >
                  {oncallSaving ? '⏳ Enregistrement…' : '💾 Enregistrer'}
                </button>
                {oncallMsg && <span style={{ fontSize: 12, color: oncallMsg.ok ? '#059669' : '#dc2626' }}>{oncallMsg.text}</span>}
              </div>
            </div>

            {/* ── WhatsApp / Messages d'urgence ────────────────────── */}
            <div style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 12, padding: '16px 20px',
            }}>
              <div style={{ fontWeight: 700, fontSize: 14, color: '#1e293b', marginBottom: 4 }}>
                💬 WhatsApp (Meta Cloud API) — Messages d'urgence
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 14 }}>
                Configurez l'API WhatsApp Business pour envoyer des messages d'urgence aux contacts d'astreinte directement depuis le chat live.
              </div>

              {/* Toggle */}
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, cursor: 'pointer', userSelect: 'none' }}>
                <div
                  onClick={() => setWaEnabled(v => !v)}
                  style={{
                    width: 44, height: 24, borderRadius: 12, position: 'relative', cursor: 'pointer',
                    background: waEnabled ? '#6366f1' : '#d1d5db', transition: 'background 0.2s',
                  }}>
                  <div style={{
                    position: 'absolute', top: 3, left: waEnabled ? 23 : 3, width: 18, height: 18,
                    borderRadius: '50%', background: '#fff', transition: 'left 0.2s',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
                  }} />
                </div>
                <span style={{ fontSize: 13, color: '#1e293b', fontWeight: 600 }}>
                  {waEnabled ? '✅ WhatsApp activé' : '⬜ WhatsApp désactivé'}
                </span>
              </label>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, opacity: waEnabled ? 1 : 0.5, pointerEvents: waEnabled ? 'auto' : 'none' }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                    Phone Number ID
                  </label>
                  <input
                    type="text"
                    value={waPhoneNumberId}
                    onChange={e => setWaPhoneNumberId(e.target.value)}
                    placeholder="Ex : 123456789012345"
                    style={{ width: '100%', padding: '8px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    onFocus={e => (e.target.style.borderColor = '#6366f1')}
                    onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 4 }}>
                    Access Token (Bearer)
                  </label>
                  <input
                    type="password"
                    value={waAccessToken}
                    onChange={e => setWaAccessToken(e.target.value)}
                    placeholder="EAAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                    style={{ width: '100%', padding: '8px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    onFocus={e => (e.target.style.borderColor = '#6366f1')}
                    onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
                  />
                </div>
              </div>

              <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  onClick={saveWhatsAppConfig}
                  disabled={waSaving}
                  style={{
                    padding: '8px 20px',
                    background: waSaving ? '#a5b4fc' : '#6366f1',
                    color: '#fff', border: 'none', borderRadius: 8,
                    fontWeight: 600, cursor: 'pointer', fontSize: 13,
                    opacity: waSaving ? 0.7 : 1,
                  }}
                >
                  {waSaving ? '⏳ Enregistrement…' : '💾 Enregistrer'}
                </button>
              </div>
            </div>

            {/* ── KPIs live chat ────────────────────────────────────── */}
            {liveStats && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ fontWeight: 700, fontSize: 15, color: '#1e293b' }}>📊 Statistiques des sessions live</div>

                {/* KPI counters row */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
                  {[
                    { label: 'Total',        value: liveStats.total,            icon: '💬', color: '#6366f1' },
                    { label: 'Ce mois',      value: liveStats.this_month,       icon: '📅', color: '#8b5cf6' },
                    { label: 'Cette semaine',value: liveStats.this_week,        icon: '📆', color: '#3b82f6' },
                    { label: "Aujourd'hui",  value: liveStats.today,            icon: '🌅', color: '#06b6d4' },
                    { label: 'En cours',     value: liveStats.active,           icon: '🟢', color: '#22c55e' },
                    { label: 'Durée moy.',   value: liveStats.avg_duration_min ? `${liveStats.avg_duration_min} min` : '—', icon: '⏱️', color: '#f59e0b' },
                    { label: 'Rép. moy.',    value: liveStats.avg_response_min  ? `${liveStats.avg_response_min} min` : '—', icon: '⚡', color: '#f97316' },
                  ].map(k => (
                    <div key={k.label} style={{
                      background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10,
                      padding: '12px 14px', textAlign: 'center',
                    }}>
                      <div style={{ fontSize: 18 }}>{k.icon}</div>
                      <div style={{ fontSize: 20, fontWeight: 800, color: k.color, lineHeight: 1.2 }}>{k.value}</div>
                      <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{k.label}</div>
                    </div>
                  ))}
                </div>

                {/* Daily trend chart */}
                {liveStats.daily?.length > 0 && (
                  <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '14px 16px' }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 10 }}>
                      Évolution des sessions — 30 derniers jours
                    </div>
                    <ResponsiveContainer width="100%" height={160}>
                      <AreaChart data={liveStats.daily} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                        <defs>
                          <linearGradient id="lgLive" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%"  stopColor="#6366f1" stopOpacity={0.3} />
                            <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                        <XAxis dataKey="day" tick={{ fontSize: 10 }} tickFormatter={d => d.substring(5)} />
                        <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                        <Tooltip formatter={(v: any) => [v, 'Sessions']} labelFormatter={l => `Jour : ${l}`} />
                        <Area type="monotone" dataKey="count" stroke="#6366f1" strokeWidth={2} fill="url(#lgLive)" dot={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}

                {/* By tech table */}
                {liveStats.by_tech?.length > 0 && (
                  <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '14px 16px' }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 10 }}>
                      Sessions par technicien
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {liveStats.by_tech.map((t: any) => {
                        const pct = Math.round(t.count / liveStats.total * 100);
                        return (
                          <div key={t.tech} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{ width: 120, fontSize: 12, color: '#374151', flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {t.tech || '—'}
                            </div>
                            <div style={{ flex: 1, background: '#f1f5f9', borderRadius: 6, height: 8, overflow: 'hidden' }}>
                              <div style={{ width: `${pct}%`, background: '#6366f1', height: '100%', borderRadius: 6 }} />
                            </div>
                            <div style={{ width: 40, textAlign: 'right', fontSize: 12, fontWeight: 600, color: '#6366f1' }}>{t.count}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CATEGORY MANAGER
// ─────────────────────────────────────────────────────────────────────────────
const SUGGESTED_CATEGORIES = [
  { name: '🖥️ Matériel', subs: ['Ordinateurs de bureau', 'Portables', 'Imprimantes', 'Serveurs', 'Écrans', 'Autres équipements'] },
  { name: '📱 Logiciels', subs: ['Systèmes d\'exploitation', 'Bureautique', 'Métier', 'Sécurité', 'Utilitaires', 'Antivirus/Protection'] },
  { name: '🌐 Réseau et Connectivité', subs: ['Connexion Internet', 'WiFi', 'VPN', 'Accès à distance', 'Proxy'] },
  { name: '👤 Utilisateurs et Permissions', subs: ['Création/Suppression de compte', 'Permissions/Droits d\'accès', 'Mot de passe', '2FA/Authentification'] },
  { name: '⚙️ Services IT', subs: ['Email', 'Partage de fichiers', 'Backup/Sauvegarde', 'Serveur d\'impression', 'Services web'] },
  { name: '⚡ Performance', subs: ['Lenteur système', 'Application lente', 'Problème de disque', 'RAM insuffisante', 'Processeur'] },
  { name: '📚 Support et Documentation', subs: ['Formation utilisateur', 'Documentation technique', 'FAQ'] },
];

function CategoryManager({ data, onUpdate }: { data: any[], onUpdate: () => void }) {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [icon, setIcon] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const [apps, setApps] = useState<any[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [expandedParent, setExpandedParent] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('');

  useEffect(() => {
    if (showSuggest && apps.length === 0) {
      loadApps();
    }
  }, [showSuggest]);

  async function loadApps() {
    setLoadingApps(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/magapp/apps', { headers: { Authorization: `Bearer ${token}` } });
      setApps((res.data || []).filter((a: any) => a.present_magapp === 'oui'));
    } catch (e) {
      console.error('Failed to load apps:', e);
    } finally {
      setLoadingApps(false);
    }
  }

  async function add() {
    if (!name.trim()) return;
    const token = localStorage.getItem('token');
    try {
      const res = await axios.post('/api/tickets/admin/categories', { name, parent_id: parentId ? parseInt(parentId) : null, icon: icon.trim() || null }, { headers: { Authorization: `Bearer ${token}` } });
      setName('');
      setParentId('');
      setIcon('');
      onUpdate();
    } catch (e: any) {
      console.error('Error adding category:', e.response?.data || e.message);
      alert(e.response?.data?.message || 'Erreur lors de l\'ajout');
    }
  }

  async function addSuggested(catName: string, subNames: string[]) {
    const token = localStorage.getItem('token');
    try {
      const catRes = await axios.post('/api/tickets/admin/categories', { name: catName, parent_id: null }, { headers: { Authorization: `Bearer ${token}` } });
      for (const subName of subNames) {
        await axios.post('/api/tickets/admin/categories', { name: subName, parent_id: catRes.data.id }, { headers: { Authorization: `Bearer ${token}` } });
      }
      setShowSuggest(false);
      onUpdate();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de l\'ajout');
    }
  }

  async function addAppAsCategory(app: any, parentId: number) {
    const token = localStorage.getItem('token');
    try {
      await axios.post('/api/tickets/admin/categories', { name: app.name, parent_id: parentId }, { headers: { Authorization: `Bearer ${token}` } });
      setShowSuggest(false);
      onUpdate();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de l\'ajout');
    }
  }

  async function updateCategory(id: number, newName: string, newIcon?: string) {
    if (!newName.trim()) return;
    const token = localStorage.getItem('token');
    try {
      await axios.put(`/api/tickets/admin/categories/${id}`, { name: newName, icon: newIcon !== undefined ? newIcon : undefined }, { headers: { Authorization: `Bearer ${token}` } });
      setEditingId(null);
      setEditName('');
      setEditIcon('');
      onUpdate();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la modification');
    }
  }

  async function deleteCategory(id: number) {
    if (!confirm('Supprimer cette catégorie ?')) return;
    const token = localStorage.getItem('token');
    try {
      await axios.delete(`/api/tickets/admin/categories/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      onUpdate();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la suppression');
    }
  }

  const rootCategories = data.filter(c => !c.parent_id);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Catégories et sous-catégories</h3>
        <button onClick={() => setShowSuggest(true)} style={{ padding: '8px 16px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          💡 Ajouter depuis suggestions
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <input value={name} onChange={e => setName(e.target.value)} onKeyPress={e => e.key === 'Enter' && add()} placeholder="Nom de la catégorie"
          style={{ flex: 1, minWidth: 180, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
        <input value={icon} onChange={e => setIcon(e.target.value)} placeholder="Icône (emoji ou lucide)"
          style={{ width: 160, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
        <select value={parentId} onChange={e => setParentId(e.target.value)}
          style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, background: '#fff', minWidth: 150 }}>
          <option value="">— Catégorie principale —</option>
          {rootCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button onClick={add} style={{ padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Ajouter</button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rootCategories.map(c => {
          const subs = data.filter(sub => sub.parent_id === c.id);
          return (
            <div key={c.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
              <div style={{ padding: 12, background: '#f8fafc', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
                onClick={() => setExpandedParent(expandedParent === c.id ? null : c.id)}>
                <div style={{ flex: 1 }}>
                  {editingId === c.id ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input value={editIcon} onChange={e => setEditIcon(e.target.value)} onClick={e => e.stopPropagation()} placeholder="icone"
                        style={{ padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: 13, width: 70 }} />
                      <input value={editName} onChange={e => setEditName(e.target.value)} onClick={e => e.stopPropagation()}
                        style={{ padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 4, fontSize: 13, flex: 1 }}
                        onKeyPress={e => { if (e.key === 'Enter') updateCategory(c.id, editName, editIcon); if (e.key === 'Escape') setEditingId(null); }} />
                    </div>
                  ) : (
                    <strong style={{ fontSize: 14 }}>{c.icon ? <span style={{ marginRight: 6 }}>{c.icon}</span> : null}{c.name}</strong>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} onClick={e => e.stopPropagation()}>
                  {editingId === c.id ? (
                    <>
                      <button onClick={() => updateCategory(c.id, editName, editIcon)} style={{ padding: '4px 8px', background: '#22c55e', color: '#fff', border: 'none', borderRadius: 4, fontSize: 11, cursor: 'pointer' }}>✓</button>
                      <button onClick={() => setEditingId(null)} style={{ padding: '4px 8px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 4, fontSize: 11, cursor: 'pointer' }}>✕</button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => { setEditingId(c.id); setEditName(c.name); setEditIcon(c.icon || ''); }} style={{ padding: '4px 8px', background: '#f59e0b', color: '#fff', border: 'none', borderRadius: 4, fontSize: 11, cursor: 'pointer' }}>✎</button>
                      <button onClick={() => deleteCategory(c.id)} style={{ padding: '4px 8px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 4, fontSize: 11, cursor: 'pointer' }}>🗑</button>
                      <span style={{ fontSize: 18, marginLeft: 8 }}>{expandedParent === c.id ? '▼' : '▶'}</span>
                    </>
                  )}
                </div>
              </div>
              {expandedParent === c.id && (
                <div style={{ padding: 12, background: '#fff', borderTop: '1px solid #e2e8f0' }}>
                  {subs.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {subs.map(sub => (
                        <div key={sub.id} style={{ padding: 8, background: '#f1f5f9', borderRadius: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: 13 }}>↳ {sub.icon ? <span style={{ marginRight: 4 }}>{sub.icon}</span> : null}{sub.name}</span>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button onClick={() => deleteCategory(sub.id)} style={{ padding: '2px 6px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 4, fontSize: 11, cursor: 'pointer' }}>🗑</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: '#94a3b8', fontStyle: 'italic' }}>Aucune sous-catégorie</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {showSuggest && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 24, maxWidth: 600, maxHeight: '80vh', overflow: 'auto', width: '90%' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: 18 }}>Catégories prédéfinies pour le support IT</h3>
            <div style={{ display: 'grid', gap: 12, marginBottom: 16 }}>
              {SUGGESTED_CATEGORIES.map(cat => (
                <div key={cat.name} style={{ padding: 12, border: '1px solid #e2e8f0', borderRadius: 8 }}>
                  <button onClick={() => addSuggested(cat.name, cat.subs)} style={{ width: '100%', textAlign: 'left', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: 10, cursor: 'pointer', fontWeight: 600, fontSize: 13, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>{cat.name}</span> <span>+ Ajouter</span>
                  </button>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6, marginLeft: 8 }}>
                    {cat.subs.map(sub => <div key={sub} style={{ fontSize: 12, color: '#64748b', padding: '4px 0' }}>↳ {sub}</div>)}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 16, marginBottom: 16 }}>
              <h4 style={{ margin: '0 0 12px 0', fontSize: 14 }}>Ou ajouter les logiciels comme sous-catégories</h4>
              {loadingApps && <div style={{ fontSize: 13, color: '#94a3b8' }}>Chargement des logiciels...</div>}
              {!loadingApps && apps.length > 0 && (
                <div style={{ display: 'grid', gap: 6, maxHeight: 300, overflow: 'auto' }}>
                  {apps.map(app => (
                    <div key={app.id} style={{ padding: 8, background: '#f1f5f9', borderRadius: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                      <span>{app.name}</span>
                      <select onChange={e => { if (e.target.value) addAppAsCategory(app, parseInt(e.target.value)); }} style={{ padding: '4px 8px', fontSize: 12, borderRadius: 4, border: '1px solid #cbd5e1' }}>
                        <option value="">Ajouter à...</option>
                        {data.filter(c => !c.parent_id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowSuggest(false)} style={{ padding: '8px 16px', background: '#e2e8f0', color: '#475569', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Fermer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TRANSPOSITION DES CATÉGORIES (ancienne texte GLPI → nouvelle catégorie)
// ─────────────────────────────────────────────────────────────────────────────
interface CatMapRow { old_category: string; ticket_count: number; category_id: number | null; suggested_category_id?: number | null; _suggested?: boolean; software_id?: number | null; software_name?: string | null; suggested_software_id?: number | null; suggested_software_name?: string | null; }
interface BizApp { id: number; name: string; category_name?: string; icon?: string; }
interface CatRef { id: number; name: string; full_path?: string; parent_id?: number | null; sort_order?: number | null; }

// Aplatit les catégories en ordre arborescent (DFS) avec une profondeur,
// pour afficher la liste déroulante indentée en utilisant le NOM donné par l'utilisateur.
function flattenCatsTree(cats: CatRef[]): Array<CatRef & { depth: number }> {
  const byParent = new Map<number | null, CatRef[]>();
  for (const c of cats) {
    const key = (c.parent_id ?? null) as number | null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(c);
  }
  const sortFn = (a: CatRef, b: CatRef) =>
    (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.name || '').localeCompare(b.name || '');
  const ids = new Set(cats.map(c => c.id));
  const out: Array<CatRef & { depth: number }> = [];
  const walk = (parentId: number | null, depth: number) => {
    const children = (byParent.get(parentId) || []).slice().sort(sortFn);
    for (const c of children) { out.push({ ...c, depth }); walk(c.id, depth + 1); }
  };
  walk(null, 0);
  // Catégories dont le parent est absent/inactif → rattachées à la racine
  for (const c of cats) {
    if (!out.find(o => o.id === c.id)) {
      const pid = (c.parent_id ?? null) as number | null;
      if (pid == null || !ids.has(pid)) out.push({ ...c, depth: 0 });
    }
  }
  return out;
}
function CategoryMappingManager() {
  const [rows, setRows] = useState<CatMapRow[]>([]);
  const [cats, setCats] = useState<CatRef[]>([]);
  const [apps, setApps] = useState<BizApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [msg, setMsg] = useState('');
  const [pickerFor, setPickerFor] = useState<string | null>(null); // old_category dont on choisit le logiciel
  const [appSearch, setAppSearch] = useState('');
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/category-mapping/used', { headers: { Authorization: `Bearer ${token}` } });
      // Pré-remplir avec la suggestion auto quand aucun mapping existant
      const r = (res.data.rows || []).map((row: CatMapRow) => ({
        ...row,
        category_id: row.category_id ?? row.suggested_category_id ?? null,
        software_id: row.software_id ?? row.suggested_software_id ?? null,
        software_name: row.software_name ?? row.suggested_software_name ?? null,
        _suggested: row.category_id == null && (row.suggested_category_id != null || row.suggested_software_id != null),
      }));
      setRows(r);
      setCats(res.data.categories || []);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    axios.get('/api/magapp/apps', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setApps((r.data || []).map((a: any) => ({ id: a.id, name: a.name, category_name: a.category_name, icon: a.icon }))))
      .catch(() => {});
  }, []);

  // Affecte un logiciel métier (app magapp) + catégorie Logiciels/Métier
  async function assignSoftware(oldCategory: string, app: BizApp) {
    setPickerFor(null);
    setAppSearch('');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/admin/category-mapping/assign-metier',
        { old_category: oldCategory, software_id: app.id },
        { headers: { Authorization: `Bearer ${token}` } });
      setRows(prev => prev.map(r => r.old_category === oldCategory
        ? { ...r, category_id: res.data.category_id, software_id: app.id, software_name: app.name, _suggested: false }
        : r));
      setMsg(`« ${oldCategory} » → logiciel « ${app.name} » (Logiciels / Métier).`);
    } catch { setMsg('Erreur lors de l\'association au logiciel métier'); }
  }

  async function saveOne(oldCategory: string, categoryId: number | null) {
    setRows(prev => prev.map(r => r.old_category === oldCategory ? { ...r, category_id: categoryId, _suggested: false } : r));
    try {
      const token = localStorage.getItem('token');
      await axios.put('/api/tickets/admin/category-mapping',
        { old_category: oldCategory, category_id: categoryId },
        { headers: { Authorization: `Bearer ${token}` } });
    } catch { setMsg('Erreur lors de l\'enregistrement'); }
  }

  async function saveAllSuggestions() {
    setSaving(true);
    try {
      const token = localStorage.getItem('token');
      for (const r of rows.filter(r => r._suggested)) {
        if (r.software_id != null) {
          // suggestion logiciel métier → assign-metier (logiciel + catégorie Logiciels/Métier)
          await axios.post('/api/tickets/admin/category-mapping/assign-metier',
            { old_category: r.old_category, software_id: r.software_id },
            { headers: { Authorization: `Bearer ${token}` } });
        } else if (r.category_id != null) {
          await saveOne(r.old_category, r.category_id);
        }
      }
      setRows(prev => prev.map(r => ({ ...r, _suggested: false })));
      setMsg('Suggestions enregistrées.');
    } catch { setMsg('Erreur lors de l\'enregistrement des suggestions'); }
    finally { setSaving(false); }
  }

  async function applyMapping() {
    if (!confirm('Appliquer les correspondances à tous les tickets (renseigne la nouvelle catégorie pour les stats) ?')) return;
    setApplying(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/admin/category-mapping/apply', {}, { headers: { Authorization: `Bearer ${token}` } });
      setMsg(`Transposition appliquée : ${res.data.updated} ticket(s) mis à jour.`);
    } catch { setMsg('Erreur lors de l\'application'); }
    finally { setApplying(false); }
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement…</div>;

  const isMapped = (r: CatMapRow) => !r._suggested && r.category_id != null;
  const mappedCount = rows.filter(isMapped).length;
  const displayedRows = onlyUnmapped ? rows.filter(r => !isMapped(r)) : rows;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Transposition des catégories</h3>
          <p style={{ margin: 0, fontSize: 12, color: '#71717a' }}>
            Associez chaque ancienne catégorie GLPI (texte) à une nouvelle catégorie pour les statistiques. {mappedCount}/{rows.length} mappées.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setOnlyUnmapped(v => !v)}
            title="N'afficher que les catégories non mappées"
            style={{ padding: '8px 14px', borderRadius: 8, border: `1px solid ${onlyUnmapped ? '#fbbf24' : '#e2e8f0'}`, background: onlyUnmapped ? '#fffbeb' : '#fff', color: onlyUnmapped ? '#92400e' : '#475569', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
            {onlyUnmapped ? '☑' : '☐'} Non mappées
          </button>
          <button onClick={saveAllSuggestions} disabled={saving} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #c7d2fe', background: '#eef2ff', color: '#4338ca', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
            {saving ? '…' : '✨ Enregistrer les suggestions'}
          </button>
          <button onClick={applyMapping} disabled={applying} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg,#2563eb,#4f46e5)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
            {applying ? '…' : '✅ Appliquer aux tickets'}
          </button>
        </div>
      </div>
      {msg && <div style={{ marginBottom: 12, padding: '8px 12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, color: '#166534', fontSize: 13 }}>{msg}</div>}

      <div style={{ maxHeight: '60vh', overflowY: 'auto', border: '1px solid #f1f5f9', borderRadius: 10 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: '#f8fafc', position: 'sticky', top: 0 }}>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 700, color: '#475569' }}>Ancienne catégorie (GLPI)</th>
              <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 700, color: '#475569', width: 90 }}>Tickets</th>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 700, color: '#475569', width: 320 }}>Nouvelle catégorie</th>
            </tr>
          </thead>
          <tbody>
            {displayedRows.map(r => (
              <tr key={r.old_category} style={{ borderTop: '1px solid #f1f5f9' }}>
                <td style={{ padding: '8px 12px', color: '#1e293b' }}>{r.old_category}</td>
                <td style={{ padding: '8px 12px', textAlign: 'center', color: '#64748b' }}>{r.ticket_count}</td>
                <td style={{ padding: '8px 12px' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <select
                    value={r.category_id ?? ''}
                    onChange={e => saveOne(r.old_category, e.target.value ? parseInt(e.target.value) : null)}
                    style={{ flex: 1, minWidth: 0, padding: '6px 8px', borderRadius: 6, border: `1.5px solid ${r._suggested ? '#c7d2fe' : '#e2e8f0'}`, background: r._suggested ? '#eef2ff' : '#fff', fontSize: 13 }}
                  >
                    <option value="">— Non mappée —</option>
                    {flattenCatsTree(cats).map(c => (
                      <option key={c.id} value={c.id}>
                        {`${'   '.repeat(c.depth)}${c.depth > 0 ? '└ ' : ''}${c.name}`}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => { setPickerFor(r.old_category); setAppSearch(''); }}
                    title="Choisir un logiciel metier (affecte le logiciel au ticket + categorie Logiciels / Metier)"
                    style={{ flexShrink: 0, padding: '6px 10px', borderRadius: 6, border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#15803d', fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    🧩 Logiciel métier
                  </button>
                  </div>
                  {(r.software_name || r._suggested) && (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
                      {r.software_name && (
                        <span style={{ fontSize: 11, fontWeight: 600, color: '#15803d', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12, padding: '1px 8px' }}>🧩 {r.software_name}</span>
                      )}
                      {r._suggested && <span style={{ fontSize: 10, color: '#6366f1', fontWeight: 600 }}>suggestion auto</span>}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {displayedRows.length === 0 && <tr><td colSpan={3} style={{ padding: 30, textAlign: 'center', color: '#cbd5e1' }}>{onlyUnmapped ? 'Toutes les catégories sont mappées 🎉' : 'Aucune ancienne catégorie utilisée.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {/* Picker logiciel métier */}
      {pickerFor && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 20, width: 500, maxWidth: '92%', maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
            <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>Choisir un logiciel métier</h3>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
              « {pickerFor} » → affecte le logiciel aux tickets + catégorie <strong>Logiciels / Métier</strong>
            </div>
            <input autoFocus value={appSearch} onChange={e => setAppSearch(e.target.value)} placeholder="Rechercher un logiciel…"
              style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, marginBottom: 10 }} />
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 360 }}>
              {apps.filter(a => !appSearch || a.name.toLowerCase().includes(appSearch.toLowerCase()) || (a.category_name || '').toLowerCase().includes(appSearch.toLowerCase())).map(a => (
                <div key={a.id} onClick={() => assignSoftware(pickerFor, a)}
                  style={{ padding: '8px 12px', borderRadius: 8, cursor: 'pointer', background: '#f8fafc', border: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: 8 }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#eef2ff')}
                  onMouseLeave={e => (e.currentTarget.style.background = '#f8fafc')}>
                  {a.icon && <img src={a.icon} alt="" style={{ width: 18, height: 18, objectFit: 'contain', borderRadius: 4 }} />}
                  <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#1e293b' }}>{a.name}</span>
                  {a.category_name && <span style={{ fontSize: 11, color: '#94a3b8' }}>{a.category_name}</span>}
                </div>
              ))}
              {apps.length === 0 && <div style={{ color: '#94a3b8', fontSize: 13, padding: 12, textAlign: 'center' }}>Aucun logiciel trouvé dans MagApp</div>}
            </div>
            <button onClick={() => setPickerFor(null)} style={{ marginTop: 12, padding: 8, background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Fermer</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SLA MANAGER (complet)
// ─────────────────────────────────────────────────────────────────────────────
type SlaTab = 'definitions' | 'calendars' | 'breaches';

function SLAManager({ data: initialData, categories, onUpdate: parentOnUpdate }: { data: any[], categories: any[], onUpdate: () => void }) {
  const [subTab, setSubTab] = useState<SlaTab>('definitions');
  const [definitions, setDefinitions] = useState<any[]>(initialData);
  const [calendars, setCalendars] = useState<any[]>([]);
  const [breaches, setBreaches] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setDefinitions(initialData); }, [initialData]);

  useEffect(() => {
    if (subTab === 'definitions') refreshDefinitions();
    if (subTab === 'calendars') loadCalendars();
    if (subTab === 'breaches') loadBreaches();
  }, [subTab]);

  async function loadCalendars() {
    setLoading(true); setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/sla/calendars', { headers: { Authorization: `Bearer ${token}` } });
      setCalendars(res.data);
    } catch (e: any) { setError(e.response?.data?.message || e.message); }
    setLoading(false);
  }

  async function loadBreaches() {
    setLoading(true); setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/dashboard/sla-breaches', { headers: { Authorization: `Bearer ${token}` } });
      setBreaches(res.data);
    } catch (e: any) { setError(e.response?.data?.message || e.message); }
    setLoading(false);
  }

  async function refreshDefinitions() {
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/sla', { headers: { Authorization: `Bearer ${token}` } });
      setDefinitions(res.data);
    } catch (e: any) {
      const msg = e.response?.data?.message || e.message;
      setError(`GET /api/tickets/admin/sla → ${msg}`);
    }
  }

  const subTabs: { key: SlaTab; label: string }[] = [
    { key: 'definitions', label: 'Définitions' },
    { key: 'calendars', label: 'Calendriers' },
    { key: 'breaches', label: 'Dépassements' },
  ];

  return (
    <div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
        {subTabs.map(t => (
          <button key={t.key} onClick={() => setSubTab(t.key)} style={btn(subTab === t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {error && (
        <div style={{ padding: '10px 14px', background: '#fef2f2', color: '#dc2626', borderRadius: 8, fontSize: 13, marginBottom: 16, border: '1px solid #fecaca' }}>
          ⚠️ {error}
        </div>
      )}
      {subTab === 'definitions' && <SLADefinitions data={definitions} categories={categories} onUpdate={refreshDefinitions} />}
      {subTab === 'calendars' && <SLACalendars data={calendars} onUpdate={loadCalendars} loading={loading} />}
      {subTab === 'breaches' && <SLABreaches data={breaches} loading={loading} onRefresh={loadBreaches} />}
    </div>
  );
}

// ── SLA Definitions CRUD ──────────────────────────────────────────
const PRIORITY_OPTIONS = [
  { value: '1', label: '1 - Très basse' },
  { value: '2', label: '2 - Basse' },
  { value: '3', label: '3 - Normale' },
  { value: '4', label: '4 - Haute' },
  { value: '5', label: '5 - Critique' },
];

const IMPACT_OPTIONS = [
  { value: '1', label: '1 - Très faible' },
  { value: '2', label: '2 - Faible' },
  { value: '3', label: '3 - Moyen' },
  { value: '4', label: '4 - Fort' },
  { value: '5', label: '5 - Très fort' },
];

const getPriorityLabel = (v: any) => PRIORITY_OPTIONS.find(o => o.value === String(v))?.label || v || '—';
const getImpactLabel = (v: any) => IMPACT_OPTIONS.find(o => o.value === String(v))?.label || v || '—';

function SLADefinitions({ data, categories, onUpdate }: { data: any[], categories: any[], onUpdate: () => void }) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', priority: '', impact: '', match_operator: 'AND', first_response_min: '', resolution_min: '', type: '', category_id: '', is_active: true });

  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };

  function resetForm() { setForm({ name: '', description: '', priority: '', impact: '', match_operator: 'AND', first_response_min: '', resolution_min: '', type: '', category_id: '', is_active: true }); }

  async function create() {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      await axios.post('/api/tickets/admin/sla', {
        name: form.name, description: form.description,
        priority: form.priority ? parseInt(form.priority) : null,
        impact: form.impact ? parseInt(form.impact) : null,
        match_operator: form.match_operator,
        first_response_min: form.first_response_min ? parseInt(form.first_response_min) : null,
        resolution_min: form.resolution_min ? parseInt(form.resolution_min) : null,
        type: form.type || null,
        category_id: form.category_id ? parseInt(form.category_id) : null,
      }, { headers: h });
      setShowCreate(false);
      resetForm();
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setSaving(false);
  }

  function startEdit(s: any) {
    setEditingId(s.id);
    setForm({
      name: s.name || '', description: s.description || '',
      priority: s.priority?.toString() || '',
      impact: s.impact?.toString() || '',
      match_operator: s.match_operator || 'AND',
      first_response_min: s.first_response_min?.toString() || '',
      resolution_min: s.resolution_min?.toString() || '',
      type: s.type || '',
      category_id: s.category_id?.toString() || '',
      is_active: s.is_active !== false,
    });
  }

  async function saveEdit() {
    if (!editingId || !form.name.trim()) return;
    setSaving(true);
    try {
      await axios.put(`/api/tickets/admin/sla/${editingId}`, {
        name: form.name, description: form.description,
        priority: form.priority ? parseInt(form.priority) : null,
        impact: form.impact ? parseInt(form.impact) : null,
        match_operator: form.match_operator,
        first_response_min: form.first_response_min ? parseInt(form.first_response_min) : null,
        resolution_min: form.resolution_min ? parseInt(form.resolution_min) : null,
        type: form.type || null,
        category_id: form.category_id ? parseInt(form.category_id) : null,
        is_active: form.is_active,
      }, { headers: h });
      setEditingId(null);
      resetForm();
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setSaving(false);
  }

  async function toggleActive(s: any) {
    try {
      await axios.put(`/api/tickets/admin/sla/${s.id}`, { is_active: !s.is_active }, { headers: h });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function remove(s: any) {
    if (!confirm(`Désactiver « ${s.name} » ?`)) return;
    try {
      await axios.delete(`/api/tickets/admin/sla/${s.id}`, { headers: h });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  const select = (val: string, set: (v: string) => void, options: { value: string; label: string }[], placeholder = '—') => (
    <select value={val} onChange={e => set(e.target.value)}
      style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, background: '#fff' }}>
      <option value="">{placeholder}</option>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );

  const inputStyle: React.CSSProperties = { padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, width: '100%', boxSizing: 'border-box' };

  const input = (val: string, set: (v: string) => void, extra?: any) => {
    const { style, ...rest } = extra || {};
    return <input value={val} onChange={e => set(e.target.value)} style={{ ...inputStyle, ...(style || {}) }} {...rest} />;
  };

  const catOptions = categories
    .filter((c: any) => !c.parent_id)
    .sort((a: any, b: any) => a.name.localeCompare(b.name))
    .map((c: any) => ({ value: String(c.id), label: c.name }));

  const getCatName = (id: any) => categories.find((c: any) => c.id === id)?.name || '—';

  // Tableau de conversion : jours ouvrés ↔ minutes (8 h/j = 480 min, Lun-Ven)
  const CONVERSION_ROWS = [
    { label: '1 j',         min: 480 },
    { label: '2 j',         min: 960 },
    { label: '3 j',         min: 1440 },
    { label: '5 j (1 sem)', min: 2400 },
    { label: '10 j (2 sem)',min: 4800 },
    { label: '15 j (3 sem)',min: 7200 },
    { label: '20 j (1 mois)',min: 9600 },
    { label: '33 j',        min: 15840 },
    { label: '40 j',        min: 19200 },
    { label: '60 j (3 mois)',min: 28800 },
  ];

  return (
    <div>
      {/* Aide : tableau de conversion jours ouvrés ↔ minutes */}
      <details style={{ marginBottom: 14 }}>
        <summary style={{ fontSize: 12, color: '#6366f1', cursor: 'pointer', fontWeight: 600, userSelect: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          📐 Aide — Conversion jours ouvrés → minutes (8 h/j, Lun-Ven)
        </summary>
        <div style={{ marginTop: 8, display: 'inline-block', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: '#eef2ff' }}>
                <th style={{ padding: '6px 14px', textAlign: 'left', color: '#4338ca', fontWeight: 700, borderBottom: '1px solid #c7d2fe' }}>Jours ouvrés</th>
                <th style={{ padding: '6px 14px', textAlign: 'right', color: '#4338ca', fontWeight: 700, borderBottom: '1px solid #c7d2fe' }}>Minutes à saisir</th>
                <th style={{ padding: '6px 14px', textAlign: 'right', color: '#4338ca', fontWeight: 700, borderBottom: '1px solid #c7d2fe' }}>Heures</th>
              </tr>
            </thead>
            <tbody>
              {CONVERSION_ROWS.map((r, i) => (
                <tr key={r.min} style={{ background: i % 2 === 0 ? '#fff' : '#f8fafc' }}>
                  <td style={{ padding: '5px 14px', color: '#374151', fontWeight: 500 }}>{r.label}</td>
                  <td style={{ padding: '5px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#6366f1' }}>{r.min.toLocaleString('fr-FR')}</td>
                  <td style={{ padding: '5px 14px', textAlign: 'right', color: '#64748b' }}>{(r.min / 60).toFixed(0)} h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Définitions SLA</h3>
        <div style={{ display: 'flex', gap: 6 }}>
          <button onClick={onUpdate} title="Rafraîchir"
            style={{ padding: '8px 12px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
            ⟳
          </button>
          <button onClick={() => setShowCreate(true)}
            style={{ padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
            + Nouveau SLA
          </button>
        </div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ borderBottom: '2px solid #e2e8f0', background: '#f8fafc' }}>
            <th style={{ padding: 10, textAlign: 'left', minWidth: 160 }}>Nom</th>
            <th style={{ padding: 10, textAlign: 'center', width: 60 }}>Priorité</th>
            <th style={{ padding: 10, textAlign: 'center', width: 48 }}>ET/OU</th>
            <th style={{ padding: 10, textAlign: 'center', width: 60 }}>Impact</th>
            <th style={{ padding: 10, textAlign: 'center', width: 110 }}>1ère réponse</th>
            <th style={{ padding: 10, textAlign: 'center', width: 110 }}>Résolution</th>
            <th style={{ padding: 10, textAlign: 'center', width: 80 }}>Type</th>
            <th style={{ padding: 10, textAlign: 'center', width: 80 }}>Catégorie</th>
            <th style={{ padding: 10, textAlign: 'center', width: 60 }}>Actif</th>
            <th style={{ padding: 10, textAlign: 'center', width: 90 }}></th>
          </tr>
        </thead>
        <tbody>
          {showCreate && (
            <tr style={{ borderBottom: '1px solid #dbeafe', background: '#eff6ff' }}>
              <td style={{ padding: 8 }}>{input(form.name, v => setForm(f => ({ ...f, name: v })), { placeholder: 'Nom du SLA' })}</td>
              <td style={{ padding: 8 }}>{select(form.priority, v => setForm(f => ({ ...f, priority: v })), PRIORITY_OPTIONS)}</td>
              <td style={{ padding: 8, textAlign: 'center' }}>
                <select value={form.match_operator} onChange={e => setForm(f => ({ ...f, match_operator: e.target.value }))}
                  style={{ padding: '4px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 11, width: '100%', background: '#fff', textAlign: 'center', fontWeight: 700, color: '#6366f1' }}>
                  <option value="AND">ET</option>
                  <option value="OR">OU</option>
                </select>
              </td>
              <td style={{ padding: 8 }}>{select(form.impact, v => setForm(f => ({ ...f, impact: v })), IMPACT_OPTIONS)}</td>
              <td style={{ padding: 8 }}>{input(form.first_response_min, v => setForm(f => ({ ...f, first_response_min: v })), { placeholder: 'min', style: { textAlign:'center', width: '100%' } })}</td>
              <td style={{ padding: 8 }}>{input(form.resolution_min, v => setForm(f => ({ ...f, resolution_min: v })), { placeholder: 'min', style: { textAlign:'center', width: '100%' } })}</td>
              <td style={{ padding: 8 }}>
                <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
                  style={{ padding: '6px 6px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 12, width: '100%', background: '#fff' }}>
                  <option value="">—</option>
                  <option value="1">Incident</option>
                  <option value="2">Demande</option>
                </select>
              </td>
              <td style={{ padding: 8 }}>{select(form.category_id, v => setForm(f => ({ ...f, category_id: v })), catOptions)}</td>
              <td style={{ padding: 8, textAlign: 'center' }}>
                <input type="checkbox" checked={form.is_active} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} />
              </td>
              <td style={{ padding: 8, textAlign: 'center' }}>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button onClick={create} disabled={saving}
                    style={{ padding: '5px 10px', background: '#22c55e', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>✓</button>
                  <button onClick={() => { setShowCreate(false); resetForm(); }}
                    style={{ padding: '5px 10px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>✕</button>
                </div>
              </td>
            </tr>
          )}
          {data.map(s => {
            const isEditing = editingId === s.id;
            return (
              <tr key={s.id} style={{ borderBottom: '1px solid #f1f5f9', background: isEditing ? '#fffbeb' : undefined }}>
                {isEditing ? (
                  <>
                    <td style={{ padding: 8 }}>{input(form.name, v => setForm(f => ({ ...f, name: v })))}</td>
                    <td style={{ padding: 8, textAlign: 'center' }}>{select(form.priority, v => setForm(f => ({ ...f, priority: v })), PRIORITY_OPTIONS)}</td>
                    <td style={{ padding: 8, textAlign: 'center' }}>
                      <select value={form.match_operator} onChange={e => setForm(f => ({ ...f, match_operator: e.target.value }))}
                        style={{ padding: '4px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 11, width: '100%', background: '#fff', textAlign: 'center', fontWeight: 700, color: '#6366f1' }}>
                        <option value="AND">ET</option>
                        <option value="OR">OU</option>
                      </select>
                    </td>
                    <td style={{ padding: 8, textAlign: 'center' }}>{select(form.impact, v => setForm(f => ({ ...f, impact: v })), IMPACT_OPTIONS)}</td>
                    <td style={{ padding: 8, textAlign: 'center' }}>{input(form.first_response_min, v => setForm(f => ({ ...f, first_response_min: v })), { style: { textAlign:'center', width: '100%' } })}</td>
                    <td style={{ padding: 8, textAlign: 'center' }}>{input(form.resolution_min, v => setForm(f => ({ ...f, resolution_min: v })), { style: { textAlign:'center', width: '100%' } })}</td>
                    <td style={{ padding: 8, textAlign: 'center' }}>
                      <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
                        style={{ padding: '4px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 11, background: '#fff' }}>
                        <option value="">—</option>
                        <option value="1">Incident</option>
                        <option value="2">Demande</option>
                      </select>
                    </td>
                    <td style={{ padding: 8, textAlign: 'center' }}>{select(form.category_id, v => setForm(f => ({ ...f, category_id: v })), catOptions)}</td>
                    <td style={{ padding: 8, textAlign: 'center' }}>
                      <input type="checkbox" checked={form.is_active} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} />
                    </td>
                    <td style={{ padding: 8, textAlign: 'center' }}>
                      <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                        <button onClick={saveEdit} disabled={saving}
                          style={{ padding: '4px 8px', background: '#22c55e', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 11 }}>✓</button>
                        <button onClick={() => setEditingId(null)}
                          style={{ padding: '4px 8px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 11 }}>✕</button>
                      </div>
                    </td>
                  </>
                ) : (
                  <>
                    <td style={{ padding: 10, fontWeight: 500 }}>{s.name}</td>
                    <td style={{ padding: 10, textAlign: 'center' }}>
                      {s.priority ? <span style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600 }}>{getPriorityLabel(s.priority)}</span> : '—'}
                    </td>
                    <td style={{ padding: 10, textAlign: 'center' }}>
                      {s.priority || s.impact ? (
                        <span style={{ fontSize: 11, fontWeight: 700, color: s.match_operator === 'OR' ? '#f59e0b' : '#6366f1' }}>
                          {s.match_operator === 'OR' ? 'OU' : 'ET'}
                        </span>
                      ) : '—'}
                    </td>
                    <td style={{ padding: 10, textAlign: 'center' }}>
                      {s.impact ? <span style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600 }}>{getImpactLabel(s.impact)}</span> : '—'}
                    </td>
                    <td style={{ padding: 10, textAlign: 'center' }}>{s.first_response_min ? `${s.first_response_min} min` : '—'}</td>
                    <td style={{ padding: 10, textAlign: 'center' }}>{s.resolution_min ? `${(s.resolution_min / 60).toFixed(1)}h` : '—'}</td>
                    <td style={{ padding: 10, textAlign: 'center' }}>{s.type === '1' ? 'Incident' : s.type === '2' ? 'Demande' : '—'}</td>
                    <td style={{ padding: 10, textAlign: 'center' }}>{s.category_id ? <span style={{ background: '#e0f2fe', padding: '2px 6px', borderRadius: 4, fontSize: 11 }}>{getCatName(s.category_id)}</span> : '—'}</td>
                    <td style={{ padding: 10, textAlign: 'center' }}>
                      <span onClick={() => toggleActive(s)} style={{ cursor: 'pointer', color: s.is_active ? '#22c55e' : '#ef4444', fontWeight: 600, userSelect: 'none' }}>
                        {s.is_active ? '✓ Oui' : '✕ Non'}
                      </span>
                    </td>
                    <td style={{ padding: 10, textAlign: 'center' }}>
                      <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                        <button onClick={() => startEdit(s)}
                          style={{ padding: '4px 10px', background: '#f59e0b', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>✎</button>
                        <button onClick={() => remove(s)}
                          style={{ padding: '4px 10px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>🗑</button>
                      </div>
                    </td>
                  </>
                )}
              </tr>
            );
          })}
          {data.length === 0 && !showCreate && (
            <tr><td colSpan={10} style={{ padding: 30, textAlign: 'center', color: '#94a3b8' }}>Aucune définition SLA</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ── SLA Calendars (CRUD : calendriers, plages horaires, jours fériés) ─────────
const COMMON_TIMEZONES = ['Europe/Paris', 'Europe/London', 'Europe/Brussels', 'Europe/Zurich', 'America/Martinique', 'America/Guadeloupe', 'Indian/Reunion', 'America/New_York', 'UTC'];

function SLACalendars({ data, onUpdate, loading }: { data: any[], onUpdate: () => void, loading: boolean }) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [tz, setTz] = useState('Europe/Paris');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTz, setEditTz] = useState('');
  // Plage horaire : ajout (hourId = null) ou modification d'une plage existante
  const [slotForm, setSlotForm] = useState<{ calId: number; hourId: number | null } | null>(null);
  const [hourDay, setHourDay] = useState('1');
  const [hourStart, setHourStart] = useState('08:00');
  const [hourEnd, setHourEnd] = useState('12:00');
  // Jour férié
  const [holidayFor, setHolidayFor] = useState<number | null>(null);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayLabel, setHolidayLabel] = useState('');

  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };
  const base = '/api/tickets/admin/sla/calendars';

  const DAY_LABELS = ['', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  const fail = (e: any) => alert(e.response?.data?.message || 'Erreur');
  const btn = (bg: string, color = '#fff'): React.CSSProperties => ({ padding: '4px 10px', background: bg, color, border: 'none', borderRadius: 4, fontSize: 11, cursor: 'pointer', fontWeight: 600 });
  const input: React.CSSProperties = { padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 };

  async function create() {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await axios.post(base, { name, description: desc, timezone: tz }, { headers: h });
      setName(''); setDesc(''); setTz('Europe/Paris');
      setShowCreate(false);
      onUpdate();
    } catch (e: any) { fail(e); }
    setSaving(false);
  }

  function startEdit(c: any) {
    setEditingId(c.id);
    setEditName(c.name || '');
    setEditDesc(c.description || '');
    setEditTz(c.timezone || 'Europe/Paris');
  }

  async function saveEdit() {
    if (!editingId || !editName.trim()) return;
    setSaving(true);
    try {
      await axios.put(`${base}/${editingId}`, { name: editName, description: editDesc, timezone: editTz }, { headers: h });
      setEditingId(null);
      onUpdate();
    } catch (e: any) { fail(e); }
    setSaving(false);
  }

  async function setDefault(c: any) {
    try { await axios.put(`${base}/${c.id}/default`, {}, { headers: h }); onUpdate(); } catch (e: any) { fail(e); }
  }

  async function duplicate(c: any) {
    const nm = window.prompt('Nom du nouveau calendrier', `${c.name} (copie)`);
    if (!nm || !nm.trim()) return;
    try { await axios.post(`${base}/${c.id}/duplicate`, { name: nm }, { headers: h }); onUpdate(); } catch (e: any) { fail(e); }
  }

  async function remove(c: any) {
    if (!window.confirm(`Supprimer le calendrier « ${c.name} » (plages horaires et jours fériés compris) ?`)) return;
    try { await axios.delete(`${base}/${c.id}`, { headers: h }); onUpdate(); } catch (e: any) { fail(e); }
  }

  function openSlotForm(calId: number, slot?: any) {
    setSlotForm({ calId, hourId: slot ? slot.id : null });
    setHourDay(slot ? String(slot.day_of_week) : '1');
    setHourStart(slot ? String(slot.start_time).substring(0, 5) : '08:00');
    setHourEnd(slot ? String(slot.end_time).substring(0, 5) : '12:00');
  }

  async function saveSlot() {
    if (!slotForm) return;
    setSaving(true);
    try {
      const body = { day_of_week: parseInt(hourDay), start_time: hourStart, end_time: hourEnd };
      if (slotForm.hourId) await axios.put(`${base}/${slotForm.calId}/hours/${slotForm.hourId}`, body, { headers: h });
      else await axios.post(`${base}/${slotForm.calId}/hours`, body, { headers: h });
      setSlotForm(null);
      onUpdate();
    } catch (e: any) { fail(e); }
    setSaving(false);
  }

  async function deleteHour(calendarId: number, hourId: number) {
    if (!confirm('Supprimer cette plage horaire ?')) return;
    try { await axios.delete(`${base}/${calendarId}/hours/${hourId}`, { headers: h }); onUpdate(); } catch (e: any) { fail(e); }
  }

  async function addHoliday(calId: number) {
    if (!holidayDate || !holidayLabel.trim()) return;
    setSaving(true);
    try {
      await axios.post(`${base}/${calId}/holidays`, { holiday_date: holidayDate, label: holidayLabel }, { headers: h });
      setHolidayFor(null); setHolidayDate(''); setHolidayLabel('');
      onUpdate();
    } catch (e: any) { fail(e); }
    setSaving(false);
  }

  async function deleteHoliday(calId: number, holidayId: number) {
    try { await axios.delete(`${base}/${calId}/holidays/${holidayId}`, { headers: h }); onUpdate(); } catch (e: any) { fail(e); }
  }

  const fmtDate = (d: string) => new Date(`${String(d).substring(0, 10)}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  const tzList = (
    <datalist id="sla-timezones">{COMMON_TIMEZONES.map(z => <option key={z} value={z} />)}</datalist>
  );

  return (
    <div>
      {tzList}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Calendriers SLA</h3>
        <button onClick={() => setShowCreate(true)}
          style={{ padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          + Nouveau calendrier
        </button>
      </div>

      {showCreate && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, padding: 12, background: '#eff6ff', borderRadius: 8, border: '1px solid #dbeafe', flexWrap: 'wrap' }}>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Nom du calendrier" style={{ ...input, flex: '1 1 200px' }} />
          <input value={desc} onChange={e => setDesc(e.target.value)} placeholder="Description (facultatif)" style={{ ...input, flex: '2 1 240px' }} />
          <input value={tz} onChange={e => setTz(e.target.value)} list="sla-timezones" placeholder="Fuseau" style={{ ...input, width: 170 }} />
          <button onClick={create} disabled={saving}
            style={{ padding: '8px 16px', background: saving ? '#94a3b8' : '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
            {saving ? '...' : 'Créer'}
          </button>
          <button onClick={() => { setShowCreate(false); setName(''); setDesc(''); }}
            style={{ padding: '8px 16px', background: '#e2e8f0', color: '#475569', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Annuler</button>
        </div>
      )}

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {data.map(c => {
            const blockers: string[] = [];
            if (c.is_default) blockers.push('calendrier par défaut');
            if (c.sla_count > 0) blockers.push(`${c.sla_count} SLA`);
            if (c.used_by_live) blockers.push('chat live');
            return (
              <div key={c.id} style={{ padding: 16, border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc' }}>
                {editingId === c.id ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <input value={editName} onChange={e => setEditName(e.target.value)} placeholder="Nom" style={input} />
                    <input value={editDesc} onChange={e => setEditDesc(e.target.value)} placeholder="Description" style={input} />
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b' }}>Fuseau :</span>
                      <input value={editTz} onChange={e => setEditTz(e.target.value)} list="sla-timezones"
                        style={{ flex: 1, padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 12 }} />
                    </div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <button onClick={() => setEditingId(null)}
                        style={{ padding: '6px 14px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12 }}>Annuler</button>
                      <button onClick={saveEdit} disabled={saving}
                        style={{ padding: '6px 14px', border: 'none', borderRadius: 6, background: saving ? '#94a3b8' : '#6366f1', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 12 }}>
                        {saving ? '...' : 'Enregistrer'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{c.name}</div>
                        <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                          {c.description || '—'} · {c.timezone || 'Europe/Paris'}
                          {c.is_default && <span style={{ marginLeft: 8, color: '#6366f1', fontWeight: 600 }}>Défaut</span>}
                          {c.used_by_live && <span style={{ marginLeft: 8, color: '#059669', fontWeight: 600 }}>Pilote le chat live</span>}
                          {c.sla_count > 0 && <span style={{ marginLeft: 8, color: '#0369a1' }}>{c.sla_count} SLA</span>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button onClick={() => startEdit(c)} style={btn('#f59e0b')}>✎ Modifier</button>
                        {!c.is_default && <button onClick={() => setDefault(c)} style={btn('#6366f1')} title="Utiliser ce calendrier par défaut">★ Par défaut</button>}
                        <button onClick={() => duplicate(c)} style={btn('#0ea5e9')} title="Dupliquer avec ses plages horaires et jours fériés">⧉ Dupliquer</button>
                        <button onClick={() => remove(c)} disabled={blockers.length > 0} style={{ ...btn(blockers.length ? '#e2e8f0' : '#ef4444', blockers.length ? '#94a3b8' : '#fff'), cursor: blockers.length ? 'not-allowed' : 'pointer' }}
                          title={blockers.length ? `Suppression impossible : ${blockers.join(', ')}` : 'Supprimer le calendrier'}>🗑 Supprimer</button>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                      {(c.hours || []).map((hSlot: any) => (
                        <span key={hSlot.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', background: '#eef2ff', color: '#6366f1', borderRadius: 6, fontSize: 12 }}>
                          <span onClick={() => openSlotForm(c.id, hSlot)} style={{ cursor: 'pointer' }} title="Modifier cette plage">
                            {DAY_LABELS[hSlot.day_of_week] || `J${hSlot.day_of_week}`} {hSlot.start_time?.substring(0, 5)}-{hSlot.end_time?.substring(0, 5)}
                          </span>
                          <button onClick={() => deleteHour(c.id, hSlot.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', fontSize: 14, padding: 0, marginLeft: 2, lineHeight: 1 }}>×</button>
                        </span>
                      ))}
                      {(c.hours || []).length === 0 && <span style={{ fontSize: 12, color: '#94a3b8' }}>Aucune plage horaire : le calendrier est toujours fermé.</span>}
                    </div>

                    {slotForm?.calId === c.id ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: 8, background: '#fff', borderRadius: 6, border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, color: '#64748b' }}>{slotForm?.hourId ? 'Modifier la plage' : 'Nouvelle plage'}</span>
                        <select value={hourDay} onChange={e => setHourDay(e.target.value)}
                          style={{ padding: '4px 6px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 12, background: '#fff' }}>
                          {[1, 2, 3, 4, 5, 6, 7].map(d => <option key={d} value={d}>{DAY_LABELS[d]}</option>)}
                        </select>
                        <input type="time" value={hourStart} onChange={e => setHourStart(e.target.value)} style={{ padding: '4px 6px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 12 }} />
                        <span style={{ fontSize: 12, color: '#94a3b8' }}>-</span>
                        <input type="time" value={hourEnd} onChange={e => setHourEnd(e.target.value)} style={{ padding: '4px 6px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 12 }} />
                        <button onClick={saveSlot} disabled={saving} style={btn('#22c55e')}>{slotForm?.hourId ? 'Enregistrer' : '+'}</button>
                        <button onClick={() => setSlotForm(null)} style={btn('#e2e8f0', '#475569')}>✕</button>
                      </div>
                    ) : (
                      <button onClick={() => openSlotForm(c.id)} style={{ padding: '4px 10px', background: 'none', border: '1px dashed #cbd5e1', borderRadius: 6, cursor: 'pointer', fontSize: 12, color: '#64748b' }}>
                        + Ajouter une plage horaire
                      </button>
                    )}

                    {/* Jours fériés / fermetures exceptionnelles */}
                    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed #e2e8f0' }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 6 }}>Jours fériés / fermetures (calendrier fermé ces jours-là)</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                        {(c.holidays || []).map((hd: any) => (
                          <span key={hd.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', background: '#fef3c7', color: '#92400e', borderRadius: 6, fontSize: 12 }}>
                            {fmtDate(hd.holiday_date)} — {hd.label}
                            <button onClick={() => deleteHoliday(c.id, hd.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', fontSize: 14, padding: 0, marginLeft: 2, lineHeight: 1 }}>×</button>
                          </span>
                        ))}
                        {(c.holidays || []).length === 0 && <span style={{ fontSize: 12, color: '#94a3b8' }}>Aucun jour férié.</span>}
                      </div>
                      {holidayFor === c.id ? (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                          <input type="date" value={holidayDate} onChange={e => setHolidayDate(e.target.value)} style={{ padding: '4px 6px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 12 }} />
                          <input value={holidayLabel} onChange={e => setHolidayLabel(e.target.value)} placeholder="Libellé (ex. Noël)" style={{ padding: '4px 8px', border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 12, width: 200 }} />
                          <button onClick={() => addHoliday(c.id)} disabled={saving} style={btn('#22c55e')}>+</button>
                          <button onClick={() => setHolidayFor(null)} style={btn('#e2e8f0', '#475569')}>✕</button>
                        </div>
                      ) : (
                        <button onClick={() => { setHolidayFor(c.id); setHolidayDate(''); setHolidayLabel(''); }}
                          style={{ padding: '4px 10px', background: 'none', border: '1px dashed #cbd5e1', borderRadius: 6, cursor: 'pointer', fontSize: 12, color: '#64748b' }}>
                          + Ajouter un jour férié
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
          {data.length === 0 && !loading && (
            <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Aucun calendrier</div>
          )}
        </div>
      )}
    </div>
  );
}

// ── SLA Breaches ────────────────────────────────────────────────────
function SLABreaches({ data, loading, onRefresh }: { data: any[], loading: boolean, onRefresh: () => void }) {
  const [slaChecking, setSlaChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const STATUS_LABELS: Record<string, { label: string; color: string; bg: string }> = {
    warning: { label: 'Alerte', color: '#f59e0b', bg: '#fffbeb' },
    breached: { label: 'Dépassé', color: '#ef4444', bg: '#fef2f2' },
  };
  const BREACH_LABELS: Record<string, string> = {
    first_response: '1ère réponse',
    resolution: 'Résolution',
  };

  async function handleCheckSla() {
    setSlaChecking(true);
    setCheckMsg(null);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/admin/sla/check', {}, { headers: { Authorization: `Bearer ${token}` } });
      setCheckMsg(`✅ ${res.data.message} (${res.data.breaches} dépassement(s))`);
      onRefresh();
    } catch (e: any) {
      setCheckMsg(`❌ Erreur : ${e.response?.data?.message || e.message}`);
    }
    setSlaChecking(false);
  }

  async function handleResetSla() {
    if (!confirm('Réinitialiser tous les SLA ?\n\nLes statuts SLA existants seront purgés, puis recalculés uniquement pour les définitions ACTIVES.')) return;
    setSlaChecking(true);
    setCheckMsg(null);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/admin/sla/reset', {}, { headers: { Authorization: `Bearer ${token}` } });
      setCheckMsg(`✅ ${res.data.message} — ${res.data.purged} purgé(s), ${res.data.breaches} dépassement(s) actif(s)`);
      onRefresh();
    } catch (e: any) {
      setCheckMsg(`❌ Erreur : ${e.response?.data?.message || e.message}`);
    }
    setSlaChecking(false);
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Dépassements SLA actifs</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={handleResetSla}
            disabled={slaChecking}
            title="Purge les statuts SLA existants puis recalcule pour les définitions actives"
            style={{
              padding: '8px 16px', background: '#fff', color: '#dc2626',
              border: '1px solid #fecaca', borderRadius: 6,
              cursor: 'pointer', fontWeight: 600, fontSize: 13,
              display: 'flex', alignItems: 'center', gap: 6, opacity: slaChecking ? 0.7 : 1,
            }}
          >
            ♻️ Réinitialiser les SLA
          </button>
          <button
            onClick={handleCheckSla}
            disabled={slaChecking}
            style={{
              padding: '8px 16px',
              background: slaChecking ? '#a5b4fc' : '#6366f1',
              color: '#fff', border: 'none', borderRadius: 6,
              cursor: 'pointer', fontWeight: 600, fontSize: 13,
              display: 'flex', alignItems: 'center', gap: 6,
              opacity: slaChecking ? 0.7 : 1,
            }}
          >
            {slaChecking ? '⏳ Vérification…' : '🔍 Vérifier les SLA maintenant'}
          </button>
        </div>
      </div>
      {checkMsg && (
        <div style={{ marginBottom: 12, padding: '8px 12px', background: checkMsg.startsWith('✅') ? '#f0fdf4' : '#fef2f2', border: `1px solid ${checkMsg.startsWith('✅') ? '#bbf7d0' : '#fecaca'}`, borderRadius: 8, fontSize: 13, color: checkMsg.startsWith('✅') ? '#166534' : '#dc2626' }}>
          {checkMsg}
        </div>
      )}
      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {data.map(s => {
            const st = STATUS_LABELS[s.sla_status] || { label: s.sla_status, color: '#64748b', bg: '#f1f5f9' };
            return (
              <div key={s.id} style={{ padding: 12, border: '1px solid #e2e8f0', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ padding: '4px 10px', borderRadius: 20, fontSize: 12, fontWeight: 600, background: st.bg, color: st.color, whiteSpace: 'nowrap' }}>
                  {st.label}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    <a href={`/tickets/${s.glpi_id}`} style={{ color: '#6366f1', textDecoration: 'none' }}>#{s.glpi_id}</a>
                    {' — '}{s.title}
                  </div>
                  <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                    <span style={{ fontWeight: 500, color: '#ef4444' }}>{s.sla_name}</span>
                    {' · '}
                    <span style={{ fontWeight: 500, color: s.breach_type === 'first_response' ? '#dc2626' : s.breach_type === 'resolution' ? '#ea580c' : '#64748b' }}>
                      {BREACH_LABELS[s.breach_type] || s.breach_type}
                    </span>
                    {' · Statut: '}{s.status_label || `#${s.status}`}
                    {s.first_response_target && (
                      <span style={{ color: s.breach_type === 'first_response' ? '#dc2626' : undefined, fontWeight: s.breach_type === 'first_response' ? 600 : undefined }}>
                        {' · 1ère réponse: '}{new Date(s.first_response_target).toLocaleString('fr-FR')}
                      </span>
                    )}
                    {s.resolution_target && (
                      <span style={{ color: s.breach_type === 'resolution' ? '#ea580c' : undefined, fontWeight: s.breach_type === 'resolution' ? 600 : undefined }}>
                        {' · Résolution: '}{new Date(s.resolution_target).toLocaleString('fr-FR')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {data.length === 0 && (
            <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8', fontSize: 14 }}>
              ✅ Aucun dépassement SLA en cours
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// JOURNAL TAB
// ─────────────────────────────────────────────────────────────────────────────
function JournalTab() {
  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 100;
  const [filterAction, setFilterAction] = useState('');
  const [filterTicket, setFilterTicket] = useState('');

  useEffect(() => { loadJournal(); }, [page]);

  async function loadJournal() {
    setLoading(true);
    try {
      let offset = page * PAGE_SIZE;
      let url = `/api/tickets/admin/journal?limit=${PAGE_SIZE}&offset=${offset}`;
      const res = await axios.get(url, { headers: h });
      setRows(res.data.rows || []);
      setTotal(res.data.total || 0);
    } catch (e) { console.error(e); }
    setLoading(false);
  }

  const filtered = rows.filter(r => {
    if (filterAction && !(r.action || '').toLowerCase().includes(filterAction.toLowerCase())) return false;
    if (filterTicket && !String(r.ticket_id).includes(filterTicket) && !(r.ticket_title || '').toLowerCase().includes(filterTicket.toLowerCase())) return false;
    return true;
  });

  function formatAction(action: string): { label: string; color: string; icon: string } {
    switch (action) {
      case 'created': return { label: 'Créé', color: '#6366f1', icon: '✦' };
      case 'status_changed': return { label: 'Statut modifié', color: '#f59e0b', icon: '↻' };
      case 'assigned': return { label: 'Assigné', color: '#3b82f6', icon: '👤' };
      case 'assigned_group': return { label: 'Assigné (groupe)', color: '#3b82f6', icon: '👥' };
      case 'requester_changed': return { label: 'Demandeur modifié', color: '#8b5cf6', icon: '👤' };
      case 'priority_changed': return { label: 'Priorité modifiée', color: '#ef4444', icon: '🔺' };
      case 'type_changed': return { label: 'Type modifié', color: '#8b5cf6', icon: '📋' };
      case 'category_changed': return { label: 'Catégorie modifiée', color: '#14b8a6', icon: '📁' };
      case 'set_vip': return { label: 'VIP activé', color: '#d97706', icon: '⭐' };
      case 'tag_added': return { label: 'Tag ajouté', color: '#6366f1', icon: '🏷' };
      case 'comment_added': return { label: 'Commentaire', color: '#22c55e', icon: '💬' };
      case 'closed': return { label: 'Fermé', color: '#64748b', icon: '✓' };
      default: return { label: action, color: '#64748b', icon: '•' };
    }
  }

  function formatFieldLabel(field: string): string {
    const map: Record<string, string> = {
      status: 'Statut', priority: 'Priorité', type: 'Type', category_id: 'Catégorie',
      technician_id: 'Technicien', group_id: 'Groupe', is_vip: 'VIP', tag: 'Tag',
      demandeur: 'Demandeur', email_demandeur: 'Email demandeur',
    };
    return map[field] || field;
  }

  const STATUS_MAP: Record<string, string> = {
    '1': 'Nouveau', '2': 'En cours (attribué)', '3': 'En cours (planifié)', '4': 'En attente', '5': 'Résolu', '6': 'Clos', '8': 'Rejeté',
  };

  const PRIORITY_MAP: Record<string, string> = {
    '1': 'Très basse', '2': 'Basse', '3': 'Moyenne', '4': 'Haute', '5': 'Très haute',
  };

  function formatValue(field: string, val: string): string {
    if (field === 'status') return STATUS_MAP[val] || val;
    if (field === 'priority') return PRIORITY_MAP[val] || val;
    return val;
  }

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div>
      <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>📜 Journal des tickets</h3>
      <p style={{ margin: '0 0 16px', fontSize: 12, color: '#64748b' }}>
        Historique séquentiel de toutes les actions sur les tickets ({total} entrées)
      </p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input value={filterAction} onChange={e => setFilterAction(e.target.value)} placeholder="Filtrer par action..."
          style={{ flex: 1, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
        <input value={filterTicket} onChange={e => setFilterTicket(e.target.value)} placeholder="Filtrer par ticket (# ou titre)..."
          style={{ flex: 1, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8' }}>Chargement...</div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8', fontSize: 13 }}>Aucune entrée</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
          {filtered.map(r => {
            const a = formatAction(r.action);
            const isAuto = !r.user_id || r.user_name === 'Système';
            return (
              <div key={r.id} style={{ display: 'flex', gap: 12, padding: '10px 0', borderBottom: '1px solid #f1f5f9', alignItems: 'flex-start' }}>
                <div style={{ width: 32, textAlign: 'center', flexShrink: 0, fontSize: 16, paddingTop: 2 }}>{a.icon}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: a.color }}>{a.label}</span>
                    <span style={{ fontSize: 12, color: '#6366f1', cursor: 'pointer' }} title={r.ticket_title}>
                      #{r.ticket_id}
                    </span>
                    {r.ticket_title && <span style={{ fontSize: 12, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 300 }}>{r.ticket_title}</span>}
                  </div>
                  {(r.field_name || r.comment) && (
                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                      {r.field_name && (
                        <>
                          <span style={{ fontWeight: 600 }}>{formatFieldLabel(r.field_name)}</span>
                          {r.old_value !== null && r.old_value !== '' && <span> : {formatValue(r.field_name, r.old_value)}</span>}
                          {r.new_value !== null && r.new_value !== '' && <span> → <strong>{formatValue(r.field_name, r.new_value)}</strong></span>}
                        </>
                      )}
                      {r.comment && <span> — {r.comment}</span>}
                    </div>
                  )}
                </div>
                <div style={{ flexShrink: 0, textAlign: 'right', minWidth: 120 }}>
                  <div style={{ fontSize: 12, color: '#64748b' }}>
                    {r.created_at ? new Date(r.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}
                  </div>
                  <div style={{ fontSize: 11, color: isAuto ? '#94a3b8' : '#475569', fontStyle: isAuto ? 'italic' : 'normal' }}>
                    {isAuto ? '🤖 Automatique' : `👤 ${r.user_name}`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 16, alignItems: 'center' }}>
          <button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0}
            style={{ padding: '6px 12px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: page === 0 ? 'default' : 'pointer', opacity: page === 0 ? 0.5 : 1 }}>← Précédent</button>
          <span style={{ fontSize: 13, color: '#64748b' }}>Page {page + 1} / {totalPages}</span>
          <button onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1}
            style={{ padding: '6px 12px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: page >= totalPages - 1 ? 'default' : 'pointer', opacity: page >= totalPages - 1 ? 0.5 : 1 }}>Suivant →</button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// VIP MANAGER
// ─────────────────────────────────────────────────────────────────────────────
function VipManager() {
  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };
  const [vipUsers, setVipUsers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [adResults, setAdResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<number | null>(null);

  useEffect(() => { loadVipUsers(); }, []);

  function loadVipUsers() {
    axios.get('/api/tickets/admin/vip-users', { headers: h }).then(r => setVipUsers(r.data)).catch(() => {});
  }

  async function searchAD() {
    if (!search.trim()) return;
    setSearching(true);
    setAdResults([]);
    try {
      const res = await axios.get('/api/ad/search', { headers: h, params: { q: search.trim() } });
      setAdResults(res.data || []);
    } catch { setAdResults([]); }
    setSearching(false);
  }

  async function addVip(user: any) {
    setAdding(user.id || 0);
    try {
      await axios.post('/api/tickets/admin/vip-users', {
        user_id: user.id || null,
        username: user.sAMAccountName || user.username || user.mail?.split('@')[0],
        display_name: user.displayName || user.cn || user.name || '',
        email: user.mail || user.email || '',
      }, { headers: h });
      loadVipUsers();
      setSearch('');
      setAdResults([]);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setAdding(null);
  }

  async function removeVip(id: number) {
    if (!confirm('Retirer cet utilisateur VIP ?')) return;
    try {
      await axios.delete(`/api/tickets/admin/vip-users/${id}`, { headers: h });
      loadVipUsers();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  const [applying, setApplying] = useState(false);
  async function applyVipToAll() {
    if (!confirm('Ré-appliquer le caractère VIP à tous les tickets dont le demandeur est VIP/élu ?\n(À lancer notamment après une récupération GLPI.)')) return;
    setApplying(true);
    try {
      const res = await axios.post('/api/tickets/admin/vip-users/apply-all', {}, { headers: h });
      alert(`✅ ${res.data?.flagged ?? 0} ticket(s) marqué(s) VIP (sur ${res.data?.scanned ?? 0} analysés).`);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setApplying(false);
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>⭐ Utilisateurs VIP</h3>
        <button onClick={applyVipToAll} disabled={applying}
          title="Marque comme VIP tous les tickets dont le demandeur est VIP/élu (à lancer après une récupération GLPI)"
          style={{ padding: '8px 14px', background: applying ? '#a5b4fc' : '#15803d', color: '#fff', border: 'none', borderRadius: 6, cursor: applying ? 'wait' : 'pointer', fontWeight: 600, fontSize: 13 }}>
          {applying ? 'Application…' : '🔄 Appliquer VIP à tous les tickets'}
        </button>
      </div>
      <p style={{ margin: '0 0 16px', fontSize: 12, color: '#64748b' }}>
        Les utilisateurs VIP sont automatiquement détectés lors de la création de tickets. Les élus de Param Ville sont hérités automatiquement et ne peuvent pas être retirés ici.
        Le bouton ci-dessus ré-applique le caractère VIP à l'ensemble des tickets existants (utile après une récupération GLPI qui réinitialise le flag).
      </p>

      {/* Search AD */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && searchAD()}
          placeholder="Rechercher dans l'AD (nom, prénom, email...)"
          style={{ flex: 1, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
        <button onClick={searchAD} disabled={searching}
          style={{ padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13, opacity: searching ? 0.6 : 1 }}>
          {searching ? 'Recherche...' : 'Rechercher'}
        </button>
      </div>

      {/* AD search results */}
      {adResults.length > 0 && (
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 16, overflow: 'hidden' }}>
          <div style={{ padding: '8px 12px', background: '#f8fafc', fontSize: 12, fontWeight: 600, color: '#64748b' }}>
            Résultats AD ({adResults.length})
          </div>
          <div style={{ maxHeight: 250, overflow: 'auto' }}>
            {adResults.map((u, i) => {
              const username = u.sAMAccountName || u.username || u.mail?.split('@')[0] || '';
              const alreadyVip = vipUsers.some(v => v.username?.toLowerCase() === username.toLowerCase());
              return (
                <div key={i} style={{ padding: '8px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{u.displayName || u.cn || u.name}</span>
                    <span style={{ fontSize: 12, color: '#94a3b8', marginLeft: 8 }}>{username}</span>
                    {(u.mail || u.email) && <span style={{ fontSize: 12, color: '#94a3b8', marginLeft: 8 }}>{u.mail || u.email}</span>}
                  </div>
                  {alreadyVip ? (
                    <span style={{ fontSize: 11, color: '#16a34a', fontWeight: 600 }}>Déjà VIP</span>
                  ) : (
                    <button onClick={() => addVip(u)} disabled={adding !== null}
                      style={{ padding: '4px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 4, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>
                      + Ajouter VIP
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIP users list */}
      <div style={{ fontSize: 13, fontWeight: 600, color: '#475569', marginBottom: 8 }}>
        Utilisateurs VIP ({vipUsers.length})
        <span style={{ fontWeight: 400, color: '#94a3b8', marginLeft: 8, fontSize: 12 }}>
          — les élus de Param Ville sont automatiquement hérités ⭐
        </span>
      </div>
      {vipUsers.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 30, color: '#94a3b8', fontSize: 13 }}>
          Aucun utilisateur VIP. Recherchez dans l'AD pour en ajouter.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {vipUsers.map(v => {
            const isElu = v.is_elu;
            return (
              <div key={v.id} style={{ padding: '10px 14px', background: isElu ? '#f0fdf4' : '#fffbeb', border: `1px solid ${isElu ? '#86efac' : '#fde68a'}`, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>⭐ {v.display_name || v.username}</span>
                  <span style={{ fontSize: 12, color: '#94a3b8' }}>@{v.username}</span>
                  {v.email && <span style={{ fontSize: 12, color: '#94a3b8' }}>{v.email}</span>}
                  {isElu && (
                    <span style={{ fontSize: 11, background: '#dcfce7', color: '#16a34a', padding: '2px 7px', borderRadius: 4, fontWeight: 600 }}>
                      🏛️ Élu (hérité)
                    </span>
                  )}
                </div>
                {!isElu && (
                  <button onClick={() => removeVip(v.id)}
                    style={{ padding: '4px 10px', background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 4, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>
                    Retirer
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// RULE MANAGER
// ─────────────────────────────────────────────────────────────────────────────
function RuleManager({ data, onUpdate }: { data: any[], onUpdate: () => void }) {
  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };
  const [editingId, setEditingId] = useState<number | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [categories, setCategories] = useState<any[]>([]);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);

  const [form, setForm] = useState({
    name: '', match_type: 'any', match_value: '', assign_type: 'group', assign_to_id: 0, assign_to_value: '', priority: 0, is_active: true,
  });

  useEffect(() => {
    axios.get('/api/tickets/admin/categories', { headers: h }).then(r => setCategories(r.data)).catch(() => {});
    axios.get('/api/tickets/admin/technicians', { headers: h }).then(r => setTechnicians(r.data)).catch(() => {});
    axios.get('/api/tickets/admin/groups', { headers: h }).then(r => setGroups(r.data)).catch(() => {});
  }, []); // eslint-disable-line

  const sortedCategories = React.useMemo(() => {
    const parents = categories.filter(c => !c.parent_id).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
    const result: any[] = [];
    for (const p of parents) {
      result.push(p);
      const children = categories.filter(c => c.parent_id === p.id).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
      result.push(...children);
    }
    const orphans = categories.filter(c => c.parent_id && !parents.find(p => p.id === c.parent_id));
    result.push(...orphans);
    return result;
  }, [categories]);

  function startCreate() {
    setIsNew(true); setEditingId(null);
    setForm({ name: '', match_type: 'any', match_value: '', assign_type: 'group', assign_to_id: 0, assign_to_value: '', priority: data.length, is_active: true });
  }

  function startEdit(r: any) {
    setIsNew(false); setEditingId(r.id);
    setForm({
      name: r.name || '', match_type: r.match_type || 'any', match_value: r.match_value || '',
      assign_type: r.assign_type || 'group', assign_to_id: r.assign_to_id || 0, assign_to_value: r.assign_to_value || '',
      priority: r.priority || 0, is_active: r.is_active !== false,
    });
  }

  function cancel() { setEditingId(null); setIsNew(false); }

  async function save() {
    setSaving(true);
    try {
      if (isNew) {
        await axios.post('/api/tickets/admin/assignment-rules', form, { headers: h });
      } else {
        await axios.put(`/api/tickets/admin/assignment-rules/${editingId}`, form, { headers: h });
      }
      cancel();
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setSaving(false);
  }

  async function remove(id: number) {
    if (!confirm('Supprimer cette règle ?')) return;
    try {
      await axios.delete(`/api/tickets/admin/assignment-rules/${id}`, { headers: h });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function toggleActive(r: any) {
    try {
      await axios.put(`/api/tickets/admin/assignment-rules/${r.id}`, { ...r, is_active: !r.is_active }, { headers: h });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  function setField(key: string, value: any) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  const matchTypeOptions = [
    { value: 'any', label: 'Tous les tickets' },
    { value: 'category', label: 'Catégorie' },
    { value: 'priority', label: 'Priorité' },
    { value: 'type', label: 'Type' },
    { value: 'title_contains', label: 'Titre contient' },
    { value: 'requester', label: 'Demandeur' },
    { value: 'source', label: 'Source' },
    { value: 'vip_requester', label: 'Demandeur VIP' },
  ];

  const priorityOptions = [
    { value: '1', label: 'Très basse' }, { value: '2', label: 'Basse' },
    { value: '3', label: 'Moyenne' }, { value: '4', label: 'Haute' }, { value: '5', label: 'Très haute' },
  ];

  const typeOptions = [
    { value: '1', label: 'Incident' }, { value: '2', label: 'Demande' },
  ];

  const sourceOptions = [
    { value: 'hub', label: 'Hub (formulaire)' },
    { value: 'magapp', label: 'MagApp' },
    { value: 'live', label: 'Live chat' },
    { value: 'glpi', label: 'GLPI (importé)' },
  ];

  function renderMatchValueSelect() {
    if (form.match_type === 'category') {
      return (
        <select value={form.match_value} onChange={e => setField('match_value', e.target.value)} style={selectStyle}>
          <option value="">— Choisir une catégorie —</option>
          {sortedCategories.map((c: any) => (
            <option key={c.id} value={String(c.id)}>
              {c.parent_id ? '  └ ' : ''}{c.full_path || c.name}
            </option>
          ))}
        </select>
      );
    }
    if (form.match_type === 'priority') {
      return (
        <select value={form.match_value} onChange={e => setField('match_value', e.target.value)} style={selectStyle}>
          <option value="">— Choisir une priorité —</option>
          {priorityOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    if (form.match_type === 'type') {
      return (
        <select value={form.match_value} onChange={e => setField('match_value', e.target.value)} style={selectStyle}>
          <option value="">— Choisir un type —</option>
          {typeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    if (form.match_type === 'source') {
      return (
        <select value={form.match_value} onChange={e => setField('match_value', e.target.value)} style={selectStyle}>
          <option value="">— Choisir une source —</option>
          {sourceOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    if (form.match_type === 'title_contains') {
      return (
        <input value={form.match_value} onChange={e => setField('match_value', e.target.value)}
          placeholder="Texte à rechercher (insensible à la casse et aux accents)"
          style={{ ...inputStyle, flex: 1, minWidth: 200 }} />
      );
    }
    if (form.match_type === 'requester') {
      return (
        <input value={form.match_value} onChange={e => setField('match_value', e.target.value)}
          placeholder="Nom ou email du demandeur"
          style={{ ...inputStyle, flex: 1, minWidth: 200 }} />
      );
    }
    if (form.match_type === 'vip_requester') {
      return <span style={{ fontSize: 12, color: '#92400e', background: '#fef3c7', padding: '4px 10px', borderRadius: 6 }}>Demandeur présent dans la liste VIP</span>;
    }
    return null;
  }

  function renderAssignToSelect() {
    if (form.assign_type === 'technician') {
      return (
        <select value={form.assign_to_id} onChange={e => setField('assign_to_id', parseInt(e.target.value))} style={selectStyle}>
          <option value={0}>— Choisir un technicien —</option>
          {technicians.map((t: any) => <option key={t.user_id} value={t.user_id}>{t.display_name || t.username}</option>)}
        </select>
      );
    }
    if (form.assign_type === 'group') {
      return (
        <select value={form.assign_to_id} onChange={e => setField('assign_to_id', parseInt(e.target.value))} style={selectStyle}>
          <option value={0}>— Choisir un groupe —</option>
          {groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      );
    }
    if (form.assign_type === 'set_category') {
      return (
        <select value={form.assign_to_id} onChange={e => setField('assign_to_id', parseInt(e.target.value))} style={selectStyle}>
          <option value={0}>— Choisir une catégorie —</option>
          {sortedCategories.map((c: any) => (
            <option key={c.id} value={c.id}>{c.parent_id ? '  └ ' : ''}{c.full_path || c.name}</option>
          ))}
        </select>
      );
    }
    if (form.assign_type === 'set_type') {
      return (
        <select value={form.assign_to_value} onChange={e => setField('assign_to_value', e.target.value)} style={selectStyle}>
          <option value="">— Choisir un type —</option>
          {typeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    if (form.assign_type === 'add_tag') {
      return (
        <input value={form.assign_to_value} onChange={e => setField('assign_to_value', e.target.value)}
          placeholder="Nom du tag à ajouter" style={{ ...inputStyle, flex: 1 }} />
      );
    }
    return null;
  }

  function describeAction(r: any): string {
    const t = r.assign_type;
    if (t === 'technician') return `→ Technicien : ${technicians.find((x: any) => x.user_id === r.assign_to_id)?.display_name || '#' + r.assign_to_id}`;
    if (t === 'group') return `→ Groupe : ${groups.find((x: any) => x.id === r.assign_to_id)?.name || '#' + r.assign_to_id}`;
    if (t === 'set_vip') return '→ ⭐ Définir VIP';
    if (t === 'boost_priority') return '→ 🔺 Augmenter priorité +1';
    if (t === 'set_type') return `→ Type : ${typeOptions.find(o => o.value === String(r.assign_to_value))?.label || r.assign_to_value || '?'}`;
    if (t === 'add_tag') return `→ 🏷 Ajouter tag : ${r.assign_to_value || '?'}`;
    if (t === 'set_category') return `→ Catégorie : ${sortedCategories.find((c: any) => String(c.id) === String(r.assign_to_id))?.full_path || '#' + r.assign_to_id}`;
    return `→ ${t}`;
  }

  function describeRule(r: any): string {
    const condition = r.match_type === 'any' ? 'Tous les tickets'
      : r.match_type === 'category' ? `Catégorie = ${sortedCategories.find((c: any) => String(c.id) === String(r.match_value))?.full_path || r.match_value}`
      : r.match_type === 'priority' ? `Priorité = ${priorityOptions.find(o => o.value === String(r.match_value))?.label || r.match_value}`
      : r.match_type === 'type' ? `Type = ${typeOptions.find(o => o.value === String(r.match_value))?.label || r.match_value}`
      : r.match_type === 'title_contains' ? `Titre contient "${r.match_value}"`
      : r.match_type === 'requester' ? `Demandeur = ${r.match_value}`
      : r.match_type === 'source' ? `Source = ${sourceOptions.find(o => o.value === String(r.match_value))?.label || r.match_value}`
      : r.match_type === 'vip_requester' ? 'Demandeur VIP'
      : `${r.match_type} = ${r.match_value}`;
    return `${condition} ${describeAction(r)}`;
  }

  const isEditing = editingId !== null || isNew;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Règles d'assignation automatique</h3>
        {!isEditing && (
          <button onClick={startCreate} style={{ padding: '6px 14px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            + Nouvelle règle
          </button>
        )}
      </div>

      <p style={{ margin: '0 0 16px', fontSize: 12, color: '#64748b' }}>
        Les règles sont évaluées par ordre de priorité (plus bas = plus prioritaire). Les actions ⭐ VIP, 🔺 priorité, 🏷 tag, 📋 type et 📁 catégorie s'accumulent. Seule la première assignation (groupe/technicien) est appliquée.
      </p>

      {/* Edit / Create form */}
      {isEditing && (
        <div style={{ padding: 16, border: '2px solid #6366f1', borderRadius: 10, marginBottom: 16, background: '#fafaff' }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12 }}>{isNew ? 'Nouvelle règle' : 'Modifier la règle'}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label style={labelStyle}>Nom</label>
              <input value={form.name} onChange={e => setField('name', e.target.value)} placeholder="Ex : Incidents réseau → groupe ID"
                style={{ flex: 1, ...inputStyle }} />
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label style={labelStyle}>Si</label>
              <select value={form.match_type} onChange={e => { setField('match_type', e.target.value); setField('match_value', ''); }}
                style={{ ...selectStyle, minWidth: 160 }}>
                {matchTypeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {renderMatchValueSelect()}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label style={labelStyle}>Action</label>
              <select value={form.assign_type} onChange={e => { setField('assign_type', e.target.value); setField('assign_to_id', 0); setField('assign_to_value', ''); }}
                style={{ ...selectStyle, minWidth: 160 }}>
                <option value="group">Assigner à un groupe</option>
                <option value="technician">Assigner à un technicien</option>
                <option value="set_vip">⭐ Définir VIP</option>
                <option value="boost_priority">🔺 Augmenter la priorité</option>
                <option value="set_type">📋 Définir le type</option>
                <option value="set_category">📁 Définir la catégorie</option>
                <option value="add_tag">🏷 Ajouter un tag</option>
              </select>
              {renderAssignToSelect()}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label style={labelStyle}>Priorité</label>
              <input type="number" value={form.priority} onChange={e => setField('priority', parseInt(e.target.value) || 0)}
                style={{ width: 70, ...inputStyle }} min={0} />
              <span style={{ fontSize: 11, color: '#94a3b8' }}>0 = plus prioritaire</span>
              <label style={{ ...labelStyle, marginLeft: 16 }}>
                <input type="checkbox" checked={form.is_active} onChange={e => setField('is_active', e.target.checked)}
                  style={{ marginRight: 6, accentColor: '#6366f1' }} />
                Active
              </label>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={cancel} style={{ padding: '8px 16px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 }}>Annuler</button>
              <button onClick={save} disabled={saving || !form.name.trim() || (!form.assign_to_id && !['set_vip','boost_priority'].includes(form.assign_type)) && form.assign_type !== 'add_tag' && form.assign_type !== 'set_type'}
                style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: (saving || !form.name.trim()) ? '#94a3b8' : '#6366f1', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
                {saving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rules list */}
      <div style={{ display: 'grid', gap: 8 }}>
        {data.length === 0 && !isEditing && (
          <div style={{ textAlign: 'center', padding: 30, color: '#94a3b8', fontSize: 13 }}>Aucune règle définie</div>
        )}
        {data.map(r => (
          <div key={r.id} style={{ padding: 12, border: '1px solid #e2e8f0', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: r.is_active ? 1 : 0.5 }}>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{r.name}</span>
                <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: '#f1f5f9', color: '#64748b', fontFamily: 'monospace' }}>P{r.priority}</span>
                <span style={{ fontSize: 12, padding: '2px 8px', borderRadius: 6, background: r.is_active ? '#dcfce7' : '#fef2f2', color: r.is_active ? '#16a34a' : '#dc2626', cursor: 'pointer' }}
                  onClick={() => toggleActive(r)}>
                  {r.is_active ? 'Actif' : 'Inactif'}
                </span>
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{describeRule(r)}</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={() => startEdit(r)} style={{ padding: '4px 10px', background: '#f59e0b', color: '#fff', border: 'none', borderRadius: 4, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>✎</button>
              <button onClick={() => remove(r.id)} style={{ padding: '4px 10px', background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 4, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>✕</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = { fontSize: 13, fontWeight: 600, minWidth: 80, flexShrink: 0 };
const inputStyle: React.CSSProperties = { padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, outline: 'none' };
const selectStyle: React.CSSProperties = { padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, background: '#fff', cursor: 'pointer' };

// ─────────────────────────────────────────────────────────────────────────────
// TEMPLATE / TRIGGER MANAGERS
// ─────────────────────────────────────────────────────────────────────────────
function TemplateManager({ data, onUpdate }: { data: any[], onUpdate: () => void }) {
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [saving, setSaving] = useState(false);

  function startEdit(t: any) {
    setEditingSlug(t.slug);
    setEditLabel(t.label || '');
    setEditSubject(t.subject || '');
    setEditBody(t.body_html || '');
  }

  async function save() {
    if (!editingSlug) return;
    setSaving(true);
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/notification-templates/${editingSlug}`, {
        label: editLabel, subject: editSubject, body_html: editBody,
      }, { headers: { Authorization: `Bearer ${token}` } });
      setEditingSlug(null);
      onUpdate();
    } catch (e: any) {
      alert(e.response?.data?.message || 'Erreur lors de la sauvegarde');
    }
    setSaving(false);
  }

  async function reinitNotifications() {
    const token = localStorage.getItem('token');
    setSaving(true);
    try {
      const res = await axios.post('/api/tickets/admin/reinit-notifications', {}, { headers: { Authorization: `Bearer ${token}` } });
      alert('✅ ' + res.data.message);
      onUpdate();
    } catch (e: any) {
      alert('❌ ' + (e.response?.data?.message || e.message));
    }
    finally { setSaving(false); }
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16 }}>Templates de notification</h3>
          <p style={{ margin: '4px 0 0 0', fontSize: 12, color: '#64748b' }}>
            Variables : {'{{ticket_id}}, {{ticket_title}}, {{priority_label}}, {{requester_name}}, {{author_name}}, {{comment_content}}, ...'}
          </p>
        </div>
        <button onClick={reinitNotifications} disabled={saving}
          style={{ padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, fontSize: 13, cursor: 'pointer', fontWeight: 600, opacity: saving ? 0.6 : 1 }}>
          {saving ? '⏳ Réinitialisation...' : '🔄 Réinitialiser templates'}
        </button>
      </div>
      <div style={{ display: 'grid', gap: 12 }}>
        {data.map(t => (
          <div key={t.slug} style={{ padding: 16, border: '1px solid #e2e8f0', borderRadius: 8 }}>
            {editingSlug === t.slug ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: '#94a3b8', fontFamily: 'monospace', minWidth: 140 }}>{t.slug}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <label style={{ fontSize: 13, fontWeight: 600, minWidth: 60 }}>Libellé</label>
                  <input value={editLabel} onChange={e => setEditLabel(e.target.value)}
                    style={{ flex: 1, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <label style={{ fontSize: 13, fontWeight: 600, minWidth: 60 }}>Sujet</label>
                  <input value={editSubject} onChange={e => setEditSubject(e.target.value)}
                    style={{ flex: 1, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 4 }}>Corps HTML</label>
                  <div style={{ border: '1px solid #e2e8f0', borderRadius: 6, overflow: 'hidden' }}>
                    <ReactQuill value={editBody} onChange={setEditBody} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button onClick={() => setEditingSlug(null)} style={{ padding: '8px 16px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 }}>Annuler</button>
                  <button onClick={save} disabled={saving}
                    style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: saving ? '#94a3b8' : '#6366f1', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
                    {saving ? 'Enregistrement...' : 'Enregistrer'}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{t.label}</span>
                    <span style={{ fontSize: 12, color: '#94a3b8', fontFamily: 'monospace', marginLeft: 8 }}>{t.slug}</span>
                  </div>
                  <button onClick={() => startEdit(t)} style={{ padding: '4px 12px', background: '#f59e0b', color: '#fff', border: 'none', borderRadius: 4, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>✎ Modifier</button>
                </div>
                <div style={{ fontSize: 13, color: '#475569', marginBottom: 4 }}>{t.subject}</div>
                <div style={{ fontSize: 11, color: '#94a3b8', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t.body_html?.replace(/<[^>]*>/g, ' ').substring(0, 150)}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// RÉCAPITULATIFS QUOTIDIENS (mail une fois par jour, cf. daily-recap.service.js)
// ─────────────────────────────────────────────────────────────────────────────
type RecapRecipient = { username: string; displayName: string; email: string };
type DailyRecap = {
  key: string; label: string; description: string; is_active: boolean; send_time: string;
  recipients: RecapRecipient[]; last_sent_on: string | null; last_sent_count: number | null;
};

function DailyRecapsSection() {
  const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
  const [recaps, setRecaps] = useState<DailyRecap[]>([]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [draftTime, setDraftTime] = useState('18:00');
  const [draftRecipients, setDraftRecipients] = useState<RecapRecipient[]>([]);
  const [searchKey, setSearchKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState<string | null>(null);

  const load = () => axios.get('/api/tickets/admin/daily-recaps', { headers: h })
    .then(r => setRecaps(r.data || [])).catch(() => setRecaps([]));
  useEffect(() => { load(); }, []);

  function openSettings(r: DailyRecap) {
    if (openKey === r.key) { setOpenKey(null); return; }
    setOpenKey(r.key);
    setDraftTime(r.send_time || '18:00');
    setDraftRecipients(r.recipients || []);
  }

  async function toggleActive(r: DailyRecap) {
    if (!r.is_active && !(r.recipients || []).length) {
      alert('Ajoutez au moins un destinataire (roue dentée) avant d’activer ce récapitulatif.');
      openSettings(r);
      return;
    }
    try {
      await axios.put(`/api/tickets/admin/daily-recaps/${r.key}`, { is_active: !r.is_active }, { headers: h });
      load();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function save(key: string) {
    setSaving(true);
    try {
      await axios.put(`/api/tickets/admin/daily-recaps/${key}`, { send_time: draftTime, recipients: draftRecipients }, { headers: h });
      await load();
      setOpenKey(null);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setSaving(false); }
  }

  async function sendNow(r: DailyRecap) {
    if (!(r.recipients || []).length) { alert('Aucun destinataire enregistré.'); return; }
    if (!confirm(`Envoyer maintenant « ${r.label} » à ${r.recipients.length} destinataire(s) ?`)) return;
    setSending(r.key);
    try {
      const res = await axios.post(`/api/tickets/admin/daily-recaps/${r.key}/send-now`, {}, { headers: h });
      alert(res.data?.message || 'Envoyé');
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setSending(null); }
  }

  function addRecipient(a: AgentOption) {
    if (!a.email) { alert('Cet agent n’a pas d’adresse mail.'); return; }
    setDraftRecipients(list => list.some(x => x.email.toLowerCase() === a.email.toLowerCase())
      ? list
      : [...list, { username: a.username, displayName: a.displayName || a.username, email: a.email }]);
    setSearchKey(k => k + 1); // remet le champ de recherche à zéro
  }

  const fmtDate = (d: string | null) => d ? d.split('-').reverse().join('/') : '';

  return (
    <div style={{ marginBottom: 28 }}>
      <h3 style={{ margin: '0 0 4px 0', fontSize: 16 }}>Récapitulatifs quotidiens</h3>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
        Un mail par jour, à l'heure choisie, qui compte et liste les tickets concernés.
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {recaps.map(r => {
          const isOpen = openKey === r.key;
          return (
            <div key={r.key} style={{ border: `1px solid ${isOpen ? '#a5b4fc' : '#e2e8f0'}`, borderRadius: 8, fontSize: 13 }}>
              <div style={{ padding: '8px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <button onClick={() => toggleActive(r)} title={r.is_active ? 'Désactiver' : 'Activer'}
                    style={{ flexShrink: 0, width: 36, height: 20, borderRadius: 10, border: 'none', cursor: 'pointer', position: 'relative', background: r.is_active ? '#22c55e' : '#cbd5e1', transition: 'background 0.2s' }}>
                    <span style={{ position: 'absolute', top: 2, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', left: r.is_active ? 18 : 2 }} />
                  </button>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{r.label}</div>
                    <div style={{ color: '#94a3b8', fontSize: 11 }}>{r.description}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  <span style={{ color: '#64748b', fontSize: 12 }}>
                    {r.send_time} · {(r.recipients || []).length} destinataire{(r.recipients || []).length > 1 ? 's' : ''}
                    {r.last_sent_on && <span style={{ color: '#94a3b8' }}> · dernier envoi {fmtDate(r.last_sent_on)}{r.last_sent_count != null ? ` (${r.last_sent_count})` : ''}</span>}
                  </span>
                  <button onClick={() => sendNow(r)} disabled={sending === r.key} title="Envoyer maintenant (test)"
                    style={{ padding: '3px 8px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 11, color: '#475569' }}>
                    {sending === r.key ? 'Envoi…' : 'Envoyer'}
                  </button>
                  <button onClick={() => openSettings(r)} title="Paramètres"
                    style={{ width: 28, height: 28, border: '1px solid #e2e8f0', borderRadius: 6, background: isOpen ? '#eef2ff' : '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6366f1' }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                  </button>
                </div>
              </div>
              {isOpen && (
                <div style={{ borderTop: '1px solid #e2e8f0', padding: '12px 14px', background: '#f8fafc', borderRadius: '0 0 8px 8px', display: 'grid', gap: 12 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, fontWeight: 600, color: '#475569' }}>
                    Heure d'envoi
                    <input type="time" value={draftTime} onChange={e => setDraftTime(e.target.value)}
                      style={{ padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 13 }} />
                    <span style={{ fontWeight: 400, color: '#94a3b8' }}>(heure de Paris, tous les jours)</span>
                  </label>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', marginBottom: 6 }}>Destinataires</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                      {draftRecipients.length === 0 && <span style={{ fontSize: 12, color: '#94a3b8' }}>Aucun destinataire.</span>}
                      {draftRecipients.map(d => (
                        <span key={d.email} title={d.email}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 6px 3px 10px', borderRadius: 14, background: '#eef2ff', color: '#3730a3', fontSize: 12 }}>
                          {d.displayName}
                          <button onClick={() => setDraftRecipients(list => list.filter(x => x.email !== d.email))} title="Retirer"
                            style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#6366f1', fontSize: 13, lineHeight: 1, padding: 0 }}>✕</button>
                        </span>
                      ))}
                    </div>
                    <div style={{ maxWidth: 420 }}>
                      <AgentSearch key={searchKey} onSelect={addRecipient} placeholder="Rechercher un agent à ajouter…" hidePresence />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button onClick={() => setOpenKey(null)}
                      style={{ padding: '5px 12px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12 }}>Annuler</button>
                    <button onClick={() => save(r.key)} disabled={saving}
                      style={{ padding: '5px 12px', border: 'none', borderRadius: 6, background: '#6366f1', color: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                      {saving ? 'Enregistrement…' : 'Enregistrer'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// DIRECTIONS — concordance des libellés (cf. direction-concordance.service.js)
// ─────────────────────────────────────────────────────────────────────────────
type DirRow = { raw: string; tickets: number; users: number; direction: string; mapped: string | null; suggestion: string | null };

function DirectionsTab() {
  const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
  const [rows, setRows] = useState<DirRow[]>([]);
  const [unassigned, setUnassigned] = useState<{ tickets: number; users: number }>({ tickets: 0, users: 0 });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState('');
  const [onlySuggest, setOnlySuggest] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const apply = (d: any) => { setRows(d?.rows || []); setUnassigned(d?.unassigned || { tickets: 0, users: 0 }); setDraft({}); };
  useEffect(() => {
    axios.get('/api/tickets/admin/directions', { headers: h })
      .then(r => apply(r.data))
      .catch(e => alert(e.response?.data?.message || 'Erreur de chargement'))
      .finally(() => setLoading(false));
  }, []);

  const directions = [...new Set(rows.map(r => r.direction))].sort((a, b) => a.localeCompare(b, 'fr'));
  const changed = Object.keys(draft).filter(raw => (draft[raw] || '') !== (rows.find(r => r.raw === raw)?.mapped || ''));

  async function save(mappings: { raw: string; direction: string }[]) {
    if (!mappings.length) return;
    setSaving(true);
    try {
      const r = await axios.put('/api/tickets/admin/directions', { mappings }, { headers: h });
      apply(r.data);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setSaving(false); }
  }

  const q = filter.trim().toLowerCase();
  const shown = rows.filter(r => (!q || r.raw.toLowerCase().includes(q) || r.direction.toLowerCase().includes(q))
    && (!onlySuggest || r.suggestion));
  // Regroupement visuel par direction retenue
  const groups = new Map<string, DirRow[]>();
  for (const r of shown) { if (!groups.has(r.direction)) groups.set(r.direction, []); groups.get(r.direction)!.push(r); }
  const suggestions = rows.filter(r => r.suggestion);
  const cell: React.CSSProperties = { padding: '6px 8px', borderBottom: '1px solid #f1f5f9', fontSize: 12, verticalAlign: 'middle' };

  if (loading) return <div style={{ color: '#94a3b8' }}>Chargement…</div>;
  return (
    <div>
      <h3 style={{ margin: '0 0 6px 0', fontSize: 16 }}>Concordance des directions</h3>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12, lineHeight: 1.5 }}>
        La direction d'un ticket est celle du demandeur. Elle est écrite par deux sources aux libellés différents :
        l'AD à chaque connexion (liste interne) et le référentiel RH Sedit chaque matin (liste externe).
        Les libellés identiques à la casse et aux accents près sont regroupés automatiquement ; pour le reste,
        indiquez ici la direction retenue. Utilisé par l'export statistique.
        {unassigned.tickets > 0 && <> <strong>{unassigned.tickets}</strong> tickets sur 3 ans n'ont pas de direction connue (demandeur absent de l'annuaire MagApp).</>}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filtrer…"
          style={{ padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 13, width: 240 }} />
        <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 4 }}>
          <input type="checkbox" checked={onlySuggest} onChange={e => setOnlySuggest(e.target.checked)} /> Seulement les quasi-doublons ({suggestions.length})
        </label>
        <div style={{ flex: 1 }} />
        {suggestions.length > 0 && (
          <button disabled={saving} onClick={() => { if (confirm(`Appliquer les ${suggestions.length} suggestions ?`)) save(suggestions.map(r => ({ raw: r.raw, direction: r.suggestion! }))); }}
            style={{ padding: '5px 12px', border: '1px solid #bbf7d0', borderRadius: 6, background: '#f0fdf4', color: '#15803d', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
            Appliquer toutes les suggestions
          </button>
        )}
        <button disabled={saving || !changed.length} onClick={() => save(changed.map(raw => ({ raw, direction: draft[raw] || '' })))}
          style={{ padding: '5px 12px', border: 'none', borderRadius: 6, background: changed.length ? '#6366f1' : '#cbd5e1', color: '#fff', fontSize: 12, fontWeight: 600, cursor: changed.length ? 'pointer' : 'default' }}>
          {saving ? 'Enregistrement…' : `Enregistrer${changed.length ? ` (${changed.length})` : ''}`}
        </button>
      </div>
      <datalist id="dir-concordance-list">{directions.map(d => <option key={d} value={d} />)}</datalist>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', color: '#475569', fontSize: 11 }}>
            <th style={cell}>Libellé brut</th><th style={{ ...cell, textAlign: 'right' }}>Tickets (3 ans)</th>
            <th style={{ ...cell, textAlign: 'right' }}>Agents</th><th style={cell}>Direction retenue</th><th style={cell}>Suggestion</th>
          </tr>
        </thead>
        <tbody>
          {[...groups.entries()].map(([dir, list]) => (
            <React.Fragment key={dir}>
              <tr><td colSpan={5} style={{ ...cell, background: '#f8fafc', fontWeight: 700, color: '#1e293b' }}>
                {dir} <span style={{ fontWeight: 400, color: '#94a3b8' }}>— {list.reduce((x, r) => x + r.tickets, 0)} tickets · {list.length} libellé{list.length > 1 ? 's' : ''}</span>
              </td></tr>
              {list.map(r => (
                <tr key={r.raw}>
                  <td style={cell}>{r.raw}</td>
                  <td style={{ ...cell, textAlign: 'right' }}>{r.tickets}</td>
                  <td style={{ ...cell, textAlign: 'right' }}>{r.users}</td>
                  <td style={cell}>
                    <input list="dir-concordance-list" value={draft[r.raw] ?? r.mapped ?? ''} placeholder={r.direction}
                      onChange={e => setDraft(d => ({ ...d, [r.raw]: e.target.value }))}
                      title="Vide = regroupement automatique"
                      style={{ width: '100%', padding: '3px 6px', border: `1px solid ${r.mapped ? '#a5b4fc' : '#e2e8f0'}`, borderRadius: 4, fontSize: 12 }} />
                  </td>
                  <td style={cell}>
                    {r.suggestion && (
                      <button onClick={() => setDraft(d => ({ ...d, [r.raw]: r.suggestion! }))} title="Utiliser cette suggestion"
                        style={{ border: '1px dashed #86efac', background: '#f0fdf4', color: '#15803d', borderRadius: 4, padding: '2px 6px', fontSize: 11, cursor: 'pointer' }}>
                        → {r.suggestion}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TriggerManager({ data, onUpdate }: { data: any[], onUpdate?: () => void }) {
  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };

  async function toggleActive(t: any) {
    try {
      await axios.put(`/api/tickets/admin/notification-triggers/${t.id}`, { is_active: !t.is_active }, { headers: h });
      onUpdate?.();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  return (
    <div>
      <DailyRecapsSection />
      <h3 style={{ margin: '0 0 16px 0', fontSize: 16 }}>Déclencheurs de notifications</h3>
      <div style={{ display: 'grid', gap: 8 }}>
        {data.map(t => (
          <div key={`${t.event}|${t.recipient_type}`} style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button onClick={() => toggleActive(t)}
                style={{ width: 36, height: 20, borderRadius: 10, border: 'none', cursor: 'pointer', position: 'relative', background: t.is_active ? '#22c55e' : '#cbd5e1', transition: 'background 0.2s' }}>
                <span style={{ position: 'absolute', top: 2, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', left: t.is_active ? 18 : 2 }} />
              </button>
              <span style={{ fontWeight: 600 }}>{t.event}</span>
              <span style={{ color: '#64748b' }}>→</span>
              <span>{t.recipient_type}</span>
            </div>
            <span style={{ color: '#94a3b8', fontSize: 12 }}>{t.template_label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TEAM MANAGER (ex-Techniciens)
// ─────────────────────────────────────────────────────────────────────────────
const TECH_STATUS_COLORS: Record<string, string> = {
  active: '#22c55e', paused: '#f59e0b', inactive: '#ef4444'
};
const TECH_STATUS_LABELS: Record<string, string> = {
  active: 'Actif', paused: 'En pause', inactive: 'Inactif'
};
const MODULE_ROLE_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
  technician: { label: 'Technicien',  color: '#6366f1', bg: '#eef2ff' },
  supervisor: { label: 'Superviseur', color: '#f59e0b', bg: '#fffbeb' },
  admin:      { label: 'Admin',       color: '#ef4444', bg: '#fef2f2' },
};

function TeamManager({ data, onUpdate }: { data: any[], onUpdate: () => void }) {
  const [filter, setFilter] = useState<string>('all');
  const [showAdSearch, setShowAdSearch] = useState(false);
  const [adQuery, setAdQuery] = useState('');
  const [adResults, setAdResults] = useState<any[]>([]);
  const [selectedAdUser, setSelectedAdUser] = useState<any>(null);
  const [pauseModal, setPauseModal] = useState<any>(null);
  const [editingPhone, setEditingPhone] = useState<number | null>(null);
  const [phoneValue, setPhoneValue] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [savingEmergency, setSavingEmergency] = useState<number | null>(null);
  const [reapplying, setReapplying] = useState(false);

  const filtered = filter === 'all' ? data : data.filter(t => t.status === filter);

  async function reapplyAssignments() {
    setReapplying(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/admin/technicians/reapply-assignments', {}, { headers: { Authorization: `Bearer ${token}` } });
      const d = res.data;
      alert(`${d.message}\n\nTickets assignés dans GLPI : ${d.glpi_assigned_tickets}\nRésolus (login → utilisateur) : ${d.resolvable_tickets}`);
      onUpdate();
    } catch (e: any) {
      alert('❌ ' + (e.response?.data?.message || e.message));
    }
    finally { setReapplying(false); }
  }

  async function searchAD(q: string) {
    if (q.length < 2) { setAdResults([]); return; }
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/tickets/admin/technicians/ad-search?q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
      setAdResults(res.data);
    } catch (e) { console.error(e); }
  }

  async function addFromAD(user: any) {
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/tickets/admin/technicians', {
        username: user.username, displayName: user.displayName, email: user.email
      }, { headers: { Authorization: `Bearer ${token}` } });
      setShowAdSearch(false); setAdQuery(''); setAdResults([]); setSelectedAdUser(null);
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function updateStatus(tech: any, status: string) {
    if (status === 'paused') { setPauseModal(tech); return; }
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/technicians/${tech.user_id}/status`, { status }, { headers: { Authorization: `Bearer ${token}` } });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function updateRole(userId: number, role: string) {
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/technicians/${userId}/role`, { role }, { headers: { Authorization: `Bearer ${token}` } });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function confirmPause(techId: number, pausedUntil: string, mode: string, targetId?: number) {
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/technicians/${techId}/status`, { status: 'paused', paused_until: pausedUntil || null }, { headers: { Authorization: `Bearer ${token}` } });
      if (mode) {
        await axios.post(`/api/tickets/admin/technicians/${techId}/reassign`, { mode, target_id: targetId }, { headers: { Authorization: `Bearer ${token}` } });
      }
      setPauseModal(null); onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function deleteTechnician(tech: any) {
    if (!confirm(`Retirer ${tech.displayname || tech.displayName} de l'équipe ?`)) return;
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/admin/technicians/${tech.user_id}`, { headers: { Authorization: `Bearer ${token}` } });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function savePhone(userId: number) {
    setSavingPhone(true);
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/technicians/${userId}`, { mobile_phone: phoneValue }, { headers: { Authorization: `Bearer ${token}` } });
      setEditingPhone(null);
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setSavingPhone(false); }
  }

  async function toggleEmergency(userId: number, current: boolean) {
    setSavingEmergency(userId);
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/technicians/${userId}`, { is_emergency_contact: !current }, { headers: { Authorization: `Bearer ${token}` } });
      onUpdate();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    finally { setSavingEmergency(null); }
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center' }}>
        <button onClick={() => setShowAdSearch(true)}
          style={{ padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          + Ajouter depuis l'AD
        </button>
        <button onClick={reapplyAssignments} disabled={reapplying}
          title="Rejoue la transposition des tickets assignés GLPI vers les techniciens (sans reset complet)"
          style={{ padding: '8px 16px', background: reapplying ? '#94a3b8' : '#0ea5e9', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          {reapplying ? '⏳ Réapplication...' : '🔄 Réappliquer assignations'}
        </button>
        <div style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
          {['all', 'active', 'paused', 'inactive'].map(f => (
            <button key={f} onClick={() => setFilter(f)}
              style={{ padding: '6px 12px', border: '1px solid #e2e8f0', borderRadius: 6, background: filter === f ? '#6366f1' : '#fff', color: filter === f ? '#fff' : '#475569', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>
              {f === 'all' ? 'Tous' : TECH_STATUS_LABELS[f] || f}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: 'grid', gap: 8 }}>
        {filtered.map((t: any) => {
          const memberRole = t.module_role || t.role || 'technician';
          const roleConf = MODULE_ROLE_CONFIG[memberRole] || MODULE_ROLE_CONFIG.technician;
          return (
            <div key={t.user_id} style={{ padding: 12, border: '1px solid #e2e8f0', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 12, background: '#f8fafc', flexWrap: 'wrap' }}>
              <div style={{ width: 10, height: 10, borderRadius: '50%', background: TECH_STATUS_COLORS[t.status] || '#94a3b8', flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{t.displayname || t.displayName || `User #${t.user_id}`}</div>
                <div style={{ fontSize: 12, color: '#64748b', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>{t.email}</span>
                  <span style={{ color: '#94a3b8' }}>@{t.username}</span>
                  {(t.service_complement || t.service_code) && (
                    <span style={{ color: '#6366f1', fontWeight: 500 }}>
                      🏢 {t.service_complement || t.service_code}
                    </span>
                  )}
                </div>
                {/* Mobile phone inline editor */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>📱</span>
                  {editingPhone === t.user_id ? (
                    <>
                      <input
                        type="tel"
                        value={phoneValue}
                        onChange={e => setPhoneValue(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') savePhone(t.user_id); if (e.key === 'Escape') setEditingPhone(null); }}
                        placeholder="Ex : 0612345678"
                        autoFocus
                        style={{ padding: '2px 8px', border: '1.5px solid #6366f1', borderRadius: 6, fontSize: 12, outline: 'none', width: 130 }}
                      />
                      <button onClick={() => savePhone(t.user_id)} disabled={savingPhone}
                        style={{ padding: '2px 8px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}>
                        {savingPhone ? '…' : '✓'}
                      </button>
                      <button onClick={() => setEditingPhone(null)}
                        style={{ padding: '2px 6px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 6, fontSize: 11, cursor: 'pointer' }}>
                        ✕
                      </button>
                    </>
                  ) : (
                    <span
                      onClick={() => { setEditingPhone(t.user_id); setPhoneValue(t.mobile_phone || ''); }}
                      style={{ fontSize: 12, color: t.mobile_phone ? '#1e293b' : '#94a3b8', cursor: 'pointer', borderBottom: '1px dashed #cbd5e1' }}
                      title="Cliquer pour modifier">
                      {t.mobile_phone || 'Ajouter un numéro…'}
                    </span>
                  )}
                </div>
                {/* Emergency contact checkbox */}
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={!!t.is_emergency_contact}
                    disabled={savingEmergency === t.user_id}
                    onChange={() => toggleEmergency(t.user_id, !!t.is_emergency_contact)}
                    style={{ width: 13, height: 13, cursor: 'pointer', accentColor: '#dc2626' }}
                  />
                  <span style={{ fontSize: 11, color: t.is_emergency_contact ? '#dc2626' : '#94a3b8', fontWeight: t.is_emergency_contact ? 700 : 400 }}>
                    {t.is_emergency_contact ? '🚨 Contact d\'urgence' : 'Joindre en cas d\'urgence'}
                  </span>
                </label>
              </div>

              {/* Role selector */}
              <select
                value={memberRole}
                onChange={e => updateRole(t.user_id, e.target.value)}
                style={{
                  padding: '4px 8px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  border: `1px solid ${roleConf.color}40`,
                  background: roleConf.bg, color: roleConf.color,
                  outline: 'none', minWidth: 110,
                }}>
                <option value="technician">🔧 Technicien</option>
                <option value="supervisor">🎯 Superviseur</option>
                <option value="admin">⚙️ Admin</option>
              </select>

              <div style={{ textAlign: 'center', minWidth: 64 }} title={`${t.active_tickets || 0} ticket(s) en cours · ${t.total_tickets || 0} au total`}>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#1e293b' }}>
                  {t.active_tickets || 0}
                  <span style={{ fontSize: 12, fontWeight: 500, color: '#94a3b8' }}> / {t.total_tickets || 0}</span>
                </div>
                <div style={{ fontSize: 11, color: '#64748b' }}>actifs / total</div>
              </div>

              <span style={{ padding: '4px 10px', borderRadius: 20, fontSize: 12, fontWeight: 600, background: (TECH_STATUS_COLORS[t.status] || '#94a3b8') + '20', color: TECH_STATUS_COLORS[t.status] || '#64748b' }}>
                {TECH_STATUS_LABELS[t.status] || t.status}
              </span>

              <div style={{ display: 'flex', gap: 4 }}>
                {t.status !== 'active' && (
                  <button onClick={() => updateStatus(t, 'active')} style={{ padding: '5px 10px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12, color: '#22c55e' }}>▶ Activer</button>
                )}
                {t.status === 'active' && (
                  <button onClick={() => updateStatus(t, 'paused')} style={{ padding: '5px 10px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12, color: '#f59e0b' }}>⏸ Pause</button>
                )}
                {t.status !== 'inactive' && (
                  <button onClick={() => deleteTechnician(t)} style={{ padding: '5px 10px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12, color: '#ef4444' }}>🗑</button>
                )}
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div style={{ textAlign: 'center', padding: 40, color: '#94a3b8', fontSize: 14 }}>
            Aucun membre {filter !== 'all' ? TECH_STATUS_LABELS[filter]?.toLowerCase() : ''}
          </div>
        )}
      </div>

      {showAdSearch && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 500, maxHeight: '80vh', overflow: 'auto' }}
            onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: 18, fontWeight: 600 }}>Ajouter un membre depuis l'AD</h3>
            <input value={adQuery} onChange={e => { setAdQuery(e.target.value); searchAD(e.target.value); }}
              placeholder="Rechercher un utilisateur (nom, email, login)..."
              style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, boxSizing: 'border-box', marginBottom: 12 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
              {adResults.map((u: any) => (
                <div key={u.username} onClick={() => setSelectedAdUser(u)}
                  style={{ padding: '10px 14px', border: `2px solid ${selectedAdUser?.username === u.username ? '#6366f1' : '#e2e8f0'}`, borderRadius: 8, cursor: 'pointer', background: selectedAdUser?.username === u.username ? '#eef2ff' : '#fff' }}>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{u.displayName}</div>
                  <div style={{ fontSize: 12, color: '#64748b' }}>{u.email} · {u.username}</div>
                </div>
              ))}
              {adQuery.length > 1 && adResults.length === 0 && (
                <div style={{ textAlign: 'center', padding: 20, color: '#94a3b8' }}>Aucun résultat</div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => { setShowAdSearch(false); setAdResults([]); setSelectedAdUser(null); setAdQuery(''); }}
                style={{ padding: '8px 16px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 }}>Annuler</button>
              <button onClick={() => selectedAdUser && addFromAD(selectedAdUser)} disabled={!selectedAdUser}
                style={{ padding: '8px 16px', border: 'none', borderRadius: 6, cursor: selectedAdUser ? 'pointer' : 'default', background: selectedAdUser ? '#6366f1' : '#e2e8f0', color: selectedAdUser ? '#fff' : '#94a3b8', fontWeight: 600, fontSize: 13 }}>
                Ajouter
              </button>
            </div>
          </div>
        </div>
      )}

      {pauseModal && <PauseModal tech={pauseModal} onConfirm={confirmPause} onClose={() => setPauseModal(null)} />}
    </div>
  );
}

function PauseModal({ tech, onConfirm, onClose }: { tech: any, onConfirm: (id: number, until: string, mode: string, target?: number) => void, onClose: () => void }) {
  const [untilDate, setUntilDate] = useState('');
  const [mode, setMode] = useState<string>('');
  const [targetId, setTargetId] = useState<number | undefined>(undefined);
  const [availableTechs, setAvailableTechs] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);

  useEffect(() => {
    if (tech.active_tickets > 0) {
      const token = localStorage.getItem('token');
      const h = { headers: { Authorization: `Bearer ${token}` } };
      axios.get('/api/tickets/admin/technicians/available', h)
        .then(r => setAvailableTechs(r.data.filter((t: any) => t.user_id !== tech.user_id)))
        .catch(() => {});
      axios.get('/api/tickets/admin/groups', h)
        .then(r => setGroups(r.data || []))
        .catch(() => {});
    }
  }, [tech.active_tickets]);

  // Sélection encodée "user:<id>" / "group:<id>" pour distinguer technicien et groupe
  const selValue = mode === 'single' && targetId ? `user:${targetId}`
    : mode === 'group' && targetId ? `group:${targetId}` : '';
  function onSelectTarget(v: string) {
    if (v.startsWith('group:')) { setMode('group'); setTargetId(Number(v.slice(6))); }
    else if (v.startsWith('user:')) { setMode('single'); setTargetId(Number(v.slice(5))); }
    else { setTargetId(undefined); }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 24, width: 450 }} onClick={e => e.stopPropagation()}>
        <h3 style={{ margin: '0 0 16px 0', fontSize: 18, fontWeight: 600 }}>Mettre en pause : {tech.displayname || tech.displayName}</h3>
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 4 }}>Date de reprise (optionnelle)</label>
          <input type="date" value={untilDate} onChange={e => setUntilDate(e.target.value)}
            style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, boxSizing: 'border-box' }} />
        </div>
        {tech.active_tickets > 0 && (
          <div style={{ background: '#fef2f2', borderRadius: 8, padding: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#dc2626', marginBottom: 8 }}>
              ⚠️ {tech.active_tickets} ticket(s) en cours assigné(s)
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="radio" name="reassign" checked={mode === 'single' || mode === 'group'} onChange={() => { setMode('single'); setTargetId(undefined); }} />
                <span>Réassigner à :</span>
                <select disabled={mode !== 'single' && mode !== 'group'} value={selValue} onChange={e => onSelectTarget(e.target.value)}
                  style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 12, background: '#fff' }}>
                  <option value="">Choisir...</option>
                  {availableTechs.length > 0 && (
                    <optgroup label="👤 Techniciens">
                      {availableTechs.map((t: any) => (
                        <option key={`u${t.user_id}`} value={`user:${t.user_id}`}>{t.displayname || t.displayName || t.email || `#${t.user_id}`} ({t.active_tickets} tickets)</option>
                      ))}
                    </optgroup>
                  )}
                  {groups.length > 0 && (
                    <optgroup label="👥 Groupes">
                      {groups.map((g: any) => (
                        <option key={`g${g.id}`} value={`group:${g.id}`}>{g.name}{g.members?.length ? ` (${g.members.length} membres)` : ''}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="radio" name="reassign" onChange={() => { setMode('dispatch'); setTargetId(undefined); }} />
                Dispatcher équitablement
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="radio" name="reassign" onChange={() => { setMode('unassign'); setTargetId(undefined); }} />
                Désassigner ses tickets
              </label>
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ padding: '8px 16px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 }}>Annuler</button>
          <button onClick={() => onConfirm(tech.user_id, untilDate, mode, targetId)}
            style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: '#f59e0b', color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
            Confirmer la pause
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ROLE PERMISSIONS MANAGER
// ─────────────────────────────────────────────────────────────────────────────
const ALL_ROLES = ['readonly', 'user', 'technician', 'supervisor', 'admin', 'superadmin'];

const ROLE_DISPLAY: Record<string, { label: string; icon: string; color: string }> = {
  readonly:   { label: 'Lecture',     icon: '👁',  color: '#94a3b8' },
  user:       { label: 'Utilisateur', icon: '👤',  color: '#64748b' },
  technician: { label: 'Technicien',  icon: '🔧',  color: '#6366f1' },
  supervisor: { label: 'Superviseur', icon: '🎯',  color: '#f59e0b' },
  admin:      { label: 'Admin',       icon: '⚙️',  color: '#ef4444' },
  superadmin: { label: 'Superadmin',  icon: '🔑',  color: '#7c3aed' },
};

const PERMISSION_GROUPS = [
  {
    label: '🎫 Tickets',
    perms: [
      { key: 'ticket:read',        label: 'Voir les tickets' },
      { key: 'ticket:create',      label: 'Créer un ticket' },
      { key: 'ticket:update',      label: 'Modifier un ticket' },
      { key: 'ticket:delete',      label: 'Supprimer un ticket' },
      { key: 'ticket:view_all',    label: 'Voir tous les tickets' },
      { key: 'ticket:assign',      label: 'Assigner un ticket' },
      { key: 'ticket:assign_self', label: "S'auto-assigner" },
      { key: 'ticket:escalate',    label: 'Escalader' },
      { key: 'ticket:close',       label: 'Fermer' },
      { key: 'ticket:reopen',      label: 'Réouvrir' },
      { key: 'ticket:change_type', label: 'Changer le type (Incident/Demande)' },
    ]
  },
  {
    label: '💬 Commentaires',
    perms: [
      { key: 'comment:write_public',   label: 'Écrire un commentaire' },
      { key: 'comment:write_internal', label: 'Commentaire interne' },
      { key: 'comment:read_private',   label: 'Voir les internes' },
    ]
  },
  {
    label: '📎 Fichiers & Stats',
    perms: [
      { key: 'attachment:upload',    label: 'Joindre des fichiers' },
      { key: 'dashboard:view_stats', label: 'Voir les statistiques' },
      { key: 'dashboard:view_kpi',   label: 'Voir les KPI' },
      { key: 'ticket:view_rejected', label: 'Voir les tickets rejetés' },
    ]
  },
  {
    label: '⚙️ Administration',
    perms: [
      { key: 'sla:configure',  label: 'Configurer les SLA' },
      { key: 'category:manage', label: 'Gérer les catégories' },
      { key: 'group:manage',    label: 'Gérer les groupes' },
      { key: 'rules:manage',    label: "Géles règles d'assignation" },
      { key: 'admin:access',    label: 'Accès administration' },
    ]
  },
];

function RolePermissionsManager() {
  const [permissions, setPermissions] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => { load(); }, []);

  async function load() {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/role-permissions', { headers: { Authorization: `Bearer ${token}` } });
      setPermissions(res.data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }

  function toggle(permKey: string, role: string) {
    setPermissions(prev => {
      const current = prev[permKey] || [];
      const has = current.includes(role);
      return { ...prev, [permKey]: has ? current.filter(r => r !== role) : [...current, role] };
    });
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    try {
      const token = localStorage.getItem('token');
      await axios.put('/api/tickets/admin/role-permissions', { permissions }, { headers: { Authorization: `Bearer ${token}` } });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setSaving(false);
  }

  if (loading) return <div style={{ textAlign: 'center', padding: 40, color: '#64748b' }}>Chargement...</div>;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Permissions par rôle</h3>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#64748b' }}>Définissez ce que chaque rôle peut faire dans le module tickets</p>
        </div>
        <button onClick={save} disabled={saving}
          style={{ padding: '10px 24px', background: saved ? '#22c55e' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
          {saving ? 'Enregistrement...' : saved ? '✓ Sauvegardé' : 'Enregistrer'}
        </button>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>
              <th style={{ padding: '10px 12px', textAlign: 'left', fontSize: 12, color: '#64748b', fontWeight: 600, background: '#f8fafc', borderBottom: '2px solid #e2e8f0', minWidth: 200 }}>
                Action
              </th>
              {ALL_ROLES.map(role => {
                const rd = ROLE_DISPLAY[role];
                return (
                  <th key={role} style={{ padding: '10px 8px', textAlign: 'center', background: '#f8fafc', borderBottom: '2px solid #e2e8f0', minWidth: 90 }}>
                    <div style={{ fontSize: 16 }}>{rd.icon}</div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: rd.color, marginTop: 2 }}>{rd.label}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {PERMISSION_GROUPS.map(group => (
              <React.Fragment key={group.label}>
                <tr>
                  <td colSpan={ALL_ROLES.length + 1} style={{ padding: '10px 12px 6px', fontWeight: 700, fontSize: 12, color: '#374151', background: '#f1f5f9', borderTop: '1px solid #e2e8f0' }}>
                    {group.label}
                  </td>
                </tr>
                {group.perms.map(({ key, label }, idx) => (
                  <tr key={key} style={{ background: idx % 2 === 0 ? '#fff' : '#fafafa' }}>
                    <td style={{ padding: '10px 12px', color: '#374151', borderBottom: '1px solid #f1f5f9' }}>
                      {label}
                    </td>
                    {ALL_ROLES.map(role => {
                      const allowed = (permissions[key] || []).includes(role);
                      return (
                        <td key={role} style={{ padding: '10px 8px', textAlign: 'center', borderBottom: '1px solid #f1f5f9' }}>
                          <label style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', width: 20, height: 20 }}>
                            <input
                              type="checkbox"
                              checked={allowed}
                              onChange={() => toggle(key, role)}
                              style={{ width: 16, height: 16, cursor: 'pointer', accentColor: ROLE_DISPLAY[role].color }}
                            />
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// GROUP MANAGER
// ─────────────────────────────────────────────────────────────────────────────
function GroupManager() {
  const [groups, setGroups] = useState<any[]>([]);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [editingGroup, setEditingGroup] = useState<any>(null);
  const [addingMember, setAddingMember] = useState<number | null>(null);

  useEffect(() => { loadAll(); }, []);

  async function loadAll() {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const h = { Authorization: `Bearer ${token}` };
      const [gRes, tRes] = await Promise.all([
        axios.get('/api/tickets/admin/groups', { headers: h }),
        axios.get('/api/tickets/admin/technicians', { headers: h }),
      ]);
      setGroups(gRes.data || []);
      setTechnicians(tRes.data || []);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  }

  async function createGroup() {
    if (!newName.trim()) return;
    try {
      const token = localStorage.getItem('token');
      await axios.post('/api/tickets/admin/groups', { name: newName.trim(), description: newDesc.trim() }, { headers: { Authorization: `Bearer ${token}` } });
      setNewName(''); setNewDesc('');
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function updateGroup(id: number, name: string, description: string, is_default: boolean) {
    try {
      const token = localStorage.getItem('token');
      await axios.put(`/api/tickets/admin/groups/${id}`, { name, description, is_default }, { headers: { Authorization: `Bearer ${token}` } });
      setEditingGroup(null);
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function deleteGroup(id: number) {
    if (!confirm('Désactiver ce groupe ?')) return;
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/admin/groups/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function setDefault(id: number) {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/admin/groups/${id}/set-default`, {}, { headers: { Authorization: `Bearer ${token}` } });
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function addMember(groupId: number, userId: number) {
    try {
      const token = localStorage.getItem('token');
      await axios.post(`/api/tickets/admin/groups/${groupId}/members`, { user_id: userId }, { headers: { Authorization: `Bearer ${token}` } });
      setAddingMember(null);
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function removeMember(groupId: number, memberRowId: number) {
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/admin/groups/${groupId}/members/${memberRowId}`, { headers: { Authorization: `Bearer ${token}` } });
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>;

  return (
    <div>
      <h3 style={{ margin: '0 0 20px', fontSize: 16, fontWeight: 700 }}>Groupes de technicians</h3>
      <p style={{ margin: '0 0 20px', fontSize: 13, color: '#71717a' }}>
        Créez des groupes pour organiser l'escalade. Le groupe par défaut (Support) reçoit les tickets en premier et ne peut pas être cible d'escalade.
      </p>

      {/* Créer un groupe */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#71717a', marginBottom: 4 }}>Nom du groupe</div>
          <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Ex: Support N2" style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#71717a', marginBottom: 4 }}>Description</div>
          <input value={newDesc} onChange={e => setNewDesc(e.target.value)} placeholder="Optionnel" style={{ width: '100%', padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} />
        </div>
        <button onClick={createGroup} disabled={!newName.trim()} style={{ padding: '8px 20px', background: newName.trim() ? '#6366f1' : '#e4e4e7', color: newName.trim() ? '#fff' : '#94a3b8', border: 'none', borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: newName.trim() ? 'pointer' : 'default' }}>
          + Créer
        </button>
      </div>

      {/* Liste des groupes */}
      {groups.length === 0 && <div style={{ fontSize: 13, color: '#a1a1aa', fontStyle: 'italic' }}>Aucun groupe configuré</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {groups.map((g: any) => (
          <div key={g.id} style={{ border: `1px solid ${g.is_default ? '#6366f180' : '#e2e8f0'}`, borderRadius: 12, background: g.is_default ? '#eff6ff' : '#fff', overflow: 'hidden' }}>
            {/* En-tête du groupe */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', background: g.is_default ? '#dbeafe40' : '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
              {editingGroup?.id === g.id ? (
                <div style={{ display: 'flex', gap: 8, flex: 1 }}>
                  <input value={editingGroup.name} onChange={e => setEditingGroup({ ...editingGroup, name: e.target.value })} style={{ padding: '4px 8px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, flex: 1 }} />
                  <input value={editingGroup.description || ''} onChange={e => setEditingGroup({ ...editingGroup, description: e.target.value })} placeholder="Description" style={{ padding: '4px 8px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, flex: 1 }} />
                  <button onClick={() => updateGroup(g.id, editingGroup.name, editingGroup.description, editingGroup.is_default)} style={{ padding: '4px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>✓</button>
                  <button onClick={() => setEditingGroup(null)} style={{ padding: '4px 12px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>✕</button>
                </div>
              ) : (
                <>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: '#18181b', display: 'flex', alignItems: 'center', gap: 8 }}>
                      {g.name}
                      {g.is_default && <span style={{ fontSize: 10, fontWeight: 600, background: '#6366f1', color: '#fff', padding: '2px 8px', borderRadius: 4 }}>PAR DÉFAUT</span>}
                    </div>
                    {g.description && <div style={{ fontSize: 12, color: '#71717a', marginTop: 2 }}>{g.description}</div>}
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{(g.members || []).length} membre{(g.members || []).length !== 1 ? 's' : ''}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {!g.is_default && <button onClick={() => setDefault(g.id)} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #6366f120', fontSize: 11, fontWeight: 600, background: '#fff', color: '#6366f1', cursor: 'pointer' }}>☆ Par défaut</button>}
                    <button onClick={() => setEditingGroup(g)} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #e4e4e7', fontSize: 11, fontWeight: 600, background: '#fff', color: '#475569', cursor: 'pointer' }}>✎ Modifier</button>
                    <button onClick={() => deleteGroup(g.id)} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #fca5a5', fontSize: 11, fontWeight: 600, background: '#fff', color: '#dc2626', cursor: 'pointer' }}>🗑 Désactiver</button>
                  </div>
                </>
              )}
            </div>

            {/* Membres du groupe */}
            <div style={{ padding: '12px 16px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {(g.members || []).map((m: any) => (
                  <span key={m.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 20, background: g.is_default ? '#c7d2fe' : '#f0fdf4', fontSize: 12, fontWeight: 500, color: g.is_default ? '#3730a3' : '#166534' }}>
                    {m.displayName || m.username || `#${m.user_id}`}
                    <button onClick={() => removeMember(g.id, m.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>
                  </span>
                ))}
                {(g.members || []).length === 0 && <span style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic' }}>Aucun membre</span>}
              </div>

              {/* Ajouter un membre */}
              {addingMember === g.id ? (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <select onChange={e => { const uid = parseInt(e.target.value); if (uid) addMember(g.id, uid); }} style={{ flex: 1, padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12 }}>
                    <option value="">— Choisir un technicien —</option>
                    {technicians.filter((t: any) => !(g.members || []).some((m: any) => m.user_id === t.user_id)).map((t: any) => (
                      <option key={t.user_id} value={t.user_id}>{t.displayname || t.displayName} {t.service_complement ? `(${t.service_complement})` : ''}</option>
                    ))}
                  </select>
                  <button onClick={() => setAddingMember(null)} style={{ padding: '6px 12px', background: '#f1f5f9', border: 'none', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>Annuler</button>
                </div>
              ) : (
                <button onClick={() => setAddingMember(g.id)} style={{ padding: '4px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 12, color: '#475569', cursor: 'pointer' }}>+ Ajouter un membre</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ESCALADE MANAGER
// ─────────────────────────────────────────────────────────────────────────────
function EscaladeManager() {
  const [supportAgents, setSupportAgents] = useState<any[]>([]);
  const [escaladeTargets, setEscaladeTargets] = useState<any[]>([]);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [targetType, setTargetType] = useState<'agent' | 'supervisor' | 'group'>('agent');

  useEffect(() => { loadAll(); }, []);

  async function loadAll() {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const h = { Authorization: `Bearer ${token}` };
      const [cfgRes, techRes, grpRes] = await Promise.all([
        axios.get('/api/tickets/admin/escalade', { headers: h }),
        axios.get('/api/tickets/admin/technicians', { headers: h }),
        axios.get('/api/tickets/admin/escalade/groups', { headers: h }),
      ]);
      setSupportAgents(cfgRes.data.support_agents || []);
      setEscaladeTargets(cfgRes.data.escalade_targets || []);
      setTechnicians(techRes.data || []);
      setGroups(grpRes.data || []);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  }

  async function toggleSupportAgent(tech: any) {
    const token = localStorage.getItem('token');
    const existing = supportAgents.find(a => a.user_id === tech.user_id);
    try {
      if (existing) {
        await axios.delete(`/api/tickets/admin/escalade/support-agent/${existing.id}`, { headers: { Authorization: `Bearer ${token}` } });
      } else {
        await axios.post('/api/tickets/admin/escalade/support-agent', {
          user_id: tech.user_id, username: tech.username,
          display_name: tech.displayname || tech.displayName, email: tech.email
        }, { headers: { Authorization: `Bearer ${token}` } });
      }
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function toggleTargetAgent(tech: any) {
    const token = localStorage.getItem('token');
    const existing = escaladeTargets.find(t => t.target_type === 'agent' && t.user_id === tech.user_id);
    try {
      if (existing) {
        await axios.delete(`/api/tickets/admin/escalade/target/${existing.id}`, { headers: { Authorization: `Bearer ${token}` } });
      } else {
        await axios.post('/api/tickets/admin/escalade/target', {
          target_type: 'agent', user_id: tech.user_id, username: tech.username,
          display_name: tech.displayname || tech.displayName, email: tech.email
        }, { headers: { Authorization: `Bearer ${token}` } });
      }
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function toggleTargetSupervisor(tech: any) {
    const token = localStorage.getItem('token');
    const existing = escaladeTargets.find(t => t.target_type === 'supervisor' && t.user_id === tech.user_id);
    try {
      if (existing) {
        await axios.delete(`/api/tickets/admin/escalade/target/${existing.id}`, { headers: { Authorization: `Bearer ${token}` } });
      } else {
        await axios.post('/api/tickets/admin/escalade/target', {
          target_type: 'supervisor', user_id: tech.user_id, username: tech.username,
          display_name: tech.displayname || tech.displayName, email: tech.email
        }, { headers: { Authorization: `Bearer ${token}` } });
      }
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  async function removeTarget(id: number) {
    if (!confirm('Retirer cette cible ?')) return;
    try {
      const token = localStorage.getItem('token');
      await axios.delete(`/api/tickets/admin/escalade/target/${id}`, { headers: { Authorization: `Bearer ${token}` } });
      loadAll();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>;

  const activeTechs = technicians.filter(t => t.status === 'active');

  const techRow = (tech: any, isIn: boolean, onToggle: () => void, activeColor: string) => (
    <div key={tech.user_id} style={{
      display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px',
      border: `1px solid ${isIn ? activeColor + '40' : '#e4e4e7'}`,
      borderRadius: 8, background: isIn ? activeColor + '08' : '#fff',
    }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: '#18181b' }}>{tech.displayname || tech.displayName}</div>
        <div style={{ fontSize: 11, color: '#71717a' }}>{tech.service_complement || tech.service_code || tech.email}</div>
      </div>
      <button onClick={onToggle} style={{
        padding: '4px 10px', borderRadius: 6, border: 'none', cursor: 'pointer',
        fontSize: 12, fontWeight: 600,
        background: isIn ? '#fef2f2' : '#f0fdf4',
        color: isIn ? '#dc2626' : '#16a34a',
        whiteSpace: 'nowrap',
      }}>
        {isIn ? '✕ Retirer' : '+ Ajouter'}
      </button>
    </div>
  );

  const nonDefaultGroups = groups.filter(g => !g.is_default);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
      <div>
        <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Équipe support</h3>
        <p style={{ margin: '0 0 16px', fontSize: 12, color: '#71717a' }}>Agents configurés comme cibles d'escalade individuelle.</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {activeTechs.length === 0 && <div style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic' }}>Aucun technicien actif</div>}
          {activeTechs.map(tech => {
            const isIn = supportAgents.some(a => a.user_id === tech.user_id);
            return techRow(tech, isIn, () => toggleSupportAgent(tech), '#6366f1');
          })}
        </div>
      </div>

      <div>
        <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Cibles d'escalade</h3>
        <p style={{ margin: '0 0 16px', fontSize: 12, color: '#71717a' }}>Agents ou groupes vers lesquels escalader un ticket.</p>

        <div style={{ display: 'flex', gap: 4, marginBottom: 12 }}>
          <button onClick={() => setTargetType('group')}
            style={{ padding: '5px 14px', borderRadius: 6, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 12, background: targetType === 'group' ? '#6366f1' : '#f1f5f9', color: targetType === 'group' ? '#fff' : '#475569' }}>
            👥 Groupe
          </button>
          <button onClick={() => setTargetType('agent')}
            style={{ padding: '5px 14px', borderRadius: 6, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 12, background: targetType === 'agent' ? '#6366f1' : '#f1f5f9', color: targetType === 'agent' ? '#fff' : '#475569' }}>
            👤 Agent
          </button>
          <button onClick={() => setTargetType('supervisor')}
            style={{ padding: '5px 14px', borderRadius: 6, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 12, background: targetType === 'supervisor' ? '#6366f1' : '#f1f5f9', color: targetType === 'supervisor' ? '#fff' : '#475569' }}>
            🎯 Superviseur
          </button>
        </div>

        {targetType === 'agent' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activeTechs.length === 0 && <div style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic' }}>Aucun technicien actif</div>}
            {activeTechs.map(tech => {
              const isIn = escaladeTargets.some(t => t.target_type === 'agent' && t.user_id === tech.user_id);
              return techRow(tech, isIn, () => toggleTargetAgent(tech), '#8b5cf6');
            })}
          </div>
        ) : targetType === 'supervisor' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activeTechs.length === 0 && <div style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic' }}>Aucun technicien actif</div>}
            {activeTechs.map(tech => {
              const isIn = escaladeTargets.some(t => t.target_type === 'supervisor' && t.user_id === tech.user_id);
              return techRow(tech, isIn, () => toggleTargetSupervisor(tech), '#f59e0b');
            })}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {nonDefaultGroups.length === 0 && (
              <div style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic' }}>
                Aucun groupe d'escalade configuré.<br />
                <span style={{ fontSize: 11 }}>Créez des groupes dans l'onglet « Groupes » (les groupes par défaut ne sont pas disponibles pour l'escalade).</span>
              </div>
            )}
            {nonDefaultGroups.map(g => (
                <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 8, border: '1px solid #22c55e40', background: '#f0fdf4' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 6, background: '#22c55e', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: '#fff', flexShrink: 0 }}>
                    👥
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#14532d' }}>{g.name}</div>
                    <div style={{ fontSize: 11, color: '#16a34a' }}>
                      {(g.members || []).length} membre{(g.members || []).length !== 1 ? 's' : ''}
                      {g.description ? ` · ${g.description}` : ''}
                    </div>
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TICKET PARAMS MANAGER
// ─────────────────────────────────────────────────────────────────────────────
// Prise en main à distance IRS : adresse de la plateforme et clé API dédiée (portées hosts:read + remotecontrol:write).
// Enregistrée à part (routes /remote-control-config) : la clé n'est jamais renvoyée au navigateur, seulement sa fin.
function RemoteControlSettings({ sectionStyle, sectionTitleStyle, rowStyle, lblStyle }: {
  sectionStyle: React.CSSProperties; sectionTitleStyle: React.CSSProperties; rowStyle: React.CSSProperties; lblStyle: React.CSSProperties;
}) {
  const [cfg, setCfg] = useState<{ url: string; defaultUrl: string; hasKey: boolean; keyHint: string } | null>(null);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };

  useEffect(() => {
    axios.get('/api/tickets/admin/remote-control-config', { headers })
      .then(r => { setCfg(r.data); setUrl(r.data?.url || ''); })
      .catch(() => setMsg({ ok: false, text: 'Paramétrage de la prise en main indisponible.' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (clearKey = false) => {
    setBusy(true); setMsg(null);
    try {
      const r = await axios.put('/api/tickets/admin/remote-control-config', { url, apiKey: apiKey.trim() || undefined, clearKey }, { headers });
      setCfg(r.data); setApiKey('');
      setMsg({ ok: true, text: clearKey ? 'Clé effacée.' : 'Enregistré.' });
    } catch (e: any) { setMsg({ ok: false, text: e.response?.data?.message || 'Erreur' }); }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true); setMsg(null);
    try { const r = await axios.post('/api/tickets/admin/remote-control-config/test', {}, { headers }); setMsg({ ok: true, text: r.data?.message || 'Connexion OK' }); }
    catch (e: any) { setMsg({ ok: false, text: e.response?.data?.message || 'Échec du test' }); }
    setBusy(false);
  };

  const btn = (bg: string): React.CSSProperties => ({ padding: '8px 16px', background: busy ? '#94a3b8' : bg, color: '#fff', border: 'none', borderRadius: 8, cursor: busy ? 'default' : 'pointer', fontWeight: 600, fontSize: 13, flexShrink: 0 });

  return (
    <div style={sectionStyle}>
      <div style={sectionTitleStyle}>🖥️ Prise en main à distance (IRS)</div>
      {!cfg ? <div style={{ fontSize: 12, color: msg ? '#dc2626' : '#94a3b8' }}>{msg?.text || 'Chargement...'}</div> : <>
        <div style={rowStyle}>
          <label style={lblStyle}>Adresse de la plateforme IRS</label>
          <input value={url} onChange={e => setUrl(e.target.value)} style={{ ...inputStyle, flex: 1 }}
            placeholder={cfg.defaultUrl ? `Vide = ${cfg.defaultUrl} (carte « Studio IRS »)` : 'https://plateforme-irs'} />
        </div>
        <div style={rowStyle}>
          <label style={lblStyle}>Clé API de prise en main</label>
          <input type="password" autoComplete="new-password" value={apiKey} onChange={e => setApiKey(e.target.value)} style={{ ...inputStyle, flex: 1 }}
            placeholder={cfg.hasKey ? `Clé enregistrée (${cfg.keyHint}) — saisir pour la remplacer` : 'Aucune clé enregistrée'} />
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginBottom: 10 }}>
          {cfg.hasKey && <button onClick={() => { if (confirm('Effacer la clé API de prise en main ? La prise en main sera indisponible.')) void save(true); }} disabled={busy} style={btn('#dc2626')}>Effacer la clé</button>}
          <button onClick={test} disabled={busy || !cfg.hasKey} style={{ ...btn('#0f172a'), opacity: cfg.hasKey ? 1 : 0.5 }}>Tester</button>
          <button onClick={() => save()} disabled={busy} style={btn('#6366f1')}>{busy ? '…' : 'Enregistrer'}</button>
        </div>
        {msg && <div style={{ fontSize: 12, fontWeight: 600, color: msg.ok ? '#16a34a' : '#dc2626', marginBottom: 8 }}>{msg.ok ? '✓ ' : ''}{msg.text}</div>}
        <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.5 }}>
          Clé créée dans IRS › Administration › Clés API, rattachée au tenant des postes, avec les portées <code>hosts:read</code> et <code>remotecontrol:write</code>.
          Elle reste sur le serveur du DSIHub. Chaque prise en main est ouverte au nom de l'agent connecté au DSIHub, affiché sur le poste et journalisé dans IRS.
          L'administrateur IRS doit déclarer l'adresse du DSIHub (<code>{window.location.origin}</code>) pour que la visionneuse puisse s'afficher dans la page,
          et le navigateur des agents doit joindre la plateforme en HTTPS.
        </div>
      </>}
    </div>
  );
}

function TicketParamsManager() {
  const [config, setConfig] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Mot de passe provisoire de l'action rapide « Changement de mot de passe » — stocké
  // à part (app_settings SQLite, mêmes routes que le paramétrage SMS des Actions
  // automatiques), pas dans le config-bulk générique ci-dessus.
  const [pwdChangeValue, setPwdChangeValue] = useState('');
  const [pwdChangeLoading, setPwdChangeLoading] = useState(true);
  const [pwdChangeSaving, setPwdChangeSaving] = useState(false);
  const [pwdChangeSaved, setPwdChangeSaved] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('token');
    axios.get('/api/tickets/admin/config-all', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setConfig(r.data || {}))
      .catch(() => {})
      .finally(() => setLoading(false));

    axios.get('/api/tickets/auto-actions/settings', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setPwdChangeValue(r.data?.pwd_change_value || ''))
      .catch(() => {})
      .finally(() => setPwdChangeLoading(false));
  }, []);

  async function savePwdChange() {
    setPwdChangeSaving(true);
    try {
      const token = localStorage.getItem('token');
      // Le back-end fusionne les champs manquants avec leurs valeurs déjà stockées
      // (sms_message/sms_tuto_link/ad_sync_url) : on ne renvoie que celui qu'on édite ici.
      const r = await axios.get('/api/tickets/auto-actions/settings', { headers: { Authorization: `Bearer ${token}` } });
      await axios.post('/api/tickets/auto-actions/settings', { ...r.data, pwd_change_value: pwdChangeValue }, { headers: { Authorization: `Bearer ${token}` } });
      setPwdChangeSaved(true);
      setTimeout(() => setPwdChangeSaved(false), 2000);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setPwdChangeSaving(false);
  }

  function get(key: string, fallback: string = ''): string {
    return config[key] ?? fallback;
  }

  function set(key: string, value: string) {
    setConfig(prev => ({ ...prev, [key]: value }));
  }

  async function save() {
    setSaving(true);
    try {
      const token = localStorage.getItem('token');
      await axios.put('/api/tickets/admin/config-bulk', config, { headers: { Authorization: `Bearer ${token}` } });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setSaving(false);
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>;

  const sectionStyle: React.CSSProperties = { border: '1px solid #e2e8f0', borderRadius: 10, padding: 20, marginBottom: 16, background: '#f8fafc' };
  const sectionTitleStyle: React.CSSProperties = { fontSize: 14, fontWeight: 700, marginBottom: 14, color: '#18181b' };
  const rowStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 };
  const lblStyle: React.CSSProperties = { fontSize: 13, fontWeight: 500, minWidth: 200, flexShrink: 0, color: '#374151' };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>⚙️ Paramètres du module tickets</h3>
        <button onClick={save} disabled={saving}
          style={{ padding: '8px 20px', background: saving ? '#94a3b8' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          {saving ? 'Enregistrement...' : 'Enregistrer tout'}
        </button>
      </div>

      {saved && <div style={{ fontSize: 12, color: '#16a34a', fontWeight: 600, marginBottom: 12 }}>✓ Paramètres enregistrés</div>}

      {/* Live Chat */}
      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>🟢 Live Chat</div>
        <div style={rowStyle}>
          <label style={lblStyle}>Nom du chat</label>
          <input value={get('chat_name', 'Support DSI')} onChange={e => set('chat_name', e.target.value)}
            style={{ ...inputStyle, flex: 1 }} />
        </div>
        <div style={rowStyle}>
          <label style={lblStyle}>Logo du chat (URL ou emoji)</label>
          <input value={get('chat_logo', '💬')} onChange={e => set('chat_logo', e.target.value)}
            style={{ ...inputStyle, flex: 1 }} placeholder="https://... ou emoji" />
          {get('chat_logo') && <span style={{ fontSize: 28 }}>{get('chat_logo').startsWith('http') ? <img src={get('chat_logo')} style={{ height: 28 }} /> : get('chat_logo')}</span>}
        </div>
      </div>

      {/* Couleurs */}
      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>🎨 Apparence</div>
        <div style={rowStyle}>
          <label style={lblStyle}>Couleur principale</label>
          <input type="color" value={get('primary_color', '#6366f1')} onChange={e => set('primary_color', e.target.value)}
            style={{ width: 44, height: 36, border: '1px solid #e2e8f0', borderRadius: 6, cursor: 'pointer', padding: 2 }} />
          <input value={get('primary_color', '#6366f1')} onChange={e => set('primary_color', e.target.value)}
            style={{ ...inputStyle, width: 100 }} />
          <div style={{ width: 40, height: 24, borderRadius: 6, background: get('primary_color', '#6366f1') }} />
        </div>
        <div style={rowStyle}>
          <label style={lblStyle}>Couleur secondaire</label>
          <input type="color" value={get('secondary_color', '#818cf8')} onChange={e => set('secondary_color', e.target.value)}
            style={{ width: 44, height: 36, border: '1px solid #e2e8f0', borderRadius: 6, cursor: 'pointer', padding: 2 }} />
          <input value={get('secondary_color', '#818cf8')} onChange={e => set('secondary_color', e.target.value)}
            style={{ ...inputStyle, width: 100 }} />
          <div style={{ width: 40, height: 24, borderRadius: 6, background: `linear-gradient(135deg, ${get('primary_color', '#6366f1')}, ${get('secondary_color', '#818cf8')})` }} />
        </div>
      </div>

      {/* Active Directory */}
      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>🏢 Active Directory</div>
        <div style={rowStyle}>
          <label style={lblStyle}>Nom de l'annuaire AD</label>
          <input value={get('ad_name', 'Active Directory')} onChange={e => set('ad_name', e.target.value)}
            style={{ ...inputStyle, flex: 1 }} placeholder="Ex: Annuaire Ivry, Active Directory..." />
        </div>
        <div style={rowStyle}>
          <label style={lblStyle}>Valeur par défaut identifiant</label>
          <input value={get('ad_default_username', 'windows')} onChange={e => set('ad_default_username', e.target.value)}
            style={{ ...inputStyle, flex: 1 }} placeholder="Ex: windows, session..." />
          <span style={{ fontSize: 11, color: '#94a3b8' }}>Utilisé comme placeholder dans le champ identifiant</span>
        </div>
      </div>

      {/* Mot de passe provisoire (action rapide « Changement de mot de passe ») */}
      <div style={sectionStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={sectionTitleStyle}>🔐 Mot de passe provisoire</div>
          {pwdChangeSaved && <div style={{ fontSize: 12, color: '#16a34a', fontWeight: 600 }}>✓ Enregistré</div>}
        </div>
        {pwdChangeLoading ? (
          <div style={{ fontSize: 12, color: '#94a3b8' }}>Chargement...</div>
        ) : (
          <>
            <div style={rowStyle}>
              <label style={lblStyle}>Valeur imposée par la DSI</label>
              <input value={pwdChangeValue} onChange={e => setPwdChangeValue(e.target.value)}
                style={{ ...inputStyle, flex: 1 }} placeholder="Ex : 100% service public" />
              <button onClick={savePwdChange} disabled={pwdChangeSaving}
                style={{ padding: '8px 16px', background: pwdChangeSaving ? '#94a3b8' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13, flexShrink: 0 }}>
                {pwdChangeSaving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              Utilisée par l'action rapide « Changement de mot de passe » (module Tickets et /fast) : valeur unique,
              affichée automatiquement à l'agent dans la modale de confirmation — jamais saisie au cas par cas, jamais transmise par mail.
            </div>
          </>
        )}
      </div>

      <RemoteControlSettings sectionStyle={sectionStyle} sectionTitleStyle={sectionTitleStyle} rowStyle={rowStyle} lblStyle={lblStyle} />

      {/* Fonctionnalités */}
      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>✨ Fonctionnalités</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#18181b' }}>Reformulation IA</div>
            <div style={{ fontSize: 12, color: '#64748b' }}>Affiche le bouton de reformulation IA dans la zone de commentaire</div>
          </div>
          <label style={{ position: 'relative', display: 'inline-block', width: 44, height: 24, cursor: 'pointer', flexShrink: 0 }}>
            <input type="checkbox" checked={get('ai_reformulation_enabled', 'true') !== 'false'} onChange={e => set('ai_reformulation_enabled', String(e.target.checked))}
              style={{ opacity: 0, width: 0, height: 0 }} />
            <span style={{ position: 'absolute', inset: 0, borderRadius: 24, transition: 'background 0.2s', background: get('ai_reformulation_enabled', 'true') !== 'false' ? '#6366f1' : '#cbd5e1' }}>
              <span style={{ position: 'absolute', top: 3, left: get('ai_reformulation_enabled', 'true') !== 'false' ? 23 : 3, width: 18, height: 18, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
            </span>
          </label>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0' }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#18181b' }}>Dictée vocale</div>
            <div style={{ fontSize: 12, color: '#64748b' }}>Affiche le bouton de dictée vocale dans la zone de commentaire</div>
          </div>
          <label style={{ position: 'relative', display: 'inline-block', width: 44, height: 24, cursor: 'pointer', flexShrink: 0 }}>
            <input type="checkbox" checked={get('voice_dictation_enabled', 'true') !== 'false'} onChange={e => set('voice_dictation_enabled', String(e.target.checked))}
              style={{ opacity: 0, width: 0, height: 0 }} />
            <span style={{ position: 'absolute', inset: 0, borderRadius: 24, transition: 'background 0.2s', background: get('voice_dictation_enabled', 'true') !== 'false' ? '#6366f1' : '#cbd5e1' }}>
              <span style={{ position: 'absolute', top: 3, left: get('voice_dictation_enabled', 'true') !== 'false' ? 23 : 3, width: 18, height: 18, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
            </span>
          </label>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={save} disabled={saving}
          style={{ padding: '8px 20px', background: saving ? '#94a3b8' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          {saving ? 'Enregistrement...' : 'Enregistrer tout'}
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CLOSURE MANAGER — délai de clôture auto + log des clôtures
// ─────────────────────────────────────────────────────────────────────────────
function ClosureManager() {
  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };
  const [days, setDays] = useState<string>('7');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingLog, setLoadingLog] = useState(true);

  const loadLog = () => {
    setLoadingLog(true);
    axios.get('/api/tickets/admin/closure-log?limit=200', { headers: h })
      .then(r => { setLog(r.data.rows || []); setTotal(r.data.total || 0); })
      .catch(() => {})
      .finally(() => setLoadingLog(false));
  };

  useEffect(() => {
    axios.get('/api/tickets/admin/config-all', { headers: h })
      .then(r => setDays(String(r.data?.auto_close_days ?? '7')))
      .catch(() => {})
      .finally(() => setLoaded(true));
    loadLog();
  }, []);

  async function saveDays() {
    setSaving(true);
    try {
      await axios.put('/api/tickets/admin/config-bulk', { auto_close_days: days }, { headers: h });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setSaving(false);
  }

  async function runNow() {
    if (!window.confirm('Lancer maintenant la clôture automatique des tickets résolus dépassant le délai ?')) return;
    setRunning(true);
    try {
      const r = await axios.post('/api/tickets/admin/closure/run', {}, { headers: h });
      alert(r.data?.message || 'Terminé.');
      loadLog();
    } catch (e: any) { alert(e.response?.data?.message || 'Erreur'); }
    setRunning(false);
  }

  const sectionStyle: React.CSSProperties = { border: '1px solid #e2e8f0', borderRadius: 10, padding: 20, marginBottom: 16, background: '#f8fafc' };
  const sectionTitleStyle: React.CSSProperties = { fontSize: 14, fontWeight: 700, marginBottom: 14, color: '#18181b' };

  const fmtDate = (s: string) => s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const sourceBadge = (row: any) => {
    if (row.is_auto) return <span style={{ background: '#ede9fe', color: '#6d28d9', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>Automatique</span>;
    if (row.by_requester) return <span style={{ background: '#dbeafe', color: '#1d4ed8', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>Demandeur</span>;
    return <span style={{ background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>Technicien</span>;
  };

  return (
    <div>
      <h3 style={{ margin: '0 0 20px', fontSize: 16, fontWeight: 700 }}>🔒 Clôture des tickets</h3>

      {/* Réglage du délai */}
      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>Clôture automatique</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <label style={{ fontSize: 13, fontWeight: 500, color: '#374151' }}>Durée avant clôture auto (jours, une fois le ticket résolu)</label>
          <input type="number" min={0} value={loaded ? days : ''} onChange={e => setDays(e.target.value)}
            style={{ ...inputStyle, width: 80 }} />
          <button onClick={saveDays} disabled={saving}
            style={{ padding: '8px 16px', background: saving ? '#94a3b8' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
            {saving ? 'Enregistrement...' : 'Enregistrer'}
          </button>
          {saved && <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 600 }}>✓ Enregistré</span>}
        </div>
        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>
          0 = désactivé. La clôture s'exécute automatiquement chaque nuit à minuit. Par défaut : 7 jours.
        </div>
        <div style={{ marginTop: 12 }}>
          <button onClick={runNow} disabled={running}
            style={{ padding: '7px 14px', background: running ? '#94a3b8' : '#fff', color: '#6366f1', border: '1px solid #6366f1', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 12 }}>
            {running ? 'En cours...' : '▶ Lancer la clôture maintenant'}
          </button>
        </div>
      </div>

      {/* Log des clôtures */}
      <div style={sectionStyle}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={sectionTitleStyle}>Log des clôtures {total > 0 && <span style={{ fontWeight: 500, color: '#94a3b8' }}>({total})</span>}</div>
          <button onClick={loadLog} style={{ padding: '5px 12px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#475569' }}>↻ Rafraîchir</button>
        </div>
        {loadingLog ? (
          <div style={{ padding: 20, textAlign: 'center', color: '#94a3b8' }}>Chargement...</div>
        ) : log.length === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>Aucune clôture enregistrée.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#64748b', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: '8px 10px' }}>Ticket</th>
                  <th style={{ padding: '8px 10px' }}>Titre</th>
                  <th style={{ padding: '8px 10px' }}>Clôturé par</th>
                  <th style={{ padding: '8px 10px' }}>Source</th>
                  <th style={{ padding: '8px 10px' }}>Date</th>
                </tr>
              </thead>
              <tbody>
                {log.map(row => (
                  <tr key={row.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '8px 10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                      <a href={`/tickets/${row.ticket_id}`} style={{ color: '#6366f1', textDecoration: 'none' }}>#{row.ticket_id}</a>
                    </td>
                    <td style={{ padding: '8px 10px', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.ticket_title}>{row.ticket_title || '—'}</td>
                    <td style={{ padding: '8px 10px' }}>{row.is_auto ? 'Système' : (row.closed_by || '—')}</td>
                    <td style={{ padding: '8px 10px' }}>{sourceBadge(row)}</td>
                    <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', color: '#64748b' }}>{fmtDate(row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SATISFACTION TAB
// ─────────────────────────────────────────────────────────────────────────────
function SatisfactionTab() {
  const token = localStorage.getItem('token');
  const h = { Authorization: `Bearer ${token}` };
  const [stats, setStats] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    axios.get('/api/live/satisfaction', { headers: h })
      .then(r => setStats(r.data))
      .catch(() => setStats(null))
      .finally(() => setLoading(false));
  }, []);

  function starLabel(r: number) {
    return ['', 'Très insatisfait', 'Insatisfait', 'Correct', 'Satisfait', 'Très satisfait'][r] || '';
  }

  function starEmoji(r: number) {
    return r >= 5 ? '😄' : r === 4 ? '🙂' : r === 3 ? '😐' : r === 2 ? '😕' : '😞';
  }

  const avgColor = !stats?.avg_rating ? '#94a3b8'
    : stats.avg_rating >= 4 ? '#16a34a'
    : stats.avg_rating >= 3 ? '#d97706'
    : '#dc2626';

  if (loading) return (
    <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement…</div>
  );

  if (!stats || stats.total === 0) return (
    <div style={{ padding: 48, textAlign: 'center' }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>📭</div>
      <div style={{ fontSize: 15, fontWeight: 600, color: '#64748b' }}>Aucune évaluation pour l'instant</div>
      <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 6 }}>Les avis des utilisateurs apparaîtront ici après chaque session live.</div>
    </div>
  );

  const maxCount = Math.max(...(stats.distribution || []).map((d: any) => d.count), 1);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

      {/* ── KPI row ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 12 }}>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px', textAlign: 'center' }}>
          <div style={{ fontSize: 38, fontWeight: 900, color: avgColor, lineHeight: 1 }}>
            {stats.avg_rating > 0 ? stats.avg_rating.toFixed(1) : '—'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 2, margin: '6px 0 4px' }}>
            {[1,2,3,4,5].map(i => (
              <span key={i} style={{ fontSize: 16, opacity: i <= Math.round(stats.avg_rating) ? 1 : 0.2 }}>⭐</span>
            ))}
          </div>
          <div style={{ fontSize: 12, color: '#64748b' }}>Note moyenne</div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px', textAlign: 'center' }}>
          <div style={{ fontSize: 36, fontWeight: 800, color: '#6366f1', lineHeight: 1 }}>{stats.total}</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>Évaluations</div>
        </div>
        {stats.distribution?.filter((d: any) => d.rating >= 4).length > 0 && (() => {
          const satisfied = stats.distribution.filter((d: any) => d.rating >= 4).reduce((sum: number, d: any) => sum + d.count, 0);
          const pct = Math.round(satisfied / stats.total * 100);
          return (
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 12, padding: '18px 20px', textAlign: 'center' }}>
              <div style={{ fontSize: 36, fontWeight: 800, color: '#16a34a', lineHeight: 1 }}>{pct}%</div>
              <div style={{ fontSize: 12, color: '#15803d', marginTop: 8 }}>Satisfaits (4★+)</div>
            </div>
          );
        })()}
      </div>

      {/* ── Distribution bars ── */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b', marginBottom: 14 }}>Répartition des notes</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[5,4,3,2,1].map(star => {
            const d = stats.distribution?.find((x: any) => x.rating === star);
            const count = d?.count || 0;
            const pct = Math.round(count / maxCount * 100);
            const barColor = star >= 4 ? '#22c55e' : star === 3 ? '#f59e0b' : '#ef4444';
            return (
              <div key={star} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 60, display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                  {[1,2,3,4,5].map(i => <span key={i} style={{ fontSize: 12, opacity: i <= star ? 1 : 0.15 }}>⭐</span>)}
                </div>
                <div style={{ flex: 1, background: '#f1f5f9', borderRadius: 6, height: 10, overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, background: barColor, height: '100%', borderRadius: 6, transition: 'width 0.4s' }} />
                </div>
                <div style={{ width: 28, textAlign: 'right', fontSize: 12, fontWeight: 600, color: '#475569', flexShrink: 0 }}>{count}</div>
                <div style={{ width: 60, fontSize: 11, color: '#94a3b8', flexShrink: 0 }}>{starLabel(star)}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Trend chart ── */}
      {stats.daily?.length > 1 && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b', marginBottom: 14 }}>Évolution de la satisfaction — 30 derniers jours</div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 80, overflowX: 'auto' }}>
            {stats.daily.map((d: any) => {
              const h = Math.round((d.avg_rating / 5) * 70);
              const c = d.avg_rating >= 4 ? '#22c55e' : d.avg_rating >= 3 ? '#f59e0b' : '#ef4444';
              return (
                <div key={d.day} title={`${d.day} — ★ ${d.avg_rating} (${d.count} avis)`}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, flex: 1, minWidth: 20 }}>
                  <div style={{ width: '100%', height: h, background: c, borderRadius: '3px 3px 0 0', opacity: 0.85, minHeight: 3 }} />
                  <div style={{ fontSize: 8, color: '#94a3b8', writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>
                    {d.day.substring(5)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Recent comments ── */}
      {stats.recent?.filter((r: any) => r.comment).length > 0 && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b', marginBottom: 14 }}>Commentaires récents</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {stats.recent.filter((r: any) => r.comment).map((r: any, i: number) => (
              <div key={i} style={{ padding: '12px 14px', background: '#f8fafc', borderRadius: 10, border: '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span style={{ fontSize: 16 }}>{starEmoji(r.rating)}</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    {[1,2,3,4,5].map(i => <span key={i} style={{ fontSize: 12, opacity: i <= r.rating ? 1 : 0.2 }}>⭐</span>)}
                  </div>
                  <span style={{ fontSize: 11, color: '#94a3b8', marginLeft: 'auto' }}>
                    {new Date(r.created_at).toLocaleDateString('fr-FR')}
                  </span>
                  {r.ticket_id && (
                    <a href={`/tickets/${r.ticket_id}`} target="_blank" rel="noreferrer"
                      style={{ fontSize: 11, color: '#6366f1', textDecoration: 'none', fontWeight: 600 }}>
                      #{r.ticket_id}
                    </a>
                  )}
                </div>
                <div style={{ fontSize: 13, color: '#374151', lineHeight: 1.5, fontStyle: 'italic' }}>
                  "{r.comment}"
                </div>
                {(r.user_display_name || r.tech_display_name) && (
                  <div style={{ marginTop: 6, fontSize: 11, color: '#94a3b8' }}>
                    👤 {r.user_display_name || '—'}
                    {r.tech_display_name && <span> · 👨‍💻 {r.tech_display_name}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── All ratings (no comment) ── */}
      {stats.recent?.filter((r: any) => !r.comment).length > 0 && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b', marginBottom: 10 }}>Évaluations sans commentaire</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {stats.recent.filter((r: any) => !r.comment).map((r: any, i: number) => (
              <span key={i} title={`${r.user_display_name || '—'} · ${new Date(r.created_at).toLocaleDateString('fr-FR')}`}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  padding: '3px 10px', borderRadius: 20, fontSize: 12,
                  background: r.rating >= 4 ? '#f0fdf4' : r.rating >= 3 ? '#fffbeb' : '#fef2f2',
                  color: r.rating >= 4 ? '#15803d' : r.rating >= 3 ? '#92400e' : '#dc2626',
                  border: `1px solid ${r.rating >= 4 ? '#86efac' : r.rating >= 3 ? '#fde68a' : '#fecaca'}`,
                }}>
                {[...Array(r.rating)].map((_, i) => <span key={i} style={{ fontSize: 11 }}>⭐</span>)}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── TRANSPOSITION DES GROUPES GLPI → GROUPES APP ────────────────────────
interface GroupMapRow { glpi_group_id: number; group_name: string; ticket_count: number; app_group_id: number | null; }
interface AppGroupRef { id: number; name: string; description?: string; is_default?: boolean; }

function GroupMappingManager() {
  const [rows, setRows] = useState<GroupMapRow[]>([]);
  const [appGroups, setAppGroups] = useState<AppGroupRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [msg, setMsg] = useState('');
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/group-mapping/used', { headers: { Authorization: `Bearer ${token}` } });
      setRows(res.data.rows || []);
      setAppGroups(res.data.appGroups || []);
    } catch (e) { console.error(e); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  async function saveOne(glpiGroupId: number, appGroupId: number | null) {
    setRows(prev => prev.map(r => r.glpi_group_id === glpiGroupId ? { ...r, app_group_id: appGroupId } : r));
    try {
      const token = localStorage.getItem('token');
      await axios.put('/api/tickets/admin/group-mapping',
        { glpi_group_id: glpiGroupId, app_group_id: appGroupId },
        { headers: { Authorization: `Bearer ${token}` } });
    } catch { setMsg('Erreur lors de l\'enregistrement'); }
  }

  async function applyMapping() {
    if (!confirm('Appliquer les correspondances aux tickets existants ?')) return;
    setApplying(true);
    try {
      const token = localStorage.getItem('token');
      const res = await axios.post('/api/tickets/admin/group-mapping/apply', {}, { headers: { Authorization: `Bearer ${token}` } });
      setMsg(`Mappage appliqué : ${res.data.updated} assignation(s) de groupe créée(s).`);
    } catch { setMsg('Erreur lors de l\'application'); }
    finally { setApplying(false); }
  }

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Chargement…</div>;

  const mappedCount = rows.filter(r => r.app_group_id != null).length;
  const displayedRows = onlyUnmapped ? rows.filter(r => r.app_group_id == null) : rows;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 700 }}>Transposition des groupes GLPI → Groupes techniciens</h3>
          <p style={{ margin: 0, fontSize: 12, color: '#71717a' }}>
            Associez chaque groupe GLPI à un groupe de techniciens de l'application. {mappedCount}/{rows.length} mappés.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setOnlyUnmapped(v => !v)}
            title="N'afficher que les groupes non mappés"
            style={{ padding: '8px 14px', borderRadius: 8, border: `1px solid ${onlyUnmapped ? '#fbbf24' : '#e2e8f0'}`, background: onlyUnmapped ? '#fffbeb' : '#fff', color: onlyUnmapped ? '#92400e' : '#475569', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
            {onlyUnmapped ? '☑' : '☐'} Non mappés
          </button>
          <button onClick={applyMapping} disabled={applying} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg,#2563eb,#4f46e5)', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
            {applying ? '…' : '✅ Appliquer aux tickets'}
          </button>
        </div>
      </div>
      {msg && <div style={{ marginBottom: 12, padding: '8px 12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, color: '#166534', fontSize: 13 }}>{msg}</div>}

      <div style={{ maxHeight: '60vh', overflowY: 'auto', border: '1px solid #f1f5f9', borderRadius: 10 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: '#f8fafc', position: 'sticky', top: 0 }}>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 700, color: '#475569' }}>Groupe GLPI</th>
              <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 700, color: '#475569', width: 90 }}>Tickets</th>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 700, color: '#475569', width: 320 }}>Groupe APP</th>
            </tr>
          </thead>
          <tbody>
            {displayedRows.map(r => (
              <tr key={r.glpi_group_id} style={{ borderTop: '1px solid #f1f5f9' }}>
                <td style={{ padding: '8px 12px', color: '#1e293b' }}>{r.group_name}</td>
                <td style={{ padding: '8px 12px', textAlign: 'center', color: '#64748b' }}>{r.ticket_count}</td>
                <td style={{ padding: '8px 12px' }}>
                  <select
                    value={r.app_group_id ?? ''}
                    onChange={e => saveOne(r.glpi_group_id, e.target.value ? parseInt(e.target.value) : null)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: `1.5px solid ${r.app_group_id ? '#e2e8f0' : '#fde68a'}`, background: r.app_group_id ? '#fff' : '#fffbeb', fontSize: 13 }}
                  >
                    <option value="">— Non mappé —</option>
                    {appGroups.map(g => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
            {displayedRows.length === 0 && <tr><td colSpan={3} style={{ padding: 30, textAlign: 'center', color: '#cbd5e1' }}>{onlyUnmapped ? 'Tous les groupes sont mappés 🎉' : 'Aucun groupe GLPI utilisé.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TeamsConfig() {
  const token = localStorage.getItem('token');
  const [cfg, setCfg] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<'ok' | 'ko' | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<'ok' | 'ko' | null>(null);

  useEffect(() => {
    axios.get('/api/tickets/admin/teams-config', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setCfg(r.data))
      .catch(() => setCfg({ teams_enabled: 'false', teams_webhook_url: '', teams_thread_title: '🚨 Incident Critique', teams_min_urgency: '4', teams_min_impact: '4', teams_channel_name: 'crise', teams_portal_url: 'https://dsihub.ivry.local' }))
      .finally(() => setLoading(false));
  }, [token]);

  const update = (key: string, val: any) => setCfg((prev: any) => ({ ...prev, [key]: val }));

  const save = async () => {
    setSaving(true);
    setSaveMsg(null);
    try {
      await axios.put('/api/tickets/admin/teams-config', cfg, { headers: { Authorization: `Bearer ${token}` } });
      setSaveMsg('ok');
    } catch (e: any) {
      console.error('[TEAMS-SAVE]', e.response?.data || e.message);
      setSaveMsg('ko');
    }
    finally { setSaving(false); }
  };

  const testWebhook = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      await axios.post('/api/tickets/admin/test-teams-webhook', { teams_webhook_url: cfg.teams_webhook_url }, { headers: { Authorization: `Bearer ${token}` } });
      setTestResult('ok');
    } catch (e) { setTestResult('ko'); }
    finally { setTesting(false); }
  };

  const inputS = { padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, outline: 'none', width: '100%', boxSizing: 'border-box' as const };
  const labelS = { fontSize: 13, fontWeight: 600, color: '#475569', marginBottom: 4 };

  if (loading) return <div style={{ color: '#94a3b8', padding: 20 }}>Chargement...</div>;
  if (!cfg) return <div style={{ color: '#ef4444', padding: 20 }}>Erreur de chargement</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: '#1e293b', marginBottom: 16 }}>🔗 Configuration du webhook Teams</div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <label style={{ fontWeight: 600, fontSize: 13, color: '#475569', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={cfg.teams_enabled === 'true' || cfg.teams_enabled === true} onChange={e => update('teams_enabled', e.target.checked ? 'true' : 'false')} />
            Activer l'envoi vers Teams
          </label>
        </div>

        <div style={{ marginBottom: 12 }}>
          <div style={labelS}>URL du webhook Teams</div>
          <input style={inputS} value={cfg.teams_webhook_url || ''} onChange={e => update('teams_webhook_url', e.target.value)} placeholder="https://...webhook.office.com/..." />
        </div>

        <div style={{ marginBottom: 12 }}>
          <div style={labelS}>Nom du fil de discussion (thread)</div>
          <input style={inputS} value={cfg.teams_thread_title || ''} onChange={e => update('teams_thread_title', e.target.value)} placeholder="🚨 Incident Critique" />
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Titre du message envoyé dans le canal Teams</div>
        </div>

        <div style={{ marginBottom: 12 }}>
          <div style={labelS}>URL du portail DSI Hub</div>
          <input style={inputS} value={cfg.teams_portal_url || ''} onChange={e => update('teams_portal_url', e.target.value)} placeholder="https://dsihub.ivry.local" />
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Utilisé pour le lien "Voir le ticket" dans le message Teams</div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
          <div>
            <div style={labelS}>Urgence minimale</div>
            <select style={inputS} value={cfg.teams_min_urgency || '4'} onChange={e => update('teams_min_urgency', e.target.value)}>
              <option value="2">Basse (2)</option>
              <option value="3">Normale (3)</option>
              <option value="4">Haute (4)</option>
              <option value="5">Très haute (5)</option>
            </select>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Seuil minimum d'urgence pour déclencher l'alerte</div>
          </div>
          <div>
            <div style={labelS}>Impact minimal</div>
            <select style={inputS} value={cfg.teams_min_impact || '4'} onChange={e => update('teams_min_impact', e.target.value)}>
              <option value="2">1 utilisateur (2)</option>
              <option value="3">Groupe de travail (3)</option>
              <option value="4">Service / Direction (4)</option>
              <option value="5">Global (5)</option>
            </select>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Seuil minimum d'impact pour déclencher l'alerte</div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={save} disabled={saving} style={{
            padding: '8px 16px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 6,
            cursor: 'pointer', fontWeight: 600, fontSize: 13, opacity: saving ? 0.6 : 1
          }}>
            {saving ? 'Enregistrement...' : '💾 Enregistrer'}
          </button>
          {saveMsg === 'ok' && <span style={{ color: '#16a34a', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center' }}>✓ Enregistré</span>}
          {saveMsg === 'ko' && <span style={{ color: '#dc2626', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center' }}>✗ Erreur d'enregistrement</span>}
          <button onClick={testWebhook} disabled={testing || !cfg.teams_webhook_url} style={{
            padding: '8px 16px', background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: 6,
            cursor: 'pointer', fontWeight: 600, fontSize: 13, opacity: testing || !cfg.teams_webhook_url ? 0.6 : 1
          }}>
            {testing ? 'Test en cours...' : '📤 Tester le webhook'}
          </button>
          {testResult === 'ok' && <span style={{ color: '#16a34a', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center' }}>✓ Succès</span>}
          {testResult === 'ko' && <span style={{ color: '#dc2626', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center' }}>✗ Échec</span>}
        </div>
      </div>

      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: '#1e293b', marginBottom: 8 }}>📋 Fonctionnement</div>
        <ul style={{ fontSize: 13, color: '#64748b', lineHeight: 1.8, margin: 0, paddingLeft: 20 }}>
          <li>Un message est envoyé dans le canal <strong>Teams</strong> configuré quand un ticket atteint les seuils d'<strong>urgence</strong> et d'<strong>impact</strong> définis ci-dessus.</li>
          <li>Un message de <strong>résolution</strong> est envoyé quand le ticket critique est résolu (statut 5).</li>
          <li>Les messages contiennent un lien direct vers le ticket dans le portail DSI Hub.</li>
          <li>Utilisez le bouton "Tester" ci-dessus pour valider la connexion avant d'activer.</li>
        </ul>
      </div>
    </div>
  );
}

// ─── Formulaires de demande ─────────────────────────────────────────────────
// Form-builder générique inspiré du mécanisme d'onboarding de Studio-RH :
// chaque formulaire porte un tableau JSON de définitions de champs
// (fields_config), sauvegardé en un bloc. Les demandes soumises côté magapp
// génèrent automatiquement un ticket (voir backend/modules/tickets/request-forms.*).
interface RequestForm {
  id: number;
  name: string;
  description: string;
  fields_config: FormFieldDef[];
  category_id: number | null;
  category_name?: string;
  subcategory_id: number | null;
  subcategory_name?: string;
  is_published: boolean;
  sort_order: number;
  allowed_roles: string[];
  allowed_group_ids: number[];
  icon: string | null;
  columns: number;
  special_action: string | null;
  arbitrage_enabled: boolean;
  arbitrage_type: 'user' | 'group' | null;
  arbitrage_username: string | null;
  arbitrage_group_id: number | null;
  arbitrage_group_name: string | null;
  tasks_config: FormTaskDef[];
  kind: 'dynamic' | 'external_module';
  module_target: string | null;
}

// "Tâches à réaliser" : liste libre de tâches créées à la soumission (en plus
// du ticket et de l'éventuel arbitrage), chacune TOUJOURS affectée à un
// GROUPE — jamais une personne (cf. createFormTasks côté backend).
// conditional_on : même principe que pour les champs (cf. FormFieldDef) — la
// tâche n'est créée que si le champ désigné vaut `equals` dans les réponses.
interface FormTaskDef { name: string; group_id: number | null; group_name: string | null; conditional_on: { field: string; equals: string | boolean } | null; }

interface TicketGroup { id: number; name: string; description: string; members: string[]; }

// Formulaires "particuliers" déclenchant une action au-delà de la simple
// création de ticket. 'onboarding_rhstudio' (formulaire "Arrivée d'agent")
// attend des clés de champ FIXES : deja_arrive (boolean), agent_arrive
// (studio_agent), futurs_agent (studio_futurs_agent_picker), manager
// (studio_agent). 'boite_partagee' (formulaire "Demande de boite mail
// partagée") attend : nom, type, usage, admi (agent), provisoire, datefin,
// membres (agent_multi), justification — alimente /boites-partagees.
// Cf. backend/modules/tickets/request-forms.controller.js.
const SPECIAL_ACTION_LABELS: Record<string, string> = {
  onboarding_rhstudio: 'Déclenche un onboarding RH Studio',
  boite_partagee: 'Alimente le module Boîtes mail partagées + tâches création/archivage',
  ligne_mobile: 'Crée la tâche de préparation ligne / téléphone portable',
};

interface CustomGroup {
  id: number;
  name: string;
  ad_group_dn: string;
  ad_group_cn: string;
  description: string;
}

const REQUEST_FIELD_TYPES: FormFieldType[] = ['text', 'textarea', 'select', 'boolean', 'agent', 'agent_multi', 'direction_service', 'date', 'description', 'studio_agent', 'studio_futurs_agent_picker', 'attachment'];

function emptyFormTask(): FormTaskDef {
  return { name: '', group_id: null, group_name: null, conditional_on: null };
}
const ENCADRANT_ROLE_LABELS: Record<string, string> = { dg: 'DG / DGA', directeur: 'Directeurs', responsable_service: 'Resp. de service' };

function emptyRequestField(n: number): FormFieldDef {
  return { key: `champ_${n}`, label: 'Nouveau champ', description: '', type: 'text', required: false, column_start: null, column_span: 1, options: [], conditional_on: null };
}

function FormRequestsManager() {
  const token = localStorage.getItem('token');
  const headers = { Authorization: `Bearer ${token}` };

  const [forms, setForms] = useState<RequestForm[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [serviceTree, setServiceTree] = useState<ServiceDirectionDef[]>([]);
  const [customGroups, setCustomGroups] = useState<CustomGroup[]>([]);
  const [ticketGroups, setTicketGroups] = useState<TicketGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<RequestForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, any>>({});
  const [newFormName, setNewFormName] = useState('');
  const [arbitrageUserQuery, setArbitrageUserQuery] = useState('');
  const [arbitrageUserResults, setArbitrageUserResults] = useState<{ username: string; name: string; email: string }[]>([]);

  const loadForms = () => axios.get('/api/request-forms/admin', { headers }).then((r) => setForms(r.data)).catch(() => {});

  useEffect(() => {
    setLoading(true);
    Promise.all([
      loadForms(),
      axios.get('/api/tickets/admin/categories', { headers }).then((r) => setCategories(r.data)).catch(() => {}),
      axios.get('/api/admin/rh/services-tree', { headers }).then((r) => setServiceTree(r.data)).catch(() => {}),
      axios.get('/api/admin/rh/encadrants/custom-groups', { headers }).then((r) => setCustomGroups(r.data.groups || [])).catch(() => {}),
      axios.get('/api/tasks/ticket-groups', { headers }).then((r) => setTicketGroups(r.data || [])).catch(() => {}),
    ]).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recherche d'une personne (hub.users + AD) pour l'arbitrage — même endpoint
  // que le picker "observateur"/"demandeur" de TicketDetail.tsx.
  useEffect(() => {
    if (arbitrageUserQuery.trim().length < 2) { setArbitrageUserResults([]); return; }
    const t = setTimeout(() => {
      axios.get(`/api/tickets/users/search?q=${encodeURIComponent(arbitrageUserQuery)}`, { headers })
        .then((r) => setArbitrageUserResults(r.data || []))
        .catch(() => setArbitrageUserResults([]));
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arbitrageUserQuery]);

  const createForm = async () => {
    if (!newFormName.trim()) return;
    const res = await axios.post('/api/request-forms/admin', { name: newFormName.trim() }, { headers });
    setNewFormName('');
    await loadForms();
    setSelected({ ...res.data });
  };

  const deleteForm = async (id: number) => {
    if (!confirm('Supprimer ce formulaire ? Les demandes déjà envoyées et les tickets créés ne sont pas affectés.')) return;
    await axios.delete(`/api/request-forms/admin/${id}`, { headers });
    setSelected(null);
    await loadForms();
  };

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    setMessage('');
    try {
      await axios.put(`/api/request-forms/admin/${selected.id}`, {
        name: selected.name,
        description: selected.description,
        category_id: selected.category_id,
        subcategory_id: selected.subcategory_id,
        is_published: selected.is_published,
        fields_config: selected.fields_config,
        allowed_roles: selected.allowed_roles,
        allowed_group_ids: selected.allowed_group_ids,
        icon: selected.icon,
        columns: selected.columns,
        special_action: selected.special_action,
        arbitrage_enabled: selected.arbitrage_enabled,
        arbitrage_type: selected.arbitrage_type,
        arbitrage_username: selected.arbitrage_username,
        arbitrage_group_id: selected.arbitrage_group_id,
        arbitrage_group_name: selected.arbitrage_group_name,
        tasks_config: selected.tasks_config,
      }, { headers });
      setMessage('Enregistré.');
      await loadForms();
    } catch (e: any) {
      setMessage(e.response?.data?.message || 'Erreur lors de l\'enregistrement');
    } finally {
      setSaving(false);
    }
  };

  const updateField = (idx: number, patch: Partial<FormFieldDef>) => {
    if (!selected) return;
    const fields = [...selected.fields_config];
    fields[idx] = { ...fields[idx], ...patch };
    setSelected({ ...selected, fields_config: fields });
  };

  const moveField = (idx: number, dir: -1 | 1) => {
    if (!selected) return;
    const fields = [...selected.fields_config];
    const target = idx + dir;
    if (target < 0 || target >= fields.length) return;
    [fields[idx], fields[target]] = [fields[target], fields[idx]];
    setSelected({ ...selected, fields_config: fields });
  };

  const removeField = (idx: number) => {
    if (!selected) return;
    setSelected({ ...selected, fields_config: selected.fields_config.filter((_, i) => i !== idx) });
  };

  const addField = () => {
    if (!selected) return;
    setSelected({ ...selected, fields_config: [...selected.fields_config, emptyRequestField(selected.fields_config.length + 1)] });
  };

  const updateTask = (idx: number, patch: Partial<FormTaskDef>) => {
    if (!selected) return;
    const tasks = [...selected.tasks_config];
    tasks[idx] = { ...tasks[idx], ...patch };
    setSelected({ ...selected, tasks_config: tasks });
  };

  const removeTask = (idx: number) => {
    if (!selected) return;
    setSelected({ ...selected, tasks_config: selected.tasks_config.filter((_, i) => i !== idx) });
  };

  const addTask = () => {
    if (!selected) return;
    setSelected({ ...selected, tasks_config: [...selected.tasks_config, emptyFormTask()] });
  };

  if (loading) return <div>Chargement…</div>;

  // ─── Vue liste ───
  if (!selected) {
    return (
      <div>
        <div style={{ display: 'flex', gap: 10, marginBottom: 20, alignItems: 'center' }}>
          <input
            placeholder="Nom du nouveau formulaire…"
            value={newFormName}
            onChange={(e) => setNewFormName(e.target.value)}
            style={{ padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, minWidth: 260 }}
          />
          <button onClick={createForm} disabled={!newFormName.trim()} style={btn(true)}>+ Nouveau formulaire</button>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: '#f8fafc', textAlign: 'left' }}>
              <th style={{ padding: '8px 10px' }}>Nom</th>
              <th style={{ padding: '8px 10px' }}>Champs</th>
              <th style={{ padding: '8px 10px' }}>Catégorie ticket</th>
              <th style={{ padding: '8px 10px' }}>Public</th>
              <th style={{ padding: '8px 10px' }}>En ligne</th>
              <th style={{ padding: '8px 10px' }}></th>
            </tr>
          </thead>
          <tbody>
            {forms.length === 0 ? (
              <tr><td colSpan={6} style={{ padding: 20, textAlign: 'center', color: '#94a3b8' }}>Aucun formulaire. Créez-en un ci-dessus.</td></tr>
            ) : forms.map((f) => (
              <tr key={f.id} style={{ borderBottom: '1px solid #f1f5f9', cursor: 'pointer' }} onClick={() => setSelected({ ...f })}>
                <td style={{ padding: '10px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <DynamicIcon name={f.icon} size={16} color="#6366f1" />
                    <strong>{f.name}</strong>
                    {f.kind === 'external_module' && (
                      <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 700, background: '#dbeafe', color: '#1e40af' }}>Module externe</span>
                    )}
                  </span>
                </td>
                <td style={{ padding: '10px' }}>{f.kind === 'external_module' ? <span style={{ color: '#94a3b8' }}>—</span> : (f.fields_config?.length || 0)}</td>
                <td style={{ padding: '10px' }}>
                  {f.category_name
                    ? [f.category_name, f.subcategory_name].filter(Boolean).join(' / ')
                    : <span style={{ color: '#94a3b8' }}>—</span>}
                </td>
                <td style={{ padding: '10px' }}>
                  {(f.allowed_roles && f.allowed_roles.length > 0) || (f.allowed_group_ids && f.allowed_group_ids.length > 0)
                    ? [
                        ...(f.allowed_roles || []).map((r) => ENCADRANT_ROLE_LABELS[r] || r),
                        ...(f.allowed_group_ids || []).map((gid) => customGroups.find((g) => g.id === gid)?.name || `Groupe #${gid}`),
                      ].join(', ')
                    : <span style={{ color: '#94a3b8' }}>Tous</span>}
                </td>
                <td style={{ padding: '10px' }}>
                  <span style={{ padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: f.is_published ? '#dcfce7' : '#f1f5f9', color: f.is_published ? '#15803d' : '#94a3b8' }}>
                    {f.is_published ? 'En ligne' : 'Hors ligne'}
                  </span>
                </td>
                <td style={{ padding: '10px', textAlign: 'right' }}>
                  <button onClick={(e) => { e.stopPropagation(); deleteForm(f.id); }} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 16 }} title="Supprimer">🗑</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // ─── Vue édition ───
  return (
    <div>
      <button onClick={() => setSelected(null)} style={{ background: 'none', border: 'none', color: '#6366f1', cursor: 'pointer', fontSize: 13, marginBottom: 16, padding: 0 }}>← Retour à la liste</button>

      {selected.kind === 'external_module' && (
        <div style={{ marginBottom: 20, padding: 14, background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, fontSize: 13, color: '#1e40af' }}>
          Ce formulaire pointe vers le module <strong>{selected.module_target === 'prets' ? 'Prêts de matériel' : selected.module_target === 'consommables' ? 'Consommables' : selected.module_target}</strong> —
          ses champs et sa logique de soumission sont gérés directement par ce module, pas ici. Seuls la publication, le public visé et l'icône s'appliquent.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 20 }}>
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 }}>Nom du formulaire</label>
          <input value={selected.name} onChange={(e) => setSelected({ ...selected, name: e.target.value })} style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13 }} />
        </div>
        {selected.kind !== 'external_module' && (
        <>
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 }}>Catégorie ticket générée</label>
          <select
            value={selected.category_id ?? ''}
            onChange={(e) => setSelected({ ...selected, category_id: e.target.value ? Number(e.target.value) : null, subcategory_id: null })}
            style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13 }}
          >
            <option value="">— aucune —</option>
            {categories.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 }}>Sous-catégorie</label>
          <select
            value={selected.subcategory_id ?? ''}
            disabled={!selected.category_id}
            onChange={(e) => setSelected({ ...selected, subcategory_id: e.target.value ? Number(e.target.value) : null })}
            style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, opacity: !selected.category_id ? 0.6 : 1 }}
          >
            <option value="">{selected.category_id ? '— aucune —' : 'Choisir une catégorie d\'abord'}</option>
            {categories.filter((c) => c.parent_id === selected.category_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 }}>Nombre de colonnes</label>
          <input
            type="number" min={1} max={4}
            value={selected.columns}
            onChange={(e) => setSelected({ ...selected, columns: Math.max(1, Math.min(4, Number(e.target.value) || 1)) })}
            style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13 }}
          />
        </div>
        </>
        )}
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
            <input type="checkbox" checked={selected.is_published} onChange={(e) => setSelected({ ...selected, is_published: e.target.checked })} />
            En ligne (disponible dans le magasin d'applications)
          </label>
        </div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 }}>Description (affichée aux utilisateurs)</label>
          <textarea value={selected.description} onChange={(e) => setSelected({ ...selected, description: e.target.value })} rows={2} style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, fontFamily: 'inherit' }} />
        </div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 6 }}>Icône</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <div style={{ width: 36, height: 36, borderRadius: 8, background: '#eef2ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <DynamicIcon name={selected.icon} size={18} color="#4338ca" />
            </div>
            <input
              value={selected.icon || ''}
              onChange={(e) => setSelected({ ...selected, icon: e.target.value })}
              placeholder="Nom d'icône lucide (ex. Smartphone)…"
              style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, width: 260 }}
            />
            <a href="https://lucide.dev/icons" target="_blank" rel="noreferrer" style={{ fontSize: 12, color: '#6366f1' }}>Parcourir toutes les icônes ↗</a>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {REQUEST_FORM_ICON_PRESETS.map((iconName) => (
              <button
                key={iconName}
                type="button"
                title={iconName}
                onClick={() => setSelected({ ...selected, icon: iconName })}
                style={{
                  width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  borderRadius: 6, cursor: 'pointer',
                  border: selected.icon === iconName ? '2px solid #6366f1' : '1px solid #e2e8f0',
                  background: selected.icon === iconName ? '#eef2ff' : 'white',
                }}
              >
                <DynamicIcon name={iconName} size={16} color={selected.icon === iconName ? '#4338ca' : '#64748b'} />
              </button>
            ))}
          </div>
        </div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 6 }}>
            Public autorisé <span style={{ fontWeight: 400, color: '#94a3b8' }}>(aucune case cochée = visible de tous — encadrants d'après /admin/param-ville)</span>
          </label>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {Object.entries(ENCADRANT_ROLE_LABELS).map(([role, label]) => (
              <label key={role} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={selected.allowed_roles.includes(role)}
                  onChange={(e) => setSelected({
                    ...selected,
                    allowed_roles: e.target.checked
                      ? [...selected.allowed_roles, role]
                      : selected.allowed_roles.filter((r) => r !== role),
                  })}
                />
                {label}
              </label>
            ))}
            {customGroups.map((g) => (
              <label key={`group-${g.id}`} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#334155', cursor: 'pointer' }} title={`Groupe particulier (AD : ${g.ad_group_cn || g.ad_group_dn})`}>
                <input
                  type="checkbox"
                  checked={selected.allowed_group_ids.includes(g.id)}
                  onChange={(e) => setSelected({
                    ...selected,
                    allowed_group_ids: e.target.checked
                      ? [...selected.allowed_group_ids, g.id]
                      : selected.allowed_group_ids.filter((id) => id !== g.id),
                  })}
                />
                {g.name}
              </label>
            ))}
          </div>
          {customGroups.length === 0 && (
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
              Aucun groupe particulier défini — créez-en dans <em>/admin/param-ville</em> (onglet Encadrants) pour restreindre l'accès à un groupe de diffusion AD.
            </div>
          )}
        </div>
      </div>

      {selected.kind !== 'external_module' && (
      <>
      <div style={{ marginBottom: 20, padding: 14, background: '#fdf4ff', border: '1px solid #f0abfc', borderRadius: 8 }}>
        <label style={{ fontSize: 12, fontWeight: 600, color: '#86198f', display: 'block', marginBottom: 6 }}>
          Formulaire particulier <span style={{ fontWeight: 400, color: '#a21caf' }}>(action déclenchée en plus de la création du ticket)</span>
        </label>
        <select
          value={selected.special_action || ''}
          onChange={(e) => setSelected({ ...selected, special_action: e.target.value || null })}
          style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, minWidth: 320 }}
        >
          <option value="">Aucune (formulaire de demande normal)</option>
          {Object.entries(SPECIAL_ACTION_LABELS).map(([action, label]) => (
            <option key={action} value={action}>{label}</option>
          ))}
        </select>
        {selected.special_action === 'onboarding_rhstudio' && (
          <p style={{ fontSize: 11, color: '#a21caf', marginTop: 8, marginBottom: 0, lineHeight: 1.5 }}>
            Ce formulaire doit utiliser des clés de champ fixes : <code>deja_arrive</code> (Oui/Non),{' '}
            <code>agent_arrive</code> (Recherche agent RH Studio, si "déjà arrivé"),{' '}
            <code>futurs_agent</code> (Sélecteur futur arrivant, sinon), <code>manager</code> (Recherche agent RH Studio, N+1 — toujours requis).
          </p>
        )}
      </div>

      <div style={{ marginBottom: 20, padding: 14, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, color: '#15803d', cursor: 'pointer', marginBottom: selected.arbitrage_enabled ? 10 : 0 }}>
          <input
            type="checkbox"
            checked={selected.arbitrage_enabled}
            onChange={(e) => setSelected({ ...selected, arbitrage_enabled: e.target.checked, arbitrage_type: selected.arbitrage_type || 'user' })}
          />
          Arbitrage <span style={{ fontWeight: 400, color: '#16a34a' }}>(crée automatiquement une tâche de validation à la soumission)</span>
        </label>
        {selected.arbitrage_enabled && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 16 }}>
              {[{ v: 'user', label: 'Une personne' }, { v: 'group', label: 'Un groupe' }].map((opt) => (
                <label key={opt.v} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="arbitrage_type"
                    checked={selected.arbitrage_type === opt.v}
                    onChange={() => setSelected({ ...selected, arbitrage_type: opt.v as 'user' | 'group' })}
                  />
                  {opt.label}
                </label>
              ))}
            </div>
            {selected.arbitrage_type === 'user' && (
              <div style={{ position: 'relative', maxWidth: 360 }}>
                <input
                  placeholder="Rechercher une personne…"
                  value={selected.arbitrage_username ? arbitrageUserQuery || selected.arbitrage_username : arbitrageUserQuery}
                  onChange={(e) => { setSelected({ ...selected, arbitrage_username: null }); setArbitrageUserQuery(e.target.value); }}
                  style={{ width: '100%', padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, boxSizing: 'border-box' }}
                />
                {selected.arbitrage_username && !arbitrageUserQuery && (
                  <div style={{ fontSize: 11, color: '#16a34a', marginTop: 4 }}>✓ {selected.arbitrage_username}</div>
                )}
                {arbitrageUserResults.length > 0 && (
                  <div style={{ position: 'absolute', zIndex: 20, top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: 8, boxShadow: '0 8px 20px rgba(0,0,0,0.1)', maxHeight: 220, overflowY: 'auto', marginTop: 4 }}>
                    {arbitrageUserResults.map((u) => (
                      <div
                        key={u.username}
                        onMouseDown={() => { setSelected({ ...selected, arbitrage_username: u.username }); setArbitrageUserQuery(''); setArbitrageUserResults([]); }}
                        style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid #f1f5f9' }}
                      >
                        <div style={{ fontWeight: 600, color: '#1e293b' }}>{u.name}</div>
                        <div style={{ fontSize: 11, color: '#94a3b8' }}>{u.email} — {u.username}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {selected.arbitrage_type === 'group' && (
              <select
                value={selected.arbitrage_group_id || ''}
                onChange={(e) => {
                  const g = ticketGroups.find((g) => g.id === Number(e.target.value));
                  setSelected({ ...selected, arbitrage_group_id: g?.id || null, arbitrage_group_name: g?.name || null });
                }}
                style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, minWidth: 280 }}
              >
                <option value="">— choisir un groupe —</option>
                {ticketGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            )}
          </div>
        )}
      </div>

      <div style={{ marginBottom: 20, padding: 14, background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#1d4ed8', marginBottom: 10 }}>
          🗒️ Tâches à réaliser <span style={{ fontWeight: 400, color: '#2563eb' }}>(créées automatiquement à la soumission, en plus du ticket — toujours affectées à un groupe, jamais une personne)</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
          {selected.tasks_config.map((t, idx) => (
            <div key={idx} style={{ border: '1px solid #dbeafe', borderRadius: 8, padding: 10, background: 'white' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <input
                  placeholder="Nom de la tâche…"
                  value={t.name}
                  onChange={(e) => updateTask(idx, { name: e.target.value })}
                  style={{ flex: 1, padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13 }}
                />
                <select
                  value={t.group_id || ''}
                  onChange={(e) => {
                    const g = ticketGroups.find((g) => g.id === Number(e.target.value));
                    updateTask(idx, { group_id: g?.id || null, group_name: g?.name || null });
                  }}
                  style={{ padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, minWidth: 220 }}
                >
                  <option value="">— choisir un groupe —</option>
                  {ticketGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <button onClick={() => removeTask(idx)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 14 }} title="Supprimer">🗑</button>
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: '#64748b', whiteSpace: 'nowrap' }}>Créée si :</span>
                <select
                  value={t.conditional_on?.field || ''}
                  onChange={(e) => updateTask(idx, { conditional_on: e.target.value ? { field: e.target.value, equals: t.conditional_on?.equals ?? true } : null })}
                  style={{ padding: 4, border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 11, minWidth: 140 }}
                >
                  <option value="">(toujours)</option>
                  {selected.fields_config.map((f) => <option key={f.key} value={f.key}>{f.key}</option>)}
                </select>
                {t.conditional_on && (
                  <input
                    value={String(t.conditional_on.equals)}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const v = raw === 'true' ? true : raw === 'false' ? false : raw;
                      updateTask(idx, { conditional_on: { field: t.conditional_on!.field, equals: v } });
                    }}
                    placeholder="= valeur"
                    style={{ width: 90, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4, fontSize: 11 }}
                  />
                )}
              </div>
            </div>
          ))}
          {selected.tasks_config.length === 0 && (
            <div style={{ fontSize: 12, color: '#94a3b8' }}>Aucune tâche configurée.</div>
          )}
        </div>
        <button onClick={addTask} style={btn(false)}>+ Ajouter une tâche</button>
      </div>

      <h3 style={{ fontSize: 14, fontWeight: 700, color: '#1e293b', marginBottom: 10 }}>Champs du formulaire</h3>
      <div style={{ overflowX: 'auto', marginBottom: 14 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead>
            <tr style={{ background: '#f8fafc', textAlign: 'left' }}>
              <th style={{ padding: '6px 8px' }}></th>
              <th style={{ padding: '6px 8px' }}>Clé</th>
              <th style={{ padding: '6px 8px' }}>Libellé</th>
              <th style={{ padding: '6px 8px' }}>Description (aide)</th>
              <th style={{ padding: '6px 8px' }}>Type</th>
              <th style={{ padding: '6px 8px' }}>Options (liste, séparées par ;)</th>
              <th style={{ padding: '6px 8px' }}>Requis</th>
              <th style={{ padding: '6px 8px' }}>Colonne début</th>
              <th style={{ padding: '6px 8px' }}>Largeur</th>
              <th style={{ padding: '6px 8px' }}>Affiché si</th>
              <th style={{ padding: '6px 8px' }}></th>
            </tr>
          </thead>
          <tbody>
            {selected.fields_config.map((f, idx) => (
              <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                <td style={{ padding: '4px', whiteSpace: 'nowrap' }}>
                  <button onClick={() => moveField(idx, -1)} disabled={idx === 0} style={{ border: 'none', background: 'none', cursor: 'pointer' }}>▲</button>
                  <button onClick={() => moveField(idx, 1)} disabled={idx === selected.fields_config.length - 1} style={{ border: 'none', background: 'none', cursor: 'pointer' }}>▼</button>
                </td>
                <td style={{ padding: '4px' }}><input value={f.key} onChange={(e) => updateField(idx, { key: e.target.value })} style={{ width: 110, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4, fontFamily: 'monospace', fontSize: 11 }} /></td>
                <td style={{ padding: '4px' }}><input value={f.label} onChange={(e) => updateField(idx, { label: e.target.value })} style={{ width: 140, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }} /></td>
                <td style={{ padding: '4px' }}><input value={f.description} onChange={(e) => updateField(idx, { description: e.target.value })} style={{ width: 160, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }} /></td>
                <td style={{ padding: '4px' }}>
                  <select value={f.type} onChange={(e) => updateField(idx, { type: e.target.value as FormFieldType })} style={{ padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }}>
                    {REQUEST_FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}
                  </select>
                </td>
                <td style={{ padding: '4px' }}>
                  {f.type === 'select' ? (
                    <input
                      value={f.options.join(';')}
                      onChange={(e) => updateField(idx, { options: e.target.value.split(';').map((s) => s.trim()).filter(Boolean) })}
                      placeholder="Option 1;Option 2;…"
                      style={{ width: 200, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }}
                    />
                  ) : f.type === 'agent' ? (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#334155', cursor: 'pointer', whiteSpace: 'nowrap' }} title="Ajoute automatiquement, sans le demander, la Direction/Service de l'agent choisi (résolue depuis le référentiel RH)">
                      <input
                        type="checkbox"
                        checked={!!f.agent_include_direction_service}
                        onChange={(e) => updateField(idx, { agent_include_direction_service: e.target.checked })}
                      />
                      + Direction/Service
                    </label>
                  ) : <span style={{ color: '#cbd5e1' }}>—</span>}
                </td>
                <td style={{ padding: '4px', textAlign: 'center' }}><input type="checkbox" checked={f.required} onChange={(e) => updateField(idx, { required: e.target.checked })} /></td>
                <td style={{ padding: '4px' }}>
                  <input
                    type="number" min={1} max={selected.columns}
                    value={f.column_start ?? ''}
                    placeholder="auto"
                    onChange={(e) => updateField(idx, { column_start: e.target.value ? Number(e.target.value) : null })}
                    style={{ width: 60, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }}
                  />
                </td>
                <td style={{ padding: '4px' }}>
                  <input
                    type="number" min={1} max={selected.columns}
                    value={f.column_span}
                    onChange={(e) => updateField(idx, { column_span: Math.max(1, Math.min(selected.columns, Number(e.target.value) || 1)) })}
                    style={{ width: 50, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }}
                  />
                </td>
                <td style={{ padding: '4px' }}>
                  <div style={{ display: 'flex', gap: 2 }}>
                    <select
                      value={f.conditional_on?.field || ''}
                      onChange={(e) => updateField(idx, { conditional_on: e.target.value ? { field: e.target.value, equals: f.conditional_on?.equals ?? true } : null })}
                      style={{ padding: 4, border: '1px solid #e2e8f0', borderRadius: 4, width: 90 }}
                    >
                      <option value="">(toujours)</option>
                      {selected.fields_config.filter((_, i) => i !== idx).map((of) => <option key={of.key} value={of.key}>{of.key}</option>)}
                    </select>
                    {f.conditional_on && (
                      <input
                        value={String(f.conditional_on.equals)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const v = raw === 'true' ? true : raw === 'false' ? false : raw;
                          updateField(idx, { conditional_on: { field: f.conditional_on!.field, equals: v } });
                        }}
                        placeholder="= valeur"
                        style={{ width: 70, padding: 4, border: '1px solid #e2e8f0', borderRadius: 4 }}
                      />
                    )}
                  </div>
                </td>
                <td style={{ padding: '4px' }}>
                  <button onClick={() => removeField(idx)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer' }}>🗑</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button onClick={addField} style={{ ...btn(false), marginBottom: 20 }}>+ Ajouter un champ</button>
      </>
      )}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button onClick={save} disabled={saving} style={btn(true)}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
        {selected.kind !== 'external_module' && (
          <button onClick={() => { setPreviewAnswers({}); setShowPreview(true); }} style={btn(false)}>👁 Prévisualisation</button>
        )}
        {message && <span style={{ fontSize: 13, color: message.includes('Erreur') ? '#dc2626' : '#16a34a' }}>{message}</span>}
      </div>

      {showPreview && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div style={{ background: 'white', borderRadius: 12, padding: 28, width: 720, maxWidth: '95vw', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 24px 70px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: 4 }}>{selected.name}</h3>
            {selected.description && <p style={{ color: '#64748b', fontSize: 13, marginBottom: 18 }}>{selected.description}</p>}
            <RequestFormFieldRenderer
              fields={selected.fields_config}
              answers={previewAnswers}
              onChange={(key, value) => setPreviewAnswers((prev) => ({ ...prev, [key]: value }))}
              serviceTree={serviceTree}
              columns={selected.columns}
              token={token}
            />
            <div style={{ marginTop: 20, textAlign: 'right' }}>
              <button onClick={() => setShowPreview(false)} style={btn(false)}>Fermer l'aperçu</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
