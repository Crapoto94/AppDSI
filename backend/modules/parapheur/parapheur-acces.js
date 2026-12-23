// Qui peut lire ou gérer un dossier du parapheur. Avant décembre 2026, tout compte connecté pouvait lire n'importe quel dossier.
// Lecture : la personne qui a créé le dossier, ses signataires, leur délégataire du moment, l'administration, et les agents
// chargés des virements de crédits pour les seuls dossiers de virement. Gestion (relancer, annuler) : création et administration.
const bas = (v) => String(v || '').trim().toLowerCase();
const login = (email) => bas(email).split('@')[0];

/** Même règle d'identité que pour signer : adresse, ou identifiant = début de l'adresse. */
function estSignataire(user, email) {
    const s = bas(email); if (!s) return false;
    const e = bas(user.email); const u = bas(user.username);
    return Boolean((e && e === s) || (u && (u === s || u === login(s))) || (e && login(e) === login(s)));
}

/** deps : { charger(id) → { created_by_username, emails, virement } | null, delegation(delegant, delegataire), virements(user), isAdminLike } */
function creerAcces({ charger, delegation, virements, isAdminLike }) {
    async function acces(id, user) {
        const p = id ? await charger(id) : null;
        if (!p) return { existe: false, lecture: false, gestion: false };
        const oui = { existe: true, lecture: true, gestion: true };
        if (!user) return { existe: true, lecture: false, gestion: false };
        if (isAdminLike(user)) return oui;
        // Un jeton de signataire extérieur ne vaut que pour les routes de signature.
        if (user.scope === 'parapheur_external') return { existe: true, lecture: false, gestion: false };
        if (bas(user.username) && bas(user.username) === bas(p.created_by_username)) return oui;
        let lecture = p.emails.some((e) => estSignataire(user, e));
        if (!lecture && user.email) for (const e of p.emails) if (await delegation(e, user.email)) { lecture = true; break; }
        if (!lecture && p.virement) lecture = Boolean(await virements(user));
        return { existe: true, lecture, gestion: false };
    }
    return acces;
}

module.exports = { creerAcces, estSignataire };
