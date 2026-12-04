import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, Plus, ShieldCheck } from 'lucide-react';
import Header from '../../components/Header';
import { useAuth } from '../../contexts/AuthContext';
import ChantierModal from './ChantierModal';
import Version from './Version';
import Sunburst from './Sunburst';
import Indicateurs from './Indicateurs';
import { STATUTS, PRIORITES, COUVERTURES, fmtDate, isLate, isMilestonePassed, stats, couverture, entitesDe, matches } from './shared';
import type { Chantier, PlanData } from './shared';

const card: React.CSSProperties = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12 };
const th: React.CSSProperties = { textAlign: 'left', padding: '9px 10px', fontSize: 11, textTransform: 'uppercase', color: '#64748b', borderBottom: '1px solid #e2e8f0' };
const td: React.CSSProperties = { padding: '10px', fontSize: 12.5, borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' };
const pill = (color: string, bg: string): React.CSSProperties => ({ display: 'inline-block', borderRadius: 999, padding: '2px 9px', fontSize: 11, fontWeight: 700, color, background: bg, whiteSpace: 'nowrap' });

export default function PlanSecurisation() {
  const { token } = useAuth();
  const [data, setData] = useState<PlanData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'chantiers' | 'sunburst' | 'indicateurs' | 'anssi'>('chantiers');
  const [statut, setStatut] = useState('');
  const [priorites, setPriorites] = useState<string[]>([]); // vide : toutes
  const [entite, setEntite] = useState('');
  const [leadSeul, setLeadSeul] = useState(false);
  const [recherche, setRecherche] = useState('');
  const [brouillons, setBrouillons] = useState(false);
  const [edited, setEdited] = useState<Chantier | null | undefined>(undefined); // undefined : fenêtre fermée

  const load = useCallback(() => {
    axios.get('/api/securisation', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { setData(r.data); setError(''); })
      .catch(e => setError(e.response?.data?.message || e.response?.data?.error || 'Chargement impossible.'));
  }, [token]);

  useEffect(load, [load]);

  const chantiers = data?.chantiers ?? [];
  const s = stats(chantiers);
  const avecBrouillons = brouillons || statut === 'brouillon';
  const base = chantiers.filter(c =>
    (avecBrouillons || c.statut !== 'brouillon')
    && (!statut || c.statut === statut)
    && (!entite || (leadSeul ? c.lead_entite === entite : entitesDe(c).includes(entite)))
    && (!recherche.trim() || matches(c, recherche, data?.entites ?? [], data?.agents ?? [])));
  const visibles = base.filter(c => !priorites.length || priorites.includes(c.priorite));
  const nomEntite = (code: string) => data?.entites.find(e => e.code === code)?.label ?? code;
  const membres = (code: string) => (data?.agents ?? []).filter(a => a.entite === code).map(a => a.nom).join(', ');
  const togglePriorite = (k: string) => setPriorites(p => (p.includes(k) ? p.filter(x => x !== k) : [...p, k]));
  const chip = (active: boolean, color: string): React.CSSProperties => ({ border: `1px solid ${active ? color : '#cbd5e1'}`, background: active ? color : '#fff', color: active ? '#fff' : color, borderRadius: 999, padding: '4px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' });
  const couvertures = (data?.objectifs ?? []).map(o => ({ objectif: o, ...couverture(o.numero, chantiers) }));
  const nb = (niveau: string) => couvertures.filter(c => c.niveau === niveau).length;

  const tabButton = (key: typeof tab, text: string) => (
    <button type="button" onClick={() => setTab(key)} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '8px 4px', fontSize: 14, fontWeight: 700, color: tab === key ? '#4338ca' : '#64748b', borderBottom: `3px solid ${tab === key ? '#4338ca' : 'transparent'}` }}>{text}</button>
  );

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <Header />
      <main style={{ maxWidth: 1300, margin: '0 auto', padding: '20px 16px 40px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <ShieldCheck size={24} color="#4338ca" />
          <h1 style={{ margin: 0, fontSize: 22, color: '#0f172a', flex: 1 }}>Plan de sécurisation<Version token={token} /></h1>
          <button type="button" disabled={!data} onClick={() => setEdited(null)} style={{ display: 'flex', alignItems: 'center', gap: 6, border: 'none', borderRadius: 8, background: '#4338ca', color: '#fff', padding: '8px 14px', fontWeight: 600, cursor: 'pointer' }}><Plus size={15} /> Nouveau chantier</button>
        </div>

        {error && <div style={{ ...card, padding: 14, marginTop: 14, color: '#991b1b' }}>{error}</div>}
        {!data && !error && <div style={{ padding: 30, color: '#94a3b8' }}>Chargement…</div>}

        {data && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginTop: 16 }}>
              {[
                { label: 'Avancement moyen', value: `${s.avancement} %`, color: '#4338ca' },
                { label: 'Chantiers', value: s.total, color: '#0f172a' },
                { label: 'En cours', value: s.enCours, color: '#854d0e' },
                { label: 'Terminés', value: s.termines, color: '#16a34a' },
                { label: 'Échéance dépassée', value: s.enRetard, color: '#991b1b' },
                { label: 'Avec blocage', value: s.bloques, color: '#c2410c' },
                { label: 'Objectifs ANSSI non couverts', value: `${nb('aucun')} / ${data.objectifs.length}`, color: '#991b1b' },
              ].map(k => (
                <div key={k.label} style={{ ...card, padding: '10px 14px' }}>
                  <div style={{ fontSize: 20, fontWeight: 800, color: k.color }}>{k.value}</div>
                  <div style={{ fontSize: 11.5, color: '#64748b' }}>{k.label}</div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 20, marginTop: 18, borderBottom: '1px solid #e2e8f0' }}>
              {tabButton('chantiers', 'Suivi des chantiers')}
              {tabButton('sunburst', 'Vue sunburst NIS2')}
              {tabButton('indicateurs', 'Indicateurs de contrôle')}
              {tabButton('anssi', 'Correspondance ANSSI / NIS2')}
            </div>

            {tab !== 'anssi' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '12px 0' }}>
                <select value={statut} onChange={e => setStatut(e.target.value)} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="">Tous les statuts</option>
                  {Object.entries(STATUTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
                <span style={{ fontSize: 12, color: '#64748b', marginLeft: 6 }}>Priorité :</span>
                <button type="button" aria-pressed={!priorites.length} onClick={() => setPriorites([])} style={chip(!priorites.length, '#475569')}>Toutes</button>
                {Object.entries(PRIORITES).map(([k, v]) => (
                  <button key={k} type="button" aria-pressed={priorites.includes(k)} onClick={() => togglePriorite(k)} style={chip(priorites.includes(k), v.color)}>
                    {v.label} ({base.filter(c => c.priorite === k).length})
                  </button>
                ))}
                <span style={{ fontSize: 12, color: '#94a3b8' }}>{visibles.length} chantier(s) affiché(s)</span>
                <div style={{ flexBasis: '100%', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <input type="search" value={recherche} onChange={e => setRecherche(e.target.value)} placeholder="Rechercher : agent, service, chantier…" style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #cbd5e1', minWidth: 260 }} />
                  <select value={entite} onChange={e => setEntite(e.target.value)} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
                    <option value="">Toutes les entités concernées</option>
                    {data.entites.map(e => <option key={e.code} value={e.code}>{e.label}</option>)}
                  </select>
                  <label style={{ fontSize: 12, color: '#475569' }}><input type="checkbox" checked={leadSeul} disabled={!entite} onChange={e => setLeadSeul(e.target.checked)} /> en lead seulement</label>
                  <label style={{ fontSize: 12, color: '#475569' }}><input type="checkbox" checked={avecBrouillons} disabled={statut === 'brouillon'} onChange={e => setBrouillons(e.target.checked)} /> afficher les brouillons ({chantiers.filter(c => c.statut === 'brouillon').length})</label>
                </div>
              </div>
            )}

            {tab === 'indicateurs' && <Indicateurs chantiers={visibles} onOpen={setEdited} />}

            {tab === 'sunburst' && <Sunburst objectifs={data.objectifs} chantiers={chantiers} visibles={visibles} onOpen={setEdited} />}

            {tab === 'chantiers' && (
              <>
                {chantiers.some(c => c.statut === 'brouillon') && (
                  <div style={{ ...card, padding: '10px 14px', marginTop: 12, background: '#fdf2f8', borderColor: '#fbcfe8', fontSize: 12.5, color: '#9d174d' }}>
                    {chantiers.filter(c => c.statut === 'brouillon').length} chantier(s) en brouillon, à valider. Ils ne comptent ni dans les indicateurs ni dans la couverture ANSSI. Cocher « afficher les brouillons » pour les voir ; pour valider, ouvrir le chantier et changer son statut.
                  </div>
                )}
                <div style={{ ...card, overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr>{['Chantier', 'Statut', 'Avancement', 'Lead / concernés', 'Échéance', 'Prochaine étape', 'Indicateurs de contrôle', 'Objectifs ANSSI', 'Mis à jour'].map(h => <th key={h} style={th}>{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {visibles.map(c => (
                        <tr key={c.id} onClick={() => setEdited(c)} style={{ cursor: 'pointer' }}>
                          <td style={{ ...td, minWidth: 220 }}>
                            <button type="button" style={{ border: 'none', background: 'none', padding: 0, textAlign: 'left', cursor: 'pointer', fontWeight: 700, color: '#0f172a', fontSize: 13 }}>{c.titre}</button>
                            <div style={{ fontSize: 11, color: PRIORITES[c.priorite]?.color }}>Priorité {PRIORITES[c.priorite]?.label.toLowerCase()}</div>
                            {c.blocages && <div style={{ fontSize: 11, color: '#c2410c', display: 'flex', gap: 4, marginTop: 3 }}><AlertTriangle size={12} /> {c.blocages}</div>}
                          </td>
                          <td style={td}><span style={pill(STATUTS[c.statut]?.color, STATUTS[c.statut]?.bg)}>{STATUTS[c.statut]?.label}</span></td>
                          <td style={{ ...td, minWidth: 110 }}>
                            <div style={{ height: 6, borderRadius: 4, background: '#e2e8f0' }}><div style={{ width: `${c.avancement}%`, height: '100%', borderRadius: 4, background: c.avancement === 100 ? '#16a34a' : '#4338ca' }} /></div>
                            <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>{c.avancement} %</div>
                          </td>
                          <td style={{ ...td, minWidth: 180 }}>
                            {c.lead_entite ? <div title={[c.roles[c.lead_entite], membres(c.lead_entite)].filter(Boolean).join(' — ')} style={{ fontWeight: 700, color: '#4338ca' }}>{nomEntite(c.lead_entite)}</div> : <div>—</div>}
                            {c.responsable && <div style={{ fontSize: 11.5 }}>Pilote : {c.responsable}</div>}
                            {entite && c.roles[entite] && <div style={{ fontSize: 11.5, background: '#eef2ff', borderRadius: 6, padding: '3px 6px', margin: '3px 0' }}>{c.roles[entite]}</div>}
                            {c.entites.filter(e => e !== c.lead_entite).map(e => <div key={e} title={[c.roles[e], membres(e)].filter(Boolean).join(' — ')} style={{ fontSize: 11, color: '#64748b' }}>{nomEntite(e)}</div>)}
                          </td>
                          <td style={{ ...td, color: isLate(c) ? '#991b1b' : undefined, fontWeight: isLate(c) ? 700 : 400 }}>{fmtDate(c.date_echeance)}</td>
                          <td style={{ ...td, minWidth: 220 }}>
                            {c.prochaine_etape || '—'}
                            {c.date_prochain_jalon && <div style={{ fontSize: 11, color: isMilestonePassed(c) ? '#991b1b' : '#64748b' }}>Jalon : {fmtDate(c.date_prochain_jalon)}{isMilestonePassed(c) ? ' (dépassé)' : ''}</div>}
                          </td>
                          <td style={{ ...td, minWidth: 230 }}>
                            {c.indicateurs.map((i, n) => (
                              <div key={n} title={[i.methode, i.frequence && `Fréquence : ${i.frequence}`, i.date_mesure && `Mesuré le ${fmtDate(i.date_mesure)}`].filter(Boolean).join(' — ')} style={{ fontSize: 11.5, marginBottom: 5 }}>
                                {i.libelle}
                                <div style={{ fontSize: 11, color: '#64748b' }}>
                                  <strong style={{ color: i.valeur ? '#4338ca' : '#94a3b8' }}>{i.valeur || 'non mesuré'}</strong>{i.cible && ` · cible : ${i.cible}`}
                                </div>
                              </div>
                            ))}
                            {!c.indicateurs.length && '—'}
                          </td>
                          <td style={{ ...td, minWidth: 130 }}>
                            {c.objectifs.map(o => (
                              <span key={o.objectif} title={`${data.objectifs.find(x => x.numero === o.objectif)?.titre} — ${o.niveau}${o.justification ? ` : ${o.justification}` : ''}`}
                                style={{ ...pill(o.niveau === 'principal' ? '#fff' : '#4338ca', o.niveau === 'principal' ? '#4338ca' : '#e0e7ff'), margin: '0 4px 4px 0' }}>{o.objectif}</span>
                            ))}
                          </td>
                          <td style={{ ...td, fontSize: 11, color: '#94a3b8' }}>{fmtDate(c.updated_at)}<div>{c.updated_by}</div></td>
                        </tr>
                      ))}
                      {!visibles.length && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: '#94a3b8' }}>Aucun chantier.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {tab === 'anssi' && (
              <>
                <div style={{ ...card, padding: 14, margin: '12px 0', background: '#fffbeb', borderColor: '#fde68a', fontSize: 12.5, color: '#713f12' }}>
                  <strong>{data.referentiel.nom}, version {data.referentiel.version} du {fmtDate(data.referentiel.date)} — {data.referentiel.statut.toUpperCase()}.</strong>
                  <div style={{ marginTop: 4 }}>{data.referentiel.avertissement}</div>
                  <div style={{ marginTop: 4 }}>La correspondance avec les chantiers est une analyse interne : « couvert » signifie qu'un chantier du plan traite l'objectif, et non que l'objectif est atteint. <a href={data.referentiel.url} target="_blank" rel="noreferrer">Document officiel</a></div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  {(['principal', 'contributif', 'aucun'] as const).map(k => <span key={k} style={pill(COUVERTURES[k].color, COUVERTURES[k].bg)}>{COUVERTURES[k].label} : {nb(k)}</span>)}
                </div>
                {['Gouvernance', 'Protection', 'Défense', 'Résilience'].map(pilier => (
                  <div key={pilier} style={{ ...card, marginBottom: 12, overflowX: 'auto' }}>
                    <div style={{ padding: '10px 12px', fontWeight: 800, color: '#0f172a' }}>{pilier}</div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', minWidth: 760 }}>
                      <thead><tr><th style={{ ...th, width: '40%' }}>Objectif de sécurité</th><th style={{ ...th, width: '17%' }}>Couverture</th><th style={th}>Chantiers du plan</th></tr></thead>
                      <tbody>
                        {couvertures.filter(c => c.objectif.pilier === pilier).map(({ objectif, niveau, lies }) => (
                          <tr key={objectif.numero}>
                            <td style={td}><strong>{objectif.numero}.</strong> {objectif.titre}<div style={{ fontSize: 11, color: '#94a3b8' }}>Entités : {objectif.entites}</div></td>
                            <td style={td}><span style={pill(COUVERTURES[niveau].color, COUVERTURES[niveau].bg)}>{COUVERTURES[niveau].label}</span></td>
                            <td style={td}>
                              {lies.map(({ chantier, lien }) => (
                                <div key={chantier.id} style={{ marginBottom: 4 }}>
                                  <button type="button" onClick={() => setEdited(chantier)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: '#4338ca', fontWeight: 600, fontSize: 12.5, textAlign: 'left' }}>{chantier.titre}</button>
                                  <span style={{ color: '#64748b' }}> — {lien.niveau}, {STATUTS[chantier.statut]?.label.toLowerCase()}, {chantier.avancement} %</span>
                                  {lien.justification && <div style={{ fontSize: 11.5, color: '#64748b' }}>{lien.justification}</div>}
                                </div>
                              ))}
                              {!lies.length && <span style={{ color: '#94a3b8' }}>—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </main>

      {data && edited !== undefined && (
        <ChantierModal key={edited?.id ?? 'new'} chantier={edited} objectifs={data.objectifs} entites={data.entites} agents={data.agents} token={token}
          onClose={() => setEdited(undefined)} onSaved={() => { setEdited(undefined); load(); }} />
      )}
    </div>
  );
}
