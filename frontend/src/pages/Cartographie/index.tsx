import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { Map as MapIcon, RefreshCw, Search } from 'lucide-react';
import Header from '../../components/Header';
import { useAuth } from '../../contexts/AuthContext';
import { CartoContext, GraphIndex, TypeIcon, card, input } from './shared';
import type { Graph, Meta, Obj } from './shared';
import Version from './Version';
import VueEnsemble from './VueEnsemble';
import VueApplicative from './VueApplicative';
import VueSecteurs from './VueSecteurs';
import VueFlux from './VueFlux';
import VueTechnique from './VueTechnique';
import VueMetier from './VueMetier';
import VueSecurite from './VueSecurite';
import VuePhysique from './VuePhysique';
import VueDocuments from './VueDocuments';
import VueStudioIrs from './VueStudioIrs';
import Referentiel from './Referentiel';
import Administration from './Administration';
import FicheObjet from './FicheObjet';

const VUES = [
  { key: 'ensemble', label: 'Vue d\'ensemble', hint: 'Indicateurs, complétude, alertes' },
  { key: 'secteurs', label: "Par secteur d'activité", hint: 'Schémas de domaine de la DSI (PowerPoint), reliés à la cartographie' },
  { key: 'applicative', label: 'Vue applicative', hint: 'Plan d\'urbanisation par bloc fonctionnel' },
  { key: 'flux', label: 'Flux & dépendances', hint: 'Échanges entre applications et bases' },
  { key: 'technique', label: 'Vue technique', hint: 'Hébergement : application → base → serveur → cluster' },
  { key: 'metier', label: 'Vue métier', hint: 'Qui utilise quoi : directions × applications' },
  { key: 'securite', label: 'Sécurité', hint: 'DICT, RTO/RPO, obsolescence, certificats' },
  { key: 'physique', label: 'Infrastructure physique', hint: 'Sites, salles, baies, équipements, réseau' },
  { key: 'studio-irs', label: 'Serveurs ↔ Studio IRS', hint: 'Cohérence entre les serveurs de la cartographie et les hôtes supervisés par Studio IRS' },
  { key: 'documents', label: 'Schémas & documents', hint: 'Schémas d\'architecture PDF / PowerPoint' },
  { key: 'referentiel', label: 'Référentiel', hint: 'Tous les objets, par type' },
  { key: 'admin', label: 'Administration', hint: 'Import Mercator, MagApp, journal', admin: true },
] as const;

