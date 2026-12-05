import { useEffect, useState } from 'react';
import axios from 'axios';
import { Database, Download, Link2, RefreshCw } from 'lucide-react';
import { useCarto, card, btn, td, th, fmtDateTime, linkBtn, TypeIcon } from './shared';

/** Administration de la cartographie : reprise Mercator, rattachement MagApp, sauvegarde, journal global. */
export default function Administration() {
  const { token, reload, openObject, meta, typeOf } = useCarto();
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const [imports, setImports] = useState<any[]>([]);
  const [journal, setJournal] = useState<any[]>([]);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  const [mags, setMags] = useState<any[]>([]);

  const load = () => {
    axios.get('/api/carto/imports', auth).then((r) => setImports(r.data)).catch(() => {});
    axios.get('/api/carto/journal', auth).then((r) => setJournal(r.data)).catch(() => {});
    axios.get('/api/carto/magapp-apps', auth).then((r) => setMags(r.data)).catch(() => {});
  };
  useEffect(load, [token]);

  const run = async (key: string, fn: () => Promise<any>) => {
    setBusy(key); setError(''); setResult(null);
    try { const r = await fn(); setResult({ key, data: r.data }); reload(); load(); } catch (e: any) { setError(e.response?.data?.message || e.message); } finally { setBusy(''); }
  };
  const doImport = () => {
    if (!window.confirm('Importer / mettre à jour depuis Mercator ?\n\nLes objets jamais modifiés dans le Hub sont mis à jour ; les fiches modifiées dans le Hub sont conservées telles quelles. Les nouveaux liens et flux sont ajoutés.\n\nDurée : 1 à 3 minutes.')) return;
    run('import', () => axios.post('/api/carto/import/mercator', {}, auth));
  };
  const exportJson = async () => {
    const r = await axios.get('/api/carto/export', { ...auth, responseType: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `cartographie-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
  const unlinked = mags.filter((m) => !m.carto_id);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 14 }}>
      <div style={{ ...card, padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}><Database size={16} color="#6d28d9" /> Reprise des données Mercator</div>
        <p style={{ fontSize: 12.5, color: '#475569' }}>
          Lit la base Mercator via la connexion <b>MariaDB « MAIN »</b> (Administration → Liaison MariaDB) et reprend <b>toutes</b> les tables cartographiques :
          objets (y compris décommissionnés, archivés ici), relations, flux, événements des applications. La ligne d'origine de chaque objet est conservée
          (onglet « Données Mercator » de la fiche). Le réimport n'écrase jamais une fiche modifiée dans le Hub : une fois la reprise validée, Mercator peut être arrêté.
        </p>
        <button type="button" style={btn(true)} disabled={!!busy} onClick={doImport}><RefreshCw size={14} className={busy === 'import' ? 'spin' : ''} /> {busy === 'import' ? 'Import en cours…' : imports.length ? 'Réimporter depuis Mercator' : 'Lancer l\'import initial'}</button>
        {imports.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
            <thead><tr><th style={th}>Date</th><th style={th}>Par</th><th style={th}>Objets</th><th style={th}>Nouveaux liens</th><th style={th}>Fiches locales préservées</th></tr></thead>
            <tbody>{imports.map((i) => (
              <tr key={i.id}><td style={td}>{fmtDateTime(i.at)}</td><td style={td}>{i.username}</td>
                <td style={td}>{Object.values(i.stats?.objets || {}).reduce((a: any, b: any) => a + b, 0) as number}</td>
                <td style={td}>{Object.values(i.stats?.liens || {}).reduce((a: any, b: any) => a + b, 0) as number}</td>
                <td style={td}>{i.stats?.inchanges_locaux ?? 0}</td></tr>
            ))}</tbody>
          </table>
        )}
        {imports[0]?.stats?.ignorees && (
          <details style={{ marginTop: 10, fontSize: 12 }}>
            <summary style={{ cursor: 'pointer', color: '#64748b' }}>Tables Mercator volontairement non reprises</summary>
            <ul style={{ margin: '6px 0', paddingLeft: 18, color: '#475569' }}>{Object.entries(imports[0].stats.ignorees).map(([k, v]) => <li key={k}><code>{k}</code> : {String(v)}</li>)}</ul>
          </details>
        )}
      </div>

      <div style={{ ...card, padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}><Link2 size={16} color="#6d28d9" /> Rattachement aux applications MagApp</div>
        <p style={{ fontSize: 12.5, color: '#475569' }}>
          Le nom, l'URL, la catégorie et le <b>chef de projet</b> d'une application restent saisis dans MagApp : la cartographie les affiche sans les dupliquer.
          Le chef de projet désigné dans MagApp peut ensuite tenir à jour la fiche cartographique de son application. {mags.length - unlinked.length} / {mags.length} applications MagApp sont rattachées.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={btn()} disabled={!!busy} onClick={() => run('magapp', () => axios.post('/api/carto/sync/magapp', {}, auth))}>Rattacher automatiquement (n° Mercator, puis nom)</button>
          <button type="button" style={btn()} disabled={!!busy} onClick={() => window.confirm(`Créer une fiche cartographique pour chaque application MagApp non rattachée (${unlinked.length}) ?`) && run('magapp', () => axios.post('/api/carto/sync/magapp', { create: true }, auth))}>Créer les fiches manquantes</button>
        </div>
        {unlinked.length > 0 && (
          <details style={{ marginTop: 10, fontSize: 12 }}>
            <summary style={{ cursor: 'pointer', color: '#64748b' }}>{unlinked.length} application(s) MagApp sans fiche cartographique</summary>
            <div style={{ columns: 2, marginTop: 6 }}>{unlinked.map((m) => <div key={m.id}>{m.name} <span style={{ color: '#94a3b8' }}>{m.project_manager_name}</span></div>)}</div>
          </details>
        )}
      </div>

      {(result || error) && (
        <div style={{ ...card, padding: 14, gridColumn: '1 / -1', background: error ? '#fef2f2' : '#f0fdf4' }}>
          {error && <div style={{ color: '#991b1b' }}>{error}</div>}
          {result?.key === 'import' && (
            <div style={{ fontSize: 12.5 }}>
              <b>Import terminé.</b> {result.data.archives} objet(s) archivé(s), {result.data.flux} nouveau(x) flux, {result.data.journal} événement(s) repris, {result.data.rattachements_magapp} rattachement(s) MagApp, {result.data.inchanges_locaux} fiche(s) modifiée(s) localement préservée(s).
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>{Object.entries(result.data.objets).map(([k, n]) => <span key={k}><TypeIcon name={typeOf(k)?.icon} color={typeOf(k)?.color} size={12} /> {typeOf(k)?.plural} : <b>{n as number}</b></span>)}</div>
              {result.data.erreurs?.length > 0 && <div style={{ color: '#991b1b', marginTop: 6 }}>{result.data.erreurs.join(' · ')}</div>}
            </div>
          )}
          {result?.key === 'magapp' && <div style={{ fontSize: 12.5 }}><b>Rattachement :</b> {result.data.by_mercator} par n° Mercator, {result.data.by_name} par nom, {result.data.created} fiche(s) créée(s). {result.data.unmatched.length ? `${result.data.unmatched.length} sans correspondance.` : ''}</div>}
        </div>
      )}

      <div style={{ ...card, padding: 14 }}>
        <div style={{ fontWeight: 800, marginBottom: 6 }}>Sauvegarde</div>
        <p style={{ fontSize: 12.5, color: '#475569' }}>Export JSON complet (objets, liens, documents) — utile avant une opération de masse ou pour archivage.</p>
        <button type="button" style={btn()} onClick={exportJson}><Download size={14} /> Exporter la cartographie</button>
        <p style={{ fontSize: 12, color: '#64748b', marginTop: 12 }}>
          Droits : administrateurs du Hub et comptes à qui la tuile « Cartographie du SI » est attribuée = tout ; chefs de projet MagApp = lecture de toute la cartographie
          et modification de leurs applications (et des services, modules, bases qui y sont rattachés). Vous : <b>{meta.me.admin ? 'administrateur' : 'chef de projet'}</b>.
        </p>
      </div>

      <div style={{ ...card, padding: 14 }}>
        <div style={{ fontWeight: 800, marginBottom: 6 }}>Journal des modifications</div>
        <div style={{ maxHeight: 380, overflowY: 'auto' }}>
          {journal.map((j) => (
            <div key={j.id} style={{ fontSize: 12, padding: '4px 0', borderBottom: '1px solid #f1f5f9' }}>
              <span style={{ color: '#94a3b8' }}>{fmtDateTime(j.at)} · {j.username}</span>{' '}
              {j.object_id && <button type="button" style={linkBtn} onClick={() => openObject(j.object_id)}>{j.object_name}</button>} {j.message}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
