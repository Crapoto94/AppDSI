/**
 * Formatage des dates côté affichage (tickets, blocs injectés, mails).
 *
 * Les données restent stockées en ISO (YYYY-MM-DD) — y compris quand elles
 * viennent de RH Studio ou d'un champ texte libre d'un formulaire — mais ne
 * doivent jamais s'afficher telles quelles à un agent : on affiche toujours
 * « 21/12/2026 (lundi) ».
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/;

/** Valeur qui n'est ni vide ni un libellé : une simple date ISO (avec heure éventuelle). */
function isIsoDate(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    return ISO_DATE.test(raw) || ISO_DATE_TIME.test(raw);
}

/**
 * Date ISO → « JJ/MM/AAAA (lundi) ». Toute autre valeur est renvoyée telle
 * quelle (chaîne vide pour null/undefined) : cet utilitaire n'échoue jamais et
 * ne peut donc pas casser un affichage.
 *
 * Le jour de la semaine est calculé en UTC pour rester calé sur la date écrite
 * (une date sans heure ne doit pas glisser d'un jour selon le fuseau du serveur).
 */
function formatDateFr(value) {
    const raw = typeof value === 'string' ? value.trim() : (value == null ? '' : String(value));
    if (!raw) return '';
    const m = raw.match(ISO_DATE) || raw.match(ISO_DATE_TIME);
    if (!m) return raw;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (Number.isNaN(d.getTime())) return raw;
    const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' }).format(d);
    // Une date portée en ISO avec heure nulle (cas des dates saisies sans heure,
    // normalisées par Postgres en 00:00:00) reste une simple date : pas de « 00:00 ».
    const time = m[4] && !(m[4] === '00' && m[5] === '00') ? ` ${m[4]}:${m[5]}` : '';
    return `${m[3]}/${m[2]}/${m[1]} (${weekday})${time}`;
}

module.exports = { formatDateFr, isIsoDate };
