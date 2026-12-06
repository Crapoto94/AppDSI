import { type ReactNode } from 'react';
import { HelpCircle, Brush, ShieldAlert, Monitor, Mail, Server, Container, Lock, Bell, Sparkles, Info } from 'lucide-react';
import { styles, NIVEAUX } from './commun';
import type { VueDelIvry } from './Tableau';

// Aide de Del-Ivry : à quoi sert l'outil, comment il marche, ce qu'il fait (et ne fait pas) des données de l'agent.

function Bloc({ icone, titre, children }: { icone: ReactNode; titre: string; children: ReactNode }) {
  return (
    <div style={styles.carte}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>{icone}{titre}</div>
      <div style={{ fontSize: '0.85rem', color: '#334155', lineHeight: 1.6 }}>{children}</div>
    </div>
  );
}

const QUESTIONS: [string, string][] = [
  ['Est-ce que Del-Ivry supprime mes fichiers ou mes messages ?', "Non, jamais tout seul. Vous choisissez ce qui part sur le quai de déchargement, puis vous le videz vous-même. Les fichiers du poste vont dans la corbeille de Windows, ceux de I: dans I:\\Quai de déchargement, les messages dans « Éléments supprimés ». Tout reste récupérable."],
  ['Mes documents sont-ils envoyés à la DSI ?', "Non. Les fichiers de votre ordinateur et de I: sont lus sur votre poste, par l'agent Del-Ivry. Seul un bilan chiffré (nombre de documents à surveiller par type, sans nom de fichier ni contenu) est remonté pour le suivi du parc. Votre boîte mail est lue par le serveur AppDSI, uniquement pour vous ; seuls la date et les compteurs de la dernière analyse sont conservés."],
  ['Un document est signalé « Sensible » à tort : pourquoi ?', "Cliquez sur l'icône (i) à côté des tags : elle explique ce qui a été trouvé (par exemple des termes de santé près du nom d'une personne). Del-Ivry ne lit pas le sens des phrases : il repère des indices. Ouvrez le document pour juger vous-même ; s'il ne contient rien de personnel, laissez-le."],
  ['Des fichiers OneDrive vont-ils être téléchargés ?', "Non. Les fichiers OneDrive « en ligne seulement » sont comptés mais jamais ouverts, pour ne rien télécharger."],
  ["L'analyse est longue, dois-je attendre ?", "Non. Elle se fait en arrière-plan : vous pouvez fermer Del-Ivry et continuer à travailler. La cloche du MagApp vous prévient quand c'est prêt. Le résultat reste disponible, même après un redémarrage du poste."],
  ['Que faire d\'un document qui contient des données sensibles ?', "Si vous n'en avez plus besoin : posez-le sur le quai et videz-le. Si vous en avez besoin : rangez-le dans un espace partagé protégé de votre service plutôt que sur votre poste ou dans votre boîte mail, et ne le gardez que le temps nécessaire. En cas de doute, contactez le délégué à la protection des données (DPO)."],
];

