const ldap = require('ldapjs');
const { flattenLDAPEntry, decodeLDAPString } = require('./utils');

// Domaine e-mail de l'organisation (ex. login → login@ivry94.fr)
const EMAIL_DOMAIN = 'ivry94.fr';

/** Échappe les métacaractères LDAP (la valeur est littérale, `*` compris). */
function escapeLdapLiteral(value) {
    return String(value).replace(/[*()\\\x00]/g, '\\$&');
}

/** Échappe les métacaractères LDAP en conservant les `*` (jokers). */
function escapeLdapKeepingWildcards(value) {
    return String(value).replace(/[()\\\x00]/g, '\\$&');
}

/**
 * Variante d'une recherche « tolérante aux accents » : NFD puis joker à la place
 * des diacritiques (« cafe » ↔ « café »), les jokers consécutifs sont fusionnés
 * et le tout est entouré de `*`.
 * Les `*` doivent rester des jokers : les échapper (comportement antérieur) les
 * rendait littéraux, la variante accent-insensible ne pouvait donc jamais
 * correspondre.
 */
function ldapFuzzyPattern(value) {
    const fuzzy = String(value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '*')
        .replace(/\*{2,}/g, '*');
    return `*${escapeLdapKeepingWildcards(fuzzy)}*`.replace(/\*{2,}/g, '*');
}

/**
 * Déduit l'adresse e-mail d'une valeur « usager » qui contient déjà un identifiant
 * suivi d'une ébauche de domaine. Ex. « sotest@IVRY » → « sotest@ivry94.fr ».
 * Renvoie null si la valeur ne contient pas de partie locale exploitable.
 */
