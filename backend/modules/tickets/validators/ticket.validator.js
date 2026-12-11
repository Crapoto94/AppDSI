// Le magasin d'applications (« Déclarer un incident » et « Faire une demande > Autre
// demande… ») poste le texte libre de l'agent dans `content`, suivi d'un bloc méta
// (demandeur, date, téléphone) qui le rend toujours non vide : un ticket sans description
// passerait donc inaperçu d'un contrôle brut sur `content`. On écarte le bloc méta et les
// balises pour juger du seul texte de l'agent.
// Filet côté serveur : la modale désactive déjà son bouton tant que la description est
// vide, mais un bundle JS encore en cache chez l'agent, ou un appel direct à l'API, ne doit
// pas créer un ticket réduit à ses métadonnées.
function texteLibreMagapp(content) {
    const brut = String(content ?? '');
    const debutMeta = brut.search(/<div[^>]+margin-top:\s*10px/i);
    return (debutMeta === -1 ? brut : brut.slice(0, debutMeta))
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^\s*\[INCIDENT GENERAL\]\s*/i, '')
        .trim();
}

module.exports = {
    validateCreate(data) {
        const errors = [];
        if (!data.title || typeof data.title !== 'string' || data.title.trim().length === 0) {
            errors.push('Le titre est requis');
        }
        if (data.title && data.title.length > 500) {
            errors.push('Le titre ne doit pas dépasser 500 caractères');
        }
        if (data.source === 'magapp' && texteLibreMagapp(data.content).length === 0) {
            errors.push('La description est requise');
        }
        if ((!data.type || data.type === 1 || data.type === '1' || data.type === 'incident') && (!data.requester_phone || typeof data.requester_phone !== 'string' || data.requester_phone.trim().length === 0)) {
            errors.push('Le numéro de téléphone du demandeur est requis');
        }
        if (data.type && ![1, 2, '1', '2', 'incident', 'request'].includes(data.type)) {
            errors.push('Type invalide (1=incident, 2=demande)');
        }
        if (data.priority && (data.priority < 2 || data.priority > 5)) {
            errors.push('Priorité invalide (2-5)');
        }
        if (data.impact && (data.impact < 1 || data.impact > 5)) {
            errors.push('Impact invalide (1-5)');
        }
        if (data.status && (data.status < 1 || data.status > 8)) {
            errors.push('Statut invalide (1-8)');
        }
        return errors;
    },

    validateComment(data) {
        const errors = [];
        if (!data.content || typeof data.content !== 'string' || data.content.trim().length === 0) {
            errors.push('Le contenu du commentaire est requis');
        }
        return errors;
    },
};
