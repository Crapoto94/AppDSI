import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import axios from 'axios';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, Line, ResponsiveContainer, ComposedChart,
} from 'recharts';
import { Phone, PhoneIncoming, PhoneMissed, PhoneForwarded, Clock, Upload, Timer, Gauge, Users, Headphones, Ticket, Hourglass } from 'lucide-react';

/**
 * Téléphonie de la hotline : statistiques issues des rapports Excel « Pilote - Detailed_Report »
 * du CCSupervisor Alcatel (CCD), importés mois par mois. Week-ends et jours fériés exclus.
 * Appels par agent : techniciens SSD présents (calendrier DSI + SEDIT RH) (même calcul que le KPI « tickets fermés
 * par agent présent ») et agents de hotline du calendrier DSI (depuis que le planning existe).
 */

const C = {
  indigo: '#6366f1', indigoBg: '#eef2ff', green: '#22c55e', greenBg: '#f0fdf4', red: '#ef4444', redBg: '#fef2f2',
  amber: '#f59e0b', amberBg: '#fffbeb', slate: '#64748b', slateLight: '#cbd5e1', teal: '#14b8a6', blue: '#3b82f6',
};
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const WEEKDAYS = ['Dim.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.'];

interface Day {
  day: string; received: number; served: number; abandoned: number; redirected: number;
  served_lt5: number; served_lt15: number; served_lt30: number; served_lt60: number; served_gt60: number;
  abandoned_lt5: number; abandoned_lt15: number; abandoned_lt30: number; abandoned_lt60: number; abandoned_gt60: number;
  abandoned_presentation: number; abandoned_parking: number; state_blocked: number; state_rvg: number;
  avg_talk: number | null; avg_wait: number | null; avg_handle: number | null; avg_ring: number | null; max_wait: number | null;
  service_quality: number | null;
  present: number | null; hotline: number | null; per_present: number | null; per_hotline: number | null;
  phone_tickets: number; ticket_rate: number | null;
  talk_total: number; talk_per_present: number | null; talk_per_hotline: number | null;
}
interface Agg {
  days: number; received: number; served: number; abandoned: number; redirected: number;
  avg_talk: number | null; avg_wait: number | null; service_quality: number | null;
  present: number | null; hotline: number | null; hotline_days: number; per_present: number | null; per_hotline: number | null;
  phone_tickets: number; ticket_rate: number | null; ticket_rate_served: number | null;
  talk_total: number; talk_per_day: number | null; talk_per_present: number | null; talk_per_hotline: number | null;
}
interface HotlineData {
  pilot: string | null;
  pilots: Array<{ pilot_number: string; pilot_name: string; first_day: string; last_day: string; days: number }>;
  months: Array<Agg & { month: string }>;
  weeks: Array<Agg & { week_start: string; week: number }>;
  hotlineSince: string | null;
  year: number;
  daily: Day[];
  imports: Array<{ id: number; filename: string; pilot_name: string; period_from: string; period_to: string; days_count: number; received_total: number; imported_by: string; imported_at: string }>;
}