function deriveEmailFromUsager(value) {
    if (!value) return null;
    const s = String(value).trim();
    const at = s.indexOf('@');
    if (at <= 0) return null;                       // pas de « @ » ou « @ » en tête
    const domain = s.slice(at + 1).trim().toUpperCase();
    // Domaines connus qui ne correspondent pas à EMAIL_DOMAIN — p. ex. écoles
    if (domain === 'ECOLES') return null;
    const local = s.slice(0, at).trim().toLowerCase().replace(/\s+/g, '');
    if (!local || /[()\\,;:"<>]/.test(local)) return null; // partie locale invalide
    return `${local}@${EMAIL_DOMAIN}`;
}

/**
 * Search for users in AD by query (displayName, sAMAccountName, or cn).
 * La Promise se résout TOUJOURS (jamais reject) et dispose d'un garde-temps dur :
 * une recherche qui n'émet ni `end` ni `error` ne peut plus bloquer l'appelant.
 */
async function searchADUsersByQuery(query, config) {
    return new Promise((resolve) => {
        const results = [];
        const foundUsernames = new Set();
        let settled = false;

        const client = ldap.createClient({
            url: `ldap://${config.host}:${config.port}`,
            connectTimeout: 5000,
            timeout: 5000
        });

        // Résout une seule fois, ferme proprement le client et annule le garde-temps.
        const finish = (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(guard);
            try { client.destroy(); } catch (e) { /* ignore */ }
            resolve(val);
        };

        // Garde-temps global : si rien ne se résout en 10 s, on rend ce qu'on a.
        const guard = setTimeout(() => {
            console.error(`[AD] Timeout sur la recherche « ${query} » — abandon.`);
            finish(results);
        }, 10000);

        client.on('error', (err) => {
            console.error('LDAP Client Error:', err.message);
            finish([]);
        });

        client.bind(config.bind_dn, config.bind_password, (err) => {
            if (err) {
                console.error('LDAP Bind Error:', err.message);
                return finish([]);
            }

            const escaped = escapeLdapLiteral(query);
            // Variante accent-insensible : les `*` produits par NFD restent des jokers.
            const fuzzy = ldapFuzzyPattern(query);

            // On essaye d'abord un match exact/partiel simple
            let filter = `(&(objectClass=user)(|(displayName=*${escaped}*)(sAMAccountName=*${escaped}*)(cn=*${escaped}*)(mail=*${escaped}*)(displayName=${fuzzy})))`;

            // Si le nom contient des espaces, on tente un match sur chaque partie pour être plus flexible
            const parts = query.split(/\s+/).filter(p => p.length > 2);
            if (parts.length > 1) {
                const partFilters = parts.map(p =>
                    `(|(displayName=*${escapeLdapLiteral(p)}*)(displayName=${ldapFuzzyPattern(p)}))`
                ).join('');
                filter = `(|${filter}(&(objectClass=user)${partFilters}))`;
            }

            const opts = {
                filter,
                scope: 'sub',
                attributes: ['sAMAccountName', 'displayName', 'cn', 'mail', 'department', 'company', 'employeeID', 'employeeNumber'],
                sizeLimit: 25
            };

            client.search(config.base_dn, opts, (err, searchRes) => {
                if (err) return finish([]);

                searchRes.on('searchEntry', (entry) => {
                    const user = flattenLDAPEntry(entry);
                    // Comptes de test (identifiant terminé par « TEST » en majuscules, ex. le compte de test élu
                    // « mchevalierTEST ») : jamais proposés comme agent, demandeur ou bénéficiaire.
                    if (user && user.sAMAccountName && /TEST$/.test(String(user.sAMAccountName))) return;
                    if (user && user.sAMAccountName && !foundUsernames.has(user.sAMAccountName)) {
                        foundUsernames.add(user.sAMAccountName);
                        results.push({
                            username: user.sAMAccountName,
                            displayName: decodeLDAPString(user.displayName || user.cn || user.sAMAccountName),
                            // `mail` peut être multivalué (tableau) en LDAP.
                            email: decodeLDAPString(Array.isArray(user.mail) ? user.mail[0] : (user.mail || '')) || '',
                            service: user.department || '',
                            direction: user.company || '',
                            // Matricule RH quand l'AD le porte (employeeID / employeeNumber) : sert à faire le lien avec SEDIT RH.
                            matricule: String(Array.isArray(user.employeeID) ? user.employeeID[0] : (user.employeeID || (Array.isArray(user.employeeNumber) ? user.employeeNumber[0] : user.employeeNumber) || '')).trim()
                        });
                    }
                });

                searchRes.on('error', () => finish(results));
                searchRes.on('end', () => finish(results));
            });
        });
    });
}

/**
 * Récupère les noms affichés de plusieurs adresses e-mail en UNE seule requête LDAP.
 * Sert à compléter les demandeurs dont GLPI ne détient que le login : la résolution
 * a lieu HORS chemin de requête (tâche de fond), jamais pendant le chargement d'une
 * page — d'où le lot unique plutôt qu'une recherche par adresse.
 * Comme searchADUsersByQuery, la Promise se résout toujours et dispose d'un
 * garde-temps dur : l'appelant ne doit jamais attendre l'AD pour afficher quelque
 * chose à un agent.
 * Une adresse peut être joints par `mail` ou par `userPrincipalName` (souvent le cas
 * des comptes récents) : les deux sont acceptés en entrée comme en sortie.
 */
async function lookupAdUsersByEmails(emails, config) {
    const demandes = [...new Set((emails || [])
        .map(e => String(e || '').trim().toLowerCase())
        .filter(e => e.includes('@')))];
    if (!demandes.length) return [];

    return new Promise((resolve) => {
        const trouves = new Map();
        let settled = false;

        const client = ldap.createClient({
            url: `ldap://${config.host}:${config.port}`,
            connectTimeout: 5000,
            timeout: 8000
        });

        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(guard);
            try { client.destroy(); } catch (e) { /* ignore */ }
            resolve([...trouves.values()]);
        };

        // Garde-temps dur : l'AD peut ne jamais émettre « end ». On rend ce qu'on a.
        const guard = setTimeout(() => {
            console.error(`[AD] Timeout sur la recherche groupée (${demandes.length} adresse(s)) — ${trouves.size} trouvée(s).`);
            finish();
        }, 12000);

        client.on('error', (err) => {
            console.error('LDAP Client Error:', err.message);
            finish();
        });

        client.bind(config.bind_dn, config.bind_password, (err) => {
            if (err) {
                console.error('LDAP Bind Error:', err.message);
                return finish();
            }

            const alternative = demandes.map(e => `(mail=${escapeLdapLiteral(e)})`).join('');
            const alternativeUpn = demandes.map(e => `(userPrincipalName=${escapeLdapLiteral(e)})`).join('');
            const opts = {
                filter: `(&(objectClass=user)(|${alternative}${alternativeUpn}))`,
                scope: 'sub',
                attributes: ['mail', 'userPrincipalName', 'displayName', 'cn', 'sAMAccountName'],
                sizeLimit: demandes.length
            };

            client.search(config.base_dn, opts, (err, searchRes) => {
                if (err) return finish();

                searchRes.on('searchEntry', (entry) => {
                    const u = flattenLDAPEntry(entry);
                    if (!u) return;
                    const nom = String(decodeLDAPString(u.displayName || u.cn || '') || '').trim();
                    if (!nom) return;
                    // On ne retient que les adresses effectivement demandées : une entrée
                    // peut porter plusieurs mails, dont un qui n'a rien à voir avec la requête.
                    const candidats = [u.mail, u.userPrincipalName]
                        .flatMap(v => (Array.isArray(v) ? v : [v]))
                        .map(v => String(decodeLDAPString(v || '') || '').trim().toLowerCase())
                        .filter(v => demandes.includes(v));
                    for (const email of candidats) {
                        if (!trouves.has(email)) trouves.set(email, { email, displayName: nom });
                    }
                });

                searchRes.on('error', finish);
                searchRes.on('end', finish);
            });
        });
    });
}

/**
 * Convertit un « generalizedTime » LDAP (ex. « 20230115093000.0Z ») en Date JS.
 */
function parseGeneralizedTime(val) {
    if (!val) return null;
    const s = String(val);
    const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
    if (!m) return null;
    const [, y, mo, d, h, mi, se] = m;
    const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se));
    return isNaN(dt.getTime()) ? null : dt;
}

