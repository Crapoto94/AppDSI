import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Boxes, Send, Trash2, X } from 'lucide-react';
import AgentSearch from '../components/AgentSearch';
import AgentPresenceBadge from '../components/AgentPresenceBadge';

/** Ligne d'une demande, vue sous l'angle du stock. */
export interface StockLine {
  id: number;
  article: string;
  designation?: string;
  quantite: number;
  quantite_stock?: number;
  stock?: number;
}

/** Statuts pour lesquels on peut encore prélever (ou rendre) du stock. */
export const canUseStock = (status: string, archived: boolean) =>
  !archived && ['pending', 'approved', 'served'].includes(status);

export const hasStockAction = (lines: StockLine[] | undefined) =>
  !!lines?.some(l => (l.stock || 0) > 0 || (l.quantite_stock || 0) > 0);

/** Stock disponible de l'article et part déjà servie, à afficher près de la quantité. */
export const StockBadge: React.FC<{ line: { stock?: number; quantite_stock?: number } }> = ({ line }) => {
  const stock = line.stock || 0;
  const served = line.quantite_stock || 0;
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
      <span title="Stock disponible" style={{
        padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700,
        background: stock > 0 ? '#dcfce7' : '#f1f5f9', color: stock > 0 ? '#15803d' : '#94a3b8',
      }}>
        Stock : {stock}
      </span>
      {served > 0 && (
        <span style={{ padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: '#f3e8ff', color: '#7e22ce' }}>
          {served} pris
        </span>
      )}
    </span>
  );
};

interface StockModalProps {
  token: string;
  requestId: number;
  lines: StockLine[];
  onClose: () => void;
  onSaved: () => void;
}

/** Choix, ligne par ligne, de la quantité servie depuis le stock (totale ou partielle). */
export const StockModal: React.FC<StockModalProps> = ({ token, requestId, lines, onClose, onSaved }) => {
  const maxFor = (l: StockLine) => Math.min(l.quantite, (l.stock || 0) + (l.quantite_stock || 0));
  // Proposition par défaut : ce qui est déjà pris, sinon le maximum disponible.
  const [qty, setQty] = useState<Record<number, number>>(() => {
    const untouched = lines.every(l => !l.quantite_stock);
    const left: Record<string, number> = {};
    return Object.fromEntries(lines.map(l => {
      if (!untouched) return [l.id, l.quantite_stock || 0];
      // Deux lignes du même article se partagent le même stock.
      const key = `${l.article}|${l.designation || ''}`;
      const available = left[key] ?? (l.stock || 0);
      const take = Math.min(l.quantite, available);
      left[key] = available - take;
      return [l.id, take];
    }));
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const remaining = lines.reduce((s, l) => s + l.quantite - (qty[l.id] || 0), 0);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await axios.put(`/api/consumable/admin/${requestId}/stock`,
        { lines: lines.map(l => ({ id: l.id, quantite_stock: qty[l.id] || 0 })) },
        { headers: { Authorization: `Bearer ${token}` } });
      onSaved();
    } catch (e: any) {
      setError(e.response?.data?.error || 'Impossible d\'enregistrer le prélèvement');
      setSaving(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 20 }}>
      <div style={{ background: 'white', borderRadius: 16, padding: 24, width: '100%', maxWidth: 620, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--secondary-color)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Boxes size={20} /> Prendre dans le stock — demande n°{requestId}
          </h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}><X size={20} /></button>
        </div>

        {lines.map(l => (
          <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 8 }}>
            <div style={{ flex: 1 }}>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 13, color: '#1e293b' }}>{l.article || l.designation}</p>
              <p style={{ margin: '2px 0 4px', fontSize: 11, color: '#64748b' }}>{l.designation ? `${l.designation} — ` : ''}Demandé : {l.quantite}</p>
              <StockBadge line={l} />
            </div>
            <label style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
              Pris dans le stock{' '}
              <input type="number" min={0} max={maxFor(l)} value={qty[l.id] ?? 0} disabled={maxFor(l) === 0}
                onChange={e => setQty({ ...qty, [l.id]: Math.max(0, Math.min(maxFor(l), parseInt(e.target.value) || 0)) })}
                style={{ width: 64, padding: 6, textAlign: 'center', border: '1.5px solid #cbd5e1', borderRadius: 6, fontWeight: 700 }} />
            </label>
          </div>
        ))}

        <p style={{ fontSize: 13, color: remaining ? '#92400e' : '#15803d', fontWeight: 600 }}>
          {remaining
            ? `Reste à commander : ${remaining} unité(s).`
            : 'Demande entièrement couverte par le stock : elle rejoindra « À archiver ».'}
        </p>
        {error && <p style={{ fontSize: 13, color: '#dc2626' }}>{error}</p>}

        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ padding: '10px 20px', border: '1px solid #e2e8f0', borderRadius: 8, background: 'white', color: '#64748b', cursor: 'pointer', fontWeight: 600 }}>Annuler</button>
          <button onClick={save} disabled={saving} style={{ padding: '10px 24px', border: 'none', borderRadius: 8, background: '#7e22ce', color: 'white', cursor: 'pointer', fontWeight: 700, opacity: saving ? 0.6 : 1 }}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
};

