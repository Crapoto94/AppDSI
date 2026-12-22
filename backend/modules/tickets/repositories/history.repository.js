const { pgDb } = require('../../../shared/database');

// Heure suivie d'un fuseau : '…13:14:34Z', '…13:14:34.123+00', '…13:14+01:00'.
// L'heure est exigée : sans elle, une date seule ('2026-12-02') passerait pour '-02'.
const AVEC_FUSEAU = /\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/;

module.exports = {
    async findByTicket(ticketId) {
        // Résolution du nom par USERNAME (fiable) ; repli sur l'id-join pour l'historique
        // antérieur (lignes sans username) — imparfait mais conservé tel quel.
        return pgDb.all(`
            SELECT h.*,
                   COALESCE(un.displayName, uid.displayName, h.username) AS user_name
            FROM hub_tickets.ticket_history h
            LEFT JOIN hub.users un ON LOWER(un.username) = LOWER(h.username)
            LEFT JOIN hub.users uid ON h.username IS NULL AND h.user_id = uid.id
            WHERE h.ticket_id = $1
            ORDER BY h.created_at ASC
        `, [ticketId]);
    },

    // createdAt (optionnel) : horodatage explicite de l'événement. created_at est un
    // `timestamptz` (instant exact) et la session PostgreSQL est en UTC. Accepté :
    //  - un Date → envoyé en ISO UTC ;
    //  - une chaîne AVEC fuseau ('…Z', '…+00', '…+01:00') → telle quelle ;
    //  - une chaîne SANS fuseau ('2026-12-02 13:14:34', ex. toParisSql() ou date_solved)
    //    → lue comme heure de Paris, convention des colonnes naïves de l'application.
    // Jamais de valeur naïve envoyée brute : elle serait prise pour de l'UTC (+1 h l'hiver,
    // +2 h l'été — résolutions décalées du 18/11 au 22/12/2026, cf. ticket #46162).
    // Utilisé par la résolution (aligné sur date_solved) et par la clôture
    // automatique rétroactive, qui date l'événement du jour où la clôture aurait dû
    // avoir lieu.
    // metadata (optionnel) : objet libre rangé dans la colonne JSONB du même nom, pour
    // les détails qui n'ont pas de colonne dédiée (ex. personne appelée et numéro
    // composé lors du traçage d'un appel). vide = on ne touche pas à la colonne, sinon
    // elle recevrait NULL au lieu de son '{}' par défaut.
    async log(ticketId, userId, action, fieldName, oldValue, newValue, comment = null, username = null, createdAt = null, metadata = null) {
        const colonnes = ['ticket_id', 'user_id', 'username', 'action', 'field_name', 'old_value', 'new_value', 'comment'];
        const valeurs = [ticketId, userId, username, action, fieldName, oldValue, newValue, comment];
        const expressions = valeurs.map((_, i) => `$${i + 1}`);
        if (createdAt) {
            // pgDb inline les Date en heure LOCALE du serveur SANS fuseau ('2026-12-02 13:14:34') :
            // bon pour les colonnes naïves (date_solved…), faux pour ce timestamptz. D'où l'ISO UTC.
            const valeur = createdAt instanceof Date ? createdAt.toISOString() : String(createdAt).trim();
            colonnes.push('created_at');
            valeurs.push(valeur);
            const n = valeurs.length;
            expressions.push(AVEC_FUSEAU.test(valeur)
                ? `$${n}`
                : `($${n}::timestamp AT TIME ZONE 'Europe/Paris')`);
        }
        const meta = metadata && Object.keys(metadata).length ? JSON.stringify(metadata) : null;
        if (meta) { colonnes.push('metadata'); valeurs.push(meta); expressions.push(`$${valeurs.length}`); }
        await pgDb.run(`
            INSERT INTO hub_tickets.ticket_history
                (${colonnes.join(', ')})
            VALUES (${expressions.join(', ')})
        `, valeurs);
    },
};