/**
 * Convertit un « filetime » Active Directory (100-ns depuis 1601) en Date JS.
 */
function parseFiletime(val) {
    if (!val) return null;
    const n = Number(val);
    if (!n || isNaN(n) || n <= 0) return null;
    return new Date(n / 10000 - 11644473600000);
}

/**
 * Énumère TOUS les ordinateurs (objectClass=computer) de l'Active Directory.
 * Utilise le contrôle de pagination LDAP pour dépasser la limite serveur (≈1000).
 * La Promise se résout toujours (jamais reject) avec la liste des machines trouvées.
 */
async function searchADComputers(config, { onProgress } = {}) {
    return new Promise((resolve, reject) => {
        const results = [];
        let settled = false;

        const client = ldap.createClient({
            url: `ldap://${config.host}:${config.port}`,
            connectTimeout: 10000,
            timeout: 30000
        });

        const finish = (val, err) => {
            if (settled) return;
            settled = true;
            clearTimeout(guard);
            try { client.destroy(); } catch (e) { /* ignore */ }
            if (err) reject(err); else resolve(val);
        };

        // Garde-temps global : 5 minutes max pour une énumération complète.
        const guard = setTimeout(() => {
            console.error('[AD] Timeout sur l\'énumération des ordinateurs — abandon.');
            finish(results);
        }, 5 * 60 * 1000);

        client.on('error', (err) => {
            console.error('LDAP Client Error:', err.message);
            finish(null, err);
        });

        client.bind(config.bind_dn, config.bind_password, (err) => {
            if (err) {
                console.error('LDAP Bind Error:', err.message);
                return finish(null, err);
            }

            const opts = {
                filter: '(objectClass=computer)',
                scope: 'sub',
                attributes: [
                    'cn', 'name', 'sAMAccountName', 'dNSHostName',
                    'operatingSystem', 'operatingSystemVersion',
                    'lastLogonTimestamp', 'description', 'whenCreated',
                    'userAccountControl', 'distinguishedName'
                ],
                paged: { pageSize: 500, pagePause: false }
            };

            client.search(config.base_dn, opts, (err2, searchRes) => {
                if (err2) return finish(null, err2);

                searchRes.on('searchEntry', (entry) => {
                    const c = flattenLDAPEntry(entry);
                    if (!c) return;
                    const dn = c.distinguishedName || c.dn || '';
                    // OU = premier composant OU= du DN
                    const ouMatch = /OU=([^,]+)/i.exec(dn);
                    const uac = parseInt(c.userAccountControl, 10) || 0;
                    results.push({
                        cn:                c.cn || null,
                        name:              c.name || c.cn || null,
                        samaccountname:    c.sAMAccountName || null,
                        dnshostname:       c.dNSHostName || null,
                        operatingsystem:   c.operatingSystem || null,
                        osversion:         c.operatingSystemVersion || null,
                        lastlogon:         parseFiletime(c.lastLogonTimestamp),
                        description:       Array.isArray(c.description) ? c.description.join(' ') : (c.description || null),
                        whencreated:       parseGeneralizedTime(c.whenCreated),
                        enabled:           (uac & 2) === 0,   // ACCOUNTDISABLE = 0x2
                        distinguishedname: dn || null,
                        ou:                ouMatch ? ouMatch[1] : null
                    });
                    if (onProgress && results.length % 200 === 0) onProgress(results.length);
                });

                searchRes.on('error', (e) => {
                    // Une SizeLimitExceeded malgré la pagination : on garde ce qu'on a.
                    if (e && e.name === 'SizeLimitExceededError') return finish(results);
                    finish(null, e);
                });
                searchRes.on('end', () => finish(results));
            });
        });
    });
}

