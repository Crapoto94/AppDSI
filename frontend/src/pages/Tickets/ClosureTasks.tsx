import { useEffect, useRef, useState } from 'react';
import axios from 'axios';

/**
 * Contrôle avant résolution / clôture d'un ticket :
 *  - arbitrage sans décision → clôture refusée ;
 *  - tâches encore ouvertes → pour chacune : valider, conserver ou abandonner.
 *
 * Un abandon exige un motif, comme depuis « Mes tâches ».
 *
 * `await ensureClosable(ticketId)` renvoie false si la clôture doit être abandonnée.
 * `closureModal` doit être rendu dans la page.
 */
interface ClosureTask {
  id: number;
  description: string;
  statut: string;
  echeance?: string | null;
  team_group_name?: string | null;
  assignees: string[];
}

type Choice = 'terminé' | 'conserver' | 'abandonnee';

const CHOICES: { value: Choice; label: string; color: string }[] = [
  { value: 'terminé', label: 'Valider', color: '#16a34a' },
  { value: 'conserver', label: 'Conserver', color: '#2563eb' },
  { value: 'abandonnee', label: 'Abandonner cette tâche', color: '#64748b' },
];

export function useClosureCheck() {
  const [tasks, setTasks] = useState<ClosureTask[] | null>(null);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showConserverWarning, setShowConserverWarning] = useState(false);
  const resolver = useRef<(ok: boolean) => void>(() => {});
  const busy = useRef(false);

  const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

  async function ensureClosable(ticketId: number | string): Promise<boolean> {
    if (busy.current) return false;
    let data: { pendingArbitrages: ClosureTask[]; openTasks: ClosureTask[] };
    try {
      data = (await axios.get(`/api/tickets/${ticketId}/closure-check`, { headers: headers() })).data;
    } catch (e: any) {
      alert(e.response?.data?.message || 'Impossible de vérifier les tâches du ticket');
      return false;
    }
    if (data.pendingArbitrages.length) {
      alert(`Impossible de clore le ticket : arbitrage en attente de décision (favorable ou défavorable).\n\n${data.pendingArbitrages.map(t => `• ${t.description}`).join('\n')}`);
      return false;
    }
    if (!data.openTasks.length) return true;
    busy.current = true;
    setChoices(Object.fromEntries(data.openTasks.map(t => [t.id, 'conserver' as Choice])));
    setReasons({});
    setError('');
    setTasks(data.openTasks);
    return new Promise<boolean>(resolve => { resolver.current = resolve; });
  }

  function finish(ok: boolean) {
    busy.current = false;
    setTasks(null);
    setChoices({});
    setReasons({});
    setSaving(false);
    setShowConserverWarning(false);
    resolver.current(ok);
  }

  async function confirm() {
    if (!tasks) return;

    const missingReason = tasks.filter(t => choices[t.id] === 'abandonnee' && !reasons[t.id]?.trim());
    if (missingReason.length) {
      setError(`Le motif d’abandon est obligatoire pour : ${missingReason.map(t => `« ${t.description} »`).join(', ')}`);
      return;
    }

    setSaving(true);
    setError('');
    try {
      for (const t of tasks) {
        const choice = choices[t.id];
        if (choice === 'conserver') continue;
        const payload = choice === 'abandonnee'
          ? { statut: choice, refus_raison: reasons[t.id].trim() }
          : { statut: choice };
        await axios.patch(`/api/tasks/personal/${t.id}`, payload, { headers: headers() });
      }
      finish(true);
    } catch (e: any) {
      setSaving(false);
      setError(e.response?.data?.message || e.response?.data?.error || 'Erreur lors de la mise à jour des tâches');
    }
  }
  
  const hasConserver = tasks?.some(
    t => choices[t.id] === 'conserver'
  );

  useEffect(() => {
    if (!hasConserver) {
      setShowConserverWarning(false);
    }
  }, [hasConserver]);

  // Échap ferme la modale de blocage (sans lancer la clôture), sauf pendant l'enregistrement.
  useEffect(() => {
    if (!tasks) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || saving) return;
      e.preventDefault();
      finish(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tasks, saving]);

  const closureModal = tasks && (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 20000, padding: 20 }}>
      <div
        style={{ background: '#fff', borderRadius: 12, padding: 24, width: '100%', maxWidth: 640, maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)', textAlign: 'left' }}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            if (saving) return;
            if (hasConserver) {
              setShowConserverWarning(true);
              return;
            }
            confirm();
          }
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 4 }}>
          <h3 style={{ margin: 0, fontSize: 17, color: '#18181b' }}>
            {tasks.length > 1 ? `${tasks.length} tâches sont encore ouvertes` : 'Une tâche est encore ouverte'}
          </h3>
          <button type="button" onClick={() => !saving && finish(false)} disabled={saving} aria-label="Fermer"
            style={{ background: 'none', border: 'none', cursor: saving ? 'default' : 'pointer', color: '#a1a1aa', fontSize: 20, lineHeight: 1, padding: '0 0 0 8px', flexShrink: 0 }}>
            ×
          </button>
        </div>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#64748b' }}>Si la tache a été <b style={{ color: 'rgb(22, 163, 74)' }}>accomplie</b>, vous pouvez la <b style={{ color: 'rgb(22, 163, 74)' }}>valider</b>.<br></br>Si elle n'est <b>plus d'actualité</b>, vous pouvez <b>"Abandonner cette tache"</b>.<br></br><b style={{ color: 'rgb(220, 38, 38)' }}>Dans le doute</b>, merci de contacter la personne/groupe responsable et <b>lui assigner le ticket</b>.</p>

        {tasks.map(t => {
          const choice = choices[t.id];
          return (
            <div key={t.id} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, marginBottom: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#18181b', wordBreak: 'break-word' }}>{t.description}</div>
              <div style={{ fontSize: 11, color: '#94a3b8', margin: '2px 0 8px' }}>
                {t.team_group_name || t.assignees.join(', ')}
                {t.statut === 'en_cours' ? ' · en cours' : ''}
                {t.echeance ? ` · échéance ${new Date(t.echeance).toLocaleDateString('fr-FR')}` : ''}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {CHOICES.map(c => {
                  const active = choice === c.value;
                  return (
                    <button key={c.value} type="button" aria-pressed={active} onClick={() => setChoices(prev => ({ ...prev, [t.id]: c.value }))}
                      style={{ padding: '5px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', border: `1px solid ${active ? c.color : '#e2e8f0'}`, background: active ? c.color : '#fff', color: active ? '#fff' : '#475569' }}>
                      {c.label}
                    </button>
                  );
                })}
              </div>
              {choice === 'abandonnee' && (
                <div style={{ marginTop: 10 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#374151', marginBottom: 5 }}>
                    Motif de l’abandon (obligatoire)
                  </label>
                  <textarea
                    value={reasons[t.id] || ''}
                    onChange={e => setReasons(prev => ({ ...prev, [t.id]: e.target.value }))}
                    placeholder="Expliquez pourquoi vous abandonnez cette tâche..."
                    autoFocus
                    rows={2}
                    style={{ width: '100%', borderRadius: 8, border: '1px solid #e2e8f0', padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box', outline: 'none' }}
                  />
                </div>
              )}
            </div>
          );
        })}

        {error && <p style={{ fontSize: 13, color: '#dc2626' }}>{error}</p>}
        {showConserverWarning && hasConserver && (
          <div
            style={{
              marginTop: 12,
              marginBottom: 12,
              padding: '10px 12px',
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: 8,
              color: '#b91c1c',
              fontSize: 13
            }}
          >
            Vous avez choisi de conserver au moins une tâche ouverte.
            Un ticket ne peut pas être clôturé tant qu'une tâche est conservée.
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" onClick={() => finish(false)} disabled={saving}
            style={{ padding: '8px 16px', borderRadius: 7, border: '1px solid #e2e8f0', background: '#fff', color: '#475569', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
            Annuler
          </button>
          <button
            type="button"
            onClick={() => {
              if (hasConserver) {
                setShowConserverWarning(true);
                return;
              }
              confirm();
            }}
            disabled={saving}
            style={{
              padding: '8px 18px',
              borderRadius: 7,
              border: 'none',
              background: hasConserver ? '#cbd5e1' : '#4f46e5',
              color: '#fff',
              cursor: saving ? 'wait' : 'pointer',
              fontWeight: 700,
              fontSize: 13,
              opacity: saving ? 0.6 : 1
            }}
          >
            {saving ? 'Enregistrement…' : 'Continuer la clôture'}
          </button>
        </div>
      </div>
    </div>
  );

  return { ensureClosable, closureModal };
}
