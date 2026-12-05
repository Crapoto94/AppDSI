import { useMemo, useState } from 'react';
import { useCarto, input, TypeIcon } from './shared';
import type { Obj } from './shared';

/** Champ de recherche d'un objet de la cartographie, restreint à certains types. */
export default function ObjectPicker({ types, value, onChange, placeholder, exclude = [] }: { types?: string[]; value: number | null; onChange: (o: Obj | null) => void; placeholder?: string; exclude?: number[] }) {
  const { graph, typeOf } = useCarto();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const selected = value ? graph.byId.get(value) : null;
  const options = useMemo(() => {
    const s = q.trim().toLowerCase();
    return graph.g.objects.filter((o) => !o.archived && (!types || types.includes(o.type)) && !exclude.includes(o.id) && (!s || o.name.toLowerCase().includes(s))).slice(0, 60);
  }, [q, types, graph, exclude]);

  return (
    <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
      <input value={open ? q : selected ? selected.name : q} placeholder={placeholder || 'Rechercher…'}
        onFocus={() => { setOpen(true); setQ(''); }} onBlur={() => setTimeout(() => setOpen(false), 180)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); if (!e.target.value) onChange(null); }}
        style={{ ...input, width: '100%', boxSizing: 'border-box' }} />
      {open && (
        <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 60, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, maxHeight: 260, overflowY: 'auto', boxShadow: '0 8px 20px rgba(15,23,42,.12)' }}>
          {options.map((o) => {
            const t = typeOf(o.type);
            return (
              <button key={o.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(o); setOpen(false); setQ(''); }}
                style={{ display: 'flex', width: '100%', gap: 6, alignItems: 'center', border: 'none', background: '#fff', padding: '6px 10px', cursor: 'pointer', textAlign: 'left', fontSize: 12.5 }}>
                <TypeIcon name={t?.icon} color={t?.color} size={12} /><span style={{ flex: 1 }}>{o.name}</span>
                {(!types || types.length > 1) && <span style={{ fontSize: 10.5, color: '#94a3b8' }}>{t?.label}</span>}
              </button>
            );
          })}
          {!options.length && <div style={{ padding: 10, fontSize: 12, color: '#94a3b8' }}>Aucun résultat</div>}
        </div>
      )}
    </div>
  );
}