/**
 * Cherche jusqu'à `usernames.length` comptes AD en une seule connexion LDAP
 * (filtre OR sur sAMAccountName) et retourne une Map<username_lower → {department, company}>.
 * Traite les lots de 50 pour ne pas dépasser les limites de complexité du filtre.
 */
async function lookupADUsersOrg(usernames, config) {
    const result = new Map();
    if (!config || !config.is_enabled || !usernames || !usernames.length) return result;

    const BATCH = 50;

    const runBatch = (batch) => new Promise((resolve) => {
        let settled = false;
        const client = ldap.createClient({
            url: `ldap://${config.host}:${config.port}`,
            connectTimeout: 10000,
            timeout: 15000
        });
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(guard);
            try { client.destroy(); } catch (_) {}
            resolve();
        };
        const guard = setTimeout(finish, 20000);
        client.on('error', (e) => { console.error('[AD lookupOrg]', e.message); finish(); });

        client.bind(config.bind_dn, config.bind_password, (err) => {
            if (err) { console.error('[AD lookupOrg bind]', err.message); return finish(); }

            const parts = batch.map(u => `(sAMAccountName=${u.replace(/[*()\\\x00]/g, '\\$&')})`);
            const filter = batch.length === 1 ? `(&(objectClass=user)${parts[0]})` : `(&(objectClass=user)(|${parts.join('')}))`;

            client.search(config.base_dn, {
                filter, scope: 'sub',
                attributes: ['sAMAccountName', 'department', 'company']
            }, (err2, res) => {
                if (err2) { console.error('[AD lookupOrg search]', err2.message); return finish(); }
                res.on('searchEntry', (entry) => {
                    const obj = flattenLDAPEntry(entry);
                    if (obj && obj.sAMAccountName) {
                        result.set(obj.sAMAccountName.toLowerCase(), {
                            department: obj.department || '',
                            company: obj.company || ''
                        });
                    }
                });
                res.on('error', finish);
                res.on('end', finish);
            });
        });
    });

    for (let i = 0; i < usernames.length; i += BATCH) {
        await runBatch(usernames.slice(i, i + BATCH));
    }
    return result;
}

