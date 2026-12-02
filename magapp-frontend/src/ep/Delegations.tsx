import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { X, Loader2, UserPlus, Search, History, Trash2, ShieldCheck, CheckCircle2, AlertCircle } from 'lucide-react';
import { useAuth } from './useAuth';
import type { Delegation, DelegationDroits } from './types';
import { COLORS, Field, btnDanger, btnGhost, btnPrimary, card, input, useConfirm } from './ui';

const DROITS: Array<{ key: keyof DelegationDroits; label: string; hint: string }> = [
  { key: 'rdv', label: 'Prendre / modifier le RDV', hint: 'Fixer ou déplacer le rendez-vous, avec invitation Outlook et e-mail à l’agent·e' },
  { key: 'cr_saisie', label: 'Saisir le compte rendu', hint: 'Renseigner le CREP, importer un formulaire ou un compte rendu numérisé, téléverser le CREP signé' },
  { key: 'cr_impression', label: 'Imprimer le compte rendu rempli', hint: 'Télécharger / imprimer le CREP renseigné' },
  { key: 'cr_validation', label: 'Valider le compte rendu', hint: 'Contrôler, transmettre le compte rendu à l’agent·e et clôturer l’entretien' },
];
const emptyDroits = (): DelegationDroits => ({ rdv: false, cr_saisie: false, cr_impression: false, cr_validation: false });
const fmtDate = (v?: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};
const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
const resumeDroits = (d: DelegationDroits, labels?: Record<string, string>) =>
  DROITS.filter(x => d?.[x.key]).map(x => labels?.[x.key] || x.label).join(' · ') || 'Aucun droit';

interface SearchUser { login: string; nom: string; detail?: string }

/**
 * Délégation d'actions entre pairs : je choisis un agent (recherche AD) et les droits qu'il exerce à ma place
 * sur MES entretiens ; je vois aussi, en grosses mailles, ce que mes délégataires ont fait.
 */
