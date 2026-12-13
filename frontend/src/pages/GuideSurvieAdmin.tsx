import React, { useEffect, useRef, useState } from 'react';
import { BarChart3, BookOpen, ExternalLink, Upload, X } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';

interface GuideInfo {
  available: boolean;
  file_name?: string;
  size?: number;
  updated_at?: string;
  updated_by?: string;
  votes?: number;
  average?: number | null;
}

interface GuideStats {
  du: string; au: string; total: number; lecteurs: number; anonymes: number;
  parJour: { jour: string; ouvertures: number }[];
  agents: { username: string; nom: string | null; email: string | null; ouvertures: number; premiere: string; derniere: string; avis: number | null }[];
}

const isoJour = (d: Date) => d.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const ilYa = (jours: number) => isoJour(new Date(Date.now() - jours * 86400000));
const dateHeure = (s: string) => new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const AVIS = ['', 'Pas utile', 'Peu utile', 'Utile', 'Très utile'];

/** Fenêtre « Statistiques de lecture » : qui a ouvert le guide, combien de fois, entre deux dates. */
const GuideStatsModal: React.FC<{ token: string | null; onClose: () => void }> = ({ token, onClose }) => {
  const [du, setDu] = useState(ilYa(29));
  const [au, setAu] = useState(isoJour(new Date()));
  const [stats, setStats] = useState<GuideStats | null>(null);
  const [erreur, setErreur] = useState('');
  const [filtre, setFiltre] = useState('');

  useEffect(() => {
    let actuel = true;
    fetch(`/api/magapp/guide/stats?du=${du}&au=${au}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || 'Statistiques indisponibles'); return d; })
      .then(d => { if (actuel) { setStats(d); setErreur(''); } })
      .catch(e => { if (actuel) setErreur(e.message); });
    return () => { actuel = false; };
  }, [du, au, token]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const agents = (stats?.agents || []).filter(a => !filtre || `${a.nom || ''} ${a.username} ${a.email || ''}`.toLowerCase().includes(filtre.toLowerCase()));
  const exporter = () => {
    const lignes = [['Agent', 'Identifiant', 'Courriel', 'Ouvertures', 'Première ouverture', 'Dernière ouverture', 'Avis'],
      ...agents.map(a => [a.nom || '', a.username, a.email || '', String(a.ouvertures), dateHeure(a.premiere), dateHeure(a.derniere), a.avis ? AVIS[a.avis] : ''])];
    const csv = '\ufeff' + lignes.map(l => l.map(c => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `lectures-guide-${du}-${au}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const raccourci = (j: number | null) => { setAu(isoJour(new Date())); setDu(j === null ? '2020-01-01' : ilYa(j)); };
  const champ: React.CSSProperties = { padding: '6px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: '.85rem' };
  const carte: React.CSSProperties = { flex: '1 1 120px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 14px' };
  const puce: React.CSSProperties = { padding: '5px 10px', border: '1px solid #cbd5e1', borderRadius: 16, background: '#fff', fontSize: '.78rem', cursor: 'pointer' };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="guide-stats-titre" onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 16, width: 'min(920px, 100%)', maxHeight: '90vh', overflow: 'auto', padding: '20px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <BarChart3 size={20} color="#0369a1" aria-hidden="true" />
          <h2 id="guide-stats-titre" style={{ margin: 0, fontSize: '1.15rem', flex: 1 }}>Statistiques de lecture du guide</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" style={{ border: 'none', background: '#f1f5f9', borderRadius: 8, padding: 6, cursor: 'pointer' }}><X size={18} /></button>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '.78rem', fontWeight: 600 }}>Du
            <input type="date" value={du} max={au} onChange={e => e.target.value && setDu(e.target.value)} style={champ} /></label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: '.78rem', fontWeight: 600 }}>Au
            <input type="date" value={au} min={du} onChange={e => e.target.value && setAu(e.target.value)} style={champ} /></label>
          <button type="button" style={puce} onClick={() => raccourci(6)}>7 jours</button>
          <button type="button" style={puce} onClick={() => raccourci(29)}>30 jours</button>
          <button type="button" style={puce} onClick={() => raccourci(364)}>12 mois</button>
          <button type="button" style={puce} onClick={() => raccourci(null)}>Depuis le début</button>
        </div>
        {erreur && <div role="alert" style={{ color: '#dc2626', fontWeight: 600, marginBottom: 10 }}>{erreur}</div>}
        {stats && (
          <>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
              <div style={carte}><div style={{ fontSize: '.72rem', color: '#64748b', fontWeight: 700 }}>OUVERTURES</div><div style={{ fontSize: '1.5rem', fontWeight: 800 }}>{stats.total.toLocaleString('fr-FR')}</div></div>
              <div style={carte}><div style={{ fontSize: '.72rem', color: '#64748b', fontWeight: 700 }}>LECTEURS DISTINCTS</div><div style={{ fontSize: '1.5rem', fontWeight: 800 }}>{stats.lecteurs.toLocaleString('fr-FR')}</div></div>
              <div style={carte}><div style={{ fontSize: '.72rem', color: '#64748b', fontWeight: 700 }}>OUVERTURES ANONYMES</div><div style={{ fontSize: '1.5rem', fontWeight: 800 }}>{stats.anonymes.toLocaleString('fr-FR')}</div><div style={{ fontSize: '.72rem', color: '#94a3b8' }}>agent non connecté au magasin</div></div>
            </div>
            {stats.parJour.length > 0 && (
              <div style={{ height: 140, marginBottom: 14 }} aria-label="Ouvertures par jour">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.parJour} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                    <XAxis dataKey="jour" tickFormatter={(j: string) => new Date(j).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} width={28} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <RTooltip formatter={(v) => [`${v} ouverture(s)`, '']} labelFormatter={(l) => new Date(String(l)).toLocaleDateString('fr-FR', { dateStyle: 'full' })} />
                    <Bar dataKey="ouvertures" fill="#0369a1" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 }}>
              <input type="search" placeholder="Filtrer les agents…" aria-label="Filtrer les agents" value={filtre} onChange={e => setFiltre(e.target.value)} style={{ ...champ, flex: 1 }} />
              <button type="button" onClick={exporter} disabled={!agents.length} style={{ ...puce, fontWeight: 600 }}>Exporter (CSV)</button>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.84rem' }}>
              <caption style={{ textAlign: 'left', fontSize: '.78rem', color: '#64748b', paddingBottom: 6 }}>{agents.length} agent(s) ont ouvert le guide du {new Date(stats.du).toLocaleDateString('fr-FR')} au {new Date(stats.au).toLocaleDateString('fr-FR')}</caption>
              <thead><tr style={{ textAlign: 'left', color: '#64748b' }}>
                {['Agent', 'Ouvertures', 'Première', 'Dernière', 'Avis'].map(t => <th key={t} scope="col" style={{ padding: '6px 8px', borderBottom: '1px solid #e2e8f0' }}>{t}</th>)}
              </tr></thead>
              <tbody>
                {agents.map(a => (
                  <tr key={a.username}>
                    <td style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9' }}><div style={{ fontWeight: 600 }}>{a.nom || a.username}</div>{a.nom && <div style={{ fontSize: '.74rem', color: '#94a3b8' }}>{a.username}</div>}</td>
                    <td style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9', fontWeight: 700 }}>{a.ouvertures}</td>
                    <td style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9' }}>{dateHeure(a.premiere)}</td>
                    <td style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9' }}>{dateHeure(a.derniere)}</td>
                    <td style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9' }}>{a.avis ? `${AVIS[a.avis]} (${a.avis}/4)` : '—'}</td>
                  </tr>
                ))}
                {!agents.length && <tr><td colSpan={5} style={{ padding: 12, color: '#94a3b8' }}>Aucune ouverture par un agent identifié sur cette période.</td></tr>}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
};

/** /magapp/admin : dépôt et mise à jour du « Guide de survie du numérique » (PDF). */
const GuideSurvieAdmin: React.FC<{ token: string | null; onChanged?: () => void }> = ({ token, onChanged }) => {
  const [info, setInfo] = useState<GuideInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [statsOuvertes, setStatsOuvertes] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = () => fetch('/api/magapp/guide/info')
    .then(r => (r.ok ? r.json() : null))
    .then(d => d && setInfo(d))
    .catch(() => {});

  useEffect(() => { load(); }, []);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const r = await fetch('/api/magapp/guide', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMsg({ ok: false, text: d.message || (r.status === 413 ? 'Fichier trop volumineux (10 Mo maximum)' : "Échec de l'envoi") });
        return;
      }
      setMsg({ ok: true, text: d.message });
      await load();
      onChanged?.();
    } catch {
      setMsg({ ok: false, text: "Échec de l'envoi" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: '12px 18px' }}>
      <BookOpen size={22} color="#0369a1" />
      <div style={{ flex: 1, minWidth: 220 }}>
        <div style={{ fontWeight: 700, color: '#0f172a' }}>Guide de survie du numérique</div>
        <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
          {info?.available
            ? `${info.file_name} · ${((info.size || 0) / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo · mis à jour le ${new Date(info.updated_at!).toLocaleDateString('fr-FR')}${info.updated_by ? ` par ${info.updated_by}` : ''}${info.votes ? ` · avis : ${info.average?.toLocaleString('fr-FR')} / 4 (${info.votes})` : ''}`
            : "Aucun guide déposé. Le premier envoi crée l'application dans « Pour toutes et tous »."}
        </div>
        {msg && <div style={{ fontSize: '0.82rem', fontWeight: 600, color: msg.ok ? '#16a34a' : '#dc2626' }}>{msg.text}</div>}
      </div>
      {info?.available && (
        <a href="/api/magapp/guide/viewer" target="_blank" rel="noreferrer"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 600, color: '#0369a1', textDecoration: 'none' }}>
          <ExternalLink size={14} /> Consulter
        </a>
      )}
      {info?.available && (
        <button type="button" onClick={() => setStatsOuvertes(true)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 600, color: '#0369a1', background: 'none', border: 'none', cursor: 'pointer' }}>
          <BarChart3 size={14} /> Statistiques de lecture
        </button>
      )}
      {statsOuvertes && <GuideStatsModal token={token} onClose={() => setStatsOuvertes(false)} />}
      <input ref={input} type="file" accept="application/pdf,.pdf" onChange={upload} style={{ display: 'none' }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 16px', border: 'none', borderRadius: 8, background: '#2563eb', color: '#fff', fontWeight: 600, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}>
        <Upload size={15} /> {busy ? 'Envoi…' : info?.available ? 'Mettre à jour le guide' : 'Envoyer le guide'}
      </button>
    </div>
  );
};

export default GuideSurvieAdmin;