/**
 * Résout un DN AD (ex. « CN=DUPONT Jean,OU=… ») en fiche agent, par lots de 50
 * sur leur CN (même limite/technique que searchADComputers/lookupADUsersOrg —
 * on ne peut pas faire un scope=base sur le DN brut sans le ré-échapper, cf.
 * unescapeDnHexBytes dans encadrants.controller.js ; le CN suffit ici car les
 * homonymes exacts sont rarissimes dans l'annuaire et sans conséquence pour
 * un simple affichage de membres).
 */
async function resolveMemberDns(rawDns, config) {
    const members = [];
    if (!rawDns || !rawDns.length) return members;
    const cns = rawDns.map((dn) => {
        const m = String(dn).match(/^CN=([^,]+)/i);
        return m ? m[1] : null;
    }).filter(Boolean);
    if (!cns.length) return members;

    const BATCH = 50;
    for (let i = 0; i < cns.length; i += BATCH) {
        const chunk = cns.slice(i, i + BATCH);
        await new Promise((resolve) => {
            let settled = false;
            const client = ldap.createClient({ url: `ldap://${config.host}:${config.port}`, connectTimeout: 10000, timeout: 20000 });
            const finish = () => { if (settled) return; settled = true; clearTimeout(guard); try { client.destroy(); } catch (_) {} resolve(); };
            const guard = setTimeout(finish, 20000);
            client.on('error', (e) => { console.error('[AD resolveMemberDns]', e.message); finish(); });
            client.bind(config.bind_dn, config.bind_password, (err) => {
                if (err) { console.error('[AD resolveMemberDns bind]', err.message); return finish(); }
                const esc = (v) => String(v).replace(/[*()\\\x00]/g, '\\$&');
                const filter = chunk.length === 1
                    ? `(&(objectClass=user)(cn=${esc(chunk[0])}))`
                    : `(&(objectClass=user)(|${chunk.map((c) => `(cn=${esc(c)})`).join('')}))`;
                client.search(config.base_dn, { filter, scope: 'sub', attributes: ['sAMAccountName', 'displayName', 'cn', 'mail'] }, (err2, res) => {
                    if (err2) { console.error('[AD resolveMemberDns search]', err2.message); return finish(); }
                    res.on('searchEntry', (entry) => {
                        const u = flattenLDAPEntry(entry);
                        members.push({
                            username: u.sAMAccountName || '',
                            displayName: decodeLDAPString(u.displayName || u.cn || ''),
                            email: Array.isArray(u.mail) ? u.mail[0] : (u.mail || ''),
                        });
                    });
                    res.on('error', finish);
                    res.on('end', finish);
                });
            });
        });
    }
    return members;
}

/**
 * Membres « réels » (annuaire AD) d'une boîte mail partagée ou d'une liste de
 * diffusion, retrouvée par son adresse mail. Deux types de destinataires
 * Exchange, deux attributs AD différents portent la liste :
 *  - liste de diffusion / groupe mail-enabled (objectClass=group) → `member`
 *  - boîte partagée (objectClass=user, msExchRecipientTypeDetails=2147483648)
 *    → `msExchDelegateListLink` (délégués Accès total, écrit dans l'AD
 *    on-prem par Exchange — vérifié empiriquement sur ce domaine).
 * On se base sur la présence de l'attribut plutôt que sur le code numérique
 * msExchRecipientTypeDetails (absent sur certains groupes non-Exchange), donc
 * plus robuste. La Promise se résout toujours (jamais reject).
 */
