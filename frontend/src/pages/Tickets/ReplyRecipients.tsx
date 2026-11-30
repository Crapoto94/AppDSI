import React, { useEffect, useRef, useState } from 'react';

// Sélecteur de destinataires partagé entre la zone de réponse (modes e-mail et
// résolution) et la modale de résolution : le demandeur est coché par défaut
// mais peut être décoché ; les techniciens et observateurs sont des copies
// optionnelles.
interface Observer {
  email?: string;
  login?: string;
  username?: string;
  name?: string;
}

interface Props {
  requesterEmail?: string;
  ccRequester: boolean;
  onCcRequesterChange: (checked: boolean) => void;
  techniciansCount: number;
  observers: Observer[];
  ccTechnicians: boolean;
  onCcTechniciansChange: (checked: boolean) => void;
  ccObservers: boolean;
  onCcObserversChange: (checked: boolean) => void;
  compact?: boolean;
}

export default function ReplyRecipients({
  requesterEmail,
  ccRequester,
  onCcRequesterChange,
  techniciansCount,
  observers,
  ccTechnicians,
  onCcTechniciansChange,
  ccObservers,
  onCcObserversChange,
  compact = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Le demandeur compte s'il est coché ; les copies cochées s'ajoutent.
  const selectedCount = (ccRequester ? 1 : 0)
    + (ccTechnicians && techniciansCount > 0 ? techniciansCount : 0)
    + (ccObservers ? observers.length : 0);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [open]);

  return (
    <div ref={menuRef} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setOpen(o => !o)}
        title={compact ? `${selectedCount} destinataire${selectedCount > 1 ? 's' : ''} sélectionné${selectedCount > 1 ? 's' : ''}` : undefined}
        style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', background: '#fff', border: '1px solid #e4e4e7', borderRadius: 7, fontSize: 11, cursor: 'pointer', color: '#71717a', whiteSpace: 'nowrap' }}>
        {compact ? (
          <span>Destinataires ({selectedCount})</span>
        ) : (
          <span>Destinataires :</span>
        )}
        {!compact && (<>
          <span style={{ fontWeight: ccRequester ? 700 : 400, color: ccRequester ? '#1d4ed8' : '#a1a1aa' }}>Demandeur</span>
          <span>-</span>
          <span style={{ fontWeight: ccTechnicians ? 700 : 400, color: ccTechnicians ? '#1d4ed8' : '#a1a1aa' }}>Techniciens : {techniciansCount}</span>
          <span>-</span>
          <span style={{ fontWeight: ccObservers ? 700 : 400, color: ccObservers ? '#1d4ed8' : '#a1a1aa' }}>Observateurs : {observers.length}</span>
        </>)}
        <span style={{ fontSize: 9 }}>▾</span>
      </button>
      {open && (
        <div style={{ position: 'absolute', bottom: 'calc(100% + 6px)', right: 0, zIndex: 60, background: '#fff', border: '1px solid #e4e4e7', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: 6, minWidth: 240 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '5px 6px', color: '#3f3f46', cursor: 'pointer' }}>
            <input type="checkbox" checked={ccRequester} onChange={e => onCcRequesterChange(e.target.checked)} />
            Demandeur {requesterEmail ? <span style={{ fontSize: 10, color: '#a1a1aa' }}>({requesterEmail})</span> : <span style={{ fontSize: 10, color: '#dc2626' }}>(aucun email)</span>}
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '5px 6px', color: techniciansCount ? '#3f3f46' : '#c4c4c8', cursor: techniciansCount ? 'pointer' : 'default' }}>
            <input type="checkbox" disabled={!techniciansCount} checked={ccTechnicians} onChange={e => onCcTechniciansChange(e.target.checked)} />
            Techniciens assignés ({techniciansCount})
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '5px 6px', color: observers.length ? '#3f3f46' : '#c4c4c8', cursor: observers.length ? 'pointer' : 'default' }}>
            <input type="checkbox" disabled={!observers.length} checked={ccObservers} onChange={e => onCcObserversChange(e.target.checked)} />
            Observateurs ({observers.length})
          </label>
        </div>
      )}
    </div>
  );
}
