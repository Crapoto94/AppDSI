import React from 'react';
import { Activity, AlertTriangle, Archive, Boxes, HardDrive, Shield, Wrench } from 'lucide-react';

// Onglet « Synthèse » de Studio IRS (GET /dashboard/summary) : indicateurs regroupés par thème,
// chaque carte ouvrant l'onglet de détail correspondant quand il existe.
type Summary = Record<string, unknown>;
type Ton = 'ok' | 'warn' | 'bad' | 'neutral';
type Indic = { label: string; value: number | string | null; sub?: string; ton?: Ton; tab?: string };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const g = (d: Summary, path: string) => num(path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d));
const fmt = (v: number | string | null) => (v === null ? '—' : typeof v === 'number' ? v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : v);
const pct = (a: number | null, b: number | null) => (a !== null && b ? `${Math.round((100 * a) / b)} %` : undefined);
/** Rouge si la valeur dépasse 0 (ou le seuil), vert sinon. */
const seuil = (v: number | null, warnAt = 1, badAt = warnAt): Ton => (v === null ? 'neutral' : v >= badAt ? 'bad' : v >= warnAt ? 'warn' : 'ok');

const TONS: Record<Ton, { fg: string; bg: string; bd: string }> = {
  ok: { fg: '#166534', bg: '#f0fdf4', bd: '#bbf7d0' },
  warn: { fg: '#92400e', bg: '#fffbeb', bd: '#fde68a' },
  bad: { fg: '#991b1b', bg: '#fef2f2', bd: '#fecaca' },
  neutral: { fg: '#0f172a', bg: '#fff', bd: '#e2e8f0' },
};