async function searchADRecipientMembers(email, config) {
    return new Promise((resolve) => {
        let settled = false;
        const client = ldap.createClient({ url: `ldap://${config.host}:${config.port}`, connectTimeout: 6000, timeout: 15000 });
        const finish = (val) => { if (settled) return; settled = true; clearTimeout(guard); try { client.destroy(); } catch (_) {} resolve(val); };
        const guard = setTimeout(() => finish({ found: false, type: null, members: [], error: 'Délai AD dépassé' }), 20000);

        client.on('error', (e) => { console.error('[AD searchADRecipientMembers]', e.message); finish({ found: false, type: null, members: [], error: e.message }); });
        client.bind(config.bind_dn, config.bind_password, async (err) => {
            if (err) { console.error('[AD searchADRecipientMembers bind]', err.message); return finish({ found: false, type: null, members: [], error: 'Échec de connexion AD' }); }
            try {
                const esc = String(email).replace(/[*()\\\x00]/g, '\\$&');
                const entries = await new Promise((res2, rej2) => {
                    client.search(config.base_dn, {
                        filter: `(mail=${esc})`, scope: 'sub',
                        attributes: ['objectClass', 'cn', 'displayName', 'member', 'msExchDelegateListLink'],
                    }, (searchErr, searchRes) => {
                        if (searchErr) return rej2(searchErr);
                        const found = [];
                        searchRes.on('searchEntry', (e) => found.push(e));
                        searchRes.on('error', rej2);
                        searchRes.on('end', () => res2(found));
                    });
                });
                if (!entries.length) { clearTimeout(guard); return finish({ found: false, type: null, members: [] }); }

                const obj = flattenLDAPEntry(entries[0]);
                const objectClasses = Array.isArray(obj.objectClass) ? obj.objectClass : [obj.objectClass].filter(Boolean);
                const isGroup = objectClasses.includes('group');
                const toArray = (v) => (v ? (Array.isArray(v) ? v : [v]) : []);
                const rawDns = isGroup ? toArray(obj.member) : toArray(obj.msExchDelegateListLink);
                const type = isGroup ? 'liste' : (rawDns.length ? 'boite_partagee' : 'autre');
                clearTimeout(guard);
                client.unbind(() => {});
                const members = await resolveMemberDns(rawDns, config);
                finish({ found: true, type, recipientName: decodeLDAPString(obj.displayName || obj.cn || ''), members });
            } catch (e) {
                console.error('[AD searchADRecipientMembers]', e.message);
                clearTimeout(guard);
                finish({ found: false, type: null, members: [], error: e.message });
            }
        });
    });
}

/**
 * ÉCRITURE AD : retire (delete) ou ajoute (add) `memberEmail` dans la délégation de la boîte/liste `email`
 * (valeur supprimée de `msExchDelegateListLink` pour une boîte partagée, de
 * `member` pour un groupe). Le compte de liaison (bind_dn) doit avoir le droit
 * d'écriture sur l'objet. Résout toujours : { ok, notInAd, objectDn, attribute,
 * removedDn, error }.
 */
