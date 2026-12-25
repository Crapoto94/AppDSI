import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Globe, Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

interface Portail {
  code: string; libelle: string; adresse: string; etranger: boolean;
  modifie_par: string | null; modifie_le: string | null; refusees: number; admises: number;
}
interface Acces { code: string; ip: string; pays: string | null; france: boolean | null; refuse: boolean; nb: number; dernier: string }
interface Etat { verification: { ok: boolean; le: string; erreur: string | null } | null; portails: Portail[]; acces: Acces[] }

const cell: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', verticalAlign: 'top', borderBottom: '1px solid #e2e8f0' };
const carte: React.CSSProperties = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 18 };
const bouton: React.CSSProperties = { padding: '7px 12px', borderRadius: 8, border: '1px solid #64748b', background: '#fff', color: '#0f172a', cursor: 'pointer', fontWeight: 600 };
const pays = new Intl.DisplayNames(['fr'], { type: 'region' });
const nomPays = (c: string | null) => { if (!c) return 'Inconnu'; try { return pays.of(c) || c; } catch { return c; } };
const date = (d: string) => new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export default function PortailsPublics() {
  const { token } = useAuth();
  const [etat, setEtat] = useState<Etat | null>(null);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  const [enCours, setEnCours] = useState('');

  const appeler = useCallback(async (chemin = '', init: RequestInit = {}) => {
    const r = await fetch(`/api/admin/portails-publics${chemin}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    const corps = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(corps.message || `Erreur ${r.status}`);
    return corps;
  }, [token]);
  const faire = useCallback(async (nom: string, action: () => Promise<void>) => {
    setEnCours(nom); setErreur(''); setMessage('');
    try { await action(); } catch (e) { setErreur(e instanceof Error ? e.message : 'Erreur'); }
    setEnCours('');
  }, []);
  const charger = useCallback(() => faire('charger', async () => setEtat(await appeler())), [appeler, faire]);
  useEffect(() => {
    if (!token) return;
    appeler().then(setEtat, (e) => setErreur(e.message));
  }, [token, appeler]);

  const regler = (p: Portail) => faire(p.code, async () => {
    setEtat(await appeler(`/${p.code}`, { method: 'PUT', body: JSON.stringify({ etranger: !p.etranger }) }));
    setMessage(`${p.libelle} : accès hors de France ${p.etranger ? 'interdit' : 'autorisé'}. Effet dans la minute.`);
  });
  const essayer = () => faire('essai', async () => {
    const r = await appeler('/essai', { method: 'POST', body: '{}' });
    setEtat(await appeler());
    if (r.pays) setMessage(`La reconnaissance du pays fonctionne (adresse d'essai : ${nomPays(r.pays)}).`);
  });

  const v = etat?.verification;
  return (
    <div style={{ maxWidth: 1050, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}><Globe size={22} aria-hidden /> Portails publics</h2>
          <p style={{ margin: '6px 0 0', color: '#475569' }}>Choisissez, portail par portail, si l'on peut s'y connecter depuis l'étranger. L'outre-mer compte comme la France.</p>
        </div>
        <button style={bouton} onClick={charger} disabled={!!enCours}><RefreshCw size={14} aria-hidden /> Actualiser</button>
      </div>

      <div role="status">
        {message && <p style={{ ...carte, margin: 0, borderColor: '#16a34a', color: '#166534' }}>{message}</p>}
      </div>
      {erreur && <p role="alert" style={{ ...carte, margin: 0, borderColor: '#dc2626', color: '#991b1b' }}>{erreur}</p>}

      {etat && (
        <div style={{ ...carte, borderColor: v && !v.ok ? '#dc2626' : '#e2e8f0', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center', color: v && !v.ok ? '#991b1b' : '#334155', flex: '1 1 300px' }}>
            {v?.ok ? <CheckCircle size={18} color="#16a34a" aria-hidden /> : <AlertTriangle size={18} aria-hidden />}
            {!v && 'La reconnaissance du pays n’a pas encore servi depuis le démarrage.'}
            {v?.ok && `La reconnaissance du pays fonctionne (dernier appel : ${date(v.le)}).`}
            {v && !v.ok && `Pays non reconnu : personne n'est bloqué. ${v.erreur}`}
          </span>
          <button style={bouton} onClick={essayer} disabled={!!enCours}>Tester</button>
        </div>
      )}

      {!etat && !erreur && <p role="status"><Loader2 size={16} aria-hidden /> Chargement…</p>}
      {etat && (
        <div style={{ ...carte, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <caption style={{ textAlign: 'left', fontWeight: 700, paddingBottom: 8 }}>Réglage de chaque portail</caption>
            <thead><tr><th scope="col" style={cell}>Portail</th><th scope="col" style={cell}>Depuis l'étranger</th><th scope="col" style={cell}>Adresses, 7 jours</th><th scope="col" style={cell}>Action</th></tr></thead>
            <tbody>
              {etat.portails.map((p) => (
                <tr key={p.code}>
                  <th scope="row" style={{ ...cell, fontWeight: 600 }}>{p.libelle}<div style={{ fontWeight: 400, color: '#475569', fontSize: 13 }}>{p.adresse}</div></th>
                  <td style={cell}>
                    <strong style={{ color: p.etranger ? '#92400e' : '#166534' }}>{p.etranger ? 'Autorisé' : 'Interdit'}</strong>
                    {p.modifie_par && p.modifie_le && <div style={{ color: '#475569', fontSize: 13 }}>{p.modifie_par}, {date(p.modifie_le)}</div>}
                  </td>
                  <td style={cell}>{p.admises} admises, {p.refusees} refusées</td>
                  <td style={cell}>
                    <button style={bouton} onClick={() => regler(p)} disabled={!!enCours} aria-label={`${p.etranger ? "Interdire l'étranger" : "Autoriser l'étranger"} : ${p.libelle}`}>
                      {p.etranger ? "Interdire l'étranger" : "Autoriser l'étranger"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ color: '#475569', fontSize: 14, marginBottom: 0 }}>
            Serveur MCP : un assistant en ligne (Claude, ChatGPT) se connecte depuis des serveurs à l'étranger. L'interdire le coupe.
          </p>
        </div>
      )}

      {etat && (
        <div style={{ ...carte, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <caption style={{ textAlign: 'left', fontWeight: 700, paddingBottom: 8 }}>Dernières connexions (une ligne par jour et par adresse, gardée 90 jours)</caption>
            <thead><tr><th scope="col" style={cell}>Dernière</th><th scope="col" style={cell}>Portail</th><th scope="col" style={cell}>Adresse IP</th><th scope="col" style={cell}>Pays</th><th scope="col" style={cell}>Résultat</th></tr></thead>
            <tbody>
              {etat.acces.map((a) => (
                <tr key={`${a.dernier}|${a.code}|${a.ip}|${a.refuse}`}>
                  <td style={cell}>{date(a.dernier)}</td>
                  <td style={cell}>{etat.portails.find((p) => p.code === a.code)?.libelle || a.code}</td>
                  <td style={cell}>{a.ip}</td>
                  <td style={cell}>{nomPays(a.pays)}</td>
                  <td style={{ ...cell, fontWeight: 600, color: a.refuse ? '#991b1b' : '#166534' }}>{a.refuse ? 'Refusée' : 'Admise'}</td>
                </tr>
              ))}
              {!etat.acces.length && <tr><td style={cell} colSpan={5}>Aucune connexion notée pour l'instant.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
