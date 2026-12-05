import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import { useCarto, card, input, btn, td, th, ObjLink, TypeIcon, downloadCsv } from './shared';
import type { Obj } from './shared';
import { LegendeIrs } from './irsRendu';

const EQUIPMENT = ['physical_server', 'storage_device', 'router', 'security_device', 'peripheral'];

export default function VuePhysique() {
  const [tab, setTab] = useState<'sites' | 'reseau'>('sites');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={btn(tab === 'sites')} onClick={() => setTab('sites')}>Sites, salles et équipements</button>
        <button type="button" style={btn(tab === 'reseau')} onClick={() => setTab('reseau')}>Plan d'adressage (sous-réseaux, VLAN)</button>
      </div>
      {tab === 'sites' ? <Sites /> : <Reseau />}
    </div>
  );
}

function Sites() {
  const { graph, typeOf } = useCarto();
  const [q, setQ] = useState('');
  const [onlyEquipped, setOnlyEquipped] = useState(true);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // Contenu d'un lieu : sous-bâtiments (parent), bâtiments/baies localisés, équipements localisés
  const children = (o: Obj): Obj[] => [
    ...graph.sources(o.id, 'parent').filter((x) => x.type === 'building'),
    ...graph.sources(o.id, 'localise'),
  ].filter((x, i, arr) => !x.archived && arr.findIndex((y) => y.id === x.id) === i);

  const equipCount = useMemo(() => {
    const memo = new Map<number, number>();
    const count = (o: Obj, seen = new Set<number>()): number => {
      if (memo.has(o.id)) return memo.get(o.id)!;
      if (seen.has(o.id)) return 0; seen.add(o.id);
      const n = children(o).reduce((s, c) => s + (EQUIPMENT.includes(c.type) ? 1 : 0) + count(c, seen), 0);
      memo.set(o.id, n); return n;
    };
    return count;
  }, [graph]);

  const sites = graph.of('site').filter((s) => (!onlyEquipped || equipCount(s) > 0) && (!q || s.name.toLowerCase().includes(q.toLowerCase()) || children(s).some((c) => c.name.toLowerCase().includes(q.toLowerCase()))));

  const Row = ({ o, depth }: { o: Obj; depth: number }) => {
    const kids = children(o); const isOpen = open.has(o.id) || (!!q && depth < 2); const t = typeOf(o.type); const n = EQUIPMENT.includes(o.type) ? 0 : equipCount(o);
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', paddingLeft: 8 + depth * 20, borderBottom: '1px solid #f8fafc', fontSize: 12.5 }}>
          {kids.length ? <button type="button" onClick={() => toggle(o.id)} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button> : <span style={{ width: 14 }} />}
          <ObjLink o={o} />
          <span style={{ fontSize: 11, color: '#94a3b8' }}>{t?.label}{o.attrs.address_ip ? ` · ${o.attrs.address_ip}` : ''}{o.attrs.vendor ? ` · ${o.attrs.vendor} ${o.attrs.product || ''}` : ''}</span>
          {n > 0 && <span style={{ marginLeft: 'auto', fontSize: 11, color: '#475569' }}>{n} équipement(s)</span>}
        </div>
        {isOpen && kids.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)).map((c) => <Row key={c.id} o={c} depth={depth + 1} />)}
      </>
    );
  };

  const totals = EQUIPMENT.map((k) => ({ t: typeOf(k)!, n: graph.of(k).length }));
  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Site, salle, baie…" style={{ ...input, width: 260 }} />
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={onlyEquipped} onChange={(e) => setOnlyEquipped(e.target.checked)} /> seulement les sites équipés</label>
        <span style={{ flex: 1 }} />
        {totals.map(({ t, n }) => <span key={t.key} style={{ fontSize: 12, color: '#475569', display: 'inline-flex', alignItems: 'center', gap: 4 }}><TypeIcon name={t.icon} color={t.color} size={13} />{n} {t.plural.toLowerCase()}</span>)}
      </div>
      <LegendeIrs />
      <div style={{ ...card, maxHeight: '70vh', overflowY: 'auto' }}>
        {sites.map((s) => <Row key={s.id} o={s} depth={0} />)}
        <div style={{ padding: 8, fontSize: 11.5, color: '#94a3b8' }}>{sites.length} site(s) sur {graph.of('site').length}</div>
      </div>
    </>
  );
}

function Reseau() {
  const { graph } = useCarto();
  const [q, setQ] = useState('');
  const rows = graph.of('subnetwork').filter((s) => !q || `${s.name} ${s.attrs.address || ''} ${s.attrs.zone || ''}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.attrs.address || '').localeCompare(b.attrs.address || '', undefined, { numeric: true }));
  const exportCsv = () => downloadCsv('plan-adressage.csv', [['Sous-réseau', 'Adresse', 'Passerelle', 'VLAN', 'Zone', 'DMZ', 'Wi-Fi', 'Allocation', 'Description'],
    ...rows.map((s) => { const v = graph.targets(s.id, 'vlan')[0]; return [s.name, s.attrs.address, s.attrs.default_gateway, v ? `${v.attrs.vlan_id ?? ''} ${v.name}` : '', s.attrs.zone, s.attrs.dmz, s.attrs.wifi, s.attrs.ip_allocation_type, s.attrs.description]; })]);
  return (
    <div style={{ ...card, overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 8, padding: 10, alignItems: 'center' }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, adresse, zone…" style={{ ...input, width: 260 }} />
        <span style={{ flex: 1, fontSize: 12, color: '#94a3b8' }}>{rows.length} sous-réseau(x) · {graph.of('vlan').length} VLAN</span>
        <button type="button" style={btn()} onClick={exportCsv}><Download size={14} /> CSV</button>
      </div>
      <div style={{ maxHeight: '68vh', overflowY: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Sous-réseau', 'Adresse', 'Passerelle', 'VLAN', 'Zone', 'DMZ', 'Wi-Fi'].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((s) => { const v = graph.targets(s.id, 'vlan')[0]; return (
            <tr key={s.id}><td style={td}><ObjLink o={s} showIcon={false} /></td><td style={{ ...td, fontFamily: 'monospace' }}>{s.attrs.address}</td><td style={{ ...td, fontFamily: 'monospace' }}>{s.attrs.default_gateway}</td>
              <td style={td}>{v && <ObjLink o={v} showIcon={false} />} {v?.attrs.vlan_id !== undefined && <span style={{ color: '#94a3b8' }}>({v.attrs.vlan_id})</span>}</td><td style={td}>{s.attrs.zone}</td><td style={td}>{s.attrs.dmz}</td><td style={td}>{s.attrs.wifi}</td></tr>); })}</tbody>
        </table>
      </div>
    </div>
  );
}