function sections(d: Summary): { titre: string; icon: React.ReactNode; items: Indic[] }[] {
  const hostsTotal = g(d, 'hosts.total'), online = g(d, 'hosts.online');
  const hc = g(d, 'health_checks.total'), hcUp = g(d, 'health_checks.up');
  const docker = g(d, 'docker.total'), dockerUp = g(d, 'docker.running');
  const slaTotal = g(d, 'sla.total'), slaBreach = g(d, 'sla.breach');
  const score = g(d, 'compliance.avg_score');
  const liste: { titre: string; icon: React.ReactNode; items: Indic[] }[] = [
    {
      titre: 'Parc supervisé', icon: <HardDrive size={15} />, items: [
        { label: 'Hôtes', value: hostsTotal, sub: `${fmt(online)} en ligne (${pct(online, hostsTotal) ?? '—'})`, tab: 'hosts' },
        { label: 'Hôtes hors ligne', value: g(d, 'hosts.offline'), tab: 'hosts' },
        { label: 'VM vSphere', value: g(d, 'vsphere.vms_total'), sub: `${fmt(g(d, 'vsphere.vms_off'))} éteintes` },
        { label: 'Conteneurs Docker', value: docker, sub: `${fmt(dockerUp)} démarrés, ${fmt(g(d, 'docker.stopped'))} arrêtés` },
        { label: 'Conteneurs en mauvaise santé', value: g(d, 'docker.unhealthy'), ton: seuil(g(d, 'docker.unhealthy')) },
        { label: 'Actifs CMDB', value: g(d, 'cmdb.assets'), sub: `${fmt(g(d, 'cmdb.critical_assets'))} critiques` },
      ],
    },
    {
      titre: 'Supervision', icon: <Activity size={15} />, items: [
        { label: 'Alertes en cours', value: g(d, 'alerts.firing'), sub: `${fmt(g(d, 'alerts.warning'))} avertissements, ${fmt(g(d, 'alerts.info'))} infos`, ton: seuil(g(d, 'alerts.firing')), tab: 'alerts' },
        { label: 'Alertes critiques', value: g(d, 'alerts.critical'), ton: seuil(g(d, 'alerts.critical')), tab: 'alerts' },
        { label: 'Checks applicatifs', value: hc !== null && hcUp !== null ? `${hcUp} / ${hc}` : null, sub: `${fmt(g(d, 'health_checks.down'))} en panne, ${fmt(g(d, 'health_checks.degraded'))} dégradés`, ton: seuil(g(d, 'health_checks.down'), 1) === 'bad' ? 'bad' : seuil(g(d, 'health_checks.degraded')), tab: 'health-checks' },
        { label: 'Checks réseau', value: g(d, 'network_checks.total') !== null ? `${fmt(g(d, 'network_checks.up'))} / ${fmt(g(d, 'network_checks.total'))}` : null, sub: `${fmt(g(d, 'network_checks.down'))} en panne`, ton: seuil(g(d, 'network_checks.down'), 1), tab: 'network-checks' },
        { label: 'Bases de données en panne', value: g(d, 'databases.down'), sub: `sur ${fmt(g(d, 'databases.total'))}`, ton: seuil(g(d, 'databases.down')) },
      ],
    },
    {
      titre: 'Incidents', icon: <AlertTriangle size={15} />, items: [
        { label: 'Incidents ouverts', value: g(d, 'incidents.open'), tab: 'incidents' },
        { label: 'Incidents critiques', value: g(d, 'incidents.critical'), ton: seuil(g(d, 'incidents.critical')), tab: 'incidents' },
        { label: 'SLA dépassés', value: slaBreach, sub: `sur ${fmt(slaTotal)} (${pct(slaBreach, slaTotal) ?? '—'})`, ton: seuil(slaBreach) },
        { label: 'Incidents SOC ouverts', value: g(d, 'soc.open_incidents'), ton: seuil(g(d, 'soc.open_incidents')) },
        { label: 'Changements ouverts', value: g(d, 'changes.open'), sub: `${fmt(g(d, 'changes.pending_approval'))} en attente d'approbation` },
      ],
    },
    {
      titre: 'Sécurité', icon: <Shield size={15} />, items: [
        { label: 'Vulnérabilités critiques', value: g(d, 'vuln.critical'), ton: seuil(g(d, 'vuln.critical')), tab: 'vuln' },
        { label: 'Vulnérabilités élevées', value: g(d, 'vuln.high'), ton: seuil(g(d, 'vuln.high'), 1, Infinity), tab: 'vuln' },
        { label: 'Score de conformité moyen', value: score !== null ? `${Math.round(score)} / 100` : null, sub: `${fmt(g(d, 'compliance.hosts_assessed'))} hôtes évalués`, ton: score === null ? 'neutral' : score < 50 ? 'bad' : score < 75 ? 'warn' : 'ok' },
        { label: 'Anomalies de comportement (24 h)', value: g(d, 'ueba.anomalies_24h'), sub: `${fmt(g(d, 'ueba.critical'))} critiques`, ton: seuil(g(d, 'ueba.critical')) },
        { label: 'Fichiers sensibles exposés (DLP)', value: g(d, 'dlp.findings'), sub: `${fmt(g(d, 'dlp.critical_files'))} critiques`, ton: seuil(g(d, 'dlp.critical_files')) },
        { label: 'Journaux SIEM (24 h)', value: g(d, 'siem.logs_24h'), sub: `${fmt(g(d, 'siem.events_critical'))} événements critiques`, ton: seuil(g(d, 'siem.events_critical')), tab: 'siem/events' },
        { label: 'Secrets du coffre', value: g(d, 'vault.secrets'), sub: `${fmt(g(d, 'vault.expiring_soon'))} expirent bientôt`, ton: seuil(g(d, 'vault.expiring_soon'), 1, Infinity) },
      ],
    },
    {
      titre: 'Correctifs', icon: <Wrench size={15} />, items: [
        { label: 'Hôtes avec mises à jour en attente', value: g(d, 'patches.hosts_with_updates'), sub: pct(g(d, 'patches.hosts_with_updates'), hostsTotal) && `${pct(g(d, 'patches.hosts_with_updates'), hostsTotal)} du parc`, ton: seuil(g(d, 'patches.hosts_with_updates'), 1, Infinity), tab: 'patches' },
        { label: 'Mises à jour en attente', value: g(d, 'patches.total_updates'), tab: 'patches' },
        { label: 'Déploiements en échec', value: g(d, 'deployments.failed'), sub: `${fmt(g(d, 'deployments.active'))} en cours`, ton: seuil(g(d, 'deployments.failed')) },
      ],
    },
    {
      titre: 'Sauvegardes', icon: <Archive size={15} />, items: [
        { label: 'Sauvegardes réussies (24 h)', value: g(d, 'backups.success_24h'), ton: 'ok' },
        { label: 'Sauvegardes en échec (24 h)', value: g(d, 'backups.failed_24h'), ton: seuil(g(d, 'backups.failed_24h')) },
        { label: 'Travaux Veeam ONE', value: g(d, 'veeamone.jobs_ok') !== null ? `${fmt(g(d, 'veeamone.jobs_ok'))} OK` : null, sub: `${fmt(g(d, 'veeamone.jobs_failed'))} en échec`, ton: seuil(g(d, 'veeamone.jobs_failed')) },
      ],
    },
  ];
  return liste.map((s) => ({ ...s, items: s.items.filter((i) => i.value !== null) })).filter((s) => s.items.length > 0);
}

