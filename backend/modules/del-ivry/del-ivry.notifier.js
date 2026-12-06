/**
 * Notifications Del-Ivry dans le MagApp (cloche) : « votre analyse est prête ».
 * Même table que les mentions d'AppDSI (hub.user_notifications), une seule notification par analyse (entity_id).
 * Le lien ouvre Del-Ivry directement sur le bon écran (/?delivry=<vue>).
 */
'use strict';
const { pgDb } = require('../../shared/database');

/** Une analyse est « longue » au-delà de ce délai : on prévient l'agent quand elle se termine. */
const ANALYSE_LONGUE_MS = 45000;

async function notifier(username, { cle, vue, titre, texte }) {
    if (!username || !cle) return false;
    try {
        const deja = await pgDb.get(`SELECT 1 FROM hub.user_notifications WHERE username = $1 AND source = 'del-ivry' AND entity_id = $2 LIMIT 1`, [username, cle]);
        if (deja) return false;
        await pgDb.run(
            `INSERT INTO hub.user_notifications (username, type, title, body, link, source, entity_id, actor_username, actor_name)
             VALUES ($1, 'del_ivry', $2, $3, $4, 'del-ivry', $5, NULL, 'Del-Ivry')`,
            [username, String(titre).slice(0, 200), String(texte || '').slice(0, 300), `/?delivry=${encodeURIComponent(vue)}`, cle]);
        return true;
    } catch (e) {
        console.error('[DEL-IVRY] notification :', e.message);
        return false;
    }
}

module.exports = { notifier, ANALYSE_LONGUE_MS };