interface Manager {
  id: number;
  display_name: string;
  email: string;
}

/** Onglet « Responsables » : destinataires du récap matinal des demandes en attente. */
export const ConsommablesManagers: React.FC<{ token: string }> = ({ token }) => {
  const [managers, setManagers] = useState<Manager[]>([]);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [searchKey, setSearchKey] = useState(0);
  const [sending, setSending] = useState(false);
  const headers = { Authorization: `Bearer ${token}` };

  const load = async () => {
    try {
      const res = await axios.get('/api/consumable/admin/managers', { headers });
      setManagers(res.data);
    } catch (e: any) {
      setMessage({ ok: false, text: e.response?.data?.error || 'Impossible de charger les responsables' });
    }
  };

  useEffect(() => { load(); }, []);

  const run = async (action: () => Promise<string>) => {
    setMessage(null);
    try {
      const text = await action();
      setMessage({ ok: true, text });
      await load();
    } catch (e: any) {
      setMessage({ ok: false, text: e.response?.data?.error || 'Opération impossible' });
    }
  };

  const add = (agent: { username: string; displayName: string; email: string }) =>
    run(async () => {
      await axios.post('/api/consumable/admin/managers', agent, { headers });
      return `${agent.displayName} ajouté(e) aux responsables`;
    }).finally(() => setSearchKey(k => k + 1));

  const remove = (m: Manager) => {
    if (!window.confirm(`Retirer ${m.display_name} des responsables des consommables ?`)) return;
    run(async () => {
      await axios.delete(`/api/consumable/admin/managers/${m.id}`, { headers });
      return `${m.display_name} retiré(e)`;
    });
  };

  const sendNow = async () => {
    if (!window.confirm(`Envoyer maintenant le récap par e-mail à ${managers.length} responsable(s) ?`)) return;
    setSending(true);
    await run(async () => {
      const res = await axios.post('/api/consumable/admin/managers/send-recap', {}, { headers });
      const failed = res.data.errors?.length ? ` (${res.data.errors.length} échec(s))` : '';
      return `Récap envoyé à ${res.data.sent} responsable(s)${failed}`;
    });
    setSending(false);
  };

  return (
    <div style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', padding: 24, boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
      <h3 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 800, color: 'var(--secondary-color)' }}>Responsables des consommables</h3>
      <p style={{ margin: '0 0 16px', fontSize: 13, color: '#64748b' }}>
        Ils reçoivent chaque jour ouvré à 8h un récap des demandes à valider et des consommables
        à commander (demandes validées, hors quantités servies par le stock). Aucun mail n'est envoyé s'il n'y a ni l'un ni l'autre.
      </p>

      <div style={{ maxWidth: 480, marginBottom: 16 }}>
        <AgentSearch key={searchKey} onSelect={add} hidePresence placeholder="Ajouter un responsable : rechercher un agent…" />
      </div>

      {message && (
        <p style={{ fontSize: 13, fontWeight: 600, color: message.ok ? '#15803d' : '#dc2626' }}>{message.text}</p>
      )}

      {managers.length === 0 ? (
        <p style={{ fontSize: 13, color: '#94a3b8' }}>Aucun responsable désigné : le récap n'est envoyé à personne.</p>
      ) : managers.map(m => (
        <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 8 }}>
          <span style={{ fontWeight: 700, fontSize: 14, color: '#1e293b' }}>{m.display_name}</span>
          <AgentPresenceBadge email={m.email} name={m.display_name} size={12} />
          <span style={{ flex: 1, fontSize: 13, color: '#64748b' }}>{m.email}</span>
          <button onClick={() => remove(m)} title="Retirer"
            style={{ padding: '6px 10px', border: '1px solid #fecaca', borderRadius: 6, background: '#fff5f5', color: '#dc2626', cursor: 'pointer' }}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}

      {managers.length > 0 && (
        <button onClick={sendNow} disabled={sending}
          style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px', border: 'none', borderRadius: 8, background: 'var(--secondary-color)', color: 'white', cursor: 'pointer', fontWeight: 600, fontSize: 14, opacity: sending ? 0.6 : 1 }}>
          <Send size={15} /> {sending ? 'Envoi…' : 'Envoyer le récap maintenant'}
        </button>
      )}
    </div>
  );
};
