/**
 * Portails publics : règles pures (sans base ni réseau), testées par scripts/test-portails-publics.js.
 */
'use strict';
const net = require('net');

// Métropole et outre-mer (mêmes codes que le socle VibeCore).
const FRANCE = ['FR', 'GP', 'MQ', 'GF', 'RE', 'YT', 'PM', 'BL', 'MF', 'WF', 'PF', 'NC', 'TF'];
const MESSAGE = 'Ce service est réservé aux connexions depuis la France. Si vous utilisez un VPN, désactivez-le puis réessayez. / This service is only available from France. If you are using a VPN, please turn it off and try again.';
/** Réglages renvoyés à la page du chat pour une adresse refusée : elle affiche ce titre, même avec un relais DMZ ancien. Aucune donnée réelle. */
const CHAT_REFUSE = {
    live_enabled: false, emergency_available: false, acces_refuse: true, closing_message: MESSAGE,
    chat_name: 'Service non accessible depuis l’étranger / Service not available outside France', chat_logo: '🌍',
};

// etranger : accès hors de France autorisé ? Valeur de départ, modifiable dans /admin/portails-publics.
// hote : adresse publique reconnue par le backend. Les autres portails sont annoncés par le relais de la DMZ (/verifier/:code).
const PORTAILS = [
    { code: 'chat', libelle: 'Chat du support', adresse: 'https://chat.ivry94.fr', hote: 'chat.ivry94.fr', etranger: false },
    { code: 'mcp', libelle: 'Serveur MCP (assistants IA)', adresse: 'https://chat.ivry94.fr/mcp', etranger: true },
    { code: 'supext', libelle: 'Supervision externe', adresse: 'https://chat.ivry94.fr/supext', etranger: true },
    { code: 'parapheur', libelle: 'Parapheur (signature et vérification)', adresse: 'https://parapheur.ivry94.fr', hote: 'parapheur.ivry94.fr', etranger: true },
];

const normaliser = (ip) => {
    let v = String(ip || '').trim().replace(/^\[|\]$/g, '');
    if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(v)) v = v.split(':')[0];
    const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (m) v = m[1];
    return net.isIP(v) ? v.toLowerCase() : null;
};

/** Adresse d'internet ? Les adresses internes (Ville, relais) ne sont jamais refusées. */
function publique(ip) {
    const v = normaliser(ip);
    if (!v) return false;
    if (net.isIPv4(v)) {
        const [a, b] = v.split('.').map(Number);
        return !(a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
            || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127));
    }
    return !(v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v));
}

/**
 * Adresse de la personne : la dernière adresse d'internet de X-Forwarded-For. Les relais ajoutent à droite ; ce qui est plus à
 * gauche vient du client et peut être inventé.
 */
function ipCliente(xff, distante) {
    const liste = String(xff || '').split(',').map(normaliser).filter(Boolean);
    for (let i = liste.length - 1; i >= 0; i--) if (publique(liste[i])) return liste[i];
    return normaliser(distante);
}

const hotes = (v) => String(v || '').split(',').map((h) => h.trim().toLowerCase().replace(/:\d+$/, '')).filter(Boolean);
/** Portail visé, d'après l'adresse demandée (Host, ou X-Forwarded-Host posé par le relais). null : accès interne. */
function portailDe(headers = {}) {
    const h = [...hotes(headers.host), ...hotes(headers['x-forwarded-host'])];
    return PORTAILS.find((p) => p.hote && h.includes(p.hote))?.code || null;
}

/** Refuser ? Pays inconnu (service de l'API Ville muet, droit absent) : on laisse passer, et l'écran d'administration le signale. */
const refuser = ({ ip, pays, etranger }) => !etranger && publique(ip) && Boolean(pays) && !FRANCE.includes(pays);

module.exports = { CHAT_REFUSE, FRANCE, MESSAGE, PORTAILS, normaliser, publique, ipCliente, portailDe, refuser };