type Top = { host_id?: string; hostname?: string; value?: number };
type Recent = { id?: string; severity?: string; fired_at?: string; hostname?: string; rule_name?: string; message?: string };

export default function StudioIrsSynthese({ data, onOpenTab }: { data: unknown; onOpenTab: (key: string) => void }) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Summary;
  const tops: [string, Top[]][] = [['Processeur le plus chargé', d.top_cpu as Top[]], ['Mémoire la plus chargée', d.top_ram as Top[]]];
  const recent = Array.isArray(d.recent_alerts) ? (d.recent_alerts as Recent[]) : [];
  const firing = g(d, 'alerts.firing');

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {sections(d).map((s) => (
        <section key={s.titre}>
          <h3 style={h3}>{s.icon} {s.titre}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }}>
            {s.items.map((i) => {
              const t = TONS[i.ton || 'neutral'];
              return (
                <button key={i.label} type="button" disabled={!i.tab} onClick={() => i.tab && onOpenTab(i.tab)} title={i.tab ? 'Voir le détail' : undefined}
                  style={{ textAlign: 'left', background: t.bg, border: `1px solid ${t.bd}`, borderRadius: 10, padding: '10px 12px', cursor: i.tab ? 'pointer' : 'default', font: 'inherit' }}>
                  <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 600 }}>{i.label}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: t.fg, lineHeight: 1.25 }}>{fmt(i.value)}</div>
                  {i.sub && <div style={{ fontSize: 11.5, color: '#64748b' }}>{i.sub}</div>}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        {tops.filter(([, l]) => Array.isArray(l) && l.length).map(([titre, l]) => (
          <section key={titre}>
            <h3 style={h3}><Boxes size={15} /> {titre}</h3>
            {l.map((x) => (
              <div key={x.host_id || x.hostname} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '4px 0' }}>
                <span style={{ width: 110, fontWeight: 600 }}>{x.hostname}</span>
                <div style={{ flex: 1, height: 8, background: '#f1f5f9', borderRadius: 4 }}>
                  <div style={{ width: `${Math.min(100, x.value || 0)}%`, height: 8, borderRadius: 4, background: (x.value || 0) >= 90 ? '#dc2626' : (x.value || 0) >= 75 ? '#f59e0b' : '#16a34a' }} />
                </div>
                <span style={{ width: 48, textAlign: 'right', color: '#475569' }}>{Math.round(x.value || 0)} %</span>
              </div>
            ))}
          </section>
        ))}
      </div>

      {recent.length > 0 && (
        <section>
          <h3 style={h3}><AlertTriangle size={15} /> Dernières alertes
            <button type="button" onClick={() => onOpenTab('alerts')} style={{ marginLeft: 'auto', border: 'none', background: 'none', color: '#1e40af', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
              Toutes les alertes en cours{firing !== null ? ` (${fmt(firing)})` : ''} →
            </button>
          </h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <tbody>
              {recent.map((a) => (
                <tr key={a.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '5px 8px 5px 0', color: '#64748b', whiteSpace: 'nowrap' }}>{a.fired_at ? new Date(a.fired_at).toLocaleString('fr-FR') : '—'}</td>
                  <td style={{ padding: '5px 8px' }}><span style={sev(a.severity)}>{a.severity}</span></td>
                  <td style={{ padding: '5px 8px', fontWeight: 600, whiteSpace: 'nowrap' }}>{a.hostname}</td>
                  <td style={{ padding: '5px 8px' }}>{a.rule_name}</td>
                  <td style={{ padding: '5px 0', color: '#475569' }}>{a.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

const h3: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: '#334155', margin: '0 0 8px', textTransform: 'uppercase', letterSpacing: 0.3 };
const sev = (s?: string): React.CSSProperties => {
  const c = s === 'critical' ? ['#991b1b', '#fee2e2'] : s === 'warning' ? ['#92400e', '#fef3c7'] : ['#1e40af', '#dbeafe'];
  return { display: 'inline-block', borderRadius: 999, padding: '1px 8px', fontSize: 11, fontWeight: 700, color: c[0], background: c[1] };
};
