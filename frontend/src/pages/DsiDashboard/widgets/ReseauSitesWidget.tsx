import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../contexts/AuthContext';
import WidgetWrapper from './WidgetWrapper';
import { fraicheur } from '../../Reseau/utils';

interface SiteRow {
  site_code: string;
  nom: string;
  total_switchs: number;
  switchs_ok: number;
  switchs_ko: number;
  source?: 'live' | 'base';
  fetched_at?: string | null;
  derniere_remontee?: string | null;
  info_oldest?: string | null;
  switchs_anciens?: number;
  stale_minutes?: number;
}

export default function ReseauSitesWidget() {
  const { token } = useAuth();
  const [sites, setSites] = useState<SiteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    axios.get('/api/network/sites-with-switches', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => setSites(r.data || []))
      .catch(e => setError(e.response?.data?.message || 'Erreur'))
      .finally(() => setLoading(false));
  }, [token]);

  const totalSwitchs = sites.reduce((s, site) => s + site.total_switchs, 0);
  const totalOk = sites.reduce((s, site) => s + site.switchs_ok, 0);
  const totalKo = sites.reduce((s, site) => s + site.switchs_ko, 0);
  const allGreen = sites.filter(s => s.switchs_ok === s.total_switchs).length;
  const allRed = sites.filter(s => s.switchs_ko === s.total_switchs).length;
  const orange = sites.length - allGreen - allRed;

  const problemSites = sites.filter(s => {
    const ok = s.switchs_ok === s.total_switchs;
    const ko = s.switchs_ko === s.total_switchs;
    return !ok && !ko;
  });

  const koSites = sites.filter(s => s.switchs_ko === s.total_switchs);
  // date des données : instant de la lecture live (ou dernière synchro en repli)
  const lu = fraicheur(sites[0]?.fetched_at, sites[0]?.stale_minutes);
  const anciens = sites.reduce((n, s) => n + (s.switchs_anciens || 0), 0);

  return (
    <WidgetWrapper title="État des sites Réseau" loading={loading} error={error}>
      {sites.length === 0 ? (
        <div style={{ textAlign: 'center', color: '#94a3b8', padding: '48px 0', fontSize: 18 }}>
          Aucun site avec switch référencé
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, height: '100%' }}>
          {/* KPIs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            {[
              { label: 'Sites',   value: sites.length, color: '#64748b' },
              { label: 'Switchs', value: totalSwitchs,  color: '#8b5cf6' },
              { label: 'OK',      value: totalOk,       color: '#22c55e' },
              { label: 'KO',      value: totalKo,       color: '#ef4444' },
            ].map(k => (
              <div key={k.label} style={{ textAlign: 'center', background: '#f8fafc', borderRadius: 10, padding: '14px 6px', borderLeft: `5px solid ${k.color}` }}>
                <div style={{ fontSize: 52, fontWeight: 700, color: k.color, lineHeight: 1.1 }}>{k.value}</div>
                <div style={{ fontSize: 20, color: '#64748b', fontWeight: 600, marginTop: 4 }}>{k.label}</div>
              </div>
            ))}
          </div>

          {/* Date des données */}
          <div style={{ fontSize: 18, color: lu.ancienne ? '#854d0e' : '#64748b' }}>
            {sites[0]?.source === 'live' ? 'Lu en direct le' : 'Données du'} {lu.texte}
            {anciens > 0 && <span style={{ marginLeft: 12, color: '#854d0e', background: '#fef9c3', borderRadius: 6, padding: '1px 8px' }}>{anciens} switch{anciens > 1 ? 's' : ''} sans info récente</span>}
          </div>

          {/* Légende */}
          <div style={{ display: 'flex', gap: 24, fontSize: 22 }}>
            <span style={{ color: '#16a34a' }}>⬤ {allGreen} OK</span>
            <span style={{ color: '#f97316' }}>⬤ {orange} Mixte</span>
            <span style={{ color: '#dc2626' }}>⬤ {allRed} KO</span>
          </div>

          {/* Grille des sites */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8, overflow: 'auto', flex: 1, alignContent: 'start' }}>
            {[...problemSites, ...koSites, ...sites.filter(s => s.switchs_ok === s.total_switchs)].map(site => {
              const isMixed = site.switchs_ko > 0 && site.switchs_ok > 0;
              const color = isMixed ? '#f97316' : site.switchs_ko === site.total_switchs ? '#ef4444' : '#22c55e';
              return (
                <div key={site.site_code} title={`${site.nom}\nInfos du ${fraicheur(site.derniere_remontee).texte}${site.switchs_anciens ? `\n${site.switchs_anciens} switch(s) sans info depuis le ${fraicheur(site.info_oldest).texte}` : ''}`} style={{
                  display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px',
                  background: `${color}15`, borderRadius: 7, border: `1px solid ${color}30`,
                }}>
                  <span style={{ width: 16, height: 16, borderRadius: '50%', flexShrink: 0, background: color }} />
                  <span style={{ fontFamily: 'monospace', fontSize: 20, fontWeight: 600, color: '#1e293b', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{site.site_code}</span>
                  {(site.switchs_anciens || 0) > 0 && <span title="Switch(s) sans information récente" style={{ fontSize: 16 }}>⏱</span>}
                  <span style={{ fontSize: 20, fontWeight: 700, color }}>{site.total_switchs}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </WidgetWrapper>
  );
}
