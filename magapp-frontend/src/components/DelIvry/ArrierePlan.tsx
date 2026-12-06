import { BellRing } from 'lucide-react';

/** Analyse longue : l'agent peut fermer Del-Ivry, il sera prévenu dans le MagApp (cloche) quand ce sera prêt. */
export default function ArrierePlan({ duree }: { duree?: string }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', textAlign: 'left', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', borderRadius: 12, padding: '10px 14px', margin: '14px auto 0', maxWidth: 620, fontSize: 13 }}>
      <BellRing size={18} style={{ flexShrink: 0, marginTop: 1 }} />
      <div>
        <b>L'analyse se fait en arrière-plan{duree ? ` (${duree})` : ''}.</b> Vous pouvez fermer Del-Ivry et continuer à travailler :
        vous recevrez une notification dans le MagApp (cloche en haut de la page) quand ce sera prêt.
      </div>
    </div>
  );
}
