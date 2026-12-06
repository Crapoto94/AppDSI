import { useState } from 'react';
import { Container, Trash2, X, Loader2 } from 'lucide-react';
import { fmtTaille, fmtNb, styles } from './commun';

/** Lot posé sur le quai : un groupe d'éléments choisis ensemble (dossier, expéditeur, doublons…). */
export interface Lot { cle: string; libelle: string; octets: number; nombre: number }

/**
 * Quai de déchargement : ce que l'agent a choisi de jeter. Rien ne part avant « Vider le quai »,
 * et ce qui part reste récupérable (corbeille, « Éléments supprimés » ou dossier « Quai de déchargement »).
 */
export default function Quai({ lots, retirer, vider, destination, bloque }: {
  lots: Lot[]; retirer: (cle: string) => void; vider: () => Promise<string>; destination: string; bloque?: string;
}) {
  const [encours, setEncours] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [confirmer, setConfirmer] = useState(false);
  const octets = lots.reduce((s, l) => s + l.octets, 0);
  const nombre = lots.reduce((s, l) => s + l.nombre, 0);
  const lancer = async () => {
    setConfirmer(false); setEncours(true); setMessage(null);
    try { setMessage({ ok: true, texte: await vider() }); } catch (e) { setMessage({ ok: false, texte: (e as Error).message }); }
    setEncours(false);
  };
  return (
    <div style={{ ...styles.carte, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Container size={20} color="#475569" />
        <div style={{ fontWeight: 800, color: '#1e293b' }}>Quai de déchargement</div>
      </div>
      <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
        Posez ici ce que vous voulez jeter. Rien n'est supprimé avant « Vider le quai » ; tout part ensuite vers {destination}, d'où vous pourrez le récupérer.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 260, overflowY: 'auto' }}>
        {lots.map((l) => (
          <div key={l.cle} style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '5px 8px', fontSize: '0.8rem' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={l.libelle}>{l.libelle}</div>
              <div style={{ color: '#64748b' }}>{fmtTaille(l.octets)} · {fmtNb(l.nombre)}</div>
            </div>
            <button onClick={() => retirer(l.cle)} title="Retirer du quai" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8' }}><X size={16} /></button>
          </div>
        ))}
        {!lots.length && <div style={{ fontSize: '0.8rem', color: '#94a3b8', fontStyle: 'italic', padding: '10px 0' }}>Le quai est vide.</div>}
      </div>
      <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 8, fontSize: '0.85rem', fontWeight: 700, color: '#1e293b' }}>
        {fmtNb(nombre)} élément{nombre > 1 ? 's' : ''} · {fmtTaille(octets)}
      </div>
      {bloque && <div style={{ fontSize: '0.75rem', background: '#fef3c7', color: '#92400e', borderRadius: 8, padding: 8 }}>{bloque}</div>}
      {!confirmer ? (
        <button disabled={!lots.length || encours} onClick={() => setConfirmer(true)} style={{ ...styles.boutonDanger, justifyContent: 'center', opacity: !lots.length || encours ? 0.5 : 1 }}>
          {encours ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} Vider le quai
        </button>
      ) : (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: 8, fontSize: '0.8rem' }}>
          Envoyer {fmtNb(nombre)} élément{nombre > 1 ? 's' : ''} ({fmtTaille(octets)}) vers {destination} ?
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button onClick={lancer} style={styles.boutonDanger}>Oui, vider</button>
            <button onClick={() => setConfirmer(false)} style={styles.bouton}>Annuler</button>
          </div>
        </div>
      )}
      {message && <div style={{ fontSize: '0.8rem', borderRadius: 8, padding: 8, background: message.ok ? '#dcfce7' : '#fee2e2', color: message.ok ? '#166534' : '#991b1b' }}>{message.texte}</div>}
    </div>
  );
}
