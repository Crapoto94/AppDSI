import { useCallback, useEffect, useState } from 'react';
import { Loader2, ShieldAlert, RefreshCw, Info, ExternalLink } from 'lucide-react';
import { api, NIVEAUX, fmtNb, fmtDuree, fmtTaille, styles, type ResultatRgpd } from './commun';
import ArrierePlan from './ArrierePlan';
import { Filtres, Reglage, Choix, selectMenu } from './Filtres';

/** Pastille de niveau RGPD. */
export function Niveau({ n }: { n: number }) {
  const v = NIVEAUX[n] || NIVEAUX[1];
  return <span style={{ background: v.fond, color: v.couleur, fontWeight: 700, fontSize: '0.7rem', padding: '2px 7px', borderRadius: 999, whiteSpace: 'nowrap' }}>{v.label}</span>;
}

/** Ce qui a été trouvé, en clair et sans les valeurs (au plus un exemple masqué). */
export function Constat({ r }: { r: ResultatRgpd }) {
  const [pourquoi, setPourquoi] = useState(false);
  const t = r.texte;
  const morceaux: string[] = [];
  if (t) {
    if (t.iban) morceaux.push(`${t.iban} IBAN`);
    if (t.carte) morceaux.push(`${t.carte} n° de carte bancaire`);
    if (t.nir) morceaux.push(`${t.nir} n° de sécurité sociale`);
    if (t.mdp) morceaux.push(`${t.mdp} mot${t.mdp > 1 ? 's' : ''} de passe en clair`);
    if (t.sante) morceaux.push(`${t.sante} terme${t.sante > 1 ? 's' : ''} de santé`);
    if (t.art9?.length) morceaux.push(`données sensibles : ${t.art9.join(', ')}`);
    if (t.courriels >= 10) morceaux.push(`${t.courriels} adresses mail`);
    if (t.telephones >= 10) morceaux.push(`${t.telephones} téléphones`);
  }
  return (
    <div style={{ fontSize: '0.78rem', color: '#334155' }}>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 2 }}>
        {r.types.map((x) => <span key={x} style={{ background: '#f1f5f9', borderRadius: 6, padding: '1px 6px', fontSize: '0.7rem' }}>{x}</span>)}
        <button onClick={(e) => { e.stopPropagation(); setPourquoi(!pourquoi); }} title="Pourquoi ce document est signalé"
          style={{ border: 'none', background: pourquoi ? '#0078a4' : '#e0f2fe', color: pourquoi ? '#fff' : '#0078a4', borderRadius: 999, width: 20, height: 20, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}>
          <Info size={13} />
        </button>
      </div>
      {pourquoi && (
        <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: '6px 10px', margin: '4px 0', fontSize: '0.76rem', color: '#0f172a' }}>
          <div style={{ fontWeight: 700, marginBottom: 2 }}>Pourquoi ce document est signalé</div>
          {r.raisons?.length
            ? <ul style={{ margin: 0, paddingLeft: 16 }}>{r.raisons.map((x, i) => <li key={i}>{x}</li>)}</ul>
            : <div style={{ color: '#475569' }}>Analysé avec une version précédente de Del-Ivry, moins précise (par exemple, des termes de santé suffisaient, même sans personne citée). Relancez l'analyse pour avoir l'explication détaillée.</div>}
          <div style={{ color: '#64748b', marginTop: 4 }}>Del-Ivry ne garde jamais les valeurs trouvées. Ouvrez le document pour juger vous-même.</div>
        </div>
      )}
      {!!morceaux.length && <div>{morceaux.join(' · ')}</div>}
      {r.listes?.map((l, i) => (
        <div key={i}>Liste de personnes{l.feuille ? ` (feuille « ${l.feuille} »)` : ''} : {fmtNb(l.lignes)} lignes, colonnes {l.colonnes.slice(0, 6).join(', ')}{l.colonnes.length > 6 ? '…' : ''}</div>
      ))}
      {!!t?.exemples?.length && <div style={{ color: '#94a3b8', fontFamily: 'monospace', fontSize: '0.72rem' }}>ex. {t.exemples[0]}</div>}
    </div>
  );
}

