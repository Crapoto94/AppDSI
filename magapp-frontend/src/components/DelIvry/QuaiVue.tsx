import { useState, type ReactNode } from 'react';
import { Container, Trash2, FolderOpen, Mail, ExternalLink } from 'lucide-react';
import { agent, styles, type EtatAgent } from './commun';

// « Afficher le quai » : où est parti ce qui a été déchargé, et comment le récupérer.
export default function QuaiVue({ local }: { local: EtatAgent | null }) {
  const [avis, setAvis] = useState('');
  const afficher = async (cible: 'poste' | 'i') => {
    setAvis('');
    try {
      const r = await agent<{ ok: boolean; ou: string; vide?: boolean }>('/quai/afficher', { cible });
      setAvis(r.ok ? `Ouverture de ${r.ou} dans l'Explorateur.` : `Rien n'a encore été déchargé sur ce lecteur (${r.ou} n'existe pas).`);
    } catch (x) { setAvis((x as Error).message); }
  };
  const iPresent = !!local?.cibles?.i?.present;
  const carte = (icone: ReactNode, titre: string, texte: string, bouton: ReactNode) => (
    <div style={{ ...styles.carte, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#1e293b' }}>{icone}{titre}</div>
      <div style={{ fontSize: '0.82rem', color: '#475569', flex: 1 }}>{texte}</div>
      {bouton}
    </div>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={styles.carte}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: '1.05rem', color: '#0f172a', marginBottom: 6 }}><Container size={20} color="#0078a4" /> Le quai de déchargement</div>
        <div style={{ fontSize: '0.85rem', color: '#475569', lineHeight: 1.5 }}>
          Rien n'est supprimé directement. Dans chaque analyse, vous posez sur le quai ce que vous voulez jeter, vous vérifiez, puis vous le videz.
          Ce qui est en attente sur le quai reste affiché dans l'écran de l'analyse (colonne de droite) tant que Del-Ivry est ouvert.
          Une fois le quai vidé, tout reste <b>récupérable</b> aux endroits ci-dessous.
        </div>
      </div>
      {avis && <div style={{ fontSize: '0.82rem', background: '#e0f2fe', borderRadius: 8, padding: '8px 12px', color: '#0f172a' }}>{avis}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 14 }}>
        {carte(<Trash2 size={18} color="#7c3aed" />, 'Fichiers de mon ordinateur', 'Ils sont dans la corbeille de Windows : clic droit sur un fichier, « Restaurer », pour le remettre à sa place.',
          <button disabled={!local} onClick={() => afficher('poste')} style={{ ...styles.bouton, justifyContent: 'center', opacity: local ? 1 : 0.5 }}><Trash2 size={15} /> Afficher la corbeille</button>)}
        {carte(<FolderOpen size={18} color="#16a34a" />, 'Fichiers de mon lecteur I:', 'Le lecteur réseau n\'a pas de corbeille : les fichiers sont rangés dans I:\\Quai de déchargement, dossier du jour, avec leur arborescence d\'origine.',
          <button disabled={!local || !iPresent} onClick={() => afficher('i')} style={{ ...styles.bouton, justifyContent: 'center', opacity: local && iPresent ? 1 : 0.5 }}><FolderOpen size={15} /> Afficher I:\Quai de déchargement</button>)}
        {carte(<Mail size={18} color="#0078a4" />, 'Messages de ma boîte mail', 'Ils sont dans « Éléments supprimés » : faites-les glisser vers un dossier pour les récupérer.',
          <a href="https://outlook.office.com/mail/deleteditems" target="_blank" rel="noopener noreferrer" style={{ ...styles.bouton, justifyContent: 'center', textDecoration: 'none' }}><ExternalLink size={15} /> Ouvrir « Éléments supprimés »</a>)}
      </div>
    </div>
  );
}
