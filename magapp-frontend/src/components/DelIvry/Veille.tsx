import { useEffect, useRef } from 'react';
import { agent, api, type EtatAgent } from './commun';

// Veille Del-Ivry, montée dans le MagApp même quand Del-Ivry est fermé : quand une analyse longue de l'ordinateur ou
// du lecteur I: se termine (agent local), elle demande au serveur une notification (cloche du MagApp).
// Le serveur n'en crée qu'une par analyse, même si plusieurs onglets la signalent. Les analyses de la boîte mail
// sont signalées directement par le serveur. Elle remet aussi au serveur le bilan chiffré de la dernière analyse de
// chaque cible (place, doublons, documents à surveiller par niveau et par type) pour le pilotage DPO / RSSI.
const ANALYSE_LONGUE_S = 45;
interface EtatAnalyse { etat: string; debut?: number; duree?: number; vigilances?: number | null; sensibles?: number | null }

export default function Veille() {
  const signalees = useRef(new Set<string>());
  useEffect(() => {
    let arret = false;
    const tour = async () => {
      let e: EtatAgent;
      try { e = await agent<EtatAgent>('/etat'); } catch { return; } // pas d'agent sur ce poste : rien à surveiller
      // Bilan chiffré de la dernière analyse complète (nombres seulement) : pour le pilotage du DPO et du RSSI.
      for (const cible of ['poste', 'i'] as const) {
        const d = e.cibles?.[cible]?.derniere;
        if (!d?.fin || !e.poste) continue;
        const cle = `bilan:${e.poste}:${cible}:${d.fin}`;
        if (signalees.current.has(cle)) continue;
        try {
          await api('/bilan', { method: 'POST', body: { poste: e.poste, cible, derniere: { ...d, categories: undefined, ages: undefined } } });
          signalees.current.add(cle);
        } catch { /* réessayé au tour suivant */ }
      }
      for (const cible of ['poste', 'i'] as const) {
        if (e.cibles?.[cible]?.analyse !== 'terminé') continue;
        try {
          const a = await agent<EtatAnalyse>(`/analyse?cible=${cible}`);
          if (a.etat !== 'terminé' || !a.debut || (a.duree || 0) < ANALYSE_LONGUE_S) continue;
          const cle = `${cible}:${a.debut}`;
          if (signalees.current.has(cle)) continue;
          signalees.current.add(cle);
          await api('/notifier', { method: 'POST', body: { cible, debut: a.debut, vigilances: a.vigilances || 0, sensibles: a.sensibles || 0 } });
        } catch { /* réessayé au tour suivant si l'appel a échoué */ }
      }
    };
    tour();
    const t = setInterval(() => { if (!arret) tour(); }, 20000);
    return () => { arret = true; clearInterval(t); };
  }, []);
  return null;
}