export function Legende() {
  return (
    <div style={{ fontSize: '0.78rem', color: '#475569', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
      <ShieldAlert size={16} color="#b91c1c" />
      <span><Niveau n={3} /> RIB, carte bancaire, n° de sécurité sociale, santé, opinions, mots de passe : à supprimer ou à ranger dans un espace protégé.</span>
      <span><Niveau n={2} /> listes de personnes : à garder seulement le temps nécessaire.</span>
      <span><Niveau n={1} /> à vérifier.</span>
    </div>
  );
}

interface ResultatMail {
  id?: string; lien?: string | null;
  date: string; de: string; objet: string; dossier: string; corps: ResultatRgpd | null;
  pj: (ResultatRgpd & { nom: string; taille: number })[];
}
interface EtatRgpd { etat: 'aucune' | 'en cours' | 'terminé' | 'erreur'; mois?: number; faits?: number; pjFaites?: number; pjTotal?: number; erreur?: string; duree?: number; resultats?: ResultatMail[] }

/** Analyse RGPD de la boîte mail : le contenu des messages et des pièces jointes bureautiques est lu par le serveur, rien n'est conservé. */
export function MailRgpd() {
  const [etat, setEtat] = useState<EtatRgpd>({ etat: 'aucune' });
  const [mois, setMois] = useState(12);
  const [erreur, setErreur] = useState('');
  const [filtre, setFiltre] = useState(0);
  const suivre = useCallback(async () => { try { setEtat(await api<EtatRgpd>('/mail/rgpd')); } catch (e) { setErreur((e as Error).message); } }, []);
  useEffect(() => { suivre(); }, [suivre]);
  useEffect(() => {
    if (etat.etat !== 'en cours') return;
    const t = setInterval(suivre, 2500);
    return () => clearInterval(t);
  }, [etat.etat, suivre]);
  const lancer = async () => { setErreur(''); try { setEtat(await api<EtatRgpd>('/mail/rgpd', { method: 'POST', body: { mois } })); } catch (e) { setErreur((e as Error).message); } };
  const niveauDe = (r: ResultatMail) => Math.max(r.corps?.niveau || 0, ...r.pj.map((p) => p.niveau));
  const res = (etat.resultats || []).map((r) => ({ ...r, niveau: niveauDe(r) })).filter((r) => r.niveau >= filtre).sort((a, b) => b.niveau - a.niveau || b.date.localeCompare(a.date));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Filtres vue="mail-rgpd">
        <Reglage titre="Période analysée">
          <select value={mois} onChange={(e) => setMois(Number(e.target.value))} style={selectMenu} disabled={etat.etat === 'en cours'}>
            {[3, 6, 12, 24, 36, 60, 120].map((m) => <option key={m} value={m}>{m < 12 ? `${m} derniers mois` : `${m / 12} dernière${m > 12 ? 's' : ''} année${m > 12 ? 's' : ''}`}</option>)}
          </select>
        </Reglage>
        <button onClick={lancer} disabled={etat.etat === 'en cours'} style={{ ...styles.boutonPrimaire, padding: '6px 10px', fontSize: '0.78rem', justifyContent: 'center', opacity: etat.etat === 'en cours' ? 0.5 : 1 }}><RefreshCw size={14} /> {etat.etat === 'aucune' ? 'Lancer l’analyse' : 'Relancer'}</button>
        {etat.etat === 'terminé' && <Reglage titre="Afficher">
          <Choix valeur={filtre} options={[[0, 'Tous les niveaux'], [2, 'Personnel et sensible'], [3, 'Sensible seulement']]} onChange={setFiltre} />
        </Reglage>}
        <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Le texte des messages et des pièces jointes (Word, Excel, PowerPoint, PDF) est lu par le serveur ; aucune valeur n'est conservée.</div>
      </Filtres>
      {etat.etat === 'aucune' && <div style={{ ...styles.carte, color: '#475569', fontSize: '0.85rem' }}>Choisissez la période dans le menu de gauche, puis « Lancer l'analyse ».</div>}
      {(erreur || etat.erreur) && <div style={{ color: '#b91c1c', fontSize: '0.85rem' }}>{erreur || etat.erreur}</div>}
      {etat.etat === 'en cours' && (
        <div style={{ ...styles.carte, textAlign: 'center' }}>
          <Loader2 size={24} className="spin" color="#0078a4" />
          <div style={{ fontWeight: 600, marginTop: 6 }}>{fmtNb(etat.faits || 0)} messages lus · pièces jointes {fmtNb(etat.pjFaites || 0)} / {fmtNb(etat.pjTotal || 0)}</div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>{fmtDuree(etat.duree || 0)}</div>
          <ArrierePlan duree="plusieurs minutes pour une boîte bien remplie" />
        </div>
      )}
      {etat.etat === 'terminé' && (
        <div style={styles.carte}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 700 }}>{fmtNb(etat.resultats?.length || 0)} messages à regarder sur {fmtNb(etat.faits || 0)}</div>
            <div style={{ marginLeft: 'auto' }}><Legende /></div>
          </div>
          <div style={{ maxHeight: 'max(520px, calc(100vh - 300px))', overflowY: 'auto' }}>
            <table style={styles.table}>
              <thead><tr><th style={styles.th}>Niveau</th><th style={styles.th}>Date</th><th style={styles.th}>Message</th><th style={styles.th}>Constat</th></tr></thead>
              <tbody>
                {res.slice(0, 1000).map((r, i) => (
                  <tr key={i}>
                    <td style={styles.td}><Niveau n={r.niveau} /></td>
                    <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{new Date(r.date).toLocaleDateString('fr-FR')}</td>
                    <td style={{ ...styles.td, maxWidth: 320 }}>
                      <div style={{ fontWeight: 600 }}>{r.objet}</div>
                      <div style={{ color: '#64748b' }}>{r.de} · {r.dossier}</div>
                      {(r.lien || r.id) && (
                        <a href={r.lien || `https://outlook.office.com/mail/deeplink/read/${encodeURIComponent(r.id || '')}`} target="_blank" rel="noopener noreferrer" title="Ouvrir le message dans Outlook (nouvel onglet) pour juger vous-même"
                          style={{ ...styles.bouton, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', fontSize: '0.75rem', marginTop: 4, textDecoration: 'none' }}>
                          <ExternalLink size={13} /> Ouvrir le message
                        </a>
                      )}
                    </td>
                    <td style={styles.td}>
                      {r.corps && <div><b style={{ fontSize: '0.72rem' }}>Message :</b> <Constat r={r.corps} /></div>}
                      {r.pj.map((p, j) => <div key={j} style={{ marginTop: 4 }}><b style={{ fontSize: '0.72rem' }}>📎 {p.nom} ({fmtTaille(p.taille)}) :</b> <Constat r={p} /></div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {res.length > 1000 && <div style={{ fontSize: '0.78rem', color: '#64748b', padding: 8 }}>… et {fmtNb(res.length - 1000)} autres.</div>}
            {!res.length && <div style={{ padding: 20, color: '#16a34a', textAlign: 'center' }}>Rien trouvé à ce niveau.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