export default function Cartographie() {
  const { token } = useAuth();
  const [params, setParams] = useSearchParams();
  const vue = params.get('vue') || 'ensemble';
  const objet = params.get('objet');
  const [meta, setMeta] = useState<Meta | null>(null);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const auth = useMemo(() => ({ headers: { Authorization: `Bearer ${token}` } }), [token]);

  const load = useCallback(() => {
    if (!token) return; // jeton pas encore restauré : « Bearer null » serait pris pour un jeton kiosque
    setLoading(true);
    Promise.all([axios.get('/api/carto/meta', auth), axios.get('/api/carto/graph', auth)])
      .then(([m, g]) => { setMeta(m.data); setGraph(g.data); setError(''); })
      .catch((e) => setError(e.response?.data?.message || 'Chargement impossible.'))
      .finally(() => setLoading(false));
  }, [auth, token]);
  useEffect(load, [load]);

  const index = useMemo(() => (graph ? new GraphIndex(graph) : null), [graph]);
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(window.location.search); if (v) p.set(k, v); else p.delete(k); if (k === 'vue') p.delete('secteur'); setParams(p); };
  const openObject = useCallback((id: number) => { const p = new URLSearchParams(window.location.search); p.set('objet', String(id)); setParams(p); }, [setParams]);

  const ctx = useMemo(() => (meta && index ? {
    meta, graph: index, token, openObject, reload: load,
    typeOf: (k: string) => meta.types.find((t) => t.key === k),
    relOf: (k: string) => meta.relations.find((r) => r.kind === k),
  } : null), [meta, index, token, openObject, load]);

  const results: Obj[] = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!index || s.length < 2) return [];
    return index.g.objects.filter((o) => o.name.toLowerCase().includes(s) || JSON.stringify(o.attrs).toLowerCase().includes(s)).slice(0, 25);
  }, [search, index]);

  const tabs = VUES.filter((v) => !('admin' in v) || meta?.me.admin);
  const current = tabs.find((t) => t.key === vue) || tabs[0];

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      <Header />
      <main style={{ maxWidth: 1500, margin: '0 auto', padding: '18px 16px 40px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <MapIcon size={24} color="#6d28d9" />
          <h1 style={{ margin: 0, fontSize: 22, color: '#0f172a' }}>Cartographie du SI<Version token={token} /></h1>
          <span style={{ flex: 1, fontSize: 12, color: '#94a3b8' }}>{current?.hint}</span>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 9, top: 9, color: '#94a3b8' }} />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher une application, un serveur, une IP…" style={{ ...input, paddingLeft: 28, width: 320 }} />
            {results.length > 0 && ctx && (
              <div style={{ ...card, position: 'absolute', right: 0, top: 36, width: 420, maxHeight: 420, overflowY: 'auto', zIndex: 50, boxShadow: '0 10px 30px rgba(15,23,42,.15)' }}>
                {results.map((o) => {
                  const t = ctx.typeOf(o.type);
                  return (
                    <button key={o.id} type="button" onClick={() => { openObject(o.id); setSearch(''); }}
                      style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 8, border: 'none', borderBottom: '1px solid #f1f5f9', background: '#fff', padding: '8px 12px', cursor: 'pointer', textAlign: 'left' }}>
                      <TypeIcon name={t?.icon} color={t?.color} />
                      <span style={{ flex: 1, fontSize: 13, color: o.archived ? '#94a3b8' : '#0f172a' }}>{o.name}</span>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>{t?.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button type="button" onClick={load} title="Recharger" style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 8, padding: 7, cursor: 'pointer' }}><RefreshCw size={15} className={loading ? 'spin' : ''} /></button>
        </div>

        <nav style={{ display: 'flex', gap: 18, marginTop: 14, borderBottom: '1px solid #e2e8f0', overflowX: 'auto' }}>
          {tabs.map((t) => (
            <button key={t.key} type="button" onClick={() => setParam('vue', t.key)} title={t.hint}
              style={{ border: 'none', background: 'none', cursor: 'pointer', padding: '8px 2px', fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', color: current?.key === t.key ? '#6d28d9' : '#64748b', borderBottom: `3px solid ${current?.key === t.key ? '#6d28d9' : 'transparent'}` }}>
              {t.label}
            </button>
          ))}
        </nav>

        {error && <div style={{ ...card, padding: 14, marginTop: 14, color: '#991b1b' }}>{error}</div>}
        {!ctx && !error && <div style={{ padding: 30, color: '#94a3b8' }}>Chargement de la cartographie…</div>}

        {ctx && (
          <CartoContext.Provider value={ctx}>
            <div style={{ marginTop: 14 }}>
              {ctx.graph.g.objects.length === 0 && current?.key !== 'admin' && (
                <div style={{ ...card, padding: 16, marginBottom: 14, color: '#854d0e', background: '#fffbeb' }}>
                  La cartographie est vide. {meta?.me.admin ? 'Lancez l\'import Mercator depuis l\'onglet Administration.' : 'Un administrateur doit lancer l\'import initial depuis Mercator.'}
                </div>
              )}
              {current?.key === 'ensemble' && <VueEnsemble />}
              {current?.key === 'secteurs' && <VueSecteurs />}
              {current?.key === 'applicative' && <VueApplicative />}
              {current?.key === 'flux' && <VueFlux />}
              {current?.key === 'technique' && <VueTechnique />}
              {current?.key === 'metier' && <VueMetier />}
              {current?.key === 'securite' && <VueSecurite />}
              {current?.key === 'physique' && <VuePhysique />}
              {current?.key === 'studio-irs' && <VueStudioIrs />}
              {current?.key === 'documents' && <VueDocuments />}
              {current?.key === 'referentiel' && <Referentiel />}
              {current?.key === 'admin' && <Administration />}
            </div>
            {objet && <FicheObjet id={Number(objet)} onClose={() => setParam('objet', null)} />}
          </CartoContext.Provider>
        )}
      </main>
      <style>{'@keyframes cartospin{to{transform:rotate(360deg)}} .spin{animation:cartospin 1s linear infinite}'}</style>
    </div>
  );
}
