/**
 * Helpers de dates ouvrées (lundi–vendredi, hors jours fériés).
 *
 * Centralisé ici pour être utilisé à la fois par les formulaires de demande
 * (arrivée d'agent, prêt de matériel…) et par les tâches automatiques créées
 * dans les modules externes. « Jour ouvré » = lundi-vendredi ; les jours fériés
 * ne sont pas encore pris en compte.
 */

/** Date (YYYY-MM-DD) située N jours ouvrés avant `dateStr` (YYYY-MM-DD). */
function businessDayBefore(dateStr, days = 1) {
    if (!dateStr || typeof dateStr !== 'string' || !Number.isFinite(days) || days <= 0) return null;
    const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (Number.isNaN(d.getTime())) return null;
    let remaining = days;
    while (remaining > 0) {
        d.setUTCDate(d.getUTCDate() - 1);
        const dow = d.getUTCDay();
        if (dow !== 0 && dow !== 6) remaining--;
    }
    return d.toISOString().slice(0, 10);
}

/** Raccourci : 1 jour ouvré avant. */
function oneBusinessDayBefore(dateStr) {
    return businessDayBefore(dateStr, 1);
}

/** Date brute YYYY-MM-DD issu d'une réponse de formulaire, ou null. */
function answerDate(value) {
    if (typeof value !== 'string') return null;
    return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

module.exports = { businessDayBefore, oneBusinessDayBefore, answerDate };