export default function Aide({ aller }: { aller: (v: VueDelIvry) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1100 }}>
      <div style={{ ...styles.carte, padding: 22, background: 'linear-gradient(135deg,#f0f9ff,#fff)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}><HelpCircle size={22} color="#0078a4" /><div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#0f172a' }}>À quoi sert Del-Ivry ?</div></div>
        <div style={{ fontSize: '0.92rem', color: '#1e293b', lineHeight: 1.6 }}>
          Del-Ivry aide chaque agent à <b>faire le ménage dans ses données</b> <i>et</i> à <b>repérer les données sensibles</b> qu'il conserve
          sur ses espaces personnels : son <b>ordinateur</b>, sa <b>boîte mail</b> et son <b>espace individuel sur le serveur</b> (lecteur I:).
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 12, marginTop: 14 }}>
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0f172a' }}><Brush size={18} color="#0078a4" /> Faire le ménage</div>
            <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: 4 }}>
              Une carte montre ce qui prend de la place : dossiers, types de fichiers, gros fichiers, doublons, vieux messages, expéditeurs.
              Vous libérez de l'espace et retrouvez plus facilement vos documents utiles.
            </div>
          </div>
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0f172a' }}><ShieldAlert size={18} color="#b91c1c" /> Repérer les données sensibles (RGPD)</div>
            <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: 4 }}>
              Del-Ivry lit vos documents et messages pour signaler les RIB, cartes bancaires, n° de sécurité sociale, données de santé ou d'opinion
              concernant une personne, mots de passe écrits en clair et listes de personnes. Le RGPD demande de ne garder ces données que si c'est nécessaire, et dans un endroit protégé.
            </div>
          </div>
        </div>
        <button onClick={() => aller('assistant')} style={{ ...styles.boutonPrimaire, marginTop: 14 }}><Sparkles size={15} /> Commencer avec l'assistant</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 14 }}>
        <Bloc icone={<Sparkles size={18} color="#0078a4" />} titre="Comment ça marche">
          <ol style={{ margin: 0, paddingLeft: 18 }}>
            <li><b>Analysez</b> : choisissez ce que vous voulez faire et où (assistant ou menu de gauche).</li>
            <li><b>Regardez</b> : la carte, les gros fichiers, les doublons, les documents signalés. L'icône (i) explique chaque signalement ; « Ouvrir » et « Dossier » vous montrent le fichier.</li>
            <li><b>Déchargez</b> : posez ce qui ne sert plus sur le quai, vérifiez, puis videz le quai.</li>
            <li><b>Suivez</b> : le tableau de bord garde les chiffres et la date de vos dernières analyses.</li>
          </ol>
        </Bloc>
        <Bloc icone={<Info size={18} color="#0078a4" />} titre="Où Del-Ivry regarde">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 8 }}><Monitor size={16} color="#7c3aed" style={{ flexShrink: 0, marginTop: 3 }} /><span><b>Mon ordinateur</b> : le disque C:. Les fichiers du système et des logiciels sont mis à part (mode expert) pour ne pas être jetés par erreur.</span></div>
            <div style={{ display: 'flex', gap: 8 }}><Mail size={16} color="#0078a4" style={{ flexShrink: 0, marginTop: 3 }} /><span><b>Ma boîte mail</b> : vos messages et pièces jointes Microsoft 365, uniquement votre boîte.</span></div>
            <div style={{ display: 'flex', gap: 8 }}><Server size={16} color="#16a34a" style={{ flexShrink: 0, marginTop: 3 }} /><span><b>Mon espace individuel sur le serveur</b> : votre lecteur réseau I:.</span></div>
          </div>
        </Bloc>
        <Bloc icone={<ShieldAlert size={18} color="#b91c1c" />} titre="Les niveaux de vigilance">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {([[3, 'données bancaires, n° de sécurité sociale, santé ou opinions concernant une personne, mots de passe : à supprimer ou à ranger dans un espace protégé.'],
               [2, 'listes de personnes avec des informations personnelles (naissance, situation…) : à garder seulement le temps nécessaire.'],
               [1, "indices plus faibles (un sujet de santé en général, beaucoup d'adresses mail…) : à vérifier."]] as [number, string][]).map(([n, t]) => (
              <div key={n}><span style={{ background: NIVEAUX[n].fond, color: NIVEAUX[n].couleur, fontWeight: 700, fontSize: '0.72rem', padding: '1px 7px', borderRadius: 999, marginRight: 6 }}>{NIVEAUX[n].label}</span>{t}</div>
            ))}
          </div>
        </Bloc>
        <Bloc icone={<Container size={18} color="#475569" />} titre="Le quai de déchargement">
          Rien n'est supprimé directement. Ce que vous posez sur le quai part seulement quand vous le videz, et reste récupérable :
          corbeille de Windows (ordinateur), <i>I:\Quai de déchargement</i> (lecteur I:), « Éléments supprimés » (boîte mail).
          Le menu « Afficher le quai » vous y emmène.
        </Bloc>
        <Bloc icone={<Lock size={18} color="#0f5f80" />} titre="Vos données restent chez vous">
          Les fichiers sont lus sur votre poste et n'en sortent pas. Del-Ivry ne garde jamais les valeurs trouvées (un IBAN, un numéro…) :
          seulement le nom du document et la raison du signalement, visibles par vous seul.
        </Bloc>
        <Bloc icone={<Bell size={18} color="#d97706" />} titre="Analyses longues">
          Une analyse complète prend de quelques minutes à une vingtaine de minutes. Elle se fait en arrière-plan ; la cloche du MagApp vous prévient quand elle est prête.
        </Bloc>
      </div>

      <div style={styles.carte}>
        <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>Questions fréquentes</div>
        {QUESTIONS.map(([q, r]) => (
          <details key={q} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: '0.86rem', color: '#1e293b' }}>{q}</summary>
            <div style={{ fontSize: '0.84rem', color: '#475569', marginTop: 6, lineHeight: 1.55 }}>{r}</div>
          </details>
        ))}
      </div>
    </div>
  );
}
