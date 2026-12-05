import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { Car, Check, Copy, ExternalLink, Hourglass, Info, X } from 'lucide-react';

/**
 * Mario Kart 64 multijoueur des pauses de réunion.
 *
 * Le jeu (MarioKart64JS) est un jeu web autonome qui gère lui-même sa partie
 * en ligne : chaque joueur l'ouvre sur son propre écran, choisit « 2P / 3P /
 * 4P GAME » puis rejoint la même course. On ne peut pas l'afficher dans une
 * iframe (le site interdit l'intégration) : on l'ouvre donc dans un nouvel
 * onglet, en gardant la réunion ouverte derrière.
 */

const GAME_URL = 'https://mk64js.gokart.games/play';
const PLAYER_COUNTS = [2, 3, 4] as const;

export default function MarioKartPause({
    playerName, allowed = true, onClose,
}: {
    playerName: string;
    allowed?: boolean;
    onClose: () => void;
}) {
    const [players, setPlayers] = useState<number>(2);
    const [copied, setCopied] = useState(false);

    const invite = useMemo(() => (
        `Pause Mario Kart 64 — ${players} joueurs.\n` +
        `Ouvre ${GAME_URL}, choisis « ${players}P GAME » puis « VS ».\n` +
        `La course démarre 15 s après le premier joueur : lance-toi en même temps que les autres.`
    ), [players]);

    const open = () => window.open(GAME_URL, 'mariokart64', 'noopener,noreferrer');

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(invite);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch {
            window.prompt('Copiez ce message pour les autres joueurs :', invite);
        }
    };

    return (
        <div className="rsv-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="rsv-modal" style={{ maxWidth: 660, width: 'min(98vw, 660px)' }}>
                <div className="rsv-modal-head" style={{ background: 'linear-gradient(135deg,#fef2f2,#fee2e2)' }}>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#991b1b', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Car size={18} /> Pause — Mario Kart 64 multijoueur
                    </h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#991b1b' }}><X size={18} /></button>
                </div>
                <div className="rsv-modal-body" style={{ display: 'grid', gap: 14 }}>
                    {!allowed ? (
                        <div style={{ display: 'grid', gap: 10, justifyItems: 'center', padding: '2rem', color: '#64748b', textAlign: 'center' }}>
                            <Hourglass size={40} color="#f59e0b" />
                            Attendez que le maître du temps mette la réunion sur la pause.
                        </div>
                    ) : (
                        <>
                            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '.85rem 1rem' }}>
                                <Info size={20} color="#0ea5e9" style={{ flex: '0 0 auto', marginTop: 1 }} />
                                <div style={{ fontSize: '.85rem', color: '#475569', lineHeight: 1.55 }}>
                                    Chacun joue sur <b>son propre écran</b>. Le jeu s'ouvre dans un nouvel onglet :
                                    gardez cette fenêtre ouverte pour le reste de la réunion.
                                </div>
                            </div>

                            <div>
                                <div style={{ fontSize: '.78rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
                                    Nombre de joueurs (à choisir à l'identique pour tout le monde)
                                </div>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {PLAYER_COUNTS.map(n => (
                                        <button key={n} onClick={() => setPlayers(n)}
                                            style={{
                                                flex: 1, padding: '.55rem', borderRadius: 9, cursor: 'pointer', fontWeight: 800,
                                                border: players === n ? '2px solid #dc2626' : '1.5px solid #e2e8f0',
                                                background: players === n ? '#fef2f2' : '#fff',
                                                color: players === n ? '#991b1b' : '#475569',
                                            }}>
                                            {n} joueurs
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <ol style={{ margin: 0, paddingLeft: 20, color: '#475569', fontSize: '.84rem', lineHeight: 1.65 }}>
                                <li>Tout le monde clique sur <b>« Ouvrir le jeu »</b> au même moment.</li>
                                <li>Sur l'écran de sélection, choisissez <b>« {players}P GAME »</b> (mode en ligne).</li>
                                <li>Prenez un personnage : la course se lance <b>15 s après le premier joueur</b>.</li>
                            </ol>

                            <div style={{ fontSize: '.76rem', color: '#94a3b8', lineHeight: 1.5 }}>
                                Jeu fan-made hébergé sur <b>mk64js.gokart.games</b> : une connexion Internet est nécessaire.
                                Mario Kart 64 © Nintendo. Les résultats ne sont pas enregistrés dans le classement des pauses.
                            </div>

                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                <button onClick={open} style={primaryBtn}>
                                    <ExternalLink size={16} /> Ouvrir le jeu
                                </button>
                                <button onClick={copy} style={secondaryBtn}>
                                    {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Invitation copiée' : 'Copier l\'invitation'}
                                </button>
                            </div>
                            <div style={{ fontSize: '.72rem', color: '#94a3b8' }}>
                                Joueur : <b>{playerName}</b>. Si l'onglet ne s'ouvre pas, autorisez les fenêtres surgissantes ou utilisez{' '}
                                <a href={GAME_URL} target="_blank" rel="noopener noreferrer" style={{ color: '#2563eb' }}>ce lien direct</a>.
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

const primaryBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 7, padding: '.6rem 1.1rem', borderRadius: 9,
    background: '#dc2626', color: '#fff', border: 'none', fontWeight: 800, cursor: 'pointer', fontSize: '.88rem',
};
const secondaryBtn: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 7, padding: '.6rem 1rem', borderRadius: 9,
    background: '#fff', color: '#334155', border: '1.5px solid #cbd5e1', fontWeight: 700, cursor: 'pointer', fontSize: '.85rem',
};
