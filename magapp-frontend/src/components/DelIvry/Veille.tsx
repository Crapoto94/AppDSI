import { useEffect, useRef } from 'react';
import { agent, api, type EtatAgent } from './commun';

// Veille Del-Ivry, montée dans le MagApp même quand Del-Ivry est fermé : quand une analyse longue de l'ordinateur ou
// du lecteur I: se termine (agent local), elle demande au serveur une notification (cloche du MagApp).
// Le serveur n'en crée qu'une par analyse, même si plusieurs onglets la signalent. Les analyses de la boîte mail
// sont signalées directement par le serveur.
const ANALYSE_LONGUE_S = 45;
interface EtatAnalyse { etat: string; debut?: number; duree?: number; vigilances?: number | null; sensibles?: number | null }

export default function Veille() {
  const signalees = useRef(new Set<string>());
  useEffect(() => {
    let arret = false;
    const tour = async () => {
      let e: EtatAgent;
      try { e = await agent<EtatAgent>('/etat'); } catch { return; } // pas d'agent sur ce poste : rien à surveiller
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
