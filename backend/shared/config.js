/**
 * Shared configuration for the backend.
 * In a real production environment, these should be moved to environment variables (.env).
 */
module.exports = {
    SECRET_KEY: process.env.JWT_SECRET || 'votre_cle_secrete_ici',
    // Anciennes valeurs de JWT_SECRET (séparées par des virgules), utilisées
    // UNIQUEMENT pour relire les secrets chiffrés au repos avant un changement
    // de JWT_SECRET (mot de passe Alfresco, comptes carto, certificats parapheur).
    // Jamais pour signer ni vérifier un jeton de session.
    PREVIOUS_SECRET_KEYS: String(process.env.JWT_SECRET_PREVIOUS || '')
        .split(',').map((s) => s.trim()).filter((s) => s && s !== process.env.JWT_SECRET),
    PORT: process.env.PORT || 3001,
    FOLDERS: ['uploads', 'file_commandes', 'file_factures', 'file_certif', 'magapp_img', 'file_telecom', 'file_reunions', 'logs']
};