async function modifyADRecipientMember(operation, email, memberEmail, config) {
    return new Promise((resolve) => {
        let settled = false;
        const client = ldap.createClient({ url: `ldap://${config.host}:${config.port}`, connectTimeout: 6000, timeout: 15000 });
        const finish = (val) => { if (settled) return; settled = true; clearTimeout(guard); try { client.destroy(); } catch (_) {} resolve(val); };
        const guard = setTimeout(() => finish({ ok: false, error: 'Délai AD dépassé' }), 20000);
        const esc = (v) => String(v).replace(/[*()\\\x00]/g, '\\$&');
        // Les DN issus de objectName sont échappés en octets hexa (« \c39 » pour « é »),
        // ceux des attributs sont décodés : on décode les deux avant de comparer.
        const unescDn = (dn) => {
            const str = String(dn);
            if (!/\\[0-9a-fA-F]{2}/.test(str)) return str;
            const bytes = [];
            for (let i = 0; i < str.length; i++) {
                const m = str[i] === '\\' && /^[0-9a-fA-F]{2}$/.test(str.slice(i + 1, i + 3));
                if (m) { bytes.push(parseInt(str.slice(i + 1, i + 3), 16)); i += 2; }
                else bytes.push(...Buffer.from(str[i], 'utf8'));
            }
            return Buffer.from(bytes).toString('utf8');
        };
        const norm = (dn) => unescDn(dn).replace(/\s*,\s*/g, ',').toLowerCase();
        const searchOne = (filter, attributes) => new Promise((res2, rej2) => {
            client.search(config.base_dn, { filter, scope: 'sub', attributes }, (e, r) => {
                if (e) return rej2(e);
                const found = [];
                r.on('searchEntry', (en) => found.push(en));
                r.on('error', rej2);
                r.on('end', () => res2(found));
            });
        });
        const dnOf = (en) => String(en.pojo?.objectName ?? en.objectName ?? en.dn ?? '');

        client.on('error', (e) => finish({ ok: false, error: e.message }));
        client.bind(config.bind_dn, config.bind_password, async (err) => {
            if (err) return finish({ ok: false, error: 'Échec de connexion AD' });
            try {
                const objs = await searchOne(`(mail=${esc(email)})`, ['objectClass', 'member', 'msExchDelegateListLink']);
                if (!objs.length) return finish({ ok: false, error: `Objet AD introuvable pour ${email}` });
                const objDn = dnOf(objs[0]);
                const obj = flattenLDAPEntry(objs[0]);
                const classes = Array.isArray(obj.objectClass) ? obj.objectClass : [obj.objectClass].filter(Boolean);
                const attribute = classes.includes('group') ? 'member' : 'msExchDelegateListLink';
                const raw = obj[attribute] ? (Array.isArray(obj[attribute]) ? obj[attribute] : [obj[attribute]]) : [];

                const users = await searchOne(`(&(objectClass=user)(mail=${esc(memberEmail)}))`, ['cn']);
                if (!users.length) {
                    if (operation === 'add') return finish({ ok: false, error: `Compte AD introuvable pour ${memberEmail}` });
                    return finish({ ok: true, notInAd: true, objectDn: objDn, attribute });
                }
                const userDns = users.map((u) => norm(dnOf(u)));
                const target = raw.find((d) => userDns.includes(norm(d)));
                if (operation === 'add' && target) return finish({ ok: true, alreadyInAd: true, objectDn: objDn, attribute });
                if (operation === 'delete' && !target) return finish({ ok: true, notInAd: true, objectDn: objDn, attribute });
                const value = operation === 'add' ? unescDn(dnOf(users[0])) : target;

                await new Promise((res2, rej2) => {
                    const change = new ldap.Change({ operation, modification: new ldap.Attribute({ type: attribute, values: [value] }) });
                    client.modify(objDn, change, (e) => (e ? rej2(e) : res2()));
                });
                finish({ ok: true, notInAd: false, objectDn: objDn, attribute, removedDn: value, changedDn: value });
            } catch (e) {
                finish({ ok: false, error: e.message });
            }
        });
    });
}

const removeADRecipientMember = (email, memberEmail, config) => modifyADRecipientMember('delete', email, memberEmail, config);
const addADRecipientMember = (email, memberEmail, config) => modifyADRecipientMember('add', email, memberEmail, config);

module.exports = {
    removeADRecipientMember,
    addADRecipientMember,
    searchADUsersByQuery,
    lookupAdUsersByEmails,
    lookupADUsersOrg,
    searchADComputers,
    searchADRecipientMembers,
    deriveEmailFromUsager,
    parseGeneralizedTime,
    parseFiletime,
    EMAIL_DOMAIN
};
