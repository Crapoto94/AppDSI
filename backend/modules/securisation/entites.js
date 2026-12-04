/**
 * Entités de la DSI. Les agents viennent du calendrier DSI (hub_calendrier.agents_dsi) : les trois services sont déduits
 * de leur libellé ; les agents rattachés à la direction sont répartis par la table hub_securisation.agents_entites
 * (en base, pour ne mettre aucun nom dans le dépôt).
 */
const ENTITES = [
    { code: 'direction', label: 'Direction' },
    { code: 'rssi', label: 'RSSI et apprenti' },
    { code: 'sysres', label: 'Service système et réseau', service: /INFRASTRUCTURE/i },
    { code: 'support', label: 'Service support', service: /SUPPORT/i },
    { code: 'projets', label: 'Bureau des projets', service: /BUREAU DES PROJETS/i },
    { code: 'ecole', label: 'Équipe école' },
    { code: 'caf', label: 'Cellule administrative et financière' },
    { code: 'cm_gouv', label: 'Chargé de mission com., gouvernance, numérique responsable' },
    { code: 'cm_data', label: 'Chargé de mission data, IA, intégration, interopérabilité' },
];
const CODES = ENTITES.map(e => e.code);

async function loadAgents(db) {
    const { rows } = await db.query(`
        SELECT TRIM(a.nom) AS nom, a.service, e.entite
        FROM hub_calendrier.agents_dsi a
        LEFT JOIN hub_securisation.agents_entites e ON LOWER(e.username) = LOWER(a.username)
        ORDER BY a.nom`);
    return rows
        .map(r => ({ nom: r.nom, entite: r.entite || ENTITES.find(e => e.service && e.service.test(r.service || ''))?.code || null }))
        .filter(a => a.entite);
}

module.exports = { ENTITES, CODES, loadAgents };
