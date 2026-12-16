import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { KeyRound, ShieldAlert, Loader2, CheckCircle2, AlertCircle, Trash2, Save, Power, PowerOff } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import AgentPresenceBadge from '../../components/AgentPresenceBadge';
import { HubAdminStyles } from './hubAdminUi';

interface Status {
  has_password: boolean; enabled: boolean; expires_at: string; expired: boolean; block_admins: boolean; active: boolean;
  set_by: string; set_at: string; min_length: number;
}


/**
 * Accès de secours : mot de passe universel PARAMÉTRABLE (jamais écrit dans le code).
 * Désactivé tant qu'aucun mot de passe n'est défini ; stocké haché ; limité dans le temps ; interdit aux administrateurs par défaut.
 */
const UniversalPassword: React.FC = () => {
  const { token } = useAuth();
  const headers = { Authorization: `Bearer ${token}` };
  const [st, setSt] = useState<Status | null>(null);
  const [pwd, setPwd] = useState('');
  const [pwd2, setPwd2] = useState('');
  const [expires, setExpires] = useState('');
  const [block, setBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = (s: Status) => { setSt(s); setExpires(s.expires_at ? s.expires_at.slice(0, 10) : ''); setBlock(s.block_admins); };
  const load = useCallback(async () => {
    try { const r = await axios.get('/api/admin/universal-password', { headers }); apply(r.data); }
    catch (e: any) { setMsg({ ok: false, text: e?.response?.data?.message || 'Chargement impossible.' }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => { load(); }, [load]);

  const save = async (extra: Record<string, unknown> = {}) => {
    setBusy(true); setMsg(null);
    try {
      if (pwd && pwd !== pwd2) { setMsg({ ok: false, text: 'Les deux saisies du mot de passe ne correspondent pas.' }); return; }
      const r = await axios.post('/api/admin/universal-password', { password: pwd || undefined, expires_at: expires ? `${expires}T23:59:59` : '', block_admins: block, ...extra }, { headers });
      apply(r.data); setPwd(''); setPwd2('');
      setMsg({ ok: true, text: 'Réglages enregistrés.' });
    } catch (e: any) { setMsg({ ok: false, text: e?.response?.data?.message || 'Enregistrement impossible.' }); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm('Supprimer le mot de passe universel ? L’accès de secours sera désactivé.')) return;
    setBusy(true); setMsg(null);
    try { const r = await axios.delete('/api/admin/universal-password', { headers }); apply(r.data); setMsg({ ok: true, text: 'Mot de passe universel supprimé : accès de secours désactivé.' }); }
    catch (e: any) { setMsg({ ok: false, text: e?.response?.data?.message || 'Suppression impossible.' }); } finally { setBusy(false); }
  };

  if (!st) {
    return (
      <div className="hub-ui">
        <HubAdminStyles />
        {msg
          ? <div className="hub-alert error"><AlertCircle size={15} /> <span>{msg.text}</span></div>
          : <div className="hub-loading"><Loader2 size={18} className="hub-spin" /> Chargement…</div>}
      </div>
    );
  }
  const state = st.active
    ? { t: 'Actif', tone: 'red', detail: 'Le mot de passe universel permet actuellement de se connecter sous l’identité d’un autre compte.' }
    : st.has_password && st.enabled && st.expired
      ? { t: 'Expiré', tone: 'amber', detail: 'La date de validité est dépassée : l’accès de secours ne fonctionne plus.' }
      : { t: 'Désactivé', tone: 'green', detail: st.has_password ? 'Un mot de passe est défini mais l’accès de secours est coupé.' : 'Aucun mot de passe universel n’est défini.' };

  return (
    <div className="hub-ui">
      <HubAdminStyles />

      <div className="hub-alert warn">
        <ShieldAlert size={17} />
        <div>Ce mot de passe permet de se connecter à MagApp et au DSI Hub <strong>sous l’identité de n’importe quel compte</strong>. Réservez-le à la recette ou au dépannage, <strong>désactivez-le dès que possible</strong> et choisissez-en un long et unique. Il est stocké haché ; chaque utilisation est journalisée.</div>
      </div>

      <div className="hub-univ-grid">
        {/* ── Réglages ── */}
        <section className="hub-panel">
          <div className="hub-panel-head">
            <div className="hub-panel-titles">
              <h2 className="hub-panel-title"><KeyRound size={18} color="#2563eb" /> Réglages de l’accès de secours</h2>
              <p className="hub-panel-desc">Mot de passe universel, durée de validité et comptes concernés.</p>
            </div>
          </div>
          <div className="hub-panel-body" style={{ display: 'grid', gap: 14 }}>
            <div className="hub-grid-2">
              <label className="hub-field">
                <span className="hub-label">{st.has_password ? 'Nouveau mot de passe' : 'Mot de passe universel'}</span>
                <input className="hub-input" type="password" autoComplete="new-password" value={pwd} onChange={e => setPwd(e.target.value)} placeholder={`${st.min_length} caractères au minimum`} />
                {st.has_password && <span className="hub-hint">Laisser vide pour conserver l’actuel.</span>}
              </label>
              {pwd && (
                <label className="hub-field">
                  <span className="hub-label">Confirmer le mot de passe</span>
                  <input className="hub-input" type="password" autoComplete="new-password" value={pwd2} onChange={e => setPwd2(e.target.value)} />
                </label>
              )}
            </div>
            <label className="hub-field" style={{ maxWidth: 260 }}>
              <span className="hub-label">Valable jusqu’au <span className="hub-hint">(facultatif)</span></span>
              <input className="hub-input" type="date" value={expires} onChange={e => setExpires(e.target.value)} />
              <span className="hub-hint">Passée cette date, l’accès de secours se désactive tout seul.</span>
            </label>
            <label className={`hub-check-card ${block ? 'on' : ''}`} style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" checked={block} onChange={e => setBlock(e.target.checked)} style={{ marginTop: 2 }} />
              <span style={{ fontSize: '0.84rem', color: '#334155', lineHeight: 1.45 }}><strong>Interdire pour les comptes administrateurs</strong> (recommandé) : le mot de passe universel ne permet pas d’entrer sous un compte admin ou superadmin.</span>
            </label>

            {msg && (
              <div className={`hub-alert ${msg.ok ? 'ok' : 'error'}`} role="status">
                {msg.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />} <span>{msg.text}</span>
              </div>
            )}

            <div>
              <button className="hub-btn hub-btn-primary" disabled={busy} onClick={() => save()}>
                {busy ? <Loader2 size={15} className="hub-spin" /> : <Save size={15} />} Enregistrer les réglages
              </button>
            </div>
          </div>
        </section>

        {/* ── État et actions sensibles ── */}
        <section className="hub-panel">
          <div className="hub-panel-head">
            <div className="hub-panel-titles">
              <h2 className="hub-panel-title">État <span className={`hub-badge ${state.tone}`}>{state.t}</span></h2>
            </div>
          </div>
          <div className="hub-panel-body" style={{ display: 'grid', gap: 14 }}>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#334155', lineHeight: 1.5 }}>{state.detail}</p>

            <dl className="hub-univ-facts">
              <dt>Mot de passe</dt>
              <dd>{st.has_password ? 'Défini' : 'Non défini'}</dd>
              <dt>Validité</dt>
              <dd>{st.expires_at ? `Jusqu’au ${new Date(st.expires_at).toLocaleDateString('fr-FR')}${st.expired ? ' (dépassée)' : ''}` : 'Sans date de fin'}</dd>
              <dt>Comptes admin</dt>
              <dd>{st.block_admins ? 'Exclus' : 'Autorisés'}</dd>
              {st.has_password && st.set_by && (
                <>
                  <dt>Dernier changement</dt>
                  <dd>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {st.set_by} <AgentPresenceBadge name={st.set_by} />
                    </span>
                    {st.set_at ? <span className="hub-hint" style={{ display: 'block' }}>le {new Date(st.set_at).toLocaleString('fr-FR')}</span> : null}
                  </dd>
                </>
              )}
            </dl>

            {st.has_password ? (
              <div style={{ display: 'grid', gap: 8 }}>
                {!st.enabled && <button className="hub-btn hub-btn-danger" disabled={busy} onClick={() => save({ enabled: true })}><Power size={15} /> Activer l’accès de secours</button>}
                {st.enabled && <button className="hub-btn hub-btn-success" disabled={busy} onClick={() => save({ enabled: false })}><PowerOff size={15} /> Désactiver l’accès de secours</button>}
                <button className="hub-btn hub-btn-danger-outline" disabled={busy} onClick={remove}><Trash2 size={15} /> Supprimer le mot de passe</button>
                <span className="hub-hint">Activer ou désactiver enregistre aussi les réglages saisis à gauche.</span>
              </div>
            ) : (
              <span className="hub-hint">Définissez un mot de passe pour pouvoir activer l’accès de secours.</span>
            )}
          </div>
        </section>
      </div>

      <style>{`
        .hub-univ-grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(280px, 1fr); gap: 16px; align-items: start; }
        .hub-univ-facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 14px; margin: 0; padding: 12px; background: #f8fafc; border: 1px solid #eef2f7; border-radius: 8px; font-size: 0.82rem; }
        .hub-univ-facts dt { color: #64748b; }
        .hub-univ-facts dd { margin: 0; font-weight: 600; color: #0f172a; min-width: 0; overflow-wrap: anywhere; }
        @media (max-width: 980px) { .hub-univ-grid { grid-template-columns: 1fr; } }
      `}</style>
    </div>
  );
};

export default UniversalPassword;