export default function Delegations({ onChanged }: { onChanged?: () => void }) {
  const { token } = useAuth();
  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);
  const [confirm, confirmDialog] = useConfirm();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<Delegation[]>([]);
  const [recues, setRecues] = useState<Array<{ id: number; delegant: string; droits: DelegationDroits }>>([]);
  const [activity, setActivity] = useState<Array<{ id: number; at: string; auteur: string; label: string }>>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});

  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<SearchUser | null>(null);
  const [droits, setDroits] = useState<DelegationDroits>(emptyDroits);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    axios.get('/api/entretiens/delegations', { headers })
      .then(r => {
        setItems(Array.isArray(r.data?.items) ? r.data.items : []);
        setRecues(Array.isArray(r.data?.recues) ? r.data.recues : []);
        setActivity(Array.isArray(r.data?.activity) ? r.data.activity : []);
        setLabels(r.data?.droits && typeof r.data.droits === 'object' ? r.data.droits : {});
      })
      .catch(e => setMsg({ ok: false, text: e?.response?.data?.message || 'Délégations indisponibles.' }))
      .finally(() => setLoading(false));
  }, [headers]);

  useEffect(() => {
    if (!open) return;
    setMsg(null); setChosen(null); setQ(''); setResults([]); setDroits(emptyDroits());
    load();
  }, [open, load]);

  // Recherche AD (à partir de 2 caractères), légèrement temporisée.
  useEffect(() => {
    if (!open || chosen) return;
    const term = q.trim();
    if (term.length < 2) { setResults([]); return; }
    let alive = true;
    setSearching(true);
    const t = window.setTimeout(() => {
      axios.get(`/api/entretiens/delegations/search?q=${encodeURIComponent(term)}`, { headers })
        .then(r => { if (alive) setResults(Array.isArray(r.data?.users) ? r.data.users : []); })
        .catch(() => { if (alive) setResults([]); })
        .finally(() => { if (alive) setSearching(false); });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); setSearching(false); };
  }, [q, open, chosen, headers]);

  const create = async () => {
    if (!chosen) { setMsg({ ok: false, text: 'Choisissez d’abord un agent (recherche AD).' }); return; }
    if (!DROITS.some(d => droits[d.key])) { setMsg({ ok: false, text: 'Choisissez au moins un droit à déléguer.' }); return; }
    setSaving(true); setMsg(null);
    try {
      await axios.post('/api/entretiens/delegations', { login: chosen.login, droits }, { headers });
      setMsg({ ok: true, text: `Délégation accordée à ${chosen.nom}.` });
      setChosen(null); setQ(''); setResults([]); setDroits(emptyDroits());
      load(); onChanged?.();
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) || 'Délégation impossible.' });
    } finally { setSaving(false); }
  };

  const revoke = async (d: Delegation) => {
    const ok = await confirm(`Retirer les droits de ${d.delegataire.nom} sur vos entretiens ? Les actions déjà réalisées restent dans le journal.`,
      { title: 'Retirer la délégation', confirmLabel: 'Retirer', danger: true });
    if (!ok) return;
    try {
      await axios.delete(`/api/entretiens/delegations/${d.id}`, { headers });
      load(); onChanged?.();
    } catch (e) { setMsg({ ok: false, text: errMsg(e) || 'Retrait impossible.' }); }
  };

  return (
    <>
      <button style={btnGhost} onClick={() => setOpen(true)} title="Confier tout ou partie de mes entretiens à un agent (recherche AD)">
        <UserPlus size={14} /> Déléguer
      </button>
      {open && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 2100, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px 16px', overflowY: 'auto' }}>
          <div style={{ ...card, width: '100%', maxWidth: 760 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', borderBottom: `1px solid ${COLORS.border}` }}>
              <div style={{ display: 'flex', gap: 9, alignItems: 'center', fontWeight: 800, fontSize: 15, color: COLORS.text }}>
                <ShieldCheck size={18} color={COLORS.primary} /> Déléguer mes entretiens
              </div>
              <button onClick={() => setOpen(false)} aria-label="Fermer" style={{ border: 'none', background: '#f1f5f9', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', color: '#475569' }}><X size={17} /></button>
            </div>
            <div style={{ padding: '16px 18px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>

              {recues.length > 0 && (
                <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, color: '#3730a3' }}>
                  <b>On m’a délégué des entretiens :</b>{' '}
                  {recues.map(r => `${r.delegant} (${resumeDroits(r.droits, labels)})`).join(' ; ')}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, border: `1px solid ${COLORS.border}`, borderRadius: 10, padding: 12 }}>
                <Field label="Agent à qui déléguer (recherche AD)" required>
                  {chosen ? (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 13 }}>{chosen.nom}</span>
                      <span style={{ fontSize: 12, color: COLORS.muted }}>{chosen.detail || chosen.login}</span>
                      <button style={btnGhost} onClick={() => { setChosen(null); setQ(''); }}>Changer</button>
                    </div>
                  ) : (
                    <>
                      <div style={{ position: 'relative' }}>
                        <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: '#94a3b8' }} />
                        <input style={{ ...input, paddingLeft: 32 }} placeholder="Nom, identifiant AD ou adresse e-mail…" value={q} onChange={e => setQ(e.target.value)} autoFocus />
                      </div>
                      {searching && <div style={{ fontSize: 12, color: COLORS.muted, marginTop: 4 }}><Loader2 size={12} className="spin" /> Recherche…</div>}
                      {!searching && q.trim().length >= 2 && results.length === 0 && <div style={{ fontSize: 12, color: COLORS.muted, marginTop: 4 }}>Aucun agent trouvé.</div>}
                      {results.length > 0 && (
                        <div style={{ border: `1px solid ${COLORS.border}`, borderRadius: 8, marginTop: 6, maxHeight: 220, overflowY: 'auto' }}>
                          {results.map(u => (
                            <button key={u.login} type="button" onClick={() => { setChosen(u); setResults([]); }}
                              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderBottom: `1px solid ${COLORS.border}`, background: '#fff', cursor: 'pointer', fontSize: 12.5 }}>
                              <b>{u.nom}</b>{u.detail ? <span style={{ color: COLORS.muted }}> · {u.detail}</span> : null}
                              <span style={{ display: 'block', fontSize: 11, color: '#94a3b8' }}>{u.login}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </Field>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '.03em' }}>Droits délégués</div>
                  {DROITS.map(d => (
                    <label key={d.key} style={{ display: 'flex', gap: 9, alignItems: 'flex-start', padding: '7px 9px', border: `1px solid ${droits[d.key] ? '#c7d2fe' : COLORS.border}`, background: droits[d.key] ? '#eef2ff' : '#fff', borderRadius: 8, cursor: 'pointer' }}>
                      <input type="checkbox" checked={droits[d.key]} onChange={e => setDroits(v => ({ ...v, [d.key]: e.target.checked }))} style={{ marginTop: 2 }} />
                      <span>
                        <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#1e293b' }}>{d.label}</span>
                        <span style={{ display: 'block', fontSize: 11.5, color: COLORS.muted }}>{d.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>

                {msg && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: msg.ok ? '#f0fdf4' : '#fee2e2', border: `1px solid ${msg.ok ? '#bbf7d0' : '#fecaca'}`, color: msg.ok ? '#166534' : '#991b1b', borderRadius: 8, padding: '8px 11px', fontSize: 12.5 }}>
                    {msg.ok ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}<span>{msg.text}</span>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button style={btnPrimary} disabled={saving || !chosen} onClick={create}>
                    {saving ? <Loader2 size={15} className="spin" /> : <UserPlus size={15} />} Accorder la délégation
                  </button>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 6 }}>Mes délégations</div>
                {loading ? <div style={{ fontSize: 12.5, color: COLORS.muted }}><Loader2 size={13} className="spin" /> Chargement…</div>
                  : items.length === 0 ? <div style={{ fontSize: 12.5, color: '#94a3b8' }}>Aucune délégation pour l’instant.</div>
                    : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {items.map(d => (
                          <div key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: '8px 10px', opacity: d.revoked_at ? 0.6 : 1 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 700 }}>{d.delegataire.nom} {d.revoked_at && <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8' }}>· retirée le {fmtDate(d.revoked_at)}</span>}</div>
                              <div style={{ fontSize: 11.5, color: COLORS.muted }}>{resumeDroits(d.droits, labels)}</div>
                            </div>
                            {!d.revoked_at && <button style={btnDanger} onClick={() => revoke(d)} title="Retirer la délégation"><Trash2 size={13} /> Retirer</button>}
                          </div>
                        ))}
                      </div>
                    )}
              </div>

              <div>
                <div style={{ display: 'flex', gap: 7, alignItems: 'center', fontSize: 12, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: 6 }}>
                  <History size={14} /> Ce que mes délégataires ont fait
                </div>
                {activity.length === 0
                  ? <div style={{ fontSize: 12.5, color: '#94a3b8' }}>Aucune action réalisée par un·e délégataire pour l’instant.</div>
                  : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 240, overflowY: 'auto' }}>
                      {activity.map(a => (
                        <div key={a.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12.5, color: '#334155' }}>
                          <span style={{ minWidth: 72, color: '#94a3b8', fontSize: 11.5 }}>{fmtDate(a.at)}</span>
                          <span><b>{a.auteur}</b> {a.label}</span>
                        </div>
                      ))}
                    </div>
                  )}
              </div>

              <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                Chaque action faite par un·e délégataire est journalisée « délégataire pour vous ». Vous pouvez retirer une délégation à tout moment.
              </div>
            </div>
          </div>
        </div>
      )}
      {confirmDialog}
    </>
  );
}