const fmtN = (n: number | null | undefined) => (n == null ? '-' : n.toLocaleString('fr-FR'));
const fmtDur = (s: number | null | undefined) => {
  if (s == null) return '-';
  const m = Math.floor(s / 60), sec = Math.round(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const monthLabel = (ym: string) => { const [y, m] = ym.split('-'); return `${MONTH_NAMES[+m - 1]} ${y}`; };
const dayLabel = (d: string) => { const dt = new Date(d + 'T12:00:00'); return `${WEEKDAYS[dt.getDay()]} ${dt.getDate()}`; };

const fmtRatio = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '-' : (Math.round(n * 10) / 10).toLocaleString('fr-FR'));
const frDate = (d: string) => d.split('-').reverse().join('/');

/** Appels reçus par agent présent / par agent de hotline (Σ appels / Σ agent·jours). */
function perAgent(rows: Day[]) {
  let present = 0, received = 0, hotline = 0, hlReceived = 0, hotlineDays = 0;
  for (const r of rows) {
    if (r.present) { present += r.present; received += r.received; }
    if (r.hotline) { hotline += r.hotline; hlReceived += r.received; hotlineDays++; }
  }
  return {
    present, hotline, hotlineDays,
    perPresent: present > 0 ? received / present : null,
    perHotline: hotline > 0 ? hlReceived / hotline : null,
  };
}

/** Temps d'appel cumulé de la période : total, moyenne par jour, par technicien SSD présent / agent de hotline et par jour. */
function talkStats(rows: Day[]) {
  let total = 0, present = 0, pTalk = 0, hotline = 0, hTalk = 0;
  for (const r of rows) {
    const t = r.talk_total || 0;
    total += t;
    if (r.present) { present += r.present; pTalk += t; }
    if (r.hotline) { hotline += r.hotline; hTalk += t; }
  }
  return {
    talkTotal: total,
    talkPerDay: rows.length ? total / rows.length : null,
    talkPerPresent: present > 0 ? pTalk / present : null,
    talkPerHotline: hotline > 0 ? hTalk / hotline : null,
  };
}

/** Moyenne pondérée d'une durée (ignore les jours sans valeur). */
function wavg(rows: Day[], key: keyof Day, weight: keyof Day): number | null {
  let s = 0, w = 0;
  for (const r of rows) { const v = r[key] as number | null; const p = r[weight] as number; if (v != null && p) { s += v * p; w += p; } }
  return w ? s / w : null;
}

export default function HotlineStatsCard({ headers }: { headers: Record<string, string> }) {
  const auth = headers.Authorization;
  const [data, setData] = useState<HotlineData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<string>(''); // 'YYYY-MM' ou 'all'
  const [canImport, setCanImport] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [ticketGrain, setTicketGrain] = useState<'jour' | 'semaine' | 'mois'>('semaine');
  const [talkGrain, setTalkGrain] = useState<'jour' | 'semaine' | 'mois'>('semaine');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (selectMonth?: string) => {
    if (!auth) return;
    setLoading(true); setError('');
    try {
      const r = await axios.get<HotlineData>('/api/tickets/hotline/stats', { headers: { Authorization: auth } });
      setData(r.data);
      const months = r.data.months.map(m => m.month);
      setPeriod(prev => selectMonth || (prev && (prev === 'all' || months.includes(prev)) ? prev : months[months.length - 1] || 'all'));
    } catch (e: any) {
      setError(e.response?.data?.message || e.message);
    } finally { setLoading(false); }
  }, [auth]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!auth) return;
    axios.get('/api/tickets/my-role', { headers: { Authorization: auth } })
      .then(r => setCanImport(['supervisor', 'admin', 'superadmin'].includes(r.data?.role)))
      .catch(() => {});
  }, [auth]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setImporting(true); setImportMsg(null);
    try {
      const fd = new FormData(); fd.append('file', f);
      const r = await axios.post('/api/tickets/hotline/import', fd, { headers: { Authorization: auth } });
      const d = r.data;
      setImportMsg({ ok: true, text: `${d.pilot_name} : ${d.days} jour(s) importé(s) du ${d.period_from.split('-').reverse().join('/')} au ${d.period_to.split('-').reverse().join('/')}, ${fmtN(d.received)} appels reçus.` });
      await load(d.period_from.slice(0, 7));
    } catch (err: any) {
      setImportMsg({ ok: false, text: err.response?.data?.message || err.message });
    } finally { setImporting(false); }
  };

  const rows = useMemo(() => {
    if (!data) return [] as Day[];
    return period === 'all' ? data.daily : data.daily.filter(d => d.day.startsWith(period));
  }, [data, period]);

  const k = useMemo(() => {
    const sum = (key: keyof Day) => rows.reduce((s, r) => s + ((r[key] as number) || 0), 0);
    const received = sum('received'), served = sum('served'), abandoned = sum('abandoned'), redirected = sum('redirected');
    return {
      received, served, abandoned, redirected, days: rows.length,
      perDay: rows.length ? Math.round(received / rows.length) : 0,
      abandonedQuick: sum('abandoned_lt5') + sum('abandoned_lt15'),
      abandonedGt60: sum('abandoned_gt60'),
      servedGt60: sum('served_gt60'),
      blocked: sum('state_blocked'), rvg: sum('state_rvg'),
      qos: wavg(rows, 'service_quality', 'received'),
      avgWait: wavg(rows, 'avg_wait', 'received'),
      avgTalk: wavg(rows, 'avg_talk', 'served'),
      maxWait: rows.reduce((m, r) => Math.max(m, r.max_wait || 0), 0) || null,
      ...perAgent(rows),
      phoneTickets: sum('phone_tickets'),
      ...talkStats(rows),
    };
  }, [rows]);

  // Série chronologique : par jour pour un mois, par mois pour « Tout »
  const series = useMemo(() => {
    if (!data) return [];
    if (period === 'all') return data.months.map(m => ({ label: monthLabel(m.month), received: m.received, served: m.served, abandoned: m.abandoned, redirected: m.redirected, efficiency: pct(m.served, m.received) }));
    return rows.map(r => ({ label: dayLabel(r.day), received: r.received, served: r.served, abandoned: r.abandoned, redirected: r.redirected, efficiency: pct(r.served, r.received) }));
  }, [data, period, rows]);

  const buckets = useMemo(() => {
    const s = (key: keyof Day) => rows.reduce((a, r) => a + ((r[key] as number) || 0), 0);
    return [
      { label: '< 5 s', served: s('served_lt5'), abandoned: s('abandoned_lt5') },
      { label: '5 à 15 s', served: s('served_lt15'), abandoned: s('abandoned_lt15') },
      { label: '15 à 30 s', served: s('served_lt30'), abandoned: s('abandoned_lt30') },
      { label: '30 à 60 s', served: s('served_lt60'), abandoned: s('abandoned_lt60') },
      { label: '> 60 s', served: s('served_gt60'), abandoned: s('abandoned_gt60') },
    ];
  }, [rows]);

  const byWeekday = useMemo(() => {
    const acc: Record<number, { n: number; received: number; served: number; abandoned: number }> = {};
    for (const r of rows) {
      const wd = new Date(r.day + 'T12:00:00').getDay();
      acc[wd] = acc[wd] || { n: 0, received: 0, served: 0, abandoned: 0 };
      acc[wd].n++; acc[wd].received += r.received; acc[wd].served += r.served; acc[wd].abandoned += r.abandoned;
    }
    return [1, 2, 3, 4, 5, 6, 0].filter(d => acc[d]).map(d => ({
      label: WEEKDAYS[d], jours: acc[d].n,
      received: Math.round(acc[d].received / acc[d].n), served: Math.round(acc[d].served / acc[d].n), abandoned: Math.round(acc[d].abandoned / acc[d].n),
    }));
  }, [rows]);

  const weekSeries = useMemo(() => (data?.weeks || []).map(w => ({
    label: `S${w.week}`, start: w.week_start, days: w.days, received: w.received, present: w.present, hotline: w.hotline,
    per_present: w.per_present, per_hotline: w.per_hotline,
  })), [data]);

  // Tickets créés par téléphone comparés aux appels : par jour (période choisie), semaine (année) ou mois (tout l'historique)
  const ticketSeries = useMemo(() => {
    if (!data) return [];
    const rate = (t: number, r: number) => (r ? Math.round((t / r) * 1000) / 10 : null);
    if (ticketGrain === 'mois') return data.months.map(m => ({ label: monthLabel(m.month), received: m.received, served: m.served, tickets: m.phone_tickets, rate: rate(m.phone_tickets, m.received), rateServed: rate(m.phone_tickets, m.served) }));
    if (ticketGrain === 'semaine') return data.weeks.map(w => ({ label: `S${w.week}`, received: w.received, served: w.served, tickets: w.phone_tickets, rate: rate(w.phone_tickets, w.received), rateServed: rate(w.phone_tickets, w.served) }));
    return rows.map(r => ({ label: dayLabel(r.day), received: r.received, served: r.served, tickets: r.phone_tickets || 0, rate: rate(r.phone_tickets || 0, r.received), rateServed: rate(r.phone_tickets || 0, r.served) }));
  }, [data, rows, ticketGrain]);

  // Temps d'appel cumulé : total du jour, ou moyenne par jour ouvré en vue semaine / mois ; par technicien présent et par jour
  const talkSeries = useMemo(() => {
    if (!data) return [];
    const min = (v: number | null | undefined) => (v == null ? null : Math.round((v / 60) * 10) / 10);
    if (talkGrain === 'mois') return data.months.map(m => ({ label: monthLabel(m.month), days: m.days, total: min(m.talk_per_day), present: min(m.talk_per_present), hotline: min(m.talk_per_hotline) }));
    if (talkGrain === 'semaine') return data.weeks.map(w => ({ label: `S${w.week}`, days: w.days, total: min(w.talk_per_day), present: min(w.talk_per_present), hotline: min(w.talk_per_hotline) }));
    return rows.map(r => ({ label: dayLabel(r.day), days: 1, total: min(r.talk_total), present: min(r.talk_per_present), hotline: min(r.talk_per_hotline) }));
  }, [data, rows, talkGrain]);

  const pill = (active: boolean): React.CSSProperties => ({
    padding: '5px 12px', borderRadius: 8, border: `1px solid ${active ? C.indigo : '#e2e8f0'}`, background: active ? C.indigo : '#fff',
    color: active ? '#fff' : '#475569', fontSize: 12, fontWeight: 600, cursor: 'pointer',
  });
  const pilotInfo = data?.pilots.find(p => p.pilot_number === data.pilot);
  const hasData = !!data && data.daily.length > 0;

  return (
    <div className="stats-card" style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#1e293b', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Phone size={17} color={C.indigo} /> Téléphonie de la hotline
          </div>
          <div style={{ fontSize: 12, color: C.slate }}>
            {pilotInfo ? `Pilote ${pilotInfo.pilot_name} (${pilotInfo.pilot_number}) · rapports CCSupervisor importés` : 'Rapports « Pilote - Detailed_Report » du CCSupervisor (CCD)'}
            {hasData && period !== 'all' ? ` · ${monthLabel(period)}, ${k.days} jour(s) ouvré(s)` : ''}
            {hasData ? ' · week-ends et jours fériés exclus' : ''}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {hasData && (
            <select value={period} onChange={e => setPeriod(e.target.value)}
              style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: '#fff' }}>
              {[...(data?.months || [])].reverse().map(m => <option key={m.month} value={m.month}>{monthLabel(m.month)}</option>)}
              {(data?.months.length || 0) > 1 && <option value="all">Tous les mois importés</option>}
            </select>
          )}
          {canImport && (
            <>
              <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xls" style={{ display: 'none' }} onChange={onFile} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={importing}
                title="Importer un rapport Excel « Pilote - Detailed_Report » (un mois). Un ré-import de la même période remplace les données."
                style={{ ...pill(false), display: 'flex', alignItems: 'center', gap: 6, opacity: importing ? 0.6 : 1 }}>
                <Upload size={14} /> {importing ? 'Import…' : 'Importer un rapport Excel'}
              </button>
            </>
          )}
        </div>
      </div>

      {importMsg && (
        <div style={{ padding: '8px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12,
          background: importMsg.ok ? C.greenBg : C.redBg, color: importMsg.ok ? '#15803d' : '#b91c1c' }}>
          {importMsg.text}
        </div>
      )}
      {loading && !data && <div style={{ height: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>Chargement…</div>}
      {error && <div style={{ color: C.red, padding: 12 }}>{error}</div>}
      {data && !hasData && !error && (
        <div style={{ padding: 24, textAlign: 'center', color: C.slate, fontSize: 13, background: '#f8fafc', borderRadius: 10 }}>
          Aucune donnée de téléphonie. {canImport ? 'Importez le rapport Excel mensuel « Pilote - Detailed_Report » exporté du CCSupervisor.' : 'Un superviseur doit importer le rapport mensuel du CCSupervisor.'}
        </div>
      )}

      {hasData && (
        <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
          {/* Indicateurs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
            <Tile icon={<PhoneIncoming size={18} />} color={C.indigo} bg={C.indigoBg} label="Appels reçus" value={fmtN(k.received)} sub={`${fmtN(k.perDay)} / jour ouvré`} />
            <Tile icon={<Phone size={18} />} color={C.green} bg={C.greenBg} label="Appels servis" value={fmtN(k.served)} sub={`Efficacité ${pct(k.served, k.received)} %`} />
            <Tile icon={<PhoneMissed size={18} />} color={C.red} bg={C.redBg} label="Abandons" value={fmtN(k.abandoned)} sub={`${pct(k.abandoned, k.received)} % · ${fmtN(k.abandonedQuick)} en moins de 15 s`} />
            <Tile icon={<PhoneForwarded size={18} />} color={C.slate} bg="#f1f5f9" label="Redirigés" value={fmtN(k.redirected)} sub={`Pilote bloqué : ${fmtN(k.blocked)} · RVG : ${fmtN(k.rvg)}`} />
            <Tile icon={<Gauge size={18} />} color={C.teal} bg="#f0fdfa" label="Qualité de service" value={k.qos == null ? '-' : `${k.qos.toFixed(1)} %`} sub="Moyenne pondérée CCD" />
            <Tile icon={<Clock size={18} />} color={C.amber} bg={C.amberBg} label="Attente moyenne" value={fmtDur(k.avgWait)} sub={`Max ${fmtDur(k.maxWait)} · ${fmtN(k.servedGt60)} servis après 60 s`} />
            <Tile icon={<Timer size={18} />} color={C.blue} bg="#eff6ff" label="Conversation moy." value={fmtDur(k.avgTalk)} sub="Par appel servi" />
            <Tile icon={<Ticket size={18} />} color="#b45309" bg={C.amberBg} label="Tickets créés par téléphone" value={fmtN(k.phoneTickets)}
              sub={k.received ? `${pct(k.phoneTickets, k.received)} % des appels reçus · ${pct(k.phoneTickets, k.served)} % des servis` : '-'} />
            <Tile icon={<Hourglass size={18} />} color="#0f766e" bg="#f0fdfa" label="Temps d'appel cumulé" value={fmtDur(k.talkTotal || null)}
              sub={k.days ? `${fmtDur(k.talkPerDay)} / jour · ${fmtDur(k.talkPerPresent)} par tech. SSD présent / jour${k.talkPerHotline != null ? ` · ${fmtDur(k.talkPerHotline)} par agent hotline / jour` : ''}` : '-'} />
            <Tile icon={<Users size={18} />} color={C.indigo} bg={C.indigoBg} label="Appels / technicien SSD présent" value={fmtRatio(k.perPresent)}
              sub={k.present ? `Par jour · ${fmtRatio(k.present / (k.days || 1))} technicien(s) SSD présent(s) en moyenne` : 'Présence inconnue'} />
            <Tile icon={<Headphones size={18} />} color={C.green} bg={C.greenBg} label="Appels / agent hotline" value={fmtRatio(k.perHotline)}
              sub={k.hotlineDays ? `Par jour · ${fmtRatio(k.hotline / k.hotlineDays)} agent(s) de hotline en moyenne${k.hotlineDays < k.days ? ` (${k.hotlineDays} j. sur ${k.days})` : ''}` : `Planning hotline du calendrier DSI${data?.hotlineSince ? ` à partir du ${frDate(data.hotlineSince)}` : ' non renseigné'}`} />
          </div>

          {/* Évolution */}
          <div style={{ fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>
            {period === 'all' ? 'Évolution mensuelle' : 'Appels par jour'}
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <ComposedChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: C.slate }} interval={0} angle={series.length > 15 ? -40 : 0} textAnchor={series.length > 15 ? 'end' : 'middle'} height={series.length > 15 ? 50 : 30} />
              <YAxis yAxisId="left" tick={{ fontSize: 11, fill: C.slate }} allowDecimals={false} />
              <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 11, fill: C.teal }} tickFormatter={(v: number) => `${v} %`} />
              <Tooltip formatter={(v: any, name: any) => name === 'Efficacité' ? [`${v} %`, name] : [fmtN(Number(v)), name]} />
              <Legend />
              <Bar yAxisId="left" dataKey="served" name="Servis" stackId="c" fill={C.green} />
              <Bar yAxisId="left" dataKey="abandoned" name="Abandons" stackId="c" fill={C.red} />
              <Bar yAxisId="left" dataKey="redirected" name="Redirigés" stackId="c" fill={C.slateLight} radius={[3, 3, 0, 0]} />
              <Line yAxisId="right" type="monotone" dataKey="efficiency" name="Efficacité" stroke={C.teal} strokeWidth={2.5} dot={{ r: 2 }} />
            </ComposedChart>
          </ResponsiveContainer>

          <div style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#334155' }}>
                Temps d'appel cumulé {talkGrain === 'jour' ? 'par jour' : 'moyen par jour ouvré'} et par technicien (minutes)
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['jour', 'semaine', 'mois'] as const).map(g => (
                  <button key={g} type="button" onClick={() => setTalkGrain(g)} style={pill(talkGrain === g)}>
                    {g === 'jour' ? `Par jour${period === 'all' ? '' : ` (${monthLabel(period)})`}` : g === 'semaine' ? `Par semaine (${data.year})` : 'Par mois'}
                  </button>
                ))}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={talkSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: C.slate }} interval={talkSeries.length > 26 ? 1 : 0} angle={talkSeries.length > 15 ? -40 : 0} textAnchor={talkSeries.length > 15 ? 'end' : 'middle'} height={talkSeries.length > 15 ? 50 : 30} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: C.slate }} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: C.teal }} />
                <Tooltip
                  labelFormatter={(l: any, p: any) => { const x = p?.[0]?.payload; return x && talkGrain !== 'jour' ? `${l} (moyenne sur ${x.days} j. ouvré${x.days > 1 ? 's' : ''})` : l; }}
                  formatter={(v: any, name: any) => [v == null ? '-' : fmtDur(Number(v) * 60), name]} />
                <Legend />
                <Bar yAxisId="left" dataKey="total" name={talkGrain === 'jour' ? 'Temps cumulé du jour' : 'Temps cumulé moyen par jour'} fill="#99f6e4" radius={[3, 3, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="present" name="Par technicien SSD présent" stroke={C.indigo} strokeWidth={2.5} dot={{ r: 2 }} connectNulls={false} />
                <Line yAxisId="right" type="monotone" dataKey="hotline" name="Par agent de hotline" stroke={C.green} strokeWidth={2.5} dot={{ r: 2 }} connectNulls={false} />
              </ComposedChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 11, color: C.slate }}>
              Temps cumulé d'un jour = appels servis × durée moyenne de conversation (rapport CCSupervisor) ; en vue semaine ou mois, moyenne par jour ouvré.
              Par technicien : temps cumulé divisé par les techniciens SSD présents ou les agents de hotline (équivalent journée), soit une moyenne d'équipe :
              le rapport du pilote ne dit pas quel technicien a pris chaque appel.
            </div>
          </div>

          <div style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#334155' }}>Appels reçus et tickets créés par téléphone</div>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['jour', 'semaine', 'mois'] as const).map(g => (
                  <button key={g} type="button" onClick={() => setTicketGrain(g)} style={pill(ticketGrain === g)}>
                    {g === 'jour' ? `Par jour${period === 'all' ? '' : ` (${monthLabel(period)})`}` : g === 'semaine' ? `Par semaine (${data.year})` : 'Par mois'}
                  </button>
                ))}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={ticketSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: C.slate }} interval={ticketSeries.length > 26 ? 1 : 0} angle={ticketSeries.length > 15 ? -40 : 0} textAnchor={ticketSeries.length > 15 ? 'end' : 'middle'} height={ticketSeries.length > 15 ? 50 : 30} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: C.slate }} allowDecimals={false} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: '#b45309' }} tickFormatter={(v: number) => `${v} %`} />
                <Tooltip formatter={(v: any, name: any, item: any) => name === 'Tickets / appels reçus'
                  ? [`${v ?? '-'} %${item?.payload?.rateServed != null ? ` (${item.payload.rateServed} % des appels servis)` : ''}`, name]
                  : [fmtN(Number(v)), name]} />
                <Legend />
                <Bar yAxisId="left" dataKey="received" name="Appels reçus" fill="#c7d2fe" radius={[3, 3, 0, 0]} />
                <Bar yAxisId="left" dataKey="tickets" name="Tickets créés par téléphone" fill={C.amber} radius={[3, 3, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="rate" name="Tickets / appels reçus" stroke="#b45309" strokeWidth={2.5} dot={{ r: 2 }} connectNulls={false} />
              </ComposedChart>
            </ResponsiveContainer>
            <div style={{ fontSize: 11, color: C.slate }}>
              Tickets dont le mode de soumission est « Téléphone » (hors tickets rejetés), créés les jours ouvrés couverts par les rapports d'appels.
              Le ratio est la part des appels reçus qui ont donné un ticket ; l'infobulle donne aussi la part des appels servis.
            </div>
          </div>

          {weekSeries.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Appels par agent et par jour, semaine par semaine ({data.year})</div>
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={weekSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: C.slate }} interval={weekSeries.length > 26 ? 1 : 0} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11, fill: C.slate }} allowDecimals={false} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: C.slate }} />
                  <Tooltip
                    labelFormatter={(l: any, p: any) => { const x = p?.[0]?.payload; return x ? `${l} · semaine du ${frDate(x.start)} (${x.days} j. ouvré${x.days > 1 ? 's' : ''})` : l; }}
                    formatter={(v: any, name: any, item: any) => {
                      const x = item?.payload;
                      if (name === 'Appels reçus') return [fmtN(Number(v)), name];
                      if (name === 'Par technicien SSD présent') return [`${fmtRatio(v)} (${fmtRatio(x?.present)} agent·jours)`, name];
                      return [`${fmtRatio(v)} (${fmtRatio(x?.hotline)} agent·jours)`, name];
                    }} />
                  <Legend />
                  <Bar yAxisId="right" dataKey="received" name="Appels reçus" fill="#e0e7ff" radius={[3, 3, 0, 0]} />
                  <Line yAxisId="left" type="monotone" dataKey="per_present" name="Par technicien SSD présent" stroke={C.indigo} strokeWidth={2.5} dot={{ r: 2 }} connectNulls={false} />
                  <Line yAxisId="left" type="monotone" dataKey="per_hotline" name="Par agent de hotline" stroke={C.green} strokeWidth={2.5} dot={{ r: 2 }} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
              <div style={{ fontSize: 11, color: C.slate }}>
                Appels reçus de la semaine divisés par les agents présents en équivalent journée : techniciens SSD (groupe Support et Déploiement) présents d'après le calendrier DSI et SEDIT RH (absences, congés, maladie, temps partiels), comme pour le KPI des tickets fermés par agent présent,
                et agents de hotline prévus au planning du calendrier DSI et présents ce jour-là
                {data.hotlineSince ? ` (planning disponible depuis le ${frDate(data.hotlineSince)})` : ' (planning hotline non renseigné)'}. Week-ends et jours fériés exclus.
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginTop: 18 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Délai avant décroché ou abandon</div>
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={buckets}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: C.slate }} />
                  <YAxis tick={{ fontSize: 11, fill: C.slate }} allowDecimals={false} />
                  <Tooltip formatter={(v: any, name: any) => [fmtN(Number(v)), name]} />
                  <Legend />
                  <Bar dataKey="served" name="Servis" fill={C.green} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="abandoned" name="Abandons" fill={C.red} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <div style={{ fontSize: 11, color: C.slate }}>Temps d'attente de l'appelant avant que l'appel soit servi ou qu'il raccroche.</div>
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Charge moyenne par jour de la semaine</div>
              <ResponsiveContainer width="100%" height={230}>
                <BarChart data={byWeekday}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: C.slate }} />
                  <YAxis tick={{ fontSize: 11, fill: C.slate }} allowDecimals={false} />
                  <Tooltip formatter={(v: any, name: any) => [fmtN(Number(v)), name]} labelFormatter={(l: any, p: any) => `${l} (moyenne sur ${p?.[0]?.payload?.jours || 0} jour(s))`} />
                  <Legend />
                  <Bar dataKey="received" name="Reçus" fill={C.indigo} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="served" name="Servis" fill={C.green} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="abandoned" name="Abandons" fill={C.red} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <div style={{ fontSize: 11, color: C.slate }}>Moyenne par jour ouvré (week-ends et jours fériés exclus).</div>
            </div>
          </div>

          {/* Détail journalier */}
          <div style={{ marginTop: 16 }}>
            <button type="button" onClick={() => setShowDetail(s => !s)}
              style={{ background: 'none', border: 'none', color: C.indigo, fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
              {showDetail ? '▾' : '▸'} Détail jour par jour ({rows.length} jour{rows.length > 1 ? 's' : ''})
            </button>
            {showDetail && (
              <div style={{ overflowX: 'auto', marginTop: 8 }}>
                <table className="stats-table">
                  <thead>
                    <tr>
                      <th>Jour</th><th>Reçus</th><th>Servis</th><th>Efficacité</th><th>Abandons</th><th>dont &gt; 60 s</th>
                      <th>Redirigés</th><th>Qualité service</th><th>Attente moy.</th><th>Attente max</th><th>Conversation moy.</th>
                      <th>Temps cumulé</th><th>Temps / tech. SSD</th><th>Tickets tél.</th><th>Tickets / appels</th><th>Tech. SSD présents</th><th>Appels / tech. SSD</th><th>Agents hotline</th><th>Appels / agent HL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(r => {
                      const eff = pct(r.served, r.received);
                      return (
                        <tr key={r.day}>
                          <td>{new Date(r.day + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</td>
                          <td style={{ fontWeight: 600 }}>{r.received}</td>
                          <td>{r.served}</td>
                          <td style={{ color: eff >= 70 ? '#15803d' : eff >= 50 ? '#b45309' : '#b91c1c', fontWeight: 600 }}>{eff} %</td>
                          <td>{r.abandoned}</td>
                          <td>{r.abandoned_gt60}</td>
                          <td>{r.redirected}</td>
                          <td>{r.service_quality == null ? '-' : `${r.service_quality} %`}</td>
                          <td>{fmtDur(r.avg_wait)}</td>
                          <td>{fmtDur(r.max_wait)}</td>
                          <td>{fmtDur(r.avg_talk)}</td>
                          <td>{fmtDur(r.talk_total || null)}</td>
                          <td>{fmtDur(r.talk_per_present)}</td>
                          <td>{r.phone_tickets ?? 0}</td>
                          <td>{r.ticket_rate == null ? '-' : `${r.ticket_rate} %`}</td>
                          <td>{fmtRatio(r.present)}</td>
                          <td style={{ fontWeight: 600 }}>{fmtRatio(r.per_present)}</td>
                          <td>{fmtRatio(r.hotline)}</td>
                          <td style={{ fontWeight: 600 }}>{fmtRatio(r.per_hotline)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {canImport && data.imports.length > 0 && (
            <div style={{ marginTop: 12, fontSize: 11, color: C.slate }}>
              Derniers imports : {data.imports.slice(0, 3).map(i =>
                `${i.filename || 'fichier'} (${i.period_from.split('-').reverse().join('/')} → ${i.period_to.split('-').reverse().join('/')}, par ${i.imported_by || '?'} le ${new Date(i.imported_at).toLocaleDateString('fr-FR')})`).join(' · ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Tile({ icon, color, bg, label, value, sub }: { icon: React.ReactNode; color: string; bg: string; label: string; value: string; sub: string }) {
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 14px', background: '#fff' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ width: 30, height: 30, borderRadius: 8, background: bg, color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</span>
        <span style={{ fontSize: 12, color: C.slate, fontWeight: 600 }}>{label}</span>
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, color: '#1e293b' }}>{value}</div>
      <div style={{ fontSize: 11, color: C.slate, marginTop: 2 }}>{sub}</div>
    </div>
  );
}
