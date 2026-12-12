import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Server, RefreshCw, PlugZap, Save, CheckCircle2, XCircle, Network, Globe, Activity } from 'lucide-react';

interface InfraApi {
  key: string;
  label?: string | null;
  base_url?: string | null;
  endpoint?: string | null;
  api_key?: string | null;       // masquée côté serveur
  api_key_set?: boolean;
  header_name?: string | null;
  enabled?: boolean;
  last_sync_at?: string | null;
  last_sync_status?: string | null;
  last_sync_count?: number | null;
}

// API Ville en haute disponibilité : serveurs de l'APM (principal + secours annoncés par l'APM), en temps réel.
interface ServeurApm { url: string; nom?: string | null; nom_apm?: string | null; role: 'principal' | 'secours'; source: string; utilise: boolean; ok: boolean | null; ms?: number; version?: string; verifie_le?: string; erreur?: string | null; depuis?: string | null }
interface EtatApm { configure: boolean; en_secours?: boolean; actif?: string; sonde_secondes?: number; backends?: ServeurApm[]; evenements?: { date: string; type: string; message: string }[] }

function ApmHaPanel({ token }: { token: string | null }) {
  const [d, setD] = useState<EtatApm | null>(null);
  const [err, setErr] = useState('');
  const [pause, setPause] = useState(false);
  async function charger(sonder = false) {
    try {
      const res = await axios.get('/api/infra/apm-ha', { params: sonder ? { sonder: 1 } : undefined, headers: token ? { Authorization: `Bearer ${token}` } : {} });
      setD(res.data); setErr('');
    } catch (e: unknown) { setErr(axios.isAxiosError(e) && e.response?.data?.message ? String(e.response.data.message) : 'État des serveurs indisponible'); }
  }
  useEffect(() => {
    const premier = setTimeout(() => { charger(true); }, 0);
    if (pause) return () => clearTimeout(premier);
    const t = setInterval(() => { if (!document.hidden) charger(); }, 5000);
    return () => { clearTimeout(premier); clearInterval(t); };
  }, [pause]); // eslint-disable-line react-hooks/exhaustive-deps
  if (d && !d.configure) return null;
  const fmt = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-FR') : '—');
  return (
    <section aria-labelledby="apm-ha-titre" style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #f1f5f9' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <h4 id="apm-ha-titre" style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}><Activity size={15} /> Serveurs de l'API Ville — temps réel</h4>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" style={btnSmall} onClick={() => setPause(p => !p)}>{pause ? 'Reprendre' : 'Mettre en pause'}</button>
          <button type="button" style={btnSmall} onClick={() => charger(true)}><RefreshCw size={13} /> Tester maintenant</button>
        </div>
      </div>
      <p style={{ margin: '6px 0 10px', fontSize: 12, color: '#64748b' }}>
        Les secours sont annoncés par l'APM lui-même (rien à saisir). Si le serveur principal ne répond plus, le hub passe seul par un secours
        et revient au principal dès qu'il répond ; un mail ou une action Sophos n'est jamais envoyé deux fois. Actualisé toutes les 5 s.
      </p>
      {err && <div role="alert" style={{ color: '#991b1b', fontSize: 13 }}>{err}</div>}
      {d?.en_secours && (
        <div role="status" style={{ padding: '8px 12px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 13, marginBottom: 10 }}>
          Le serveur principal de l'API Ville ne répond pas : le hub passe par le serveur de secours <strong>{d.actif}</strong>.
        </div>
      )}
      {d?.backends && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <caption style={{ textAlign: 'left', fontSize: 0, height: 0, overflow: 'hidden' }}>Serveurs de l'API Ville</caption>
          <thead>
            <tr style={{ textAlign: 'left', color: '#64748b', fontSize: 11, textTransform: 'uppercase' }}>
              <th scope="col" style={th}>Rôle</th><th scope="col" style={th}>Adresse</th><th scope="col" style={th}>État</th>
              <th scope="col" style={{ ...th, textAlign: 'right' }}>Réponse</th><th scope="col" style={th}>Version</th><th scope="col" style={th}>Vérifié le</th>
            </tr>
          </thead>
          <tbody>
            {d.backends.map(b => (
              <tr key={b.url} style={{ borderTop: '1px solid #f1f5f9' }}>
                <td style={td}><strong>{b.role === 'principal' ? 'Principal' : 'Secours'}</strong>{(b.nom_apm || b.nom) && <div style={{ color: '#64748b', fontSize: 12 }}>{b.nom_apm || b.nom}</div>}</td>
                <td style={td}><code style={{ wordBreak: 'break-all' }}>{b.url}</code><div style={{ color: '#94a3b8', fontSize: 12 }}>{b.source === 'configuration' ? 'saisi ci-dessus' : "annoncé par l'APM"}</div></td>
                <td style={td}>
                  <span style={{ ...pastille, ...(b.ok === null ? pastilleGrise : b.ok ? pastilleVerte : pastilleRouge) }}>{b.ok === null ? 'Non testé' : b.ok ? 'Disponible' : 'Indisponible'}</span>
                  {b.utilise && <div style={{ fontSize: 12, fontWeight: 700, marginTop: 3 }}>Utilisé par le hub</div>}
                  {!b.ok && b.erreur && <div style={{ fontSize: 12, color: '#64748b' }}>{b.erreur}{b.depuis ? ` depuis ${fmt(b.depuis)}` : ''}</div>}
                </td>
                <td style={{ ...td, textAlign: 'right' }}>{b.ms != null ? `${b.ms} ms` : '—'}</td>
                <td style={td}>{b.version ? `v${b.version}` : '—'}</td>
                <td style={td}>{fmt(b.verifie_le)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!d?.evenements?.length && (
        <div style={{ marginTop: 10, fontSize: 12, color: '#475569' }}>
          <div style={{ fontWeight: 700, textTransform: 'uppercase', fontSize: 11, color: '#64748b' }}>Derniers événements</div>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{d.evenements.slice(0, 6).map((e, i) => <li key={i}>{fmt(e.date)} — {e.message}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

function ApiCard({ api, token, onSaved }: { api: InfraApi; token: string | null; onSaved: (a: InfraApi) => void }) {
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);
  const [form, setForm] = useState<InfraApi>({ ...api });
  const [keyInput, setKeyInput] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'sync'>('');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => { setForm({ ...api }); setKeyInput(''); }, [api]);

  async function save() {
    setBusy('save'); setMsg(null);
    try {
      const payload: Record<string, unknown> = {
        label: form.label, base_url: form.base_url, endpoint: form.endpoint,
        header_name: form.header_name, enabled: form.enabled,
      };
      if (keyInput.trim()) payload.api_key = keyInput.trim();
      const res = await axios.put(`/api/infra/apis/${form.key}`, payload, { headers });
      setForm({ ...res.data }); setKeyInput('');
      onSaved(res.data);
      setMsg({ type: 'ok', text: 'Configuration enregistrée.' });
    } catch (e: unknown) {
      setMsg({ type: 'err', text: (e as any)?.response?.data?.message || "Erreur d'enregistrement." });
    } finally { setBusy(''); }
  }

  async function test() {
    setBusy('test'); setMsg(null);
    try {
      const res = await axios.post(`/api/infra/apis/${form.key}/test`, {}, { headers });
      setMsg({ type: 'ok', text: res.data.message || `Connexion OK — ${res.data.count} résultat(s) reçu(s) de l'API.` });
    } catch (e: unknown) {
      setMsg({ type: 'err', text: (e as any)?.response?.data?.message || 'Échec du test de connexion.' });
    } finally { setBusy(''); }
  }

  async function sync() {
    if (!confirm("Synchroniser le réseau ?\n\nCela EFFACE toutes les données réseau actuelles (liens, switchs, VLANs, IRF, liaisons FO) et les remplace par les données de l'API.")) return;
    setBusy('sync'); setMsg(null);
    try {
      const res = await axios.post('/api/infra/sync/reseau', {}, { headers });
      setMsg({ type: 'ok', text: `Synchronisation réussie — ${res.data.switches} switchs, ${res.data.links} liens importés.` });
    } catch (e: unknown) {
      setMsg({ type: 'err', text: (e as any)?.response?.data?.message || 'Échec de la synchronisation.' });
    } finally { setBusy(''); }
  }

  const Icon = form.key === 'reseau_links' ? Network : Globe;
  const isOnlyOffice = form.key === 'onlyoffice';
  // Cartes dont les champs génériques portent un identifiant + secret (voir shared/studio_irs_remote.js, shared/sophos_central.js).
  const isIrsOperateur = form.key === 'studio_irs_operateur';
  const isSophos = form.key === 'sophos_central';
  const loginLabel = isIrsOperateur ? 'Identifiant du compte Studio IRS' : 'Nom du header';
  const secretLabel = isOnlyOffice ? 'Secret JWT' : isIrsOperateur ? 'Mot de passe' : isSophos ? 'Clé API APM' : 'Clé API';

  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h3 style={{ ...cardTitle, margin: 0 }}><Icon size={16} /> {form.label || form.key}</h3>
        <label style={chk}>
          <input type="checkbox" checked={!!form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} /> Activée
        </label>
      </div>

      {msg && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 10, marginBottom: 14,
          background: msg.type === 'ok' ? '#f0fdf4' : '#fef2f2',
          color: msg.type === 'ok' ? '#15803d' : '#991b1b',
          border: `1px solid ${msg.type === 'ok' ? '#bbf7d0' : '#fecaca'}`,
        }}>
          {msg.type === 'ok' ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {msg.text}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <div>
          <label style={lbl}>{isOnlyOffice ? 'URL du moteur (backend → moteur)' : 'URL de base'}</label>
          <input style={inp} value={form.base_url || ''} onChange={e => setForm({ ...form, base_url: e.target.value })} placeholder={isOnlyOffice ? 'http://documentserver' : isIrsOperateur ? 'Vide = URL de la carte « Studio IRS »' : isSophos ? 'Vide = URL de la carte APM' : 'https://exemple.ivry.local/api'} />
        </div>
        {!isIrsOperateur && <div>
          <label style={lbl}>{isOnlyOffice ? 'URL navigateur (moteur → navigateur)' : 'Endpoint'}</label>
          <input style={inp} value={form.endpoint || ''} onChange={e => setForm({ ...form, endpoint: e.target.value })} placeholder={isOnlyOffice ? 'https://dsihub.ivry.local/onlyoffice' : '/agents/presence'} />
        </div>}
        {!isOnlyOffice && (
          <div>
            <label style={lbl}>{loginLabel}</label>
            <input style={inp} value={form.header_name || ''} onChange={e => setForm({ ...form, header_name: e.target.value })} placeholder={isIrsOperateur ? 'compte de service' : 'x-api-key'} />
          </div>
        )}
        <div>
          <label style={lbl}>{secretLabel} {form.api_key_set && <span style={{ color: '#94a3b8', fontWeight: 400 }}>(définie : {form.api_key})</span>}</label>
          <input style={inp} type="password" value={keyInput} onChange={e => setKeyInput(e.target.value)} placeholder={form.api_key_set ? 'Laisser vide pour conserver' : (isOnlyOffice ? 'Secret partagé avec le moteur' : 'Saisir la clé')} />
        </div>
      </div>
      {isOnlyOffice && (
        <p style={{ marginTop: 10, fontSize: 12, color: '#94a3b8' }}>
          Utilisé pour l'aperçu en lecture seule des .docx/.xlsx/.pptx dans l'explorateur de documents de /projets.
          Le moteur est un conteneur DÉDIÉ à AppDSI (service <code>documentserver</code> du docker-compose, sans port
          publié — ne pas confondre avec un moteur OnlyOffice d'une autre appli sur le même serveur Docker). L'« URL du
          moteur » (utilisée par CE serveur, pas par le navigateur) reste donc l'adresse interne du réseau Docker :
          http://documentserver. L'« URL navigateur », elle, DOIT pointer vers un chemin proxifié sous le domaine déjà
          accessible de l'appli (https://dsihub.ivry.local/onlyoffice — voir le bloc <code>location /onlyoffice/</code>{' '}
          dans frontend/nginx.conf) : le moteur n'a aucun port exposé aux postes clients. Le secret JWT doit être exactement
          celui défini dans la variable d'environnement <code>ONLYOFFICE_JWT_SECRET</code> (fichier .env du serveur Docker,
          non versionné) utilisée par le service <code>documentserver</code>.
        </p>
      )}

      {isIrsOperateur && (
        <p style={{ marginTop: 10, fontSize: 12, color: '#94a3b8' }}>
          Compte local Studio IRS utilisé par l'action « Prise en main à distance » de /tickets (l'API externe par clé ne
          permet pas d'ouvrir une session). Il doit avoir la permission « Prise en main à distance » en écriture, sans
          double authentification. Le consentement de l'utilisateur du poste reste demandé par Studio IRS ; le nom de
          l'agent DSI figure dans le motif de chaque session du journal Studio IRS.
        </p>
      )}
      {isSophos && (
        <p style={{ marginTop: 10, fontSize: 12, color: '#94a3b8' }}>
          La quarantaine Sophos passe obligatoirement par l'APM : c'est lui qui détient les identifiants Sophos Central
          (console APM → Sophos) et relaie l'API Email sous <code>/api/v1/sophos/email</code>. Renseigner ici une clé
          d'application APM ayant les permissions <code>sophos_read</code> (recherche) et <code>sophos_quarantine</code>{' '}
          (délivrer, supprimer). URL et clé vides = celles de la carte « API IA Ville (APM) ».
        </p>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
        <button onClick={save} disabled={!!busy} style={btnPrimary}>
          <Save size={15} /> {busy === 'save' ? 'Enregistrement…' : 'Enregistrer'}
        </button>
        <button onClick={test} disabled={!!busy} style={btnSecondary}>
          <PlugZap size={15} /> {busy === 'test' ? 'Test…' : 'Tester'}
        </button>
        {form.key === 'reseau_links' && (
          <button onClick={sync} disabled={!!busy} style={btnDanger}>
            <RefreshCw size={15} className={busy === 'sync' ? 'spin' : ''} /> {busy === 'sync' ? 'Synchronisation…' : 'Synchroniser maintenant'}
          </button>
        )}
      </div>

      {form.key === 'apm_ai' && <ApmHaPanel token={token} />}

      {(form.last_sync_at || form.last_sync_status) && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #f1f5f9', fontSize: 13, color: '#64748b' }}>
          Dernière synchro : <strong>{form.last_sync_at ? new Date(form.last_sync_at).toLocaleString('fr-FR') : '—'}</strong>
          {form.last_sync_count != null && <> · {form.last_sync_count} liens</>}
          {form.last_sync_status && <> · <span style={{ color: /ERREUR/i.test(form.last_sync_status) ? '#dc2626' : '#16a34a' }}>{form.last_sync_status}</span></>}
        </div>
      )}
    </div>
  );
}

export default function AdminInfra() {
  const token = localStorage.getItem('token');
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const [apis, setApis] = useState<InfraApi[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await axios.get('/api/infra/apis', { headers });
      setApis(res.data || []);
    } catch {
      setLoadErr("Impossible de charger les définitions d'API.");
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  function handleSaved(updated: InfraApi) {
    setApis(prev => prev.map(a => a.key === updated.key ? updated : a));
  }

  if (loading) return <div style={{ color: '#94a3b8', padding: 20 }}>Chargement…</div>;

  return (
    <div style={{ maxWidth: 820 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <Server size={24} color="#3b82f6" />
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#0f172a' }}>API externes</h1>
      </div>
      <p style={{ margin: '0 0 20px', color: '#64748b', fontSize: 14 }}>
        Définitions des API externes (URL, clé, header) et synchronisations d'infrastructure.
      </p>

      {loadErr && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 10, marginBottom: 16,
          background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca',
        }}>
          <XCircle size={16} /> {loadErr}
        </div>
      )}

      {apis.length === 0 && !loadErr && (
        <div style={{ color: '#94a3b8' }}>Aucune définition d'API trouvée.</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {apis.map(api => (
          <ApiCard key={api.key} api={api} token={token} onSaved={handleSaved} />
        ))}
      </div>

      <p style={{ marginTop: 14, fontSize: 12, color: '#94a3b8' }}>
        Une synchronisation automatique du réseau est aussi exécutée chaque jour à 04h30.
      </p>

      <style>{`@keyframes spin { from { transform: rotate(0deg);} to { transform: rotate(360deg);} } .spin { animation: spin 1s linear infinite; }`}</style>
    </div>
  );
}

const card: React.CSSProperties = { background: '#fff', border: '1px solid #e9eef5', borderRadius: 14, padding: 20, boxShadow: '0 1px 3px rgba(15,23,42,.04)' };
const cardTitle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 800, color: '#0f172a' };
const lbl: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '.04em', margin: '0 0 4px' };
const inp: React.CSSProperties = { width: '100%', padding: '9px 11px', border: '1.5px solid #e2e8f0', borderRadius: 10, fontSize: 14, boxSizing: 'border-box', outline: 'none', background: '#f8fafc' };
const chk: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: '#475569', cursor: 'pointer' };
const btnBase: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 16px', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' };
const btnPrimary: React.CSSProperties = { ...btnBase, background: 'linear-gradient(135deg, #2563eb, #4f46e5)', color: '#fff' };
const btnSecondary: React.CSSProperties = { ...btnBase, background: '#fff', color: '#334155', border: '1.5px solid #e2e8f0' };
const btnDanger: React.CSSProperties = { ...btnBase, background: '#fff', color: '#b91c1c', border: '1.5px solid #fecaca' };
const btnSmall: React.CSSProperties = { ...btnBase, padding: '6px 10px', fontSize: 12, background: '#fff', color: '#334155', border: '1.5px solid #e2e8f0' };
const th: React.CSSProperties = { padding: '6px 8px', fontWeight: 700 };
const td: React.CSSProperties = { padding: '8px', verticalAlign: 'top' };
const pastille: React.CSSProperties = { display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 12, fontWeight: 700 };
const pastilleVerte: React.CSSProperties = { background: '#dcfce7', color: '#166534' };
const pastilleRouge: React.CSSProperties = { background: '#fee2e2', color: '#991b1b' };
const pastilleGrise: React.CSSProperties = { background: '#f1f5f9', color: '#475569' };
