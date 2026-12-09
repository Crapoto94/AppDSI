import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import ReactQuill from 'react-quill-new';
import 'react-quill-new/dist/quill.snow.css';
import Header from '../../components/Header';
import { useAuth } from '../../contexts/AuthContext';
import RequesterSearch from '../../components/RequesterSearch';
import { Phone, Paperclip, X, CheckCircle2 } from 'lucide-react';
import { uploadInlineImages, QUILL_MODULES, isQuillEmpty } from './ticketEditor';
import AgentPresenceBadge from '../../components/AgentPresenceBadge';
import SiteSelectField from '../../components/SiteSelectField';

const TYPES = [
  { value: 1, label: 'Incident', icon: '!' },
  { value: 2, label: 'Demande', icon: '+' },
];

// Types/limites alignés sur le middleware d'upload des tickets (backend).
const ALLOWED_MIME = ['application/pdf', 'image/png', 'image/jpeg', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip', 'text/plain'];
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ACCEPT_EXT = '.pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.zip,.txt';
const DEFAULT_RESOLUTION_TEXT = 'Ce ticket a été résolu en amont de sa création';
const TIME_OPTIONS = [
  { value: '1', label: '1 min' }, { value: '5', label: '5 min' }, { value: '10', label: '10 min' },
  { value: '15', label: '15 min' }, { value: '30', label: '30 min' },
  { value: '45', label: '45 min' }, { value: '60', label: '1 h' },
  { value: '120', label: '2 h' }, { value: '180', label: '3 h' },
  { value: '240', label: '4 h' }, { value: '480', label: '8 h' },
];

// Comparaison de libellés de catégories : « Métier » peut être saisi avec ou sans accent,
// avec une casse différente, donc on compare sans accents ni casse.
function normalizeLabel(s: string | null | undefined) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

export default function TicketCreate() {
  const { user } = useAuth();
  const [form, setForm] = useState({
    title: '', content: '', type: 1, priority: 3, impact: 2,
    category_id: '', subcategory_id: '', software_id: '', requester_name: '', requester_email: '',
    location: '', is_vip: false, requester_phone: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [observerSearch, setObserverSearch] = useState('');
  const [observerResults, setObserverResults] = useState<any[]>([]);
  const [observers, setObservers] = useState<any[]>([]);
  const [observerSearching, setObserverSearching] = useState(false);
  const [categories, setCategories] = useState<any[]>([]);
  const [apps, setApps] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [softwareSearch, setSoftwareSearch] = useState('');
  const [softwareResults, setSoftwareResults] = useState<any[]>([]);
  const [selectedSoftware, setSelectedSoftware] = useState<any>(null);
  const [selectedSite, setSelectedSite] = useState<any>(null);
  // VIP : email(min) -> is_elu, pour signaler visuellement un demandeur prioritaire
  const [vipMap, setVipMap] = useState<Record<string, boolean>>({});
  const [requesterVip, setRequesterVip] = useState<{ vip: boolean; elu: boolean }>({ vip: false, elu: false });
  const [files, setFiles] = useState<File[]>([]);
  // Ticket « téléphone » : coché d'office quand le demandeur n'est pas un agent DSI (sinon ticket « DSI Hub »), modifiable
  const [isPhone, setIsPhone] = useState(false);
  const [phoneTouched, setPhoneTouched] = useState(false);
  // Ticket créé pour documentation/stats après une résolution intervenue hors outil :
  // créé au statut Résolu (5) et affecté au créateur.
  const [alreadyResolved, setAlreadyResolved] = useState(false);
  // Texte laissé vide : le message par défaut s'affiche en placeholder et est
  // appliqué par le backend si l'utilisateur ne saisit rien.
  const [resolutionText, setResolutionText] = useState('');
  const [timeSpentMinutes, setTimeSpentMinutes] = useState('');
  const [dsiAgents, setDsiAgents] = useState<{ emails: Set<string>; usernames: Set<string> } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  // Navigation clavier dans les listes personnalisées (logiciels / observateurs).
  const [softwareActiveIndex, setSoftwareActiveIndex] = useState(-1);
  const [observerActiveIndex, setObserverActiveIndex] = useState(-1);
  const softwareListRef = useRef<HTMLDivElement>(null);
  const observerListRef = useRef<HTMLDivElement>(null);
  const subcategoryRef = useRef<HTMLSelectElement>(null);
  // Après le choix de la catégorie, on enchaîne sur la sous-catégorie : focus + menu ouvert.
  // Le drapeau passe par un état car le <select> n'est activé qu'au rendu suivant.
  const [pendingSubcatOpen, setPendingSubcatOpen] = useState(false);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const valid: File[] = [];
    for (const f of Array.from(list)) {
      if (!ALLOWED_MIME.includes(f.type)) { setError(`Type de fichier non autorisé : ${f.name}`); continue; }
      if (f.size > MAX_FILE_SIZE) { setError(`Fichier trop volumineux (max 20 Mo) : ${f.name}`); continue; }
      valid.push(f);
    }
    setFiles(prev => {
      const seen = new Set(prev.map(p => p.name + p.size));
      return [...prev, ...valid.filter(f => !seen.has(f.name + f.size))];
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removeFile(idx: number) {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  }

  useEffect(() => {
    loadCategoriesAndApps();
    loadVips();
    fetchSavedPhone();
    loadDsiAgents();
  }, []);

  async function loadDsiAgents() {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/calendrier-dsi/agents', { headers: { Authorization: `Bearer ${token}` } });
      const list: any[] = Array.isArray(res.data) ? res.data : [];
      setDsiAgents({
        emails: new Set(list.map(a => String(a.email || '').toLowerCase()).filter(Boolean)),
        usernames: new Set(list.map(a => String(a.username || '').toLowerCase()).filter(Boolean)),
      });
    } catch (e) { /* silencieux : pas de pré-coche */ }
  }

  // Pré-coche « ticket téléphone » selon le demandeur (hors agents DSI), tant que l'utilisateur n'a pas choisi lui-même
  useEffect(() => {
    if (phoneTouched || !dsiAgents) return;
    const email = (form.requester_email || user?.email || '').toLowerCase();
    const local = email.split('@')[0] || String(user?.username || '').toLowerCase();
    const isDsi = (!!email && dsiAgents.emails.has(email)) || (!!local && dsiAgents.usernames.has(local));
    setIsPhone(!isDsi);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.requester_email, dsiAgents, phoneTouched]);

  async function fetchSavedPhone() {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/my-phone', { headers: { Authorization: `Bearer ${token}` } });
      if (res.data?.phone) setForm(f => ({ ...f, requester_phone: res.data.phone }));
    } catch (e) { /* silencieux */ }
  }

  async function loadVips() {
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get('/api/tickets/admin/vip-users', { headers: { Authorization: `Bearer ${token}` } });
      const map: Record<string, boolean> = {};
      (res.data || []).forEach((v: any) => { if (v.email) map[String(v.email).toLowerCase()] = !!v.is_elu; });
      setVipMap(map);
    } catch (e) { /* silencieux */ }
  }

  // Détecte un demandeur VIP/élu et adapte le visuel + coche VIP automatiquement.
  function handleRequesterChange(email: string, name: string) {
    const key = (email || '').toLowerCase();
    const isVip = key in vipMap;
    const isElu = !!vipMap[key];
    setRequesterVip({ vip: isVip, elu: isElu });
    // On vide le téléphone à chaque changement de demandeur pour ne pas conserver
    // celui du demandeur précédent ; il sera rempli si un numéro est connu.
    setForm(f => ({ ...f, requester_email: email, requester_name: name, is_vip: isVip ? true : f.is_vip, requester_phone: '' }));
    fetchRequesterPhone(email);
  }

  async function fetchRequesterPhone(email: string) {
    if (!email) { setForm(f => ({ ...f, requester_phone: '' })); return; }
    try {
      const token = localStorage.getItem('token');
      const res = await axios.get(`/api/tickets/my-phone?email=${encodeURIComponent(email)}`, { headers: { Authorization: `Bearer ${token}` } });
      setForm(f => ({ ...f, requester_phone: res.data?.phone || '' }));
    } catch (e) { setForm(f => ({ ...f, requester_phone: '' })); }
  }

  async function loadCategoriesAndApps() {
    setLoadingData(true);
    try {
      const token = localStorage.getItem('token');
      const [catRes, appRes] = await Promise.all([
        axios.get('/api/tickets/admin/categories', { headers: { Authorization: `Bearer ${token}` } }),
        axios.get('/api/magapp/apps', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      setCategories(catRes.data || []);
      // Toutes les applications du catalogue, y compris non publiées sur le portail.
      setApps(appRes.data || []);
    } catch (e) {
      console.error('Failed to load categories/apps:', e);
    } finally {
      setLoadingData(false);
    }
  }

  useEffect(() => {
    // Fonction pour normaliser (supprimer accents et minuscules)
    const normalize = (str: string) => str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const searchNorm = normalize(softwareSearch);

    const byName = (a: any, b: any) => (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
    if (searchNorm.trim()) {
      const filtered = apps.filter(app => normalize(app.name).includes(searchNorm));
      const results = [...filtered].sort(byName);
      setSoftwareResults(results);
      setSoftwareActiveIndex(results.length ? 0 : -1);
    } else {
      const results = [...apps].sort(byName);
      setSoftwareResults(results);
      setSoftwareActiveIndex(results.length ? 0 : -1);
    }
  }, [softwareSearch, apps]);

  // Ouverture automatique du menu « Sous-catégorie » après le choix de la catégorie.
  // showPicker() n'est pas disponible partout : le focus reste le repli utile.
  useEffect(() => {
    if (!pendingSubcatOpen) return;
    const el = subcategoryRef.current;
    if (!el || el.disabled) return;
    setPendingSubcatOpen(false);
    el.focus();
    try {
      (el as HTMLSelectElement & { showPicker?: () => void }).showPicker?.();
    } catch {
      /* navigateur sans showPicker() ou refus hors geste utilisateur : le focus suffit */
    }
  }, [pendingSubcatOpen, form.category_id, loadingData]);

  useEffect(() => {
    if (softwareActiveIndex >= 0 && softwareListRef.current) {
      const el = softwareListRef.current.children[softwareActiveIndex] as HTMLElement | undefined;
      el?.scrollIntoView({ block: 'nearest' });
    }
  }, [softwareActiveIndex]);

  useEffect(() => {
    if (!observerSearch || observerSearch.length < 2) { setObserverResults([]); setObserverActiveIndex(-1); return; }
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
        setObserverActiveIndex(merged.length ? 0 : -1);
      } catch {
        setObserverResults([]);
        setObserverActiveIndex(-1);
      }
      finally { setObserverSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [observerSearch]);

  useEffect(() => {
    if (observerActiveIndex >= 0 && observerListRef.current) {
      const el = observerListRef.current.children[observerActiveIndex] as HTMLElement | undefined;
      el?.scrollIntoView({ block: 'nearest' });
    }
  }, [observerActiveIndex]);

  function addObserver(user: any) {
    if (!observers.some(o => o.username && o.username.toLowerCase() === (user.username || '').toLowerCase())) {
      setObservers(prev => [...prev, user]);
    }
    setObserverSearch('');
    setObserverResults([]);
    setObserverActiveIndex(-1);
  }

  function removeObserver(username: string) {
    setObservers(prev => prev.filter(o => o.username !== username));
  }

  function selectSoftware(app: any) {
    setSelectedSoftware(app);
    setSoftwareSearch(app.name);
    setSoftwareResults([]);
    setSoftwareActiveIndex(-1);
    setForm(f => ({ ...f, software_id: app.id.toString() }));
  }

  function clearSoftware() {
    setSelectedSoftware(null);
    setSoftwareSearch('');
    setSoftwareResults([]);
    setSoftwareActiveIndex(-1);
    setForm(f => ({ ...f, software_id: '' }));
  }

  function selectSite(site: any) {
    setSelectedSite(site);
    setForm(f => ({ ...f, location: site.code_bien ? `${site.code_bien} — ${site.nom}` : site.nom }));
  }

  function clearSite() {
    setSelectedSite(null);
    setForm(f => ({ ...f, location: '' }));
  }

  async function submitTicket() {
    if (submittingRef.current) return;
    if (!form.title.trim()) { setError('Le titre est requis'); return; }
    if (isQuillEmpty(form.content)) { setError('La description est requise'); return; }
    if (!form.requester_phone.trim()) { setError('Le numéro de téléphone du demandeur est requis'); return; }
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const submitData = {
        title: form.title,
        content: isQuillEmpty(form.content) ? '' : form.content,
        type: form.type,
        priority: form.priority,
        impact: form.impact,
        category_id: form.category_id ? parseInt(form.category_id) : null,
        subcategory_id: form.subcategory_id ? parseInt(form.subcategory_id) : null,
        software_id: form.software_id ? parseInt(form.software_id) : null,
        requester_name: form.requester_name,
        requester_email: form.requester_email,
        requester_phone: form.requester_phone,
        location: form.location,
        is_vip: form.is_vip,
        is_phone: isPhone,
        already_resolved: alreadyResolved,
        solution: alreadyResolved && !isQuillEmpty(resolutionText) ? resolutionText : undefined,
        time_spent_minutes: alreadyResolved && timeSpentMinutes ? parseInt(timeSpentMinutes, 10) : undefined,
        observer_ids: observers.map(o => ({ user_id: o.id, name: o.name, email: o.email, username: o.username }))
      };
      const res = await axios.post('/api/tickets', submitData, { headers: { Authorization: `Bearer ${token}` } });
      const ticketId = res.data.id;
      // Upload des pièces jointes (1 fichier par requête, non bloquant en cas d'échec unitaire)
      const failed: string[] = [];
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        try {
          await axios.post(`/api/tickets/${ticketId}/attachments`, fd, { headers: { Authorization: `Bearer ${token}` } });
        } catch (e) { console.error('Upload PJ échoué:', f.name, e); failed.push(f.name); }
      }
      if (failed.length) alert(`Ticket créé, mais ${failed.length} pièce(s) jointe(s) non envoyée(s) : ${failed.join(', ')}`);
      // Images inline (collées dans la description) : upload en PJ + réécriture du HTML
      if (!isQuillEmpty(form.content)) {
        try {
          const newContent = await uploadInlineImages(form.content, ticketId, token);
          if (newContent !== form.content) {
            await axios.patch(`/api/tickets/${ticketId}`, { content: newContent }, { headers: { Authorization: `Bearer ${token}` } });
          }
        } catch (e) { console.error('Réécriture images inline échouée:', e); }
      }
      // Images inline collées dans le message de résolution (même traitement que la description)
      if (alreadyResolved && !isQuillEmpty(resolutionText)) {
        try {
          const newSolution = await uploadInlineImages(resolutionText, ticketId, token);
          if (newSolution !== resolutionText) {
            await axios.patch(`/api/tickets/${ticketId}`, { solution: newSolution }, { headers: { Authorization: `Bearer ${token}` } });
          }
        } catch (e) { console.error('Réécriture images inline (solution) échouée:', e); }
      }
      window.location.href = `/tickets/${ticketId}`;
    } catch (err: any) {
      setError(err.response?.data?.message || 'Erreur lors de la création');
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
    }
  }

  // Le champ « Logiciel / Métier » ne concerne que la sous-catégorie « Métier » : il
  // n'apparaît ni sur la seule catégorie « Logiciels », ni sur les autres sous-catégories.
  const selectedSubcategory = categories.find(c => c.id === parseInt(form.subcategory_id || '0'));
  const isMetierSubcategory = !!selectedSubcategory && normalizeLabel(selectedSubcategory.name).includes('metier');

  return (
    <>
      <Header />
      <div style={{ maxWidth: 800, margin: '32px auto', padding: '0 24px', fontFamily: 'system-ui, sans-serif' }}>
      <a href="/tickets" style={{ color: '#6366f1', textDecoration: 'none', fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 4, marginBottom: 24 }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>
        Retour aux tickets
      </a>

      <h1 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 24px 0' }}>Nouveau ticket</h1>

      {error && <div style={{ background: '#fef2f2', color: '#dc2626', padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>{error}</div>}

      <form
        onSubmit={e => e.preventDefault()}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            submitTicket();
          }
        }}
      >
        <div style={{ display: 'grid', gap: 16, background: requesterVip.vip ? (requesterVip.elu ? '#f0fdf4' : '#fefce8') : '#fff', border: `1px solid ${requesterVip.vip ? (requesterVip.elu ? '#86efac' : '#fde68a') : '#e2e8f0'}`, borderRadius: 12, padding: 24, transition: 'background 0.2s, border-color 0.2s' }}>
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Type de demande *</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
              {TYPES.map(t => (
                <button key={t.value} type="button" onClick={() => setForm(f => ({ ...f, type: t.value }))}
                  style={{
                    padding: '12px', borderRadius: 8, border: form.type === t.value ? '2px solid #6366f1' : '1px solid #e2e8f0',
                    background: form.type === t.value ? '#eef2ff' : '#fff', cursor: 'pointer', textAlign: 'center',
                    fontSize: 13, fontWeight: form.type === t.value ? 600 : 400, color: '#1e293b'
                  }}>
                  <div style={{ fontSize: 20, marginBottom: 4 }}>{t.icon}</div>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Titre *</label>
            <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
              placeholder="Ex: Impossible d'accéder à l'application CRM"
              style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', boxSizing: 'border-box' }} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Demandeur</label>
            <RequesterSearch
              value={form.requester_email}
              onChange={handleRequesterChange}
            />
            {requesterVip.vip && (
              <div style={{
                marginTop: 8, padding: '8px 12px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                display: 'flex', alignItems: 'center', gap: 8,
                background: requesterVip.elu ? '#dcfce7' : '#fef9c3',
                border: `1.5px solid ${requesterVip.elu ? '#86efac' : '#fde68a'}`,
                color: requesterVip.elu ? '#15803d' : '#92400e',
              }}>
                {requesterVip.elu ? '🏛️ Demandeur ÉLU — traitement prioritaire' : '⭐ Demandeur VIP — traitement prioritaire'}
              </div>
            )}
            {!!form.requester_name && !form.requester_email?.trim() && (
              <div style={{
                marginTop: 8, padding: '10px 12px', borderRadius: 8, fontSize: 13,
                background: '#fff7ed', border: '1px solid #fdba74', color: '#9a3412',
              }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>⚠️ Aucune adresse email associée à ce demandeur</div>
                <div style={{ lineHeight: 1.45 }}>
                  Complétez l’objet AD de l’utilisateur avec la bonne adresse email (ou demandez à un administrateur système de le faire), puis{' '}
                  <button type="button" onClick={() => window.location.reload()}
                    style={{ background: 'none', border: 'none', padding: 0, color: '#c2410c', textDecoration: 'underline', cursor: 'pointer', font: 'inherit', fontWeight: 600 }}>
                    rechargez cette page
                  </button>{' '}
                  après modification.
                </div>
                <div style={{ marginTop: 6, fontSize: 12, color: '#7c2d12' }}>
                  Sans modification, l’adresse email associée à la demande sera <strong>celle du technicien</strong>. Vous pouvez tout de même créer le ticket maintenant.
                </div>
              </div>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Description *</label>
            <div style={{ border: '1px solid #cbd5e1', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
              <ReactQuill theme="snow" value={form.content} onChange={v => setForm(f => ({ ...f, content: v }))}
                modules={QUILL_MODULES}
                placeholder="Décrivez votre problème ou demande en détail (images possibles)..." />
            </div>
          </div>

          {/* Pièces jointes */}
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
              <Paperclip size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Pièces jointes
            </label>
            <input ref={fileInputRef} type="file" multiple accept={ACCEPT_EXT}
              onChange={e => addFiles(e.target.files)}
              style={{ fontSize: 13, color: '#475569' }} />
            {files.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                {files.map((f, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 12px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8 }}>
                    <span style={{ fontSize: 13, color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      📎 {f.name} <span style={{ color: '#94a3b8', fontSize: 11 }}>({Math.round(f.size / 1024)} Ko)</span>
                    </span>
                    <X size={16} onClick={() => removeFile(i)} style={{ cursor: 'pointer', color: '#ef4444', flexShrink: 0 }} />
                  </div>
                ))}
              </div>
            )}
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>PDF, images, Office, ZIP, TXT — 20 Mo max par fichier.</div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Priorité</label>
              <select value={form.priority} onChange={e => setForm(f => ({ ...f, priority: parseInt(e.target.value) }))}
                style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', background: '#fff' }}>
                <option value={2}>Basse</option>
                <option value={3}>Normale</option>
                <option value={4}>Haute</option>
                <option value={5}>Tres haute</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Impact</label>
              <select value={form.impact} onChange={e => setForm(f => ({ ...f, impact: parseInt(e.target.value) }))}
                style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', background: '#fff' }}>
                <option value={2}>1 utilisateur</option>
                <option value={3}>Groupe de travail</option>
                <option value={4}>Service / Direction</option>
                <option value={5}>Global</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Catégorie</label>
              <select value={form.category_id} onChange={e => {
                const categoryId = e.target.value;
                setForm(f => ({ ...f, category_id: categoryId, subcategory_id: '' }));
                // Le logiciel choisi appartenait à la sous-catégorie « Métier » qui vient
                // d'être vidée : on l'oublie pour ne pas envoyer un software_id invisible.
                if (form.software_id) clearSoftware();
                // Enchaîne sur la sous-catégorie : le menu s'ouvre directement.
                if (categoryId) setPendingSubcatOpen(true);
              }}
                disabled={loadingData}
                style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', background: '#fff', cursor: loadingData ? 'not-allowed' : 'pointer' }}>
                <option value="">— Sélectionnez une catégorie —</option>
                {categories.filter(c => !c.parent_id).map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Sous-catégorie</label>
              <select ref={subcategoryRef} value={form.subcategory_id} onChange={e => {
                const subcategoryId = e.target.value;
                setForm(f => ({ ...f, subcategory_id: subcategoryId }));
                // Sortie de « Métier » : le champ logiciel disparaît, on vide la sélection.
                const sub = categories.find(c => c.id === parseInt(subcategoryId || '0'));
                if (!normalizeLabel(sub?.name).includes('metier') && form.software_id) clearSoftware();
              }}
                disabled={!form.category_id || loadingData}
                style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', background: '#fff', cursor: !form.category_id || loadingData ? 'not-allowed' : 'pointer', opacity: !form.category_id ? 0.6 : 1 }}>
                <option value="">— Sélectionnez une sous-catégorie —</option>
                {categories.filter(c => c.parent_id === parseInt(form.category_id || '0')).map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          {isMetierSubcategory && (
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Logiciel / Métier</label>
              <div style={{ position: 'relative' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input value={softwareSearch} onChange={e => setSoftwareSearch(e.target.value)}
                    onFocus={() => { if (!selectedSoftware && softwareResults.length > 0) setSoftwareActiveIndex(prev => prev >= 0 ? prev : 0); }}
                    onKeyDown={e => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') return;
                      const dropdownOpen = !selectedSoftware && softwareResults.length > 0;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        if (!dropdownOpen) return;
                        setSoftwareActiveIndex(prev => prev < 0 ? 0 : (prev + 1) % softwareResults.length);
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        if (!dropdownOpen) return;
                        setSoftwareActiveIndex(prev => prev <= 0 ? softwareResults.length - 1 : prev - 1);
                      } else if (e.key === 'Enter') {
                        if (dropdownOpen && softwareActiveIndex >= 0 && softwareResults[softwareActiveIndex]) {
                          e.preventDefault();
                          e.stopPropagation();
                          selectSoftware(softwareResults[softwareActiveIndex]);
                        }
                      } else if (e.key === 'Escape') {
                        setSoftwareResults([]);
                        setSoftwareActiveIndex(-1);
                      }
                    }}
                    placeholder="Rechercher un logiciel..."
                    disabled={loadingData}
                    style={{ flex: 1, padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', boxSizing: 'border-box', cursor: loadingData ? 'not-allowed' : 'text' }} />
                  {selectedSoftware && (
                    <button type="button" onClick={clearSoftware} style={{ padding: '6px 12px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: 6, fontSize: 13, cursor: 'pointer', fontWeight: 500 }}>✕</button>
                  )}
                </div>
                {!selectedSoftware && softwareResults.length > 0 && (
                  <div ref={softwareListRef} style={{ marginTop: 4, border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden', position: 'absolute', width: '100%', background: '#fff', zIndex: 10, maxHeight: 300, overflowY: 'auto', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                    {softwareResults.map((app, i) => (
                      <div key={app.id} onClick={() => selectSoftware(app)}
                        onMouseEnter={() => setSoftwareActiveIndex(i)}
                        style={{
                          padding: '10px 12px', cursor: 'pointer', fontSize: 13,
                          borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          transition: 'background 0.1s', background: i === softwareActiveIndex ? '#eff6ff' : '#fff'
                        }}>
                        <span style={{ fontWeight: 500, color: '#1e293b' }}>{app.name}</span>
                        <span style={{ color: '#6366f1', fontSize: 12 }}>+</span>
                      </div>
                    ))}
                  </div>
                )}
                {!selectedSoftware && softwareSearch.trim().length > 0 && softwareResults.length === 0 && (
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>Aucun logiciel trouvé</div>
                )}
                {selectedSoftware && (
                  <div style={{ marginTop: 8, padding: '8px 12px', background: '#e0e7ff', border: '1px solid #c7d2fe', borderRadius: 6, fontSize: 13, color: '#4f46e5', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>✓ {selectedSoftware.name}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          <div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#374151' }}>
              <input type="checkbox" checked={form.is_vip} onChange={e => setForm(f => ({ ...f, is_vip: e.target.checked }))} />
              <span>⭐ Ticket VIP</span>
              <span style={{ fontWeight: 400, color: '#64748b', fontSize: 12 }}>(Priorité élevée, suivi spécial)</span>
            </label>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Observateurs</label>
            {observers.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {observers.map(o => (
                  <span key={o.username || o.email || o.id} style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px',
                    background: '#ede9fe', color: '#7c3aed', borderRadius: 12, fontSize: 12, fontWeight: 500
                  }}>
                    {o.name || o.email}
                    <AgentPresenceBadge email={o.email} name={o.name} size={11} />
                    <span onClick={() => removeObserver(o.username)} style={{ cursor: 'pointer', fontWeight: 700, marginLeft: 2 }}>×</span>
                  </span>
                ))}
              </div>
            )}
            <input value={observerSearch} onChange={e => setObserverSearch(e.target.value)}
              onFocus={() => { if (observerResults.length > 0) setObserverActiveIndex(prev => prev >= 0 ? prev : 0); }}
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') return;
                const dropdownOpen = observerResults.length > 0;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  if (!dropdownOpen) return;
                  setObserverActiveIndex(prev => prev < 0 ? 0 : (prev + 1) % observerResults.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (!dropdownOpen) return;
                  setObserverActiveIndex(prev => prev <= 0 ? observerResults.length - 1 : prev - 1);
                } else if (e.key === 'Enter') {
                  if (dropdownOpen && observerActiveIndex >= 0 && observerResults[observerActiveIndex]) {
                    e.preventDefault();
                    e.stopPropagation();
                    addObserver(observerResults[observerActiveIndex]);
                  }
                } else if (e.key === 'Escape') {
                  setObserverResults([]);
                  setObserverActiveIndex(-1);
                }
              }}
              placeholder="Rechercher un utilisateur par nom ou email..."
              style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', boxSizing: 'border-box' }} />
            {observerSearching && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>Recherche...</div>}
            {observerResults.length > 0 && (
              <div ref={observerListRef} style={{ marginTop: 4, border: '1px solid #e2e8f0', borderRadius: 8, overflow: 'hidden' }}>
                {observerResults.map((u, i) => (
                  <div key={u.username || u.email || u.id} onClick={() => addObserver(u)}
                    onMouseEnter={() => setObserverActiveIndex(i)}
                    style={{
                      padding: '8px 12px', cursor: 'pointer', fontSize: 13,
                      borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between',
                      transition: 'background 0.1s', background: i === observerActiveIndex ? '#eff6ff' : '#fff'
                    }}>
                    <div>
                      <div style={{ fontWeight: 500, color: '#1e293b' }}>{u.name}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>{u.email}{u.service ? ` · ${u.service}` : ''}</div>
                    </div>
                    <span style={{ color: '#6366f1', fontSize: 12 }}>+</span>
                  </div>
                ))}
              </div>
            )}
            {observerSearch.length >= 2 && observerResults.length === 0 && !observerSearching && (
              <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>Aucun utilisateur trouvé</div>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>Lieu / Localisation</label>
            <SiteSelectField
              onSelect={selectSite}
              onClear={clearSite}
              onQueryChange={q => { setSelectedSite(null); setForm(f => ({ ...f, location: q })); }}
              placeholder="Rechercher un site, bâtiment…"
              showAbbreviation={false}
            />
            {selectedSite && (
              <div style={{ marginTop: 8, padding: '7px 12px', background: '#e0e7ff', border: '1px solid #c7d2fe', borderRadius: 6, fontSize: 13, color: '#4f46e5' }}>
                ✓ {selectedSite.code_bien} — {selectedSite.nom}
              </div>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#374151', marginBottom: 6 }}>
              <Phone size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Téléphone du demandeur *
            </label>
            <input value={form.requester_phone} onChange={e => setForm(f => ({ ...f, requester_phone: e.target.value }))}
              placeholder="Ex: 06 12 34 56 78"
              type="tel"
              style={{ width: '100%', padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 14, outline: 'none', boxSizing: 'border-box' }} />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', padding: '10px 14px', border: `1px solid ${isPhone ? '#fde68a' : '#e2e8f0'}`, background: isPhone ? '#fffbeb' : '#fff', borderRadius: 8, fontSize: 14, color: '#374151' }}>
            <input type="checkbox" checked={isPhone} onChange={e => { setPhoneTouched(true); setIsPhone(e.target.checked); }} style={{ width: 18, height: 18, cursor: 'pointer' }} />
            <Phone size={15} color={isPhone ? '#b45309' : '#64748b'} />
            <span>
              <b>Ticket téléphone</b> — le demandeur a appelé la DSI
              <span style={{ display: 'block', fontSize: 12, color: '#64748b' }}>Décoché : ticket saisi directement dans DSI Hub (par un agent DSI). Pré-coché si le demandeur n'est pas un agent DSI.</span>
            </span>
          </label>

          <div style={{
            border: `1px solid ${alreadyResolved ? '#86efac' : '#e2e8f0'}`,
            background: alreadyResolved ? '#f0fdf4' : '#fff',
            borderRadius: 8, padding: '10px 14px', fontSize: 14,
            color: alreadyResolved ? '#166534' : '#374151',
            transition: 'background 0.2s, border-color 0.2s'
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input type="checkbox" checked={alreadyResolved} onChange={e => setAlreadyResolved(e.target.checked)} style={{ width: 18, height: 18, cursor: 'pointer', accentColor: '#16a34a' }} />
              <CheckCircle2 size={15} color={alreadyResolved ? '#16a34a' : '#64748b'} />
              <span>
                <b>Ticket déjà résolu</b> — problème résolu en amont de la création
                <span style={{ display: 'block', fontSize: 12, color: alreadyResolved ? '#15803d' : '#64748b' }}>
                  Ticket créé pour documentation / statistiques : affecté au créateur et marqué « Résolu », sans email au demandeur.
                </span>
              </span>
            </label>

            {alreadyResolved && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14, paddingTop: 14, borderTop: '1px solid #bbf7d0' }}>
                <div>
                  <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#166534', marginBottom: 6 }}>Message de résolution</span>
                  <div style={{ border: '1px solid #86efac', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
                    <ReactQuill theme="snow" value={resolutionText} onChange={v => setResolutionText(v)}
                      modules={QUILL_MODULES}
                      placeholder={DEFAULT_RESOLUTION_TEXT} />
                  </div>
                  <span style={{ display: 'block', marginTop: 6, fontSize: 11, color: '#64748b' }}>
                    Laissez vide pour conserver le message par défaut.
                  </span>
                </div>
                <div>
                  <label htmlFor="time-spent" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#166534', marginBottom: 6 }}>Combien de temps avez vous passé sur ce problème ?</label>
                  <select id="time-spent" value={timeSpentMinutes} onChange={e => setTimeSpentMinutes(e.target.value)}
                    style={{ width: '100%', maxWidth: 260, padding: '9px 12px', border: '1px solid #86efac', borderRadius: 8, fontSize: 14, background: '#fff', outline: 'none' }}>
                    <option value="">— Non renseigné —</option>
                    {TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <span style={{ display: 'block', marginTop: 5, fontSize: 11, color: '#64748b' }}>Ce temps est utilisé pour les statistiques de traitement (au lieu d'une durée de résolution à zéro).</span>
                </div>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', borderTop: '1px solid #e2e8f0', paddingTop: 20, marginTop: 8 }}>
            <a href="/tickets" style={{ padding: '10px 24px', border: '1px solid #e2e8f0', borderRadius: 8, textDecoration: 'none', color: '#475569', fontWeight: 500, fontSize: 14 }}>Annuler</a>
            <button type="button" onClick={submitTicket} disabled={submitting}
              title="Ctrl + Entrée pour créer le ticket"
              style={{
                padding: '10px 24px', background: alreadyResolved ? '#16a34a' : '#6366f1', color: '#fff', border: 'none', borderRadius: 8,
                fontWeight: 600, fontSize: 14, cursor: 'pointer', opacity: submitting ? 0.6 : 1
              }}>
              {submitting ? (alreadyResolved ? 'Résolution...' : 'Création...') : (alreadyResolved ? 'Résoudre le ticket' : 'Créer le ticket')}
            </button>
          </div>
        </div>
      </form>
    </div>
    </>
  );
}