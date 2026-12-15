/**
 * Chiffrement applicatif au repos (AES-256-GCM).
 *
 * La clé est dérivée du secret de l'application et d'un « usage » (ged, …),
 * de sorte qu'un contenu chiffré pour un usage ne se déchiffre pas pour un
 * autre. Format : iv.tag.contenu (base64). Un contenu illisible ou altéré
 * donne une chaîne vide, jamais une exception.
 *
 * Porté depuis c:\dev\delib\backend\src\shared\secretbox.js.
 */
const crypto = require('crypto');

function deriveKey(secret, usage) {
    return crypto.createHash('sha256').update(`${secret}:${usage}`).digest();
}

function openWith(key, s) {
    const [iv, tag, enc] = String(s).split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

/**
 * @param {string} secret   secret courant (chiffre et déchiffre)
 * @param {string} usage    usage (ged, carto-comptes…)
 * @param {string[]} [previousSecrets] anciens secrets, pour déchiffrer seulement
 *        (les contenus chiffrés avant un changement de JWT_SECRET).
 */
function createSecretBox(secret, usage, previousSecrets = []) {
    const key = deriveKey(secret, usage);
    const oldKeys = (previousSecrets || []).filter((p) => p && p !== secret).map((p) => deriveKey(p, usage));
    /** Déchiffre : { ok, texte, ancienneCle } — ancienneCle : à rechiffrer avec la clé courante. */
    function ouvre(s) {
        if (!s) return { ok: false, texte: '', ancienneCle: false };
        try { return { ok: true, texte: openWith(key, s), ancienneCle: false }; } catch { /* clé suivante */ }
        for (const k of oldKeys) {
            try { return { ok: true, texte: openWith(k, s), ancienneCle: true }; } catch { /* clé suivante */ }
        }
        return { ok: false, texte: '', ancienneCle: false };
    }
    return {
        ouvre,
        chiffre(texte) {
            if (texte === null || texte === undefined) return null;
            const iv = crypto.randomBytes(12);
            const c = crypto.createCipheriv('aes-256-gcm', key, iv);
            const enc = Buffer.concat([c.update(String(texte), 'utf8'), c.final()]);
            return `${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${enc.toString('base64')}`;
        },
        dechiffre(s) {
            return ouvre(s).texte;
        },
    };
}

/** Vrai si la valeur ressemble à un secret chiffré par createSecretBox (iv.tag.contenu). */
function looksEncrypted(s) {
    return typeof s === 'string' && /^[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9+/]+={0,2}$/.test(s);
}

module.exports = { createSecretBox, looksEncrypted };
