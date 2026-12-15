const { pgDb } = require('../../../shared/database');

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
    // `timestamptz` (instant exact) : on accepte un Date ou un ISO UTC, jamais un
    // timestamp naïf (qui serait interprété dans le fuseau du serveur).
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
        if (createdAt) { colonnes.push('created_at'); valeurs.push(createdAt); }
        const meta = metadata && Object.keys(metadata).length ? JSON.stringify(metadata) : null;
        if (meta) { colonnes.push('metadata'); valeurs.push(meta); }
        await pgDb.run(`
            INSERT INTO hub_tickets.ticket_history
                (${colonnes.join(', ')})
            VALUES (${valeurs.map((_, i) => `$${i + 1}`).join(', ')})
        `, valeurs);
    },
};
