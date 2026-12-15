const { pgDb, getSqlite } = require('../../shared/database');
const rhStudio = require('../../shared/rh_studio');
const { searchADUsersByQuery } = require('../../shared/ad_helper');
const { nameSimilarity } = require('../infra/name-match');
const { isSuperAdmin, isAdminLike } = require('../../shared/middleware');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { SECRET_KEY } = require('../../shared/config');
const apmAi = require('../../shared/apm_ai');
const apmMail = require('../../shared/apm_mail');
const storage = require('../../shared/storage');
const { listDsiAgents, matchDsiAgent } = require('./agent-match');
const encadrantsCtrl = require('../rh/encadrants.controller');
const teamsTranscript = require('./teams_transcript.service');
const { marked } = require('marked');
// diffWordsWithSpace (et non diffWords) : diffWords réattribue parfois un
// espace de fin de mot au « mauvais » côté (ex. ajout d'une phrase après un
// point), ce qui casse l'invariant « equal+removed reconstruit exactement
// l'ancien texte » dont dépend applyDiffToSpans — constaté en pratique
// (bug de décalage/duplication après plusieurs amendements successifs).
// diffWordsWithSpace traite les espaces comme des jetons à part entière et
// reconstruit exactement les deux côtés dans tous les cas testés.
const { diffWordsWithSpace: diffWords } = require('diff');

// Envoi de mail : injecté depuis server.js (même pattern que /tickets, /live…)
let _sendMail = null;
const setSendMail = (fn) => { _sendMail = fn; };

// Texte d'information affiché avec les comptes rendus (UI + mail) — modifiable
// en admin (/admin/transcript, clé app_settings `summary_notice_text`).
// Ne pas réintroduire d'affirmation générique « IA locale et souveraine /
// conformité RGPD » ici : la source IA (APM interne, ou fournisseur externe en
// mode local) est un réglage variable (cf. transcript_ai_restrict_local) — une
// mention de conformité doit refléter la configuration réellement active,
// pas être affichée par défaut indépendamment d'elle.
const DEFAULT_SUMMARY_NOTICE_TEXT = [
    "La synthèse produite par l'IA peut comporter des erreurs : elle doit être vérifiée et corrigée si nécessaire avant toute utilisation.",
    "En cas de diffusion d'un compte rendu erroné, la responsabilité incombe à l'agent qui le diffuse, et non à l'IA.",
].join('\n');

async function getSummaryNoticeText() {
    try {
        const row = await getSqlite()?.get("SELECT setting_value FROM app_settings WHERE setting_key = 'summary_notice_text'");
        const val = (row?.setting_value || '').trim();
        return val || DEFAULT_SUMMARY_NOTICE_TEXT;
    } catch { return DEFAULT_SUMMARY_NOTICE_TEXT; }
}

// Module GED pour les pièces jointes : <root>/transcript/<meeting_id>/<fichier>
const ATTACHMENT_MODULE = 'transcript';

// --- Accès « participant » : un transcript importé par un participant est
// visible par tous les invités de la réunion, y compris ceux qui se connectent
// via le Magasin d'applications (rôle transcript_agent) ---
function participantMatchParams(user) {
    const username = String(user?.username || '').toLowerCase();
    const rawEmail = String(user?.email || '').toLowerCase();
    const emailLocal = (rawEmail.split('@')[0] || username || '').toLowerCase();
    const emailFull = rawEmail.includes('@') ? rawEmail : `${emailLocal}@ivry94.fr`;
    return [emailFull, emailLocal, username, emailLocal];
}

// Fragment SQL (préfixé par OR) à ajouter à une clause WHERE portant sur
// transcript_meetings m. Consomme 4 paramètres (cf. participantMatchParams).
function participantExistsSql() {
    return `
        OR EXISTS (
            SELECT 1 FROM transcript.meeting_participants mp
            WHERE mp.meeting_id = m.id
            AND (LOWER(mp.email) = ? OR LOWER(mp.email) = ? OR LOWER(mp.username) = ? OR LOWER(mp.username) = ?)
        )`;
}

// --- Envoi du résumé par mail ---
const ORG_EMAIL_DOMAIN = 'ivry94.fr';

/** Un participant est « interne » s'il s'agit du domaine de la collectivité ou
 *  s'il existe dans hub.users (par email ou nom d'utilisateur). */
async function isInternalEmail(db, email) {
    const e = String(email || '').toLowerCase().trim();
    if (!e.includes('@')) return false;
    if (e.endsWith(`@${ORG_EMAIL_DOMAIN}`)) return true;
    try {
        const local = e.split('@')[0];
        const found = await db.get('SELECT 1 FROM hub.users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1', [e, local]);
        return !!found;
    } catch { return false; }
}

/** Fonction / direction / service d'un agent ville (référentiel RH Studio). */

/** Recherche d'agents RH Studio (lecture). Renvoie le tableau brut `data`
 *  (champs : nom, prenom, email, service, direction, fonction) ou null. */
async function rhStudioSearch(q) {
    const query = String(q || '').trim();
    if (query.length < 2) return null;
    let cfg = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['rh_studio_presence']);
    if (!cfg || !cfg.base_url || !cfg.api_key || cfg.enabled === false) {
        cfg = await pgDb.get('SELECT * FROM hub.infra_apis WHERE key = ?', ['rh_studio_onboarding']);
    }
    if (!cfg || !cfg.base_url || !cfg.api_key || cfg.enabled === false) return null;
    const url = `${(cfg.base_url || '').replace(/\/+$/, '')}/agents/search?q=${encodeURIComponent(query)}`;
    const headerName = cfg.header_name || 'x-api-key';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
        const resp = await fetch(url, { headers: { [headerName]: cfg.api_key, Accept: 'application/json' }, signal: ctrl.signal });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) return null;
        return Array.isArray(data?.data) ? data.data : [];
    } catch { return null; }
    finally { clearTimeout(timer); }
}

const normalizeName = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Fonction / direction / service d'un agent, via RH Studio (recherche par nom
 *  puis rapprochement par email / nom complet). Null si non trouvé. */
async function lookupRhStudioAgent(email, name) {
    const e = String(email || '').toLowerCase();
    const surname = String(name || '').trim().split(/\s+/).filter(Boolean).pop() || '';
    const agents = await rhStudioSearch(surname || name);
    if (!agents || !agents.length) {
        // Repli : recherche directe par email via RH Studio
        const agent = await rhStudio.findAgentByEmail(email);
        return agent ? { fonction: agent.fonction || null, direction: agent.direction || null, service: agent.service || null } : null;
    }
    let best = agents.find(a => String(a.email || '').toLowerCase() === e);
    if (!best) {
        const target = normalizeName(name);
        best = agents.find(a => normalizeName(`${a.prenom || ''} ${a.nom || ''}`) === target)
            || agents.find(a => normalizeName(`${a.nom || ''} ${a.prenom || ''}`) === target);
    }
    if (!best && agents.length === 1 && e.endsWith(`@${ORG_EMAIL_DOMAIN}`)) best = agents[0];
    if (!best) return null;
    return { fonction: best.fonction || null, direction: best.direction || null, service: best.service || null };
}

/** Participants d'une réunion (stockés + intervenants), enrichis pour les
 *  internes avec leur fonction / direction / service. Les valeurs déjà
 *  enregistrées (éventuellement corrigées à la main) ont priorité. */
async function buildParticipantsList(db, meetingId) {
    const byEmail = new Map();
    const stored = await db.all(
        `SELECT DISTINCT LOWER(email) AS email, name, fonction, direction, service FROM transcript.meeting_participants WHERE meeting_id = ? AND email IS NOT NULL`,
        [meetingId]
    );
    for (const r of stored) if (r.email) byEmail.set(r.email, { name: r.name || '', fonction: r.fonction, direction: r.direction, service: r.service });
    const speakers = await db.all(
        `SELECT DISTINCT LOWER(speaker_email) AS email, speaker_name AS name FROM transcript_cues WHERE meeting_id = ? AND speaker_email IS NOT NULL`,
        [meetingId]
    );
    for (const s of speakers) if (s.email && !byEmail.has(s.email)) byEmail.set(s.email, { name: s.name || '', fonction: null, direction: null, service: null });

    const list = [];
    for (const [email, info] of byEmail.entries()) {
        const internal = await isInternalEmail(db, email);
        let { fonction, direction, service } = info;
        if (internal && !fonction && !direction && !service) {
            const org = await lookupRhStudioAgent(email, info.name);
            if (org) { fonction = org.fonction; direction = org.direction; service = org.service; }
        }
        list.push({ email, name: info.name || email, internal, fonction: fonction || null, direction: direction || null, service: service || null });
    }
    list.sort((a, b) => (Number(b.internal) - Number(a.internal)) || a.name.localeCompare(b.name, 'fr'));
    return list;
}

/** Ajoute (ou complète) des participants à une réunion. Utilisé par la modale
 *  « participants » proposée avant l'analyse IA d'une réunion en présentiel
 *  (ajout manuel via recherche agent ou via un groupe). Idempotent sur l'email
 *  (comparaison insensible à la casse) : un participant déjà présent n'est pas
 *  dupliqué, seul son nom est éventuellement mis à jour. */
async function upsertMeetingParticipants(db, meetingId, participants) {
    const list = Array.isArray(participants) ? participants : [];
    for (const p of list) {
        const email = String(p?.email || '').trim().toLowerCase();
        if (!email.includes('@')) continue;
        const name = p?.name ? String(p.name).trim() : null;
        const existing = await db.get(
            'SELECT id FROM transcript.meeting_participants WHERE meeting_id = ? AND LOWER(email) = LOWER(?)',
            [meetingId, email]
        );
        if (existing) {
            if (name) await db.run('UPDATE transcript.meeting_participants SET name = ? WHERE id = ?', [name, existing.id]);
        } else {
            await db.run(
                'INSERT INTO transcript.meeting_participants (meeting_id, email, username, name) VALUES (?, ?, ?, ?)',
                [meetingId, email, email.split('@')[0], name]
            );
        }
    }
}

// Encadrants (DG / directeurs / responsables de service) — mis en cache 15 min
// car getEncadrants déclenche des recherches AD/LDAP coûteuses.
let _encadrantsCache = { list: null, expiresAt: 0 };
async function getEncadrantsCached() {
    if (_encadrantsCache.list && Date.now() < _encadrantsCache.expiresAt) return _encadrantsCache.list;
    let raw = [];
    await new Promise((resolve) => {
        const fakeRes = { status: () => fakeRes, json: (d) => { raw = Array.isArray(d) ? d : []; resolve(); } };
        Promise.resolve(encadrantsCtrl.getEncadrants({}, fakeRes)).catch(() => resolve());
    });
    _encadrantsCache = { list: raw, expiresAt: Date.now() + 15 * 60 * 1000 };
    return raw;
}

/** Normalise un membre de groupe (encadrant RH, membre de groupe AD…) vers la
 *  forme attendue côté front / dans transcript.meeting_participants. */
function normalizeGroupMember(m) {
    const email = String(m?.email || '').trim().toLowerCase();
    const name = (m?.displayName || [m?.prenom, m?.nom].filter(Boolean).join(' ') || m?.name || email).trim();
    return {
        email,
        name,
        fonction: m?.fonction || m?.poste || m?.title || null,
        direction: m?.direction_label || m?.direction || m?.department || null,
        service: m?.service_label || m?.service || null,
        username: m?.ad_username || m?.username || null,
    };
}

/** Règle métier : un transcript qui ne comporte qu'un seul locuteur distinct
 *  (hors « Inconnu ») correspond à une réunion tenue en PRÉSENTIEL — le micro
 *  d'un unique participant Teams a capté la salle entière. */
function computeMeetingMode(distinctSpeakers) {
    return distinctSpeakers <= 1 ? 'physique' : 'distanciel';
}

/** Appelle une méthode contrôleur « à la Express » depuis un autre contrôleur
 *  et renvoie le corps JSON qu'elle aurait écrit (sans passer par le réseau). */
async function callControllerForBody(fn, req) {
    let body = null;
    await new Promise((resolve) => {
        const fakeRes = {
            status: () => fakeRes,
            setHeader: () => fakeRes,
            json: (d) => { body = d; resolve(); },
            send: () => { resolve(); },
            end: () => { resolve(); },
        };
        Promise.resolve(fn(req, fakeRes)).catch(() => resolve());
    });
    return body;
}

/** Un utilisateur (compte interne authentifié) a-t-il accès à cette réunion
 *  en tant que participant ? Même règle que celle utilisée par getMeeting /
 *  searchTranscripts (owner, invité de la rencontre, intervenant du
 *  transcript, partage par direction/service, ou invité importé de Teams). */
async function isMeetingParticipant(db, meetingId, user) {
    const username = String(user?.username || '').toLowerCase();
    const email = String(user?.email || '').toLowerCase();
    const emailLocal = (email || username || '').split('@')[0].toLowerCase();
    const emailFull = (email || `${emailLocal}@${ORG_EMAIL_DOMAIN}`).toLowerCase();
    const row = await db.get(`
        SELECT 1 FROM transcript_meetings m
        WHERE m.id = ?
        AND (
            LOWER(m.owner_username) = LOWER(?)
            OR (
                m.reunion_id IS NOT NULL
                AND EXISTS (
                    SELECT 1 FROM reunion_participants rp
                    WHERE rp.reunion_id = m.reunion_id
                    AND (LOWER(rp.email) = ? OR LOWER(rp.email) = ? OR LOWER(rp.ad_username) = ?)
                    AND rp.statut_presence IN ('present', 'excuse', 'info')
                )
            )
            OR EXISTS (
                SELECT 1 FROM transcript_cues tc
                WHERE tc.meeting_id = m.id
                AND (LOWER(tc.speaker_email) = ? OR LOWER(tc.speaker_email) = ?)
            )
            OR (
                m.shared_with_direction IS NOT NULL
                AND EXISTS (
                    SELECT 1 FROM hub_consommables.consumable_requests cr
                    WHERE LOWER(cr.username) = LOWER(?)
                    AND cr.direction = m.shared_with_direction
                )
            )
            OR (
                m.shared_with_service IS NOT NULL
                AND EXISTS (
                    SELECT 1 FROM hub_consommables.consumable_requests cr
                    WHERE LOWER(cr.username) = LOWER(?)
                    AND cr.service = m.shared_with_service
                )
            )
            ${participantExistsSql()}
        )
    `, [meetingId, username, emailFull, emailLocal, emailLocal, emailFull, emailLocal, username, username, ...participantMatchParams(user)]);
    return !!row;
}

/** A-t-il reçu le compte rendu de cette réunion par mail (dernier envoi ou un
 *  envoi antérieur) ? Sert à autoriser l'amendement même pour un destinataire
 *  ajouté « à la main » (adresse libre) lors de l'envoi, donc absent des
 *  tables de participants. */
async function hasReceivedMeetingSummary(db, meetingId, user) {
    const username = String(user?.username || '').toLowerCase();
    const email = String(user?.email || '').toLowerCase();
    const emailLocal = (email || username || '').split('@')[0].toLowerCase();
    const emailFull = (email || `${emailLocal}@${ORG_EMAIL_DOMAIN}`).toLowerCase();
    try {
        const rows = await db.all('SELECT recipients FROM transcript.summary_sends WHERE meeting_id = ?', [meetingId]);
        return rows.some(r => String(r.recipients || '').toLowerCase().split(/[;,]/).map(s => s.trim()).some(r2 => r2 === emailFull || r2 === emailLocal || r2 === username));
    } catch { return false; }
}

/** Un compte interne peut-il gérer les tâches de cette réunion (ajout,
 *  suppression, restauration, coche) ? Admin DSI, participant, ou
 *  destinataire effectif d'un envoi précédent du CR. Utilisable à tout
 *  moment, y compris avant le premier envoi (corriger le plan d'action
 *  généré par l'IA n'a pas besoin d'attendre l'envoi). */
async function canAmendMeeting(db, meetingId, user) {
    if (isAdminLike(user)) return true;
    if (await isMeetingParticipant(db, meetingId, user)) return true;
    return await hasReceivedMeetingSummary(db, meetingId, user);
}

/** Le CR a-t-il déjà été envoyé par mail au moins une fois (à qui que ce
 *  soit) ? Tant que ce n'est pas le cas, il n'y a pas encore de "version 1"
 *  figée à amender — seule la réécriture libre ("Modifier") a un sens. */
async function hasAnySummarySend(db, meetingId) {
    try {
        const row = await db.get('SELECT 1 FROM transcript.summary_sends WHERE meeting_id = ? LIMIT 1', [meetingId]);
        return !!row;
    } catch { return false; }
}

/** Un compte interne peut-il amender le TEXTE du résumé (avec suivi tracé,
 *  couleur d'attribution et rediffusion automatique) ? Mêmes règles que
 *  canAmendMeeting, mais uniquement après un premier envoi par mail — avant
 *  cela, il n'y a pas encore de "version 1" à amender, seule la réécriture
 *  libre ("Modifier", sans suivi) a un sens. */
async function canAmendSummaryText(db, meetingId, user) {
    if (!(await hasAnySummarySend(db, meetingId))) return false;
    return await canAmendMeeting(db, meetingId, user);
}

// Palette de couleurs distinctes attribuées aux amendeurs d'un CR (une par
// personne et par réunion, dans l'ordre d'apparition) — volontairement à
// l'écart du rouge/ambre déjà utilisés pour les alertes IA.
const AMENDER_COLOR_PALETTE = [
    '#2563EB', '#059669', '#7C3AED', '#DB2777', '#0891B2',
    '#65A30D', '#EA580C', '#4338CA', '#0D9488', '#C026D3',
];

/** Renvoie (et crée si besoin) la couleur stable attribuée à cet utilisateur
 *  pour cette réunion (transcript.amenders), avec son nom d'affichage. */
async function getOrAssignAmenderColor(db, meetingId, user) {
    const username = (user?.username || '').toLowerCase();
    const name = user?.displayName || user?.username || username;
    const email = user?.email || null;
    if (!username) return { color: AMENDER_COLOR_PALETTE[0], name: name || 'Inconnu' };
    const existing = await db.get('SELECT * FROM transcript.amenders WHERE meeting_id = ? AND username = ?', [meetingId, username]);
    if (existing) return { color: existing.color, name: existing.name || name };
    const countRow = await db.get('SELECT COUNT(*) AS n FROM transcript.amenders WHERE meeting_id = ?', [meetingId]);
    const idx = Number(countRow?.n || 0) % AMENDER_COLOR_PALETTE.length;
    const color = AMENDER_COLOR_PALETTE[idx];
    try {
        await db.run(
            'INSERT INTO transcript.amenders (meeting_id, username, email, name, color) VALUES (?, ?, ?, ?, ?)',
            [meetingId, username, email, name, color]
        );
    } catch (e) {
        // Concurrence (double clic) : une autre requête a déjà créé la ligne — on la relit.
        const row = await db.get('SELECT * FROM transcript.amenders WHERE meeting_id = ? AND username = ?', [meetingId, username]);
        if (row) return { color: row.color, name: row.name || name };
    }
    return { color, name };
}

// ===== Amendements du résumé : un seul contenu fusionné, coloré par amendeur =====
//
// Plutôt que de stocker un diff isolé par amendement (redondant, texte brut
// non interprété), on maintient un historique structuré de « spans »
// ({text, type, color, author, at}) sur toute la vie du CR : chaque
// validation ne fait que fusionner son propre diff dans cette structure, en
// conservant l'attribution des amendements précédents. Le rendu (Markdown →
// HTML) se fait à la volée à partir de cette structure, jamais pré-calculé.

/** Spans initiaux (avant tout amendement) : le texte d'origine, neutre. */
function initialSpans(text) {
    return text ? [{ text, type: 'text', color: null, author: null, at: null }] : [];
}

/**
 * Fusionne un nouvel amendement (diff entre oldClean et newClean) dans la
 * structure de spans existante, en conservant l'attribution (couleur/auteur/
 * date) des portions déjà amendées précédemment. Algorithme à deux curseurs :
 * on parcourt les parts du diff dans l'ordre ; pour les parts 'equal'/
 * 'removed' (qui consomment du texte de oldClean), on consomme les spans
 * "vivants" (type !== 'delete') de prevSpans en les découpant si besoin — en
 * conservant leur couleur/auteur d'origine pour les parts 'equal', ou en les
 * recolorant pour l'amendeur courant pour les parts 'removed'. Les spans déjà
 * 'delete' sont recopiés tels quels (ils ne font plus partie du texte vivant,
 * donc n'interviennent pas dans le diff). Les parts 'added' deviennent de
 * nouveaux spans 'insert'.
 */
function applyDiffToSpans(prevSpans, oldClean, newClean, amender) {
    const parts = diffWords(oldClean, newClean);
    const at = new Date().toISOString();
    const result = [];
    let prevIdx = 0;
    let offsetInSpan = 0;

    const flushLeadingDeletes = () => {
        while (prevIdx < prevSpans.length && prevSpans[prevIdx].type === 'delete') {
            result.push(prevSpans[prevIdx]);
            prevIdx++;
        }
    };
    flushLeadingDeletes();

    for (const part of parts) {
        if (part.added) {
            if (part.value) result.push({ text: part.value, type: 'insert', color: amender.color, author: amender.name, at });
            continue;
        }
        let need = part.value.length;
        while (need > 0 && prevIdx < prevSpans.length) {
            const span = prevSpans[prevIdx];
            if (span.type === 'delete') { result.push(span); prevIdx++; flushLeadingDeletes(); continue; }
            const available = span.text.length - offsetInSpan;
            const take = Math.min(available, need);
            const chunk = span.text.substr(offsetInSpan, take);
            if (part.removed) {
                result.push({ text: chunk, type: 'delete', color: amender.color, author: amender.name, at });
            } else if (chunk) {
                result.push({ text: chunk, type: span.type, color: span.color, author: span.author, at: span.at });
            }
            offsetInSpan += take;
            need -= take;
            if (offsetInSpan >= span.text.length) {
                prevIdx++;
                offsetInSpan = 0;
                flushLeadingDeletes();
            }
        }
    }
    while (prevIdx < prevSpans.length) { result.push(prevSpans[prevIdx]); prevIdx++; }
    return result;
}

/**
 * Rend les spans en Markdown annoté (spans insert/delete entourés de
 * <ins>/<del> colorés, à interpréter ensuite par un moteur Markdown — cf.
 * marked.parse côté mail, ReactMarkdown+rehype-raw côté app). Avec `sinceAt`,
 * seuls les spans postérieurs à cette date gardent leur couleur (les
 * suppressions plus anciennes sont omises, les autres redeviennent du texte
 * neutre) — sert à ne montrer, dans un mail de mise à jour, que ce qui a
 * changé depuis le dernier envoi plutôt que tout l'historique.
 */
const AMENDED_IMAGE_PATTERN = /^!\[([^\]]*)\]\(([^)]+)\)$/;
// Ligne séparatrice d'un tableau Markdown/GFM (ex. « | --- | --- | »).
const TABLE_SEPARATOR_PATTERN = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/m;

function renderAnnotatedMarkdown(spans, { sinceAt = null } = {}) {
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
    return (spans || []).map(s => {
        const isRecent = !sinceAt || (s.at && s.at > sinceAt);
        const imgMatch = s.text.trim().match(AMENDED_IMAGE_PATTERN);
        if (!isRecent) {
            if (s.type === 'delete') return ''; // suppression déjà connue des destinataires — inutile de la rappeler
            return esc(s.text); // déjà accepté par les destinataires précédents : texte neutre
        }
        // Image ajoutée/retirée : une bordure de la couleur de l'amendeur
        // autour de l'image elle-même — un <ins>/<del> autour du Markdown ne
        // se voit pas sur une image (color/background n'affectent que le texte).
        if (imgMatch && s.type !== 'text') {
            // Suppression : jamais le code de l'image (base64 potentiellement
            // énorme) ni même l'image elle-même — un simple cadre l'indiquant.
            if (s.type === 'delete') {
                // <span> (pas <div>) : reste un élément « en ligne » comme
                // l'image qu'il remplace, pour ne pas casser le paragraphe
                // englobant quand marked.parse ré-interprète l'ensemble.
                return `<span style="display:inline-block;border:2px dashed ${s.color};border-radius:6px;padding:10px 16px;margin:4px 0;color:${s.color};font-size:0.9em;font-style:italic;">🗑️ Image supprimée</span>`;
            }
            const [, alt, src] = imgMatch;
            return `<img src="${escAttr(src)}" alt="${escAttr(alt)}" style="max-width:100%;border:4px solid ${s.color};border-radius:6px;padding:2px;" />`;
        }
        // Tableau ajouté/retiré (copié-collé Word/Excel inclus) : même logique
        // — <ins>/<del> autour du Markdown brut casserait le tableau (il doit
        // être interprété par marked AVANT d'être entouré), donc on le rend
        // d'abord puis on entoure le HTML résultant d'un cadre coloré.
        if (s.type !== 'text' && TABLE_SEPARATOR_PATTERN.test(s.text)) {
            const tableHtml = marked.parse(s.text, { breaks: true });
            // \n\n avant/après : un <div> est un élément de bloc — sans ligne
            // vide, le marked.parse englobant (sur tout le texte annoté) le
            // considère comme « en ligne » et le glisse (invalide) dans un
            // <p>, brisant sa fermeture au lieu de le laisser passer tel quel.
            return `\n\n<div style="border:4px solid ${s.color};border-radius:8px;padding:8px 4px;margin:6px 0;${s.type === 'delete' ? 'opacity:0.6;' : ''}">${tableHtml}</div>\n\n`;
        }
        const text = esc(s.text);
        if (s.type === 'insert') return `<ins style="color:${s.color};background:${s.color}1A;text-decoration:none;font-weight:600;">${text}</ins>`;
        if (s.type === 'delete') return `<del style="color:${s.color};opacity:0.75;">${text}</del>`;
        return text;
    }).join('');
}

/** Y a-t-il au moins un span coloré (insert/delete) postérieur à `sinceAt` ? */
function hasRecentAmendments(spans, sinceAt) {
    return (spans || []).some(s => s.type !== 'text' && (!sinceAt || (s.at && s.at > sinceAt)));
}

/** Liste (dédupliquée, dans l'ordre d'apparition) des {name,color} des
 *  amendeurs ayant un span postérieur à `sinceAt`. */
function recentAmenders(spans, sinceAt) {
    const seen = new Map();
    for (const s of (spans || [])) {
        if (s.type === 'text' || !s.author) continue;
        if (sinceAt && !(s.at && s.at > sinceAt)) continue;
        if (!seen.has(s.author)) seen.set(s.author, s.color);
    }
    return Array.from(seen.entries()).map(([name, color]) => ({ name, color }));
}

/** Corps HTML du mail : META, participants, PJ, résumé, plan d'actions.
 *  L'encart « magasin d'applications » n'est ajouté QUE pour les internes. */
function buildSummaryEmailHtml({ summaryHtml, message, meetingTitle, meetingDate, internal, magappUrl, amendUrl, participants, tasks, amendedHtml, meta, attachmentNames, noticeText, updateInfo, isReplacementSend }) {
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const fmt = (d) => d ? new Date(d).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '';

    const metaParts = [];
    if (meta?.requester) metaParts.push(`Résumé généré par <strong>${esc(meta.requester)}</strong>`);
    if (meta?.requestedAt) metaParts.push(`le ${esc(fmt(meta.requestedAt))}`);
    if (meta?.model) metaParts.push(`modèle <strong>${esc(meta.model)}</strong>`);
    if (meta?.durationMs != null) metaParts.push(`(${Math.round(meta.durationMs / 1000)}s)`);
    const metaLine = metaParts.length ? `<div style="color:#64748b;font-size:12px;margin:8px 0;">${metaParts.join(' ')}</div>` : '';

    // Statut de vérification : « vérifié » dès qu'il y a eu au moins une
    // modification humaine du résumé, sinon « issu directement de l'IA ».
    const verified = !!(meta?.editedBy || meta?.editedAt);
    const statusLine = verified
        ? `<div style="margin:6px 0;font-size:13px;color:#15803D;font-weight:700;">✅ Résumé vérifié${meta?.editedBy ? ` (corrigé par ${esc(meta.editedBy)}` : ' ('}${meta?.editedAt ? ` le ${esc(fmt(meta.editedAt))}` : ''}).</div>`
        : `<div style="margin:6px 0;font-size:13px;color:#B45309;font-weight:700;">🤖 Résumé généré automatiquement par Intelligence Artificielle locale et frugale — non vérifié.</div>`;

    const participantsHtml = (participants || []).length ? `
        <div style="margin:16px 0;">
            <div style="font-weight:700;color:#334155;margin-bottom:6px;">👥 Participants (${participants.length})</div>
            <ul style="margin:0;padding-left:18px;color:#334155;font-size:14px;line-height:1.6;">
                ${participants.map(p => `<li>${esc(p.name)} &lt;${esc(p.email)}&gt;</li>`).join('')}
            </ul>
        </div>` : '';

    const tasksHtml = (tasks || []).length ? `
        <div style="margin:16px 0;">
            <div style="font-weight:700;color:#334155;margin-bottom:6px;">✅ Plan d'actions (${tasks.length})</div>
            <ul style="margin:0;padding-left:18px;color:#334155;font-size:14px;line-height:1.6;">
                ${tasks.map(t => `<li>${esc(t.description)}${t.assignee ? ` — <strong>${esc(t.assignee)}</strong>` : ''}${t.deadline ? ` (échéance : ${esc(t.deadline)})` : ''}${t.requester ? ` · demandé par ${esc(t.requester)}` : ''}${t.added_by_name ? ` <span style="color:${esc(t.added_by_color || '#94a3b8')};">· ajoutée par ${esc(t.added_by_name)}</span>` : ''}</li>`).join('')}
            </ul>
        </div>` : '';

    // Mise à jour : le corps du mail affiche le compte rendu en « mode
    // révision » (insertions/suppressions colorées, déjà rendues en HTML par
    // renderAnnotatedMarkdown + marked.parse côté appelant) plutôt que la
    // version propre — on montre CE QUI A CHANGÉ depuis le dernier envoi, pas
    // juste la dernière version comme si de rien n'était. Envoi initial (pas
    // d'updateInfo) : rien à réviser, la version propre suffit.
    const mainContentHtml = (updateInfo && amendedHtml) ? amendedHtml : summaryHtml;
    const revisionLegendHtml = (updateInfo && amendedHtml) ? `
        <div style="margin-top:8px;font-size:12px;color:#64748b;">
            <span style="background:#2563eb1A;color:#2563eb;font-weight:600;">Surligné</span> = ajouté,
            <span style="text-decoration:line-through;opacity:0.75;">barré</span> = supprimé,
            depuis le dernier envoi (couleur = auteur de la modification). Le reste du texte est inchangé.
        </div>` : '';

    // Bouton « bulletproof » (table + bgcolor en attribut, pas seulement en
    // CSS) : un <a> avec juste padding/border-radius en style suffit pour la
    // plupart des clients mais rendait un bouton plat/moche dans le nouvel
    // Outlook — la construction en <table> est la seule qui s'affiche
    // correctement de façon fiable sur tous les clients de messagerie.
    // Bouton « bulletproof » complet : VML (arcsize) pour l'ancien Outlook —
    // seul moyen d'obtenir des coins arrondis sur son moteur Word, qui ignore
    // border-radius — et <table>/<a> pour tous les autres clients (nouveau
    // Outlook, webmail, Gmail...), qui eux gèrent déjà border-radius nativement.
    // Les deux blocs sont mutuellement exclusifs via les commentaires
    // conditionnels [if mso] : chaque client n'en voit qu'un seul.
    const amendHtml = (internal && amendUrl) ? `
        <div style="margin:16px 0;padding:14px 16px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:10px;text-align:center;">
            <!--[if mso]>
            <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${esc(amendUrl)}" style="height:42px;v-text-anchor:middle;width:290px;" arcsize="18%" stroke="f" fillcolor="#334155">
            <w:anchorlock/>
            <center style="color:#ffffff;font-family:Arial,sans-serif;font-size:13px;font-weight:bold;">✏️ Amender ce compte rendu</center>
            </v:roundrect>
            <![endif]-->
            <!--[if !mso]><!-->
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
                <tr>
                    <td align="center" bgcolor="#334155" style="background-color:#334155;border-radius:8px;">
                        <a href="${esc(amendUrl)}" target="_blank" style="display:inline-block;padding:10px 20px;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px;white-space:nowrap;">
                            ✏️ Amender ce compte rendu
                        </a>
                    </td>
                </tr>
            </table>
            <!--<![endif]-->
            <!-- Espaceur dédié à l'ancien Outlook : sa forme VML (roundrect) ne
                 réserve pas d'espace de bloc comme le ferait un <table> normal —
                 un simple margin-top sur le <div> suivant ne suffit pas, il faut
                 une ligne de hauteur explicite pour repousser le texte plus bas. -->
            <!--[if mso]>
            <table role="presentation" width="100%"><tr><td height="14" style="font-size:1px;line-height:14px;">&nbsp;</td></tr></table>
            <![endif]-->
            <div style="color:#64748b;font-size:12px;margin-top:14px;">Ajoutez une tâche oubliée ou corrigez le texte — vous devrez vous authentifier si vous ne l'êtes pas déjà.</div>
        </div>` : '';

    const attHtml = (attachmentNames || []).length ? `
        <div style="margin:16px 0;color:#334155;font-size:14px;">
            📎 <strong>Pièces jointes :</strong> ${attachmentNames.map(esc).join(', ')}
        </div>` : '';

    const noticeLines = String(noticeText || '').split('\n').map(l => l.trim()).filter(Boolean);
    const noticeHtml = noticeLines.length ? `
        <div style="margin:16px 0;padding:12px 16px;border:1px solid #FDE68A;background:#FFFBEB;border-radius:10px;color:#92400E;font-size:13px;line-height:1.5;">
            <div style="font-weight:700;margin-bottom:6px;">⚠️ À lire — compte rendu généré par Intelligence Artificielle</div>
            <ol style="margin:0;padding-left:18px;">
                ${noticeLines.map(l => `<li>${esc(l)}</li>`).join('')}
            </ol>
        </div>` : '';

    // Diffusion déclenchée par un amendement : bandeau distinct de l'envoi
    // initial, précisant qui a amendé (cette validation + tout l'historique
    // des amendeurs successifs de ce CR).
    const updateNamesHtml = (updateInfo?.amenders || [])
        .map(a => `<strong style="color:${esc(a.color)};">${esc(a.name)}</strong>`)
        .join(', ');
    const updateHtml = updateInfo ? `
        <div style="margin:12px 0;padding:12px 16px;border:1px solid #C7D2FE;background:#EEF2FF;border-radius:10px;color:#3730A3;font-size:13px;line-height:1.5;">
            <strong>🔄 Mise à jour du compte rendu</strong> — ce compte rendu a été amendé${updateNamesHtml ? ` par ${updateNamesHtml}` : ''} depuis le dernier envoi.
            ${revisionLegendHtml}
        </div>` : '';

    // Régénération IA depuis le dernier envoi (cf. runGenerateSummary côté app, qui repart de
    // zéro à chaque régénération) : le contenu ci-dessous est différent de ce qui a déjà été
    // envoyé — bandeau visible en tête de mail, distinct du "mode révision" d'updateHtml
    // (mutuellement exclusifs : isReplacementSend n'est calculé que pour un envoi normal, pas
    // pour la diffusion automatique déclenchée par un amendement).
    const replacementHtml = isReplacementSend ? `
        <div style="margin:12px 0;padding:12px 16px;border:2px solid #DC2626;background:#FEF2F2;border-radius:10px;color:#991B1B;font-size:13px;line-height:1.5;">
            <strong>⚠️ ANNULE ET REMPLACE</strong> — ce compte rendu a été régénéré par l'IA depuis le dernier envoi et remplace celui précédemment reçu pour cette réunion. Merci de ne tenir compte que de cette nouvelle version.
        </div>` : '';

    // PAS de tableau englobant supplémentaire ici (retiré — cf. commentaire de
    // forceBreakLongWords) : la largeur est déjà contrainte par le template
    // englobant (API Ville, width="750"/table-layout:fixed) — un wrapper de
    // plus ajoutait de la profondeur d'imbrication de tableaux, ce qui semble
    // faire buter la passerelle mail (constaté : c'est justement ce wrapper,
    // absent des mails plus anciens sans problème, qui coïncide avec
    // l'apparition de la corruption des espaces en &nbsp;).
    return `
        <p>Bonjour,</p>
        <p>${updateInfo
            ? `Le compte rendu de la réunion <strong>${esc(meetingTitle)}</strong>${meetingDate ? ` du ${esc(meetingDate)}` : ''} vient d'être mis à jour.`
            : isReplacementSend
                ? `Ce compte rendu <strong>ANNULE ET REMPLACE</strong> l'envoi précédent pour la réunion <strong>${esc(meetingTitle)}</strong>${meetingDate ? ` du ${esc(meetingDate)}` : ''}.`
                : `Vous recevez le résumé de la réunion <strong>${esc(meetingTitle)}</strong>${meetingDate ? ` du ${esc(meetingDate)}` : ''}.`}</p>
        ${updateHtml}
        ${replacementHtml}
        ${metaLine}
        ${statusLine}
        ${message ? `<div style="background:#f8fafc;border-left:3px solid #6366f1;padding:10px 14px;margin:12px 0;border-radius:6px;white-space:pre-wrap;">${esc(message)}</div>` : ''}
        ${noticeHtml}
        ${participantsHtml}
        ${attHtml}
        <div style="margin:16px 0;padding:16px;border:1px solid #e2e8f0;border-radius:10px;background:#ffffff;">
            ${mainContentHtml}
        </div>
        ${tasksHtml}
        ${amendHtml}
        ${internal ? `
        <div style="margin:16px 0;padding:14px 16px;border:1px solid #bae6fd;background:#f0f9ff;border-radius:10px;">
            <div style="font-weight:700;color:#0369a1;margin-bottom:6px;">📁 Transcript complet &amp; résumé disponibles</div>
            <div style="color:#0c4a6e;font-size:14px;line-height:1.5;">
                Le transcript complet et le résumé de cette réunion sont disponibles et accessibles via le
                <strong>magasin d'applications</strong> (bouton « Mon Transcript Manager »).
                ${magappUrl ? `<br/><a href="${esc(magappUrl)}" style="color:#0078a4;font-weight:600;">Ouvrir le magasin d'applications</a>` : ''}
            </div>
        </div>` : ''}
    `;
}

/** URL de base de l'application (pour les liens dans les mails) : réglage
 *  SQLite `app_base_url`, sinon variables d'environnement, sinon hôte de la
 *  requête courante. */

/**
 * Vérifié en pratique en comparant le HTML réellement reçu (extrait via
 * Outlook, COM) d'un mail correct et d'un mail cassé : poser word-wrap/
 * overflow-wrap/word-break en CSS (même en ligne, sur chaque élément) ne se
 * contente pas d'être ignoré par l'ancien Outlook — le moteur Word semble y
 * réagir en gelant TOUS les espaces du texte en &nbsp;, rendant le
 * problème pire qu'en leur absence (plus un seul point de coupure nulle
 * part). Ces propriétés ne doivent donc JAMAIS être ajoutées au HTML des
 * mails. Seul recours fiable pour les chaînes sans espace (texte de test
 * sans ponctuation, identifiant collé par erreur...) : donner un vrai point
 * de coupure — un espace de largeur nulle (U+200B) tous les ~10 caractères
 * à l'intérieur des mots de 14+ caractères. Ne touche jamais l'intérieur
 * d'une balise (attributs, src des images en base64, couleurs...),
 * uniquement le texte visible.
 */
function forceBreakLongWords(html) {
    const ZWSP = '​';
    return String(html || '').replace(/(<[^>]*>)|([^<]+)/g, (match, tag, text) => {
        if (tag) return tag;
        return text.replace(/[A-Za-z0-9]{14,}/g, (word) => word.replace(/(.{10})(?=.)/g, `$1${ZWSP}`));
    });
}

/** Ajoute du CSS en ligne aux tableaux Markdown rendus (marked.parse ne le
 *  fait pas) — indispensable pour les clients mail qui ignorent les <style>
 *  externes (ex. tableau collé depuis Word via l'éditeur riche). Ne pose
 *  volontairement PAS word-wrap/overflow-wrap/word-break — cf. le
 *  commentaire de forceBreakLongWords juste au-dessus : ça aggrave le
 *  problème sur l'ancien Outlook plutôt que de le résoudre. */
function inlineTableStyles(html) {
    return String(html || '')
        .replace(/<table>/g, '<table style="border-collapse:collapse;width:100%;margin:10px 0;font-size:13px;">')
        .replace(/<th>/g, '<th style="border:1px solid #cbd5e1;padding:6px 10px;background:#f1f5f9;text-align:left;font-weight:700;color:#334155;">')
        .replace(/<td>/g, '<td style="border:1px solid #e2e8f0;padding:6px 10px;text-align:left;color:#334155;">');
}

async function getAppBaseUrl(req) {
    const { getAppBaseUrl: resolveAppBaseUrl, APP_BASE_URL_FALLBACK } = require('../../shared/app_url');
    const resolved = await resolveAppBaseUrl();
    // Rien de configuré (dev) : on retombe sur l'hôte de la requête courante.
    if (resolved !== APP_BASE_URL_FALLBACK || !req) return resolved;
    return `${req.protocol}://${req.get('host')}`.replace(/\/+$/, '');
}

/** Persiste les champs organisationnels (fonction/direction/service) des
 *  participants éventuellement corrigés dans l'UI avant l'envoi (upsert sur
 *  transcript.meeting_participants). Partagé par l'envoi initial et la
 *  diffusion déclenchée par un amendement. */
async function persistEditedParticipants(db, meetingId, bodyParticipants) {
    for (const p of bodyParticipants) {
        const email = String(p?.email || '').toLowerCase().trim();
        if (!email.includes('@')) continue;
        const fonction = p?.fonction || null, direction = p?.direction || null, service = p?.service || null;
        try {
            const upd = await db.run(
                `UPDATE transcript.meeting_participants SET fonction = ?, direction = ?, service = ? WHERE meeting_id = ? AND LOWER(email) = ?`,
                [fonction, direction, service, meetingId, email]
            );
            if (!upd || !upd.changes) {
                await db.run(
                    `INSERT INTO transcript.meeting_participants (meeting_id, email, username, name, fonction, direction, service) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [meetingId, email, email.split('@')[0], p?.name || email, fonction, direction, service]
                );
            }
        } catch (e) { console.error('[TRANSCRIPT MAIL] maj participant échouée:', e.message); }
    }
}

/**
 * Construit le mail (résumé + tâches + historique des amendements) et
 * l'envoie à chaque destinataire de `targets` (Map<email, {email,name,internal}>),
 * puis journalise l'envoi (transcript.summary_sends). Partagé par l'envoi
 * manuel (sendMeetingSummary) et la diffusion automatique déclenchée par un
 * amendement (amendSummary).
 */
async function buildAndSendSummary(req, meetingId, targets, message, updateInfo = null) {
    const db = pgDb;
    const meeting = await db.get('SELECT * FROM transcript_meetings WHERE id = ?', [meetingId]);
    if (!meeting) return { error: 'Réunion non trouvée', status: 404 };
    const bodySummary = meeting.summary ? stripSummaryMeta(meeting.summary).trim() : '';
    if (!bodySummary) return { error: "Aucun résumé à envoyer. Générez d'abord un résumé IA.", status: 400 };
    if (!targets || targets.size === 0) return { error: 'Aucun destinataire sélectionné.', status: 400 };

    // "Annule et remplace" : uniquement pour un envoi normal (updateInfo est réservé à la
    // diffusion automatique déclenchée par un amendement, qui a déjà sa propre mention "mode
    // révision" — pas le même cas). S'applique quand le résumé actuel a été (ré)généré par l'IA
    // APRÈS le dernier envoi enregistré pour cette réunion (cf. runGenerateSummary côté app, qui
    // repart de zéro à chaque régénération) : ce nouvel envoi présente un contenu différent de
    // ce qui a déjà été envoyé, il faut le dire clairement plutôt que laisser croire à un simple
    // rappel du même compte rendu.
    let isReplacementSend = false;
    if (!updateInfo) {
        try {
            const lastSend = await db.get(
                'SELECT sent_at FROM transcript.summary_sends WHERE meeting_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1',
                [meetingId]
            );
            const lastSendAt = fixPgNaiveTimestamp(lastSend?.sent_at);
            // summary_requested_at est une colonne TEXT (chaîne ISO écrite via
            // new Date().toISOString()), pas TIMESTAMP — jamais affectée par le décalage de
            // fixPgNaiveTimestamp, utilisable directement.
            const generatedAt = meeting.summary_requested_at ? new Date(meeting.summary_requested_at) : null;
            isReplacementSend = !!(lastSendAt && generatedAt && !Number.isNaN(generatedAt.getTime()) && generatedAt.getTime() > lastSendAt.getTime());
        } catch (e) { console.error('[TRANSCRIPT MAIL] détection annule et remplace échouée:', e.message); }
    }

    // URL du magasin d'applications + lien d'amendement (optionnels).
    let magappUrl = process.env.MAGAPP_URL || '';
    try {
        const row = await getSqlite()?.get("SELECT setting_value FROM app_settings WHERE setting_key = 'magapp_base_url'");
        magappUrl = (row?.setting_value || '').trim() || magappUrl;
    } catch { /* optionnel */ }
    const appBaseUrl = await getAppBaseUrl(req);
    // Même logique d'accès que le lien de partage invité (?nomenu=1) : header
    // identique (Login.tsx affiche <Header/> + le même message), mais avec le
    // VRAI rôle du compte (via /api/login, pas /api/auth/ad-login-transcript)
    // pour pouvoir amender — cf. le marqueur amend=1 distingué dans Login.tsx.
    const amendUrl = appBaseUrl ? `${appBaseUrl}/transcriptmanager/meeting/${meetingId}?nomenu=1&amend=1` : '';

    // breaks:true — cohérent avec remark-breaks côté app : un simple retour à
    // la ligne (Enter) dans le texte amendé doit rester visible, sans exiger
    // du Markdown valide (double saut de ligne) de la part de l'amendeur.
    // inlineTableStyles : un tableau collé depuis Word (converti en Markdown
    // par l'éditeur riche) n'a aucune bordure une fois rendu en HTML — les
    // clients mail ignorant les feuilles de style externes, il faut du CSS
    // en ligne sur chaque balise pour qu'il s'affiche correctement.
    const summaryHtml = inlineTableStyles(marked.parse(bodySummary, { breaks: true }));
    const meetingDate = meeting.meeting_date ? new Date(meeting.meeting_date).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '';

    const participants = await buildParticipantsList(db, meetingId);
    const tasks = await db.all(
        `SELECT description, assignee, requester, deadline, is_completed, added_by_name, added_by_color FROM transcript.tasks WHERE meeting_id = ? AND deleted_at IS NULL ORDER BY id`,
        [meetingId]
    );
    // Mail de mise à jour (updateInfo présent) uniquement : rendu du compte
    // rendu en « mode révision » — seuls les changements depuis le dernier
    // envoi restent colorés (insertions/suppressions), le reste redevient du
    // texte neutre (déjà connu des destinataires). Remplace la version
    // "propre" dans le corps du mail (cf. mainContentHtml côté
    // buildSummaryEmailHtml) — on montre CE QUI A CHANGÉ, pas juste la
    // dernière version comme si de rien n'était. Envoi initial : rien à
    // réviser, inutile de calculer.
    let amendedHtml = '';
    if (updateInfo) {
        try {
            const spans = JSON.parse(meeting.summary_annotated_spans || 'null') || [];
            const sinceAt = updateInfo.sinceSentAt || null;
            if (spans.length && hasRecentAmendments(spans, sinceAt)) {
                const annotatedMd = renderAnnotatedMarkdown(spans, { sinceAt });
                amendedHtml = inlineTableStyles(marked.parse(annotatedMd, { breaks: true }));
            }
        } catch (e) { console.error('[TRANSCRIPT MAIL] rendu amendements échoué:', e.message); }
    }
    const meta = {
        requester: meeting.summary_requester || null,
        model: meeting.summary_model || null,
        requestedAt: meeting.summary_requested_at || null,
        durationMs: meeting.summary_duration_ms != null ? meeting.summary_duration_ms : null,
        editedBy: meeting.summary_edited_by || null,
        editedAt: meeting.summary_edited_at || null,
    };
    const noticeText = await getSummaryNoticeText();

    // Pièces jointes de la réunion → envoyées en pièces jointes du mail.
    const attRows = await db.all(
        `SELECT * FROM transcript.meeting_attachments WHERE meeting_id = ? ORDER BY created_at`,
        [meetingId]
    );
    const attachments = [];
    const attachmentNames = [];
    for (const att of attRows) {
        const displayName = att.original_name || att.filename || 'fichier';
        try {
            const storagePath = att.file_path || (storage.isStoragePath(att.filename) ? att.filename : null);
            let buf = null;
            if (storagePath) {
                const f = await storage.getFileForServe(storagePath);
                if (f) buf = f.buffer || (f.absolutePath ? fs.readFileSync(f.absolutePath) : null);
            } else {
                const p = path.join(__dirname, '..', '..', 'file_reunions', att.filename);
                if (fs.existsSync(p)) buf = fs.readFileSync(p);
            }
            if (buf) {
                attachments.push({ filename: displayName, content: buf.toString('base64') });
                attachmentNames.push(displayName);
            }
        } catch (e) {
            console.error('[TRANSCRIPT MAIL] PJ non ajoutée:', displayName, e.message);
        }
    }

    let sent = 0, failed = 0;
    const errors = [];
    for (const t of targets.values()) {
        try {
            const html = forceBreakLongWords(buildSummaryEmailHtml({
                summaryHtml, message: message || '', meetingTitle: meeting.title || 'Réunion',
                meetingDate, internal: t.internal, magappUrl, amendUrl,
                participants, tasks, amendedHtml, meta, attachmentNames,
                noticeText, updateInfo, isReplacementSend,
            }));
            const subject = (updateInfo
                ? `Mise à jour du compte rendu de la réunion : ${meeting.title || ''}`
                : isReplacementSend
                    ? `ANNULE ET REMPLACE — Résumé de la réunion : ${meeting.title || ''}`
                    : `Résumé de la réunion : ${meeting.title || ''}`).trim();
            // Envoi via l'API Ville (APM) → template général de la Ville.
            // Repli sur le mailer local (template DSI Hub) si l'APM n'est
            // pas configurée ou est indisponible.
            try {
                await apmMail.sendMail({ to: t.email, subject, content: html, attachments });
            } catch (apmErr) {
                console.error('[TRANSCRIPT MAIL] API Ville indisponible, repli mailer local:', apmErr.message);
                if (typeof _sendMail !== 'function') throw apmErr;
                await _sendMail(t.email, subject, html, attachments, 'transcript');
            }
            sent++;
        } catch (e) {
            failed++;
            errors.push(`${t.email}: ${e.message}`);
            console.error('[TRANSCRIPT MAIL] échec pour', t.email, e.message);
        }
    }

    // Journalise l'envoi (date/heure, expéditeur, destinataires).
    let sentAt = null;
    try {
        const recipientList = Array.from(targets.values()).map(t => t.email).join('; ');
        const logRes = await db.run(
            `INSERT INTO transcript.summary_sends (meeting_id, sent_at, sent_by, recipients, sent_count, failed_count) VALUES (?, NOW(), ?, ?, ?, ?)`,
            [meetingId, req?.user?.username || null, recipientList, sent, failed]
        );
        const row = await db.get(`SELECT sent_at FROM transcript.summary_sends WHERE id = ?`, [logRes.lastID]);
        sentAt = fixPgNaiveTimestamp(row?.sent_at);
    } catch (e) {
        console.error('[TRANSCRIPT MAIL] journalisation échouée:', e.message);
    }

    return { sent, failed, total: targets.size, errors, sent_at: sentAt };
}

/** Reconstitue la Map de destinataires (email → {email,name,internal}) à
 *  partir du dernier envoi journalisé (transcript.summary_sends) pour cette
 *  réunion — sert à rediffuser automatiquement après un amendement, aux mêmes
 *  destinataires que l'envoi initial. Renvoie aussi la date de ce dernier
 *  envoi (sentAt), pour ne montrer dans le mail de mise à jour que les
 *  amendements survenus depuis. */
/**
 * Corrige la lecture d'une colonne Postgres `TIMESTAMP` (sans fuseau) écrite sous une session
 * normalisée en UTC (cf. pool.on('connect', ... SET timezone = 'UTC') dans pg_db.js) : le pilote
 * node-postgres, pour une colonne SANS fuseau, construit le Date en interprétant les chiffres
 * lus comme une heure LOCALE (fuseau du process Node, pas de la session SQL) — sur un serveur en
 * Europe/Paris, une valeur stockée "16:03:13" (UTC, écrite sous session UTC) ressort donc comme
 * 16:03:13 heure de Paris, soit 14:03:13 UTC réel : 2h d'écart (heure d'été) avec le "vrai" UTC
 * qu'elle représente. Les chiffres lus (année/mois/jour/heure/minute/seconde) sont en revanche
 * corrects — on les ré-interprète simplement comme UTC plutôt que comme heure locale.
 * Sans cette correction, comparer ce timestamp à s.at (chaîne ISO déjà correctement UTC, écrite
 * en mémoire via new Date().toISOString() dans applyDiffToSpans) rendait `sinceAt` trop ancien de
 * 2h — le mail de mise à jour traitait alors des amendements bien antérieurs comme "récents" et
 * les affichait tous en couleur, au lieu du seul amendement déclenchant cet envoi.
 */
function fixPgNaiveTimestamp(d) {
    if (!d) return null;
    const date = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(date.getTime())) return null;
    return new Date(Date.UTC(
        date.getFullYear(), date.getMonth(), date.getDate(),
        date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()
    ));
}

async function getLastSendTargets(db, meetingId) {
    const last = await db.get(
        'SELECT recipients, sent_at FROM transcript.summary_sends WHERE meeting_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1',
        [meetingId]
    );
    const emails = String(last?.recipients || '').split(/[;,]/).map(e => e.trim().toLowerCase()).filter(e => e.includes('@'));
    if (!emails.length) return { targets: new Map(), sentAt: null };
    const participants = await buildParticipantsList(db, meetingId);
    const byEmail = new Map(participants.map(p => [p.email, p]));
    const targets = new Map();
    for (const email of emails) {
        const p = byEmail.get(email);
        targets.set(email, { email, name: p?.name || email, internal: p ? p.internal : await isInternalEmail(db, email) });
    }
    // .toISOString() : pg renvoie sent_at comme un objet Date, jamais comme la
    // chaîne ISO que portent les spans (s.at, écrits via new Date().toISOString()
    // dans applyDiffToSpans). Comparer une chaîne à un Date avec ">" force sa
    // conversion via toString() ("Mon Sep 14 2026 16:30:26 GMT+0200...") plutôt
    // que sa valeur temporelle — cette comparaison est alors TOUJOURS fausse
    // (le format ne trie jamais correctement face à une chaîne ISO), donc
    // hasRecentAmendments/renderAnnotatedMarkdown(sinceAt) ne détectaient jamais
    // le moindre amendement récent : le mail de mise à jour montrait toujours
    // la version "propre" au lieu du mode révision. D'où la normalisation ici,
    // à la source, plutôt que dans chaque comparaison en aval.
    // fixPgNaiveTimestamp : sent_at est une colonne TIMESTAMP sans fuseau, sujette au
    // décalage de 2h décrit sur cette fonction — sans quoi sinceAt serait trop ancien
    // et le mail traiterait à tort tout l'historique comme "récent" (tout coloré).
    const fixedSentAt = fixPgNaiveTimestamp(last?.sent_at);
    return { targets, sentAt: fixedSentAt ? fixedSentAt.toISOString() : null };
}

const DEFAULT_PROMPT_TEMPLATE = `Tu es un assistant spécialisé dans la synthèse de réunions de direction d'un service informatique (DSI) municipal.
Ta mission est de produire un compte-rendu clair, structuré et professionnel à partir de la transcription fournie.

REUNION : {REUNION}

TRANSCRIPTION :
{TRANSCRIPTION}

---

STRUCTURE DU COMPTE-RENDU (MARKDOWN) :
## Résumé exécutif
(3 à 5 phrases résumant l'essentiel de la réunion)

## Points abordés
(liste des sujets discutés avec une brève description)

## Décisions prises
(liste des décisions actées, ou « Aucune décision formelle » si applicable)

---

INSTRUCTIONS CRITIQUES :
1. Ne rédige PAS de section "Plan d'action" ou "Tâches" dans le texte Markdown.
2. Ne fais AUCUNE mention du bloc JSON à la fin.
3. Ajoute ENSUITE un bloc JSON délimité par \`\`\`json contenant la liste des tâches.

FORMAT DU JSON :
\`\`\`json
[
  {"what": "Description", "who": "Responsable", "req": "Demandeur", "when": "Échéance", "ts": "HH:MM:SS"}
]
\`\`\``;

/**
 * Niveau de détail choisi par l'utilisateur au moment de la génération (au même titre que le
 * modèle IA) — injecté en tête du prompt (avant le prompt d'analyse lui-même, admin par défaut
 * ou personnalisé) pour que l'IA ajuste directement la longueur/le degré de détail de sa
 * réponse, plutôt que de reformater a posteriori un résumé déjà généré à un niveau fixe.
 * 'normal' n'ajoute aucune consigne : c'est le comportement déjà attendu du prompt existant
 * (résumé exécutif 3-5 phrases, points abordés avec brève description).
 */
const SUMMARY_LEVEL_INSTRUCTIONS = {
    sommaire: `CONSIGNE DE NIVEAU DE DÉTAIL — SOMMAIRE : produis un compte-rendu TRÈS CONCIS. Résumé exécutif en 1 à 2 phrases maximum. Points abordés : une ligne par sujet (titre + quelques mots, sans développement). Décisions prises : liste brève, une ligne par décision. Ne développe aucun sujet — vise la synthèse la plus courte possible tout en gardant toutes les décisions et tâches.\n\n`,
    normal: '',
    detaille: `CONSIGNE DE NIVEAU DE DÉTAIL — DÉTAILLÉ : produis un compte-rendu DÉTAILLÉ et EXHAUSTIF. Résumé exécutif développé (8 à 12 phrases couvrant le contexte, les enjeux discutés et les conclusions). Pour chaque point abordé, développe sur plusieurs phrases : contexte, arguments échangés, éventuels désaccords ou nuances, conclusion du point — ne te limite pas à une brève description. Décisions prises : indique aussi leur justification/motivation quand elle ressort de la transcription. Ne raccourcis aucun sujet abordé en réunion.\n\n`,
};

/**
 * Consigne dédiée aux transcriptions à UN SEUL orateur étiqueté (réunion
 * « présentiel » : un seul micro / compte Teams a capté toute la salle, donc
 * toute la conversation est attribuée à une seule personne alors que plusieurs
 * interlocuteurs parlent). Ajoutée en tête du prompt d'analyse (avant le prompt
 * par défaut ou personnalisé, qui garde la structure du CR et le bloc JSON).
 * L'IA doit reconstituer les tours de parole et les rôles d'après le contenu,
 * signaler ce qui est déduit avec un degré de certitude, et n'inventer aucun nom.
 * Marqueurs :
 *  - {PARTICIPANTS} : participants enregistrés/ajoutés pour la réunion ;
 *  - {CONTEXTE}     : contexte libre saisi par l'utilisateur avant l'analyse
 *    (facultatif). Si un prompt personnalisé en admin ne contient pas ce
 *    marqueur, le contexte est tout de même ajouté (cf. buildSummaryPrompt).
 */
const PHYSICAL_MEETING_INSTRUCTIONS = `CONSIGNE SPÉCIALE — TRANSCRIPTION À UN SEUL ORATEUR ÉTIQUETÉ, MAIS PLUSIEURS INTERLOCUTEURS RÉELS

SITUATION
La transcription ci-dessous attribue toutes les paroles à UNE SEULE personne. C'est un artefact technique : un seul micro (celui du compte Teams qui a lancé l'enregistrement, souvent posé dans une salle de réunion) a capté TOUS les échanges. En réalité, PLUSIEURS personnes ont parlé. L'étiquette d'orateur placée devant chaque ligne indique seulement qui a enregistré : elle ne dit RIEN de qui parle. Ignore-la pour attribuer les propos. Le découpage des lignes ne suit pas non plus forcément les changements d'interlocuteur : une même ligne peut contenir une question et sa réponse.

CONTEXTE FOURNI PAR L'UTILISATEUR (facultatif) :
{CONTEXTE}

PARTICIPANTS CONNUS OU AJOUTÉS (liste éventuellement incomplète ; certains n'ont peut-être pas parlé) :
{PARTICIPANTS}

MÉTHODE (raisonne ainsi avant de rédiger ; ne recopie pas ce raisonnement dans la réponse)
1. Reconstitue les tours de parole à partir des indices de changement d'interlocuteur :
   - une question suivie de sa réponse ; un « oui », « non », « d'accord », « alors » ou « justement » qui répond à ce qui précède ;
   - les formules d'adresse (« tu as vu… », « vous pouvez nous dire… », « Madame la Directrice », « merci Paul ») et les prénoms interpellés ;
   - un changement de point de vue (« chez nous, au service… », « de mon côté », « vous, à la DSI… ») ;
   - un désaccord, une objection ou une nuance apportée à ce qui vient d'être dit ;
   - un changement de ton, de registre ou de niveau de détail technique ; le passage du pilotage de la réunion (ordre du jour, relances, tours de table) à l'exposé d'un expert.
2. Regroupe ces tours en interlocuteurs distincts et stables. Donne à chacun un libellé neutre, cohérent d'un bout à l'autre du compte rendu : « Intervenant A », « Intervenant B »… ou un libellé de rôle quand il est plus parlant (« l'animateur de la réunion », « le référent technique », « la représentante des finances »).
3. Déduis le rôle de chacun d'après ce qu'il dit : qui anime et distribue la parole, qui arbitre et décide, qui présente un dossier, qui apporte une expertise (technique, juridique, budgétaire, RH…), qui exprime un besoin métier, qui s'engage à faire quelque chose.
4. Ne rattache un NOM à un interlocuteur que sur un indice explicite : il est appelé par son nom juste avant de répondre, il se présente, ou le contexte fourni ou la liste des participants associe sans ambiguïté ce rôle à ce nom (par exemple, une seule personne de la liste occupe la fonction dont l'interlocuteur parle manifestement). À défaut, garde le libellé neutre.
5. Attribue à chaque déduction un degré de certitude :
   - « certain » : nom ou rôle dit explicitement dans la transcription ;
   - « probable » : plusieurs indices concordants ;
   - « hypothèse » : un seul indice, ou un indice faible.

RÈGLES ABSOLUES
- N'invente AUCUN nom, prénom ni fonction. Un nom ne peut venir que de la transcription, du contexte fourni ou de la liste des participants.
- Ne présente jamais une déduction comme un fait : toute attribution déduite est signalée comme telle (« probablement », « semble-t-il », « (déduit) »).
- Quand une prise de parole ne peut pas être attribuée, écris « un participant » ou « l'assemblée » plutôt que de forcer une attribution.
- N'attribue pas la réunion à la personne nommée dans l'étiquette d'orateur : elle a pu parler peu, voire pas du tout.
- Le fond prime : sujets, arguments, décisions et actions doivent être complets et exacts, même si l'identité des intervenants reste incertaine.
- Le contexte fourni aide à interpréter la transcription (nature de la réunion, personnes attendues, vocabulaire) ; il ne la remplace pas. Ne rapporte aucun échange ni aucune décision qui n'y figure pas.

SECTIONS À AJOUTER AU COMPTE RENDU (en plus de la structure demandée plus bas)
Juste après « ## Résumé exécutif », insère :

## Participants supposés
> Transcription à un seul orateur étiqueté : les intervenants ci-dessous sont déduits du contenu des échanges et restent à vérifier.

puis un tableau Markdown : | Intervenant | Rôle supposé | Indices | Certitude |
- Intervenant : le nom s'il est établi selon le point 4 de la méthode, sinon le libellé neutre.
- Indices : justification courte, avec horodatage si possible (ex. « interpellé "Karim" à 00:12:40 », « répond aux questions techniques sur le réseau »).
- Certitude : certain, probable ou hypothèse.
Sous le tableau, si des personnes de la liste des participants ne semblent jamais intervenir, indique-le en une phrase (« présence non confirmée par les échanges »).

Dans « ## Points abordés » et « ## Décisions prises », reprends exactement les mêmes libellés d'intervenants que dans le tableau, pour que le lecteur suive qui porte quelle position.

À la fin du compte rendu Markdown, ajoute :

## Fiabilité de l'attribution
(2 à 4 phrases : ce qui est établi, ce qui est déduit, et les passages où l'attribution est la plus incertaine, avec leurs horodatages si possible.)

BLOC JSON DES TÂCHES
- "who" et "req" : le nom seulement s'il est établi ; sinon le libellé d'intervenant ou de rôle (ex. « Intervenant B (référent technique, déduit) ») ; chaîne vide si personne n'est identifiable. Jamais de nom deviné.
- "ts" : l'horodatage de la ligne où l'action est décidée ou acceptée.

`;

/** Longueur maximale du contexte libre saisi avant l'analyse (caractères). */
const MAX_MEETING_CONTEXT_CHARS = 2000;

/** Nettoie le contexte libre envoyé par le front : chaîne, espaces superflus
 *  retirés, longueur bornée. Renvoie '' si rien d'exploitable. */
function sanitizeMeetingContext(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/\r\n?/g, '\n').trim().slice(0, MAX_MEETING_CONTEXT_CHARS).trim();
}

/**
 * Assemble le prompt envoyé à l'IA (fonction pure, testée sans base ni IA).
 *  - consigne de niveau de détail en tête ;
 *  - réunion à un seul orateur (mode 'physique') : consigne dédiée, avec la
 *    liste des participants et le contexte saisi par l'utilisateur ;
 *  - puis le prompt d'analyse (par défaut ou personnalisé en admin).
 * Les réunions à plusieurs orateurs ne reçoivent ni consigne dédiée ni contexte.
 * replaceAll avec une fonction (et non une chaîne) : String.replace[All]()
 * interprète sinon les séquences spéciales ($&, $`, $'…) présentes dans le
 * texte inséré (un transcript ou un contexte contenant un « $ »).
 */
function buildSummaryPrompt({ promptTemplate, title, transcriptText, niveau = 'normal', meetingMode, physicalTemplate, participantsText, contexte }) {
    const levelInstruction = SUMMARY_LEVEL_INSTRUCTIONS[niveau] || '';
    let physicalInstruction = '';
    if (meetingMode === 'physique') {
        const template = (physicalTemplate || '').trim() ? physicalTemplate : PHYSICAL_MEETING_INSTRUCTIONS;
        const ctx = sanitizeMeetingContext(contexte);
        physicalInstruction = template
            .replaceAll('{PARTICIPANTS}', () => participantsText || 'Aucun participant renseigné pour le moment.')
            .replaceAll('{CONTEXTE}', () => ctx || 'Aucun contexte fourni.');
        // Prompt personnalisé en admin sans marqueur {CONTEXTE} : le contexte
        // saisi doit tout de même parvenir à l'IA.
        if (ctx && !template.includes('{CONTEXTE}')) {
            physicalInstruction = physicalInstruction.trimEnd()
                + `\n\nCONTEXTE DE LA RÉUNION FOURNI PAR L'UTILISATEUR (aide à l'interprétation de la transcription, à ne pas rapporter comme un échange) :\n${ctx}\n\n`;
        }
        if (!physicalInstruction.endsWith('\n\n')) physicalInstruction = physicalInstruction.trimEnd() + '\n\n';
    }
    return levelInstruction + physicalInstruction + (promptTemplate || DEFAULT_PROMPT_TEMPLATE)
        .replaceAll('{REUNION}', () => title || '')
        .replaceAll('{TRANSCRIPTION}', () => transcriptText);
}

/**
 * Controller for Transcript Manager module
 */
let importJobs = {};
// Jobs de génération IA asynchrones (POST /meeting/:id/summarize renvoie un jobId,
// le front poll /summarize-status/:jobId). Permet de ne plus jamais retenir une
// requête HTTP 20+ minutes (proxies intermédiaires → 504), le traitement continue
// en arrière-plan côté serveur.
let summarizeJobs = {};

const transcriptController = {
    setSendMail(fn) { _sendMail = fn; },

    /**
     * Get all meetings
     */
    getMeetings: async (req, res) => {
        try {
            const db = pgDb;
            const { username, email } = req.user;
            // Seuls le lien de partage et les admins DSI voient tout. Les agents
            // magapp (transcript_agent) utilisent les MÊMES règles d'accès que
            // les utilisateurs DSIHub, en plus de leurs propres transcripts.
            const canSeeAll = isSuperAdmin(req.user) || (req.user.scope === 'transcript' && req.user.role !== 'transcript_agent');

            const pm = participantMatchParams(req.user);

            let meetings;
            if (canSeeAll) {
                meetings = await db.all(`
                    SELECT m.*,
                    (SELECT COUNT(DISTINCT speaker_name) FROM transcript_cues WHERE meeting_id = m.id) as speaker_count,
                    (SELECT string_agg(DISTINCT speaker_email, ',') FROM transcript_cues WHERE meeting_id = m.id AND speaker_email IS NOT NULL) as speaker_emails,
                    (SELECT MAX(start_seconds) FROM transcript_cues WHERE meeting_id = m.id) as duration_seconds,
                    (SELECT COALESCE(SUM(LENGTH(text)), 0) FROM transcript_cues WHERE meeting_id = m.id) as char_count
                    FROM transcript_meetings m
                    ORDER BY meeting_date DESC NULLS LAST, created_at DESC
                `);
            } else {
                const emailLocal = (email || username || '').split('@')[0].toLowerCase();
                const emailFull = `${emailLocal}@ivry94.fr`;
                meetings = await db.all(`
                    SELECT m.*,
                    (SELECT COUNT(DISTINCT speaker_name) FROM transcript_cues WHERE meeting_id = m.id) as speaker_count,
                    (SELECT string_agg(DISTINCT speaker_email, ',') FROM transcript_cues WHERE meeting_id = m.id AND speaker_email IS NOT NULL) as speaker_emails,
                    (SELECT MAX(start_seconds) FROM transcript_cues WHERE meeting_id = m.id) as duration_seconds,
                    (SELECT COALESCE(SUM(LENGTH(text)), 0) FROM transcript_cues WHERE meeting_id = m.id) as char_count
                    FROM transcript_meetings m
                    WHERE (
                        LOWER(m.owner_username) = LOWER(?)
                        OR m.reunion_id IS NOT NULL
                        AND EXISTS (
                            SELECT 1 FROM reunion_participants rp
                            WHERE rp.reunion_id = m.reunion_id
                            AND (LOWER(rp.email) = ? OR LOWER(rp.email) = ? OR LOWER(rp.ad_username) = ?)
                            AND rp.statut_presence IN ('present', 'excuse', 'info')
                        )
                    )
                    OR EXISTS (
                        SELECT 1 FROM transcript_cues tc
                        WHERE tc.meeting_id = m.id
                        AND (LOWER(tc.speaker_email) = ? OR LOWER(tc.speaker_email) = ?)
                    )
                    OR (
                        m.shared_with_direction IS NOT NULL
                        AND EXISTS (
                            SELECT 1 FROM hub_consommables.consumable_requests cr
                            WHERE LOWER(cr.username) = LOWER(?)
                            AND cr.direction = m.shared_with_direction
                        )
                    )
                    OR (
                        m.shared_with_service IS NOT NULL
                        AND EXISTS (
                            SELECT 1 FROM hub_consommables.consumable_requests cr
                            WHERE LOWER(cr.username) = LOWER(?)
                            AND cr.service = m.shared_with_service
                        )
                    )
                    ${participantExistsSql()}
                    ORDER BY meeting_date DESC NULLS LAST, created_at DESC
                `, [username, emailFull, emailLocal, emailLocal, emailFull, emailLocal, username, username, ...pm]);
            }
            // Mode « présentiel » : la colonne prime, sinon repli calculé sur le
            // nombre d'intervenants (réunions importées avant l'ajout de la colonne).
            const withMode = meetings.map(m => ({
                ...m,
                meeting_mode: m.meeting_mode || computeMeetingMode(Number(m.speaker_count || 0)),
            }));
            res.json(withMode);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Get import status
     */
    getImportStatus: (req, res) => {
        const { jobId } = req.params;
        const job = importJobs[jobId];
        if (!job) return res.status(404).json({ status: 'error', message: 'Job non trouvé' });
        res.json(job);
    },

    /**
     * Liste les dernières réunions Teams (calendrier de l'utilisateur courant)
     * disposant d'un transcript Graph. Marque les transcripts déjà importés
     * (idempotence par teams_transcript_id) pour que le front puisse le gérer
     * côté utilisateur.
     */
    listTeamsTranscripts: async (req, res) => {
        try {
            const userEmail = req.user?.email || `${(req.user?.username || '').split('@')[0].toLowerCase()}@ivry94.fr`;
            if (!userEmail || !userEmail.includes('@')) {
                return res.status(400).json({ error: 'Aucune adresse email associée à votre compte.' });
            }

            // Fenêtre de recherche paramétrable pas à pas (front : bouton « + 30 jours »)
            const requestedDays = parseInt(req.query.days, 10);
            const days = Number.isFinite(requestedDays) ? Math.min(Math.max(requestedDays, 30), 730) : 30;

            const result = await teamsTranscript.listTeamsTranscripts(userEmail, days);
            if (!result.ok) return res.status(502).json({ error: result.error });

            // Transcripts déjà présents en base (idempotence)
            const imported = new Set();
            const rows = await pgDb.all('SELECT teams_transcript_id FROM transcript_meetings WHERE teams_transcript_id IS NOT NULL');
            for (const r of rows) imported.add(r.teams_transcript_id);

            const meetings = (result.meetings || []).map(m => ({ ...m, already_imported: imported.has(m.transcriptId) }));
            res.json({ days, meetings, warnings: result.warnings || [], inaccessible: result.inaccessible || [], noTranscript: result.noTranscript || [] });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Importe un transcript Teams Graph comme NOUVELLE réunion (sans lien avec
     * le module rencontres) : téléchargement du VTT → création du transcript →
     * pipeline d'insertion des cues (résolution AD + fusion) en job asynchrone
     * (importJobs, pollé côté front via /upload-status/:jobId).
     *
     * En cas de duplicata (même teams_transcript_id déjà importé), renvoie 409
     * avec existingMeetingId — le front demande à l'utilisateur ; si overwrite
     * vaut true, l'ancienne réunion est supprimée et on réimporte.
     */
    importTeamsTranscript: async (req, res) => {
        try {
            const { meetingId, transcriptId, subject, startDateTime, transcriptContentUrl, overwrite, participantEmails, participants } = req.body || {};
            if (!meetingId || !transcriptId) return res.status(400).json({ error: 'meetingId et transcriptId requis' });

            const userEmail = req.user?.email || `${(req.user?.username || '').split('@')[0].toLowerCase()}@ivry94.fr`;
            if (!userEmail || !userEmail.includes('@')) {
                return res.status(400).json({ error: 'Aucune adresse email associée à votre compte.' });
            }

            const existing = await pgDb.get('SELECT id, title FROM transcript_meetings WHERE teams_transcript_id = ?', [transcriptId]);
            if (existing && !overwrite) {
                return res.status(409).json({ error: 'Ce transcript a déjà été importé.', existingMeetingId: existing.id, existingTitle: existing.title });
            }
            if (existing && overwrite) {
                await deleteMeetingById(existing.id);
            }

            const jobId = `teams_${Date.now()}`;
            importJobs[jobId] = { progress: 0, status: 'starting', source: 'teams' };
            res.json({ jobId });

            (async () => {
                try {
                    importJobs[jobId].status = 'téléchargement depuis Teams';
                    importJobs[jobId].progress = 5;
                    const content = await teamsTranscript.fetchTranscriptContent(userEmail, meetingId, transcriptId, transcriptContentUrl);

                    const title = (subject || `Réunion Teams ${new Date(startDateTime || Date.now()).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}`).trim();
                    const meetingDate = startDateTime ? new Date(startDateTime) : null;

                    const result = await pgDb.run(
                        'INSERT INTO transcript_meetings (title, meeting_date, source, teams_transcript_id, owner_username) VALUES (?, ?, ?, ?, ?)',
                        [title, meetingDate ? meetingDate.toISOString() : null, 'teams', transcriptId, (req.user?.username || '').toLowerCase()]
                    );
                    const newMeetingId = result.lastID;

                    // Mémorise les participants Teams (emails) pour partager le
                    // transcript avec tous les invités, Magasin d'applications inclus.
                    try {
                        const emails = Array.isArray(participantEmails) ? participantEmails : [];
                        const names = Array.isArray(participants) ? participants : [];
                        const seen = new Set();
                        for (let i = 0; i < emails.length; i++) {
                            const email = String(emails[i] || '').toLowerCase().trim();
                            if (!email || !email.includes('@') || seen.has(email)) continue;
                            seen.add(email);
                            await pgDb.run(
                                'INSERT INTO transcript.meeting_participants (meeting_id, email, username, name) VALUES (?, ?, ?, ?)',
                                [newMeetingId, email, email.split('@')[0], names[i] || null]
                            );
                        }
                    } catch (e) {
                        console.error('[TEAMS IMPORT] participants insert failed:', e.message);
                    }

                    importJobs[jobId].status = 'analyse';
                    const cues = parseTranscript(content);
                    importJobs[jobId].meetingId = newMeetingId;
                    await processCuesForMeeting(importJobs[jobId], cues, newMeetingId);
                } catch (err) {
                    console.error('[TEAMS IMPORT ERROR]', err.message);
                    importJobs[jobId].status = 'error';
                    importJobs[jobId].message = err.response?.data?.error?.message || err.message;
                }
            })();
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Get meeting details with cues
     */
    getMeeting: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const { username, email } = req.user;
            // Seuls le lien de partage et les admins DSI voient tout.
            const canSeeAll = isSuperAdmin(req.user) || (req.user.scope === 'transcript' && req.user.role !== 'transcript_agent');

            const meeting = await db.get('SELECT * FROM transcript_meetings WHERE id = ?', [meetingId]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });

            if (!canSeeAll) {
                const canAccess = await isMeetingParticipant(db, meetingId, req.user);
                if (!canAccess) return res.status(403).json({ error: 'Accès refusé' });
            }

            const cues = await db.all('SELECT * FROM transcript_cues WHERE meeting_id = ? ORDER BY start_seconds', [meetingId]);
            // Historique figé des amendements de texte (cf. amendSummary).
            let summaryAmendments = [];
            try {
                const rows = await db.all(
                    'SELECT id, username, name, color, created_at, recipients_json, recipients_internal_count, recipients_external_count FROM transcript.summary_amendments WHERE meeting_id = ? ORDER BY created_at ASC',
                    [meetingId]
                );
                // recipients_json : NULL pour un amendement antérieur à cette colonne, ou
                // n'ayant déclenché aucune diffusion (aucun destinataire connu) — pas d'erreur,
                // le front n'affiche alors simplement pas la mention "Envoyé à...".
                // created_at : colonne TIMESTAMP sans fuseau, sujette au décalage de 2h décrit
                // sur fixPgNaiveTimestamp — corrigée ici pour que l'heure affichée dans la
                // timeline des amendements (app) soit la vraie heure UTC, pas décalée.
                summaryAmendments = rows.map(r => {
                    let recipients = null;
                    try { recipients = r.recipients_json ? JSON.parse(r.recipients_json) : null; } catch { /* ignore */ }
                    return { ...r, created_at: fixPgNaiveTimestamp(r.created_at), recipients };
                });
            } catch { /* table pas encore migrée */ }
            // Dernier envoi du compte rendu (date/heure, expéditeur, destinataires).
            let summaryLastSend = null;
            try {
                const row = await db.get(
                    'SELECT sent_at, sent_by, recipients, sent_count, failed_count FROM transcript.summary_sends WHERE meeting_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1',
                    [meetingId]
                );
                summaryLastSend = row ? { ...row, sent_at: fixPgNaiveTimestamp(row.sent_at) } : null;
            } catch { /* table pas encore migrée */ }
            // Contenu de tous les amendements fusionnés en un seul rendu Markdown
            // (chaque portion colorée par son auteur) — affiché par l'app sous le
            // résumé, cf. renderAnnotatedMarkdown.
            let summaryAmendedMarkdown = null;
            try {
                const spans = JSON.parse(meeting.summary_annotated_spans || 'null') || [];
                if (spans.some(s => s.type !== 'text')) summaryAmendedMarkdown = renderAnnotatedMarkdown(spans, {});
            } catch { /* pas encore d'amendement */ }
            // Mode de la réunion : colonne renseignée à l'import ; repli calculé
            // pour les réunions importées avant l'ajout de la colonne.
            let meetingMode = meeting.meeting_mode;
            if (!meetingMode) {
                const sc = await db.get(
                    `SELECT COUNT(DISTINCT speaker_name) AS n FROM transcript_cues WHERE meeting_id = ? AND speaker_name IS NOT NULL AND speaker_name <> 'Inconnu'`,
                    [meetingId]
                );
                meetingMode = computeMeetingMode(Number(sc?.n || 0));
            }
            res.json({
                ...meeting,
                meeting_mode: meetingMode,
                cues,
                summary_last_send: summaryLastSend,
                summary_amendments: summaryAmendments,
                summary_amended_markdown: summaryAmendedMarkdown,
                summary_notice: await getSummaryNoticeText(),
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Liste les participants d'une réunion (importés depuis Teams + intervenants
     * du transcript), en distinguant internes et externes. Sert à l'envoi du
     * résumé par mail (cases à cocher).
     */
    getMeetingParticipants: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const meeting = await db.get('SELECT id FROM transcript_meetings WHERE id = ?', [meetingId]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });

            const participants = await buildParticipantsList(db, meetingId);
            res.json(participants);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Ajoute des participants à une réunion (modale « réunion en présentiel »,
     * avant l'analyse IA) : ajout manuel un par un ou sélection par groupe.
     * Renvoie la liste complète des participants à jour.
     */
    addMeetingParticipants: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const meeting = await db.get('SELECT id FROM transcript_meetings WHERE id = ?', [meetingId]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });
            if (!(await canAmendMeeting(db, meetingId, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }
            await upsertMeetingParticipants(db, meetingId, (req.body || {}).participants);
            res.json(await buildParticipantsList(db, meetingId));
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Groupes proposés pour ajouter en masse des participants à une réunion en
     * présentiel : groupes de rôles issus de /admin/ville › Encadrants
     * (directeurs généraux, directeurs, responsables de service) + groupes
     * particuliers (listes de diffusion AD « nommées »). La liste des membres
     * est résolue à la demande via getParticipantGroupMembers.
     */
    getParticipantGroups: async (req, res) => {
        try {
            const groups = [];
            const encadrants = await getEncadrantsCached();
            const roleGroups = [
                { key: 'role:dg', label: 'Directeurs généraux', role: 'dg' },
                { key: 'role:directeur', label: 'Directeurs', role: 'directeur' },
                { key: 'role:responsable_service', label: 'Responsables de service', role: 'responsable_service' },
            ];
            for (const g of roleGroups) {
                const count = encadrants.filter(e => e.role === g.role && String(e.email || '').includes('@')).length;
                groups.push({ key: g.key, label: g.label, type: 'role', member_count: count });
            }
            try {
                const custom = await pgDb.all(
                    `SELECT id, name, description FROM hub.custom_groups ORDER BY name`
                );
                for (const c of custom) {
                    groups.push({ key: `custom:${c.id}`, label: c.name, type: 'custom', description: c.description || null });
                }
            } catch (e) {
                console.error('[TranscriptManager] groupes particuliers indisponibles :', e.message);
            }
            res.json({ groups });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Liste des groupes AD / listes de diffusion (chargement paresseux : la
     * recherche LDAP peut prendre plusieurs secondes).
     */
    getParticipantAdGroups: async (req, res) => {
        try {
            const body = await callControllerForBody(encadrantsCtrl.listADGroups, {});
            const raw = Array.isArray(body?.groups) ? body.groups : [];
            const groups = raw.map(g => ({ key: `ad:${g.dn}`, label: g.displayName || g.cn, type: 'ad', mail: g.mail || null, description: g.description || null }));
            res.json({ groups });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Membres d'un groupe (`key` = role:… | custom:<id> | ad:<dn>), normalisés
     * pour l'ajout en tant que participants.
     */
    getParticipantGroupMembers: async (req, res) => {
        try {
            const key = String(req.query.key || '');
            if (!key) return res.status(400).json({ error: 'Paramètre key requis' });
            let members = [];
            if (key.startsWith('role:')) {
                const role = key.slice(5);
                const encadrants = await getEncadrantsCached();
                members = encadrants.filter(e => e.role === role).map(normalizeGroupMember);
            } else if (key.startsWith('custom:')) {
                const id = key.slice(7);
                const group = await pgDb.get('SELECT * FROM hub.custom_groups WHERE id = ?', [id]);
                if (!group) return res.status(404).json({ error: 'Groupe introuvable' });
                const body = await callControllerForBody(encadrantsCtrl.getCustomGroupMembers, { params: { id: String(id) } });
                members = (Array.isArray(body?.members) ? body.members : []).map(normalizeGroupMember);
            } else if (key.startsWith('ad:')) {
                const dn = key.slice(3);
                const body = await callControllerForBody(encadrantsCtrl.getADGroup, { query: { dn } });
                members = (Array.isArray(body?.members) ? body.members : []).map(normalizeGroupMember);
            } else {
                return res.status(400).json({ error: 'Type de groupe non reconnu' });
            }
            const seen = new Set();
            const out = [];
            for (const m of members) {
                if (!m.email || !m.email.includes('@') || seen.has(m.email)) continue;
                seen.add(m.email);
                out.push(m);
            }
            out.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
            res.json({ key, members: out, count: out.length });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Envoie le résumé IA par mail aux destinataires sélectionnés. Les internes
     * reçoivent en plus un encart indiquant que le transcript complet et le
     * résumé sont accessibles via le magasin d'applications.
     */
    sendMeetingSummary: async (req, res) => {
        try {
            if (typeof _sendMail !== 'function') {
                return res.status(500).json({ error: "Service d'envoi de mail indisponible" });
            }
            const db = pgDb;
            const meetingId = req.params.id;
            const { recipients, extraEmails, message, participants: bodyParticipants } = req.body || {};

            // Destinataires : participants cochés + adresses libres.
            const targets = new Map();
            for (const r of (Array.isArray(recipients) ? recipients : [])) {
                const email = String(r?.email || '').trim().toLowerCase();
                if (!email.includes('@')) continue;
                targets.set(email, { email, name: r?.name || email, internal: !!r?.internal });
            }
            const extra = String(extraEmails || '')
                .split(/[;,\s]+/).map(e => e.trim().toLowerCase()).filter(e => e.includes('@'));
            for (const email of extra) {
                if (!targets.has(email)) {
                    targets.set(email, { email, name: email, internal: await isInternalEmail(db, email) });
                }
            }
            if (targets.size === 0) return res.status(400).json({ error: 'Aucun destinataire sélectionné.' });

            if (Array.isArray(bodyParticipants) && bodyParticipants.length) {
                await persistEditedParticipants(db, meetingId, bodyParticipants);
            }

            const result = await buildAndSendSummary(req, meetingId, targets, message || '');
            if (result.error) return res.status(result.status || 400).json({ error: result.error });
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Upload and parse transcript
     */
    uploadTranscript: async (req, res) => {
        const file = req.file;
        if (!file) return res.status(400).json({ error: 'Aucun fichier fourni' });

        const jobId = Date.now().toString();
        importJobs[jobId] = { progress: 0, status: 'starting' };

        // Réponse immédiate au client
        res.json({ jobId });

        // Traitement en arrière-plan
        (async () => {
            const db = pgDb;
            try {
                importJobs[jobId].progress = 5;
                importJobs[jobId].status = 'initialisation';

                // Fix encoding for originalname
                let filename = file.originalname;
                try {
                    filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
                } catch (e) {}
                
                const content = fs.readFileSync(file.path, 'utf8');
                const title = filename.replace(/\.(vtt|txt)$/i, '');
                let { reunion_id } = req.body;

                if (reunion_id === 'null' || reunion_id === '') reunion_id = null;
                if (reunion_id) reunion_id = parseInt(reunion_id);

                console.log(`[TM IMPORT] reunion_id: ${reunion_id}, type: ${typeof reunion_id}`);

                const result = await db.run('INSERT INTO transcript_meetings (title, reunion_id, owner_username) VALUES (?, ?, ?)', [title, reunion_id, (req.user?.username || '').toLowerCase()]);
                const meetingId = result.lastID;

                importJobs[jobId].status = 'analyse';
                const cues = parseTranscript(content);

                await processCuesForMeeting(importJobs[jobId], cues, meetingId);
            } catch (err) {
                console.error('[IMPORT ERROR]', err);
                importJobs[jobId].status = 'error';
                importJobs[jobId].message = err.message;
            }
        })();
    },

    /**
     * List the model(s) available for the currently selected AI source
     * (ai_summary_source setting — see getAiSource): the APM API's active
     * models (GET /api/v1/ai/models) in 'apm' mode, or a single entry
     * describing the locally configured provider/model in 'local' mode
     * (there is only ever one local model — same settings as ticket
     * reformulation, cf. ai_provider in /admin).
     */
    getAiModels: async (req, res) => {
        try {
            const source = await getAiSource();
            const restrictedToLocal = await isTranscriptRestrictedToLocal();
            if (source === 'local') {
                const label = await describeLocalModel();
                return res.json({ models: [label], source: 'local', restrictedToLocal });
            }
            const allModels = await apmAi.listModels();
            let models;
            if (restrictedToLocal) {
                // Restriction active : liste stricte, pas de repli sur la liste
                // complète — un module restreint ne doit jamais proposer un
                // modèle non conforme, même en l'absence de modèle Llama trouvé.
                models = allModels.filter(isLocalOnlyCompliantModel);
            } else {
                // On préfère les modèles LLAMA (internes) si le référentiel APM
                // en expose ; sinon on affiche toute la liste pour ne jamais
                // bloquer la génération (le choix final reste validé par l'admin).
                const llamaModels = allModels.filter(m => /llama/i.test(m));
                models = llamaModels.length > 0 ? llamaModels : allModels;
            }
            const defaultModel = await getTranscriptApmDefaultModel();
            res.json({ models, source: 'apm', defaultModel: defaultModel && models.includes(defaultModel) ? defaultModel : null, restrictedToLocal });
        } catch (error) {
            res.status(502).json({ error: error.message });
        }
    },

    /**
     * Summarize meeting via either the APM AI API (POST /api/v1/ai/query) or
     * AppDSI's local AI provider (groq/gemini/openrouter/anthropic/ollama —
     * same settings as ticket reformulation), depending on the
     * ai_summary_source toggle in /admin (section IA, Transcript Manager).
     * Both paths are non-streaming: the reply is parsed the same way
     * (Markdown summary + trailing ```json task list), tasks are matched
     * against DSI agents (hub_calendrier.agents_dsi) and persisted, but NOT
     * auto-converted into real app tasks — that step requires explicit user
     * validation (see linkAppTask / frontend modal).
     *
     * Asynchrone depuis le fix 504 : la route répond immédiatement avec un
     * jobId, le traitement continue en arrière-plan (cf. summarizeJobs) et le
     * front suivit l'avancement via GET /summarize-status/:jobId. Plus aucune
     * connexion HTTP longue n'expose l'app aux timeout des proxies réseau (nginx,
     * etc.) qui coupaient la génération (ERR_BAD_RESPONSE / HTTP 504).
     */
    summarizeMeeting: async (req, res) => {
        const meetingId = req.params.id;
        try {
            const meeting = await pgDb.get('SELECT * FROM transcript_meetings WHERE id = ?', [meetingId]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });

            const jobId = `sum_${Date.now()}_${meetingId}`;
            // Participants ajoutés dans la modale « réunion en présentiel » juste
            // avant l'analyse : persistés ICI pour que le prompt IA (liste des
            // participants) les voie, sans dépendre d'un appel séparé du front.
            if (Array.isArray((req.body || {}).participants) && req.body.participants.length) {
                try {
                    await upsertMeetingParticipants(pgDb, meetingId, req.body.participants);
                } catch (e) {
                    console.error('[TranscriptManager] persistance participants avant analyse échouée :', e.message);
                }
            }
            // niveau : sommaire/normal/detaille — ajuste le prompt envoyé à l'IA (cf.
            // SUMMARY_LEVEL_INSTRUCTIONS), au même titre que le modèle choisi par le front.
            const niveau = ['sommaire', 'normal', 'detaille'].includes((req.body || {}).niveau) ? req.body.niveau : 'normal';
            // Contexte libre (facultatif) saisi avant l'analyse d'une réunion à un
            // seul orateur — injecté dans la consigne dédiée (cf. buildSummaryPrompt),
            // ignoré pour les réunions à plusieurs orateurs.
            const contexte = sanitizeMeetingContext((req.body || {}).contexte);
            summarizeJobs[jobId] = {
                status: 'starting',
                progress: 0,
                meetingId: parseInt(meetingId, 10),
                model: (req.body || {}).model || null,
                niveau,
                contexte,
                userName: req.user?.username || req.user?.email || null,
                requestedAt: new Date().toISOString(),
                createdAt: Date.now(),
            };
            pruneSummarizeJobs();

            // Réponse immédiate — le travail se poursuit en arrière-plan.
            res.json({ jobId });

            runSummarizeJob(parseInt(meetingId, 10), summarizeJobs[jobId].model, summarizeJobs[jobId], niveau, contexte)
                .catch(err => console.error(`[TranscriptManager] Job résumé ${jobId} a échoué :`, err.message));
        } catch (error) {
            console.error('Summarize error:', error.message);
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Statut d'un job de génération (summarizeJobs). Le front le poll pendant
     * qu'il tourne ; status = completed (avec summary/tasks) | error | running.
     */
    getSummarizeStatus: (req, res) => {
        const job = summarizeJobs[req.params.jobId];
        if (!job) return res.status(404).json({ status: 'error', message: 'Job non trouvé' });
        res.json(job);
    },

    /**
     * Link a transcript_task (AI-derived) to the real app task created for it
     * (hub.user_tasks, via POST /api/tasks) once the user has validated it.
     */
    linkAppTask: async (req, res) => {
        try {
            const db = pgDb;
            const { app_task_id } = req.body || {};
            if (!app_task_id) return res.status(400).json({ error: 'app_task_id requis' });
            await db.run('UPDATE transcript_tasks SET app_task_id = ? WHERE id = ?', [app_task_id, req.params.id]);
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Get tasks for a meeting or all tasks
     */
    getTasks: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.query.meeting_id;
            const includeDeleted = req.query.include_deleted === '1';
            const conditions = [];
            const params = [];
            if (meetingId) { conditions.push('meeting_id = ?'); params.push(meetingId); }
            if (!includeDeleted) conditions.push('deleted_at IS NULL');
            let query = 'SELECT * FROM transcript_tasks';
            if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
            query += ' ORDER BY is_completed ASC, created_at DESC';
            const tasks = await db.all(query, params);
            res.json(tasks);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Toggle task completion
     */
    toggleTask: async (req, res) => {
        try {
            const db = pgDb;
            const taskId = req.params.id;
            const task = await db.get('SELECT is_completed, meeting_id FROM transcript_tasks WHERE id = ?', [taskId]);
            if (!task) return res.status(404).json({ error: 'Tâche non trouvée' });
            if (!(await canAmendMeeting(db, task.meeting_id, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }

            const newVal = task.is_completed ? 0 : 1;
            await db.run('UPDATE transcript_tasks SET is_completed = ? WHERE id = ?', [newVal, taskId]);
            res.json({ id: taskId, is_completed: newVal });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Create manual task
     */
    createTask: async (req, res) => {
        try {
            const db = pgDb;
            const { meeting_id, description, assignee, requester, deadline } = req.body;
            if (!(await canAmendMeeting(db, meeting_id, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }
            const { color, name } = await getOrAssignAmenderColor(db, meeting_id, req.user);
            const result = await db.run(
                'INSERT INTO transcript_tasks (meeting_id, description, assignee, requester, deadline, origin, added_by_username, added_by_name, added_by_color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [meeting_id, description, assignee, requester, deadline, 'manual', (req.user?.username || '').toLowerCase(), name, color]
            );
            res.json({ id: result.lastID, description, added_by_name: name, added_by_color: color });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Delete meeting and associated data
     */
    deleteMeeting: async (req, res) => {
        try {
            await deleteMeetingById(req.params.id);
            res.json({ success: true, message: 'Réunion supprimée' });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    // ===== Pièces jointes (stockées via shared/storage.js → /GED, double-écriture hub_docs) =====

    uploadAttachments: async (req, res) => {
        try {
            const { id } = req.params;
            const username = req.user?.username || 'unknown';
            const meeting = await pgDb.get('SELECT id FROM transcript.meetings WHERE id = ?', [id]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });
            if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Aucun fichier reçu' });

            const inserted = [];
            for (const file of req.files) {
                // Corrige l'encodage du nom (multer décode en latin1) avant l'écriture
                if (file && file.originalname) file.originalname = storage.fixUploadName(file.originalname);
                const saved = await storage.saveFile(ATTACHMENT_MODULE, id, file);

                const result = await pgDb.run(
                    `INSERT INTO transcript.meeting_attachments (meeting_id, filename, original_name, mimetype, size, uploaded_by, file_path) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [id, saved.filename, file.originalname, file.mimetype, file.size, username, saved.dbPath]
                );

                // Dual-write : enregistre dans hub_docs (viewer central / GED)
                try {
                    const docsService = require('../../shared/documents.service');
                    await docsService.registerExternalUpload({
                        module: ATTACHMENT_MODULE,
                        entityType: 'attachment',
                        entityId: id,
                        title: file.originalname,
                        filename: saved.filename,
                        originalName: file.originalname,
                        mimetype: file.mimetype,
                        size: file.size,
                        storageRef: saved.dbPath,
                        uploadedBy: username,
                    });
                } catch (e) { console.warn('[DOCS] register failed:', e.message); }

                inserted.push({ id: result.lastID, filename: saved.filename, original_name: file.originalname, mimetype: file.mimetype, size: file.size });
            }
            res.json({ uploaded: inserted.length, files: inserted });
        } catch (error) { res.status(500).json({ error: error.message }); }
    },

    getAttachments: async (req, res) => {
        try {
            const attachments = await pgDb.all(`SELECT * FROM transcript.meeting_attachments WHERE meeting_id = ? ORDER BY created_at DESC`, [req.params.id]);
            res.json(attachments);
        } catch (error) { res.status(500).json({ error: error.message }); }
    },

    downloadAttachment: async (req, res) => {
        try {
            const att = await pgDb.get(`SELECT * FROM transcript.meeting_attachments WHERE id = ?`, [req.params.id]);
            if (!att) return res.status(404).json({ error: 'PJ introuvable' });

            const storagePath = att.file_path
                || (storage.isStoragePath(att.filename) ? att.filename : null);

            if (storagePath) {
                const f = await storage.getFileForServe(storagePath);
                if (!f) return res.status(404).json({ error: 'Fichier introuvable sur le stockage' });
                const displayName = att.original_name || att.filename || 'fichier';
                const disposition = req.query.mode === 'inline' ? 'inline' : 'attachment';
                res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(displayName)}"`);
                if (att.mimetype) res.type(att.mimetype);
                else res.type(path.extname(displayName) || 'application/octet-stream');
                if (f.absolutePath) return res.sendFile(f.absolutePath);
                return res.send(f.buffer);
            }

            // Fallback legacy local
            const filePath = path.join(__dirname, '..', '..', 'file_reunions', att.filename);
            if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fichier introuvable' });
            res.download(filePath, att.original_name || att.filename);
        } catch (error) { res.status(500).json({ error: error.message }); }
    },

    deleteAttachment: async (req, res) => {
        try {
            const att = await pgDb.get(`SELECT * FROM transcript.meeting_attachments WHERE id = ?`, [req.params.id]);
            if (!att) return res.status(404).json({ error: 'PJ introuvable' });

            // Supprime via le service de stockage (nouveau ou legacy)
            if (storage.isStoragePath(att.file_path)) {
                await storage.deleteFile(att.file_path);
            } else if (storage.isStoragePath(att.filename)) {
                await storage.deleteFile(att.filename);
            } else {
                const filePath = path.join(__dirname, '..', '..', 'file_reunions', att.filename);
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            }

            await pgDb.run(`DELETE FROM transcript.meeting_attachments WHERE id = ?`, [req.params.id]);
            res.json({ success: true });
        } catch (error) { res.status(500).json({ error: error.message }); }
    },

    /**
     * Full-text search across all transcripts
     */
    searchTranscripts: async (req, res) => {
        try {
            const { q } = req.query;
            if (!q || q.trim().length < 2) return res.json([]);
            const db = pgDb;
            const { username, email } = req.user;
            // Seuls le lien de partage et les admins DSI cherchent partout.
            const canSeeAll = isSuperAdmin(req.user) || (req.user.scope === 'transcript' && req.user.role !== 'transcript_agent');
            const emailLocal = (email || username || '').split('@')[0].toLowerCase();
            const emailFull = (email || `${emailLocal}@ivry94.fr`).toLowerCase();
            const pm = participantMatchParams(req.user);
            const term = `%${q.trim()}%`;

            let rows;
            if (canSeeAll) {
                rows = await db.all(`
                    SELECT
                        m.id as meeting_id, m.title as meeting_title,
                        m.meeting_date, m.created_at,
                        c.id as cue_id, c.speaker_name, c.text, c.start_seconds
                    FROM transcript_cues c
                    JOIN transcript_meetings m ON m.id = c.meeting_id
                    WHERE c.text ILIKE ? OR m.title ILIKE ?
                    ORDER BY m.meeting_date DESC NULLS LAST, c.start_seconds ASC
                    LIMIT 200
                `, [term, term]);
            } else {
                rows = await db.all(`
                    SELECT
                        m.id as meeting_id, m.title as meeting_title,
                        m.meeting_date, m.created_at,
                        c.id as cue_id, c.speaker_name, c.text, c.start_seconds
                    FROM transcript_cues c
                    JOIN transcript_meetings m ON m.id = c.meeting_id
                    WHERE (c.text ILIKE ? OR m.title ILIKE ?)
                      AND (
                        LOWER(m.owner_username) = LOWER(?)
                        OR (
                            m.reunion_id IS NOT NULL
                            AND EXISTS (
                                SELECT 1 FROM reunion_participants rp
                                WHERE rp.reunion_id = m.reunion_id
                                AND (LOWER(rp.email) = ? OR LOWER(rp.email) = ? OR LOWER(rp.ad_username) = ?)
                                AND rp.statut_presence IN ('present', 'excuse', 'info')
                            )
                        )
                        OR EXISTS (
                            SELECT 1 FROM transcript_cues tc2
                            WHERE tc2.meeting_id = m.id
                            AND (LOWER(tc2.speaker_email) = ? OR LOWER(tc2.speaker_email) = ?)
                        )
                        OR (
                            m.shared_with_direction IS NOT NULL
                            AND EXISTS (
                                SELECT 1 FROM hub_consommables.consumable_requests cr
                                WHERE LOWER(cr.username) = LOWER(?)
                                AND cr.direction = m.shared_with_direction
                            )
                        )
                        OR (
                            m.shared_with_service IS NOT NULL
                            AND EXISTS (
                                SELECT 1 FROM hub_consommables.consumable_requests cr
                                WHERE LOWER(cr.username) = LOWER(?)
                                AND cr.service = m.shared_with_service
                            )
                        )
                        ${participantExistsSql()}
                      )
                    ORDER BY m.meeting_date DESC NULLS LAST, c.start_seconds ASC
                    LIMIT 200
                `, [term, term, username, emailFull, emailLocal, emailLocal, emailFull, emailLocal, username, username, ...pm]);
            }

            const grouped = new Map();
            for (const row of rows) {
                if (!grouped.has(row.meeting_id)) {
                    grouped.set(row.meeting_id, {
                        meeting_id: row.meeting_id,
                        meeting_title: row.meeting_title,
                        meeting_date: row.meeting_date,
                        created_at: row.created_at,
                        matches: []
                    });
                }
                grouped.get(row.meeting_id).matches.push({
                    cue_id: row.cue_id,
                    speaker_name: row.speaker_name,
                    text: row.text,
                    start_seconds: row.start_seconds
                });
            }
            res.json(Array.from(grouped.values()));
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Update meeting details (title, date, summary)
     */
    updateMeeting: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const { title, meeting_date, summary, shared_with_direction, shared_with_service } = req.body;

            if (summary !== undefined) {
                // Réécriture libre uniquement avant le premier envoi (la version
                // envoyée devient la « V1 ») — au-delà, seul l'amendement tracé
                // (amendSummary) peut modifier le texte.
                const alreadySent = await db.get('SELECT 1 FROM transcript.summary_sends WHERE meeting_id = ? LIMIT 1', [meetingId]);
                if (alreadySent) {
                    return res.status(409).json({ error: "Ce compte rendu a déjà été envoyé : utilisez l'amendement pour le corriger." });
                }
                const existing = await db.get('SELECT * FROM transcript_meetings WHERE id = ?', [meetingId]);
                // Le corps soumis est comparé hors bloc ## META : on préserve le
                // META d'origine (demandeur/modèle/dates) et on ne marque une
                // correction que si le texte du résumé change réellement.
                const bodySubmitted = stripSummaryMeta(summary);
                const bodyStored = existing?.summary ? stripSummaryMeta(existing.summary) : '';
                const changed = bodySubmitted !== bodyStored;
                const editedBy = changed ? (req.user?.username || null) : (existing?.summary_edited_by || null);
                const editedAt = changed ? new Date().toISOString() : (existing?.summary_edited_at || null);

                const hasMeta = existing?.summary_requester || existing?.summary_model || existing?.summary_requested_at || existing?.summary_duration_ms;
                const meta = hasMeta
                    ? buildSummaryMeta({
                        requester: existing?.summary_requester || null,
                        model: existing?.summary_model || null,
                        requestedAt: existing?.summary_requested_at || null,
                        durationMs: existing?.summary_duration_ms != null ? existing.summary_duration_ms : null,
                        editedBy,
                        editedAt,
                    })
                    : '';
                const finalSummary = (bodySubmitted.trim() + (meta ? `\n\n${meta}` : '')).trim() || bodySubmitted;

                await db.run(
                    `UPDATE transcript_meetings SET title = ?, meeting_date = ?, summary = ?, summary_edited_by = ?, summary_edited_at = ? WHERE id = ?`,
                    [title, meeting_date, finalSummary, editedBy, editedAt, meetingId]
                );
                return res.json({ success: true, summary: finalSummary });
            } else if (shared_with_direction !== undefined || shared_with_service !== undefined) {
                // Sharing update only
                await db.run(
                    'UPDATE transcript_meetings SET shared_with_direction = ?, shared_with_service = ? WHERE id = ?',
                    [shared_with_direction || null, shared_with_service || null, meetingId]
                );
            } else {
                await db.run(
                    'UPDATE transcript_meetings SET title = ?, meeting_date = ? WHERE id = ?',
                    [title, meeting_date, meetingId]
                );
            }
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Update task fields
     */
    updateTask: async (req, res) => {
        try {
            const db = pgDb;
            const existing = await db.get('SELECT meeting_id FROM transcript_tasks WHERE id = ?', [req.params.id]);
            if (!existing) return res.status(404).json({ error: 'Tâche non trouvée' });
            if (!(await canAmendMeeting(db, existing.meeting_id, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }
            const { description, assignee, requester, deadline } = req.body;
            await db.run(
                'UPDATE transcript_tasks SET description = ?, assignee = ?, requester = ?, deadline = ? WHERE id = ?',
                [description, assignee, requester, deadline, req.params.id]
            );
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Delete task — suppression douce (jamais définitive, cf. convention
     * tickets) : conserve la ligne et trace qui a supprimé et quand.
     */
    deleteTask: async (req, res) => {
        try {
            const db = pgDb;
            const task = await db.get('SELECT meeting_id FROM transcript_tasks WHERE id = ?', [req.params.id]);
            if (!task) return res.status(404).json({ error: 'Tâche non trouvée' });
            if (!(await canAmendMeeting(db, task.meeting_id, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }
            const { color, name } = await getOrAssignAmenderColor(db, task.meeting_id, req.user);
            await db.run(
                'UPDATE transcript_tasks SET deleted_at = NOW(), deleted_by_username = ?, deleted_by_name = ?, deleted_by_color = ? WHERE id = ?',
                [(req.user?.username || '').toLowerCase(), name, color, req.params.id]
            );
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Restore a soft-deleted task (admin/propriétaire).
     */
    restoreTask: async (req, res) => {
        try {
            if (!isAdminLike(req.user)) return res.status(403).json({ error: 'Admin requis' });
            const db = pgDb;
            await db.run(
                'UPDATE transcript_tasks SET deleted_at = NULL, deleted_by_username = NULL, deleted_by_name = NULL, deleted_by_color = NULL WHERE id = ?',
                [req.params.id]
            );
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Un compte interne authentifié peut-il amender ce CR (venant du lien
     * « Amender ce compte rendu » du mail, ou directement depuis la fiche) ?
     * Renvoie aussi la couleur d'attribution assignée à cet utilisateur.
     */
    getAmendAccess: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const meeting = await db.get('SELECT id FROM transcript_meetings WHERE id = ?', [meetingId]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });
            const allowed = await canAmendSummaryText(db, meetingId, req.user);
            if (!allowed) return res.json({ allowed: false });
            const { color, name } = await getOrAssignAmenderColor(db, meetingId, req.user);
            const row = await db.get(
                'SELECT draft_text, draft_updated_at FROM transcript.amenders WHERE meeting_id = ? AND username = ?',
                [meetingId, (req.user?.username || '').toLowerCase()]
            );
            // Destinataires qui recevront le mail de mise à jour (= ceux du
            // dernier envoi) — rappelés dans la modale de validation, avec la
            // possibilité d'en ajouter (tout le monde) ou d'en retirer (admin
            // seulement, cf. amendSummary).
            const { targets } = await getLastSendTargets(db, meetingId);
            res.json({
                allowed: true, color, name,
                draft: row?.draft_text || null,
                draft_updated_at: row?.draft_updated_at || null,
                recipients: Array.from(targets.values()),
                isAdmin: isAdminLike(req.user),
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Enregistre un brouillon d'amendement du résumé, privé à l'utilisateur
     * (non visible par les autres, non diffusé) — utilisé quand l'amendeur
     * répond « non » à « Voulez-vous envoyer vos amendements ? ».
     */
    saveAmendDraft: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const { draftText } = req.body || {};
            if (typeof draftText !== 'string') return res.status(400).json({ error: 'draftText requis' });
            if (!(await canAmendSummaryText(db, meetingId, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }
            await getOrAssignAmenderColor(db, meetingId, req.user); // garantit la ligne transcript.amenders
            await db.run(
                'UPDATE transcript.amenders SET draft_text = ?, draft_updated_at = NOW() WHERE meeting_id = ? AND username = ?',
                [draftText, meetingId, (req.user?.username || '').toLowerCase()]
            );
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },

    /**
     * Amende le texte du résumé : calcule le diff mot-à-mot entre la version
     * "propre" actuelle et le texte soumis, l'enregistre (figé, coloré à
     * l'amendeur) dans l'historique, met à jour le résumé, puis rediffuse
     * automatiquement le CR mis à jour aux destinataires du dernier envoi.
     */
    amendSummary: async (req, res) => {
        try {
            const db = pgDb;
            const meetingId = req.params.id;
            const { newText, oldTextNormalized, addRecipients, removeEmails } = req.body || {};
            if (typeof newText !== 'string') return res.status(400).json({ error: 'newText requis' });

            const meeting = await db.get('SELECT * FROM transcript_meetings WHERE id = ?', [meetingId]);
            if (!meeting) return res.status(404).json({ error: 'Réunion non trouvée' });
            if (!(await canAmendSummaryText(db, meetingId, req.user))) {
                return res.status(403).json({ error: 'Accès refusé' });
            }

            const oldClean = meeting.summary ? stripSummaryMeta(meeting.summary).trim() : '';
            // Le Markdown stocké est brut (jamais passé par l'éditeur riche), mais newText, lui,
            // vient TOUJOURS d'un aller-retour Markdown -> HTML -> Markdown (marked/Turndown côté
            // front) qui n'est pas parfaitement réversible (espace en fin de paragraphe avant un
            // titre, échappement de caractères spéciaux...) — même une session sans la moindre
            // frappe au clavier peut ressortir légèrement différente. Differ newText contre
            // oldClean brut faisait donc apparaître comme "modifié" tout le texte non
            // intentionnellement touché dès qu'un aller-retour introduisait le moindre écart,
            // recolorant à tort ces portions à l'amendeur courant et effaçant l'attribution des
            // amendements précédents. Le front envoie donc oldTextNormalized : le texte de départ
            // de CETTE session, déjà passé par le même aller-retour que newText — c'est cette
            // version qui sert de référence pour le diff, avec repli sur oldClean si absent
            // (ancien front / appel API direct).
            const effectiveOldClean = (typeof oldTextNormalized === 'string' && oldTextNormalized.trim()) ? oldTextNormalized.trim() : oldClean;
            const cleanNewText = newText.trim();
            if (cleanNewText === effectiveOldClean) {
                return res.json({ changed: false, broadcast: false });
            }

            const { color, name } = await getOrAssignAmenderColor(db, meetingId, req.user);

            // Fusionne ce nouvel amendement dans l'historique structuré (spans) —
            // un seul contenu cumulatif, chaque portion gardant l'attribution de
            // son auteur d'origine (cf. applyDiffToSpans).
            let prevSpans = JSON.parse(meeting.summary_annotated_spans || 'null') || initialSpans(effectiveOldClean);
            // Garde-fou d'intégrité : applyDiffToSpans marche caractère par
            // caractère dans prevSpans en supposant que la concaténation de ses
            // spans text+delete reconstruit exactement effectiveOldClean. Si ce
            // n'est plus vrai (spans désynchronisés du résumé réel — ex.
            // correction directe passée à côté du mécanisme d'amendement, ou
            // première utilisation de oldTextNormalized sur un historique bâti
            // avant son introduction), le découpage se décale et corrompt le
            // texte affiché (mots tronqués/dupliqués), même si le résumé stocké,
            // lui, reste correct. On repart alors d'un historique vierge plutôt
            // que de produire un rendu faux — l'attribution colorée des
            // amendements passés est perdue, mais le texte reste toujours exact.
            const reconstructedOld = prevSpans.filter(s => s.type !== 'delete').map(s => s.text).join('');
            if (reconstructedOld !== effectiveOldClean) {
                console.error(`[TRANSCRIPT AMEND] spans désynchronisés pour la réunion ${meetingId} — historique réinitialisé`);
                prevSpans = initialSpans(effectiveOldClean);
            }
            const newSpans = applyDiffToSpans(prevSpans, effectiveOldClean, cleanNewText, { color, name });

            // Trace légère (qui + quand) pour la timeline de l'app — le contenu
            // détaillé vit désormais dans summary_annotated_spans, pas ici.
            const amendmentInsertRes = await db.run(
                'INSERT INTO transcript.summary_amendments (meeting_id, username, name, email, color) VALUES (?, ?, ?, ?, ?)',
                [meetingId, (req.user?.username || '').toLowerCase(), name, req.user?.email || null, color]
            );
            const amendmentId = amendmentInsertRes.lastID;

            const editedBy = name;
            const editedAt = new Date().toISOString();
            const hasMeta = meeting.summary_requester || meeting.summary_model || meeting.summary_requested_at || meeting.summary_duration_ms;
            const metaBlock = hasMeta ? buildSummaryMeta({
                requester: meeting.summary_requester || null,
                model: meeting.summary_model || null,
                requestedAt: meeting.summary_requested_at || null,
                durationMs: meeting.summary_duration_ms != null ? meeting.summary_duration_ms : null,
                editedBy, editedAt,
            }) : '';
            const finalSummary = (cleanNewText + (metaBlock ? `\n\n${metaBlock}` : '')).trim();
            await db.run(
                'UPDATE transcript_meetings SET summary = ?, summary_edited_by = ?, summary_edited_at = ?, summary_annotated_spans = ? WHERE id = ?',
                [finalSummary, editedBy, editedAt, JSON.stringify(newSpans), meetingId]
            );

            // Amendements validés : plus de brouillon en attente pour cet amendeur.
            await db.run(
                'UPDATE transcript.amenders SET draft_text = NULL, draft_updated_at = NULL WHERE meeting_id = ? AND username = ?',
                [meetingId, (req.user?.username || '').toLowerCase()]
            );

            // Diffusion automatique aux destinataires du dernier envoi — présentée
            // comme une mise à jour du CR, en précisant qui a amendé depuis cet envoi.
            let broadcastResult = { broadcast: false };
            try {
                const { targets, sentAt } = await getLastSendTargets(db, meetingId);

                // Retrait de la boucle — réservé aux admins (un amendeur ordinaire
                // ne peut qu'ajouter des destinataires, jamais en retirer).
                if (isAdminLike(req.user) && Array.isArray(removeEmails)) {
                    for (const e of removeEmails) {
                        const email = String(e || '').trim().toLowerCase();
                        if (email) targets.delete(email);
                    }
                }
                // Ajout à la boucle — ouvert à tout amendeur (recherche AD ou
                // saisie libre d'un email externe) ; la personne ajoutée reçoit
                // ce mail de mise à jour et restera dans la boucle pour les
                // suivants (elle apparaît désormais dans les destinataires du
                // dernier envoi, relus par getLastSendTargets la prochaine fois).
                if (Array.isArray(addRecipients)) {
                    for (const r of addRecipients) {
                        const email = String(r?.email || '').trim().toLowerCase();
                        if (!email || !email.includes('@') || targets.has(email)) continue;
                        const internal = await isInternalEmail(db, email);
                        targets.set(email, { email, name: r?.name || email, internal });
                    }
                }

                if (targets.size > 0) {
                    const amenders = recentAmenders(newSpans, sentAt);
                    const sendRes = await buildAndSendSummary(req, meetingId, targets, '', { amenders, sinceSentAt: sentAt });
                    broadcastResult = { broadcast: !sendRes.error, ...sendRes };

                    // Destinataires de CETTE diffusion, rattachés à l'amendement qui l'a
                    // déclenchée (affiché sous forme "Envoyé à X en interne et Y en externe"
                    // dans la timeline des amendements, noms/emails en infobulle).
                    const recipientList = Array.from(targets.values());
                    const internalCount = recipientList.filter(t => t.internal).length;
                    const externalCount = recipientList.length - internalCount;
                    try {
                        await db.run(
                            'UPDATE transcript.summary_amendments SET recipients_json = ?, recipients_internal_count = ?, recipients_external_count = ? WHERE id = ?',
                            [JSON.stringify(recipientList.map(t => ({ email: t.email, name: t.name, internal: !!t.internal }))), internalCount, externalCount, amendmentId]
                        );
                    } catch (e) { console.error('[TRANSCRIPT AMEND] enregistrement destinataires échoué:', e.message); }
                }
            } catch (e) {
                console.error('[TRANSCRIPT AMEND] diffusion échouée:', e.message);
            }

            const amendedMarkdown = renderAnnotatedMarkdown(newSpans, {});
            res.json({
                changed: true,
                diff_html: marked.parse(amendedMarkdown, { breaks: true }),
                ...broadcastResult,
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    },
};

/**
 * Supprime une réunion et ses données (y compris les fichiers physiques des
 * pièces jointes — le FK CASCADE ne touche que les enregistrements).
 */
async function deleteMeetingById(meetingId) {
    const db = pgDb;
    const atts = await db.all('SELECT * FROM transcript_meeting_attachments WHERE meeting_id = ?', [meetingId]);
    for (const att of atts) {
        try {
            const storagePath = att.file_path || (storage.isStoragePath(att.filename) ? att.filename : null);
            if (storagePath && storage.isStoragePath(storagePath)) {
                await storage.deleteFile(storagePath);
            } else {
                const filePath = path.join(__dirname, '..', '..', 'file_reunions', att.filename);
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            }
        } catch (e) { console.warn('[TM] Suppression PJ échouée:', e.message); }
    }
    await db.run('DELETE FROM transcript_meetings WHERE id = ?', [meetingId]);
}

/**
 * Pipeline partagé d'insertion des cues (upload .vtt/.txt ET import Teams) :
 * résolution AD des intervenants (job asynchrone), fusion des cues
 * consécutifs du même intervenant, insertion. Met à jour le job d'import
 * (progress/status) et le termine (completed / meetingId).
 */
async function processCuesForMeeting(importJob, cues, meetingId) {
    const db = pgDb;

    const adSettings = await getSqlite().get('SELECT * FROM ad_settings WHERE id = 1');
    const speakerCache = new Map();
    const uniqueSpeakers = [...new Set(cues.map(c => c.speaker))];

    // Détection présentiel / distanciel : un seul locuteur distinct (hors
    // « Inconnu ») => réunion physique captée par le micro d'un unique
    // participant Teams. Renseigné avant même la résolution AD pour que la
    // fiche soit correcte dès la fin de l'import.
    try {
        const distinctSpeakers = uniqueSpeakers.filter(s => s && s !== 'Inconnu').length;
        await db.run('UPDATE transcript_meetings SET meeting_mode = ? WHERE id = ?',
            [computeMeetingMode(distinctSpeakers), meetingId]);
    } catch (e) {
        console.error('[TM IMPORT] meeting_mode update failed:', e.message);
    }

    if (adSettings && adSettings.is_enabled) {
        const total = uniqueSpeakers.length;
        for (let i = 0; i < total; i++) {
            const speaker = uniqueSpeakers[i];
            importJob.status = `Recherche AD : ${speaker}`;
            importJob.progress = 10 + Math.round((i / total) * 70);

            if (speaker === "Inconnu" || !speaker) continue;

            const cleanSpeaker = speaker.replace(/[\[\]\(\)]/g, '').trim();

            try {
                console.log(`[TM IMPORT] AD Lookup for: "${cleanSpeaker}" (original: "${speaker}")`);
                // Timeout de 10s par recherche pour ne pas bloquer le job
                const adUsers = await Promise.race([
                    searchADUsersByQuery(cleanSpeaker, adSettings),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout AD')), 10000))
                ]);

                if (adUsers && adUsers.length > 0) {
                    console.log(`[TM IMPORT] Found ${adUsers.length} matches for "${cleanSpeaker}". Using first: ${adUsers[0].email}`);
                    speakerCache.set(speaker, {
                        username: adUsers[0].username,
                        email: adUsers[0].email
                    });
                } else {
                    console.log(`[TM IMPORT] No AD match for "${cleanSpeaker}"`);
                }
            } catch (adErr) {
                console.error(`[AD LOOKUP FAILED] for ${cleanSpeaker}:`, adErr.message);
            }
        }
    }

    importJob.status = 'enregistrement';
    importJob.progress = 85;

    // Fusionner les cues consécutives du même intervenant
    const mergedCues = [];
    if (cues.length > 0) {
        let currentMerged = { ...cues[0] };
        for (let i = 1; i < cues.length; i++) {
            if (cues[i].speaker === currentMerged.speaker) {
                currentMerged.text += " " + cues[i].text;
            } else {
                mergedCues.push(currentMerged);
                currentMerged = { ...cues[i] };
            }
        }
        mergedCues.push(currentMerged);
    }

    for (const cue of mergedCues) {
        const adInfo = speakerCache.get(cue.speaker) || {};
        await db.run(
            'INSERT INTO transcript_cues (meeting_id, speaker_name, speaker_username, speaker_email, start_seconds, text) VALUES (?, ?, ?, ?, ?, ?)',
            [meetingId, cue.speaker, adInfo.username || null, adInfo.email || null, cue.start, cue.text]
        );
    }

    importJob.progress = 100;
    importJob.status = 'completed';
    importJob.meetingId = meetingId;
}

/**
 * Helper to parse VTT/TXT
 */
function parseTranscript(content) {
    const cues = [];
    const lines = content.replace(/\r/g, '').split('\n');
    let currentTime = 0;
    let currentCue = null;

    // Pattern for HH:MM:SS.mmm --> HH:MM:SS.mmm (supports comma, dot, and optional hours/ms)
    const timestampRegex = /(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{3})?\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{3})?/;
    // Pattern for <v Speaker Name>Text
    const speakerRegex = /^<v ([^>]+)>(.*?)(?:<\/v>)?$/s;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.startsWith('WEBVTT') || line.startsWith('NOTE') || line.startsWith('STYLE')) {
            if (!line && currentCue && currentCue.textLines.length > 0) {
                processCue(currentCue, cues);
                currentCue = null;
            }
            continue;
        }

        if (timestampRegex.test(line)) {
            if (currentCue && currentCue.textLines.length > 0) {
                processCue(currentCue, cues);
            }
            const m = line.match(timestampRegex);
            const startTimeStr = m[0].split('-->')[0].trim();
            currentTime = timeToSeconds(startTimeStr);
            currentCue = { start: currentTime, textLines: [] };
        } else if (currentCue && !line.match(/^\d+$/)) {
            currentCue.textLines.push(line);
        }
    }

    if (currentCue && currentCue.textLines.length > 0) {
        processCue(currentCue, cues);
    }

    return cues;
}

function processCue(cue, cues) {
    const rawText = cue.textLines.join(' ');
    // Simple HTML unescape for common entities
    let text = rawText
        .replace(/&nbsp;/g, ' ')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#233;/g, 'é')
        .replace(/&#232;/g, 'è')
        .replace(/&#224;/g, 'à')
        .replace(/&#160;/g, ' ');
    
    let speaker = "Inconnu";
    // Pattern for <v Speaker Name>Text (multi-line support with [^]* instead of . for older environments, but Node 12+ supports /s)
    const speakerRegex = /^<v ([^>]+)>([\s\S]*?)(?:<\/v>)?$/;
    const speakerMatch = text.match(speakerRegex);
    
    if (speakerMatch) {
        speaker = speakerMatch[1].trim();
        text = speakerMatch[2].trim();
    } else {
        // Fallback to "Name: Text" if no <v> tag
        // On essaye de ne pas matcher les timestamps type 00:00:10
        const colonMatch = text.match(/^((?!\d{1,2}:\d{2})[^:]+)\s*:\s*([\s\S]*)/);
        if (colonMatch) {
            speaker = colonMatch[1].trim();
            text = colonMatch[2].trim();
        }
    }

    // Strip remaining tags
    text = text.replace(/<[^>]+>/g, '').trim();
    if (text) {
        cues.push({ speaker, text, start: cue.start });
    }
}

function timeToSeconds(ts) {
    if (!ts) return 0;
    // Replace comma with dot for ms
    const cleanTs = ts.replace(',', '.');
    const parts = cleanTs.split(':').map(p => parseFloat(p) || 0);
    if (parts.length === 3) {
        return parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else if (parts.length === 2) {
        return parts[0] * 60 + parts[1];
    }
    return parts[0] || 0;
}

function formatTime(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * Retire le bloc « ## META » d'un résumé (préservé à part lors des éditions).
 */
function stripSummaryMeta(text) {
    return String(text || '').replace(/## META[\s\S]*$/m, '').replace(/\s+$/m, '');
}

/**
 * Durée de génération lisible (ex. « 12 min 4 s », « 38 s »).
 */
function formatDurationLabel(ms) {
    const s = Math.round((ms || 0) / 1000);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m} min ${r} s` : `${m} min`;
}

/**
 * Bloc « ## META » apposé à l'extrémité du résumé IA : demandeur, modèle,
 * date/heure de la demande et temps de génération, plus la traçabilité
 * « généré automatiquement » et « corrigée par … » en cas d'édition manuelle.
 */
function buildSummaryMeta({ requester, model, requestedAt, durationMs, editedBy, editedAt }) {
    const lines = ['## META', ''];
    if (requester) lines.push(`- **Demandeur** : ${requester}`);
    if (model) lines.push(`- **Modèle** : ${model}`);
    if (requestedAt) lines.push(`- **Demande** : ${new Date(requestedAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}`);
    if (durationMs != null && durationMs !== '') lines.push(`- **Temps de génération** : ${formatDurationLabel(Number(durationMs))}`);
    lines.push('');
    lines.push(
        editedBy
            ? '> résumé généré automatiquement par intelligence artificielle, puis modifié'
            : '> résumé généré automatiquement par intelligence artificielle'
    );
    if (editedBy) {
        lines.push(`> corrigé par ${editedBy}${editedAt ? ` le ${new Date(editedAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}` : ''}`);
    }
    return lines.join('\n');
}

/**
 * Construit le résumé final (corps + bloc ## META) pour un résumé IA neuf.
 */
async function finalizeSummaryWithMeta(meetingId, body, { requester, model, requestedAt, durationMs, editedBy = null, editedAt = null }) {
    // Le résumé IA est déjà persisté en base par processFullText — on met à jour
    // la version finale (avec ## META) et la traçabilité associée.
    const meta = buildSummaryMeta({ requester, model, requestedAt, durationMs, editedBy, editedAt });
    const finalSummary = (String(body || '').trim() + '\n\n' + meta).trim();
    await pgDb.run(
        `UPDATE transcript_meetings SET
            summary = ?, summary_requester = ?, summary_model = ?,
            summary_requested_at = ?, summary_duration_ms = ?,
            summary_edited_by = ?, summary_edited_at = ?
         WHERE id = ?`,
        [finalSummary, requester, model, requestedAt, durationMs, editedBy, editedAt, meetingId]
    );
    return finalSummary;
}

/**
 * 'apm' (API Ville) or 'local' (AppDSI's own provider settings — same ones
 * used for ticket reformulation). Toggle in /admin (section IA, Transcript
 * Manager). Defaults to 'apm' when unset (current behavior).
 */
async function getAiSource() {
    const sqlite = getSqlite();
    const s = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['ai_summary_source']);
    return s?.setting_value === 'local' ? 'local' : 'apm';
}

// Un modèle « local » au sens conformité : de la famille Llama, et non hébergé
// par un fournisseur cloud externe identifiable dans son nom (Groq, Nvidia NIM...).
// Une variante Llama servie par Groq/Nvidia reste un aller-retour hors collectivité.
const LOCAL_ONLY_MODEL_RE = /llama/i;
const EXTERNAL_VENDOR_RE = /groq|nvidia/i;
function isLocalOnlyCompliantModel(modelName) {
    return !!modelName && LOCAL_ONLY_MODEL_RE.test(modelName) && !EXTERNAL_VENDOR_RE.test(modelName);
}

/**
 * Restriction admin « modèles locaux uniquement » (transcript_ai_restrict_local,
 * réglable dans /admin, section IA, Transcript Manager) : quand active, seuls
 * les modèles Llama non hébergés par un fournisseur externe (Groq, Nvidia) sont
 * proposés/acceptés pour ce module, quel que soit ai_summary_source.
 */
async function isTranscriptRestrictedToLocal() {
    const sqlite = getSqlite();
    const s = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['transcript_ai_restrict_local']);
    return s?.setting_value === 'true' || s?.setting_value === '1';
}

/**
 * Modèle APM par défaut choisi en admin pour le Transcript Manager
 * (transcript_apm_default_model) — distinct du modèle par défaut de la
 * reformulation de tickets, et distinct du "défaut" global côté APM lui-même.
 */
async function getTranscriptApmDefaultModel() {
    const sqlite = getSqlite();
    const s = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['transcript_apm_default_model']);
    return s?.setting_value || null;
}

/**
 * Human-readable label for the single local model currently configured
 * (there is only ever one — no model choice in local mode, unlike APM).
 */
async function describeLocalModel() {
    const sqlite = getSqlite();
    const keys = ['ai_provider', 'anthropic_model', 'default_model'];
    const config = {};
    for (const key of keys) {
        const s = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
        config[key] = s ? s.setting_value : '';
    }
    const provider = config.ai_provider || 'groq';
    const modelByProvider = {
        groq: config.default_model || 'llama-3.3-70b-versatile',
        gemini: 'gemini-1.5-flash',
        openrouter: config.default_model || 'google/gemini-2.0-flash-001',
        anthropic: config.anthropic_model || 'claude-3-5-sonnet-20240620',
        ollama: 'llama3 (Ollama)',
    };
    const providerLabel = { groq: 'Groq', gemini: 'Gemini', openrouter: 'OpenRouter', anthropic: 'Anthropic', ollama: 'Ollama' }[provider] || provider;
    return `${providerLabel} — ${modelByProvider[provider] || provider} (local AppDSI)`;
}

/**
 * Calls AppDSI's own configured local AI provider (groq/gemini/openrouter/
 * anthropic/ollama — same app_settings as ticket reformulation), blocking,
 * and returns the full response text. Non-streaming port of the provider
 * switch that used to live directly in summarizeMeeting before the APM
 * integration (now used only when ai_summary_source='local').
 */
async function callLocalAi(prompt) {
    const sqlite = getSqlite();
    const keys = ['ai_provider', 'groq_api_key', 'gemini_api_key', 'openrouter_api_key', 'anthropic_api_key', 'ollama_host', 'anthropic_model', 'default_model'];
    const config = {};
    for (const key of keys) {
        const s = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]);
        config[key] = s ? s.setting_value : '';
    }

    const provider = config.ai_provider || 'groq';

    if (await isTranscriptRestrictedToLocal() && provider !== 'ollama') {
        throw new Error(`Ce module est restreint aux modèles locaux (Llama interne, hors Groq/Nvidia) — le fournisseur IA configuré (${provider}) est externe. Choisissez Ollama dans /admin (section IA, Transcript Manager) ou désactivez la restriction.`);
    }

    let apiKey = '', model = config.default_model || '', apiUrl = '';

    switch (provider) {
        case 'gemini':
            apiKey = config.gemini_api_key;
            model = 'gemini-1.5-flash';
            apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
            break;
        case 'openrouter':
            apiKey = config.openrouter_api_key;
            model = config.default_model || 'google/gemini-2.0-flash-001';
            apiUrl = 'https://openrouter.ai/api/v1/chat/completions';
            break;
        case 'anthropic':
            apiKey = config.anthropic_api_key;
            model = config.anthropic_model || 'claude-3-5-sonnet-20240620';
            apiUrl = 'https://api.anthropic.com/v1/messages';
            break;
        case 'ollama':
            apiUrl = `${config.ollama_host || 'http://localhost:11434'}/api/generate`;
            model = 'llama3';
            break;
        case 'groq':
        default:
            apiKey = config.groq_api_key;
            model = config.default_model || 'llama-3.3-70b-versatile';
            apiUrl = 'https://api.groq.com/openai/v1/chat/completions';
            break;
    }
    if (provider !== 'ollama' && !apiKey) throw new Error(`Clé API manquante pour ${provider} (IA locale AppDSI — configurer dans /admin, section IA)`);

    const AXIOS_TIMEOUT = 180000;

    try {
        if (provider === 'gemini') {
            const response = await axios.post(apiUrl, { contents: [{ parts: [{ text: prompt }] }] }, { timeout: AXIOS_TIMEOUT });
            return response.data.candidates[0].content.parts[0].text;
        }
        if (provider === 'ollama') {
            const response = await axios.post(apiUrl, { model, prompt, stream: false }, { timeout: AXIOS_TIMEOUT });
            return response.data.response;
        }
        if (provider === 'anthropic') {
            const response = await axios.post(apiUrl, {
                model, max_tokens: 4096, messages: [{ role: 'user', content: prompt }]
            }, {
                headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
                timeout: AXIOS_TIMEOUT
            });
            return response.data.content[0].text;
        }
        // groq, openrouter : API compatibles OpenAI
        const response = await axios.post(apiUrl, {
            model, messages: [{ role: 'user', content: prompt }], stream: false
        }, {
            headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            timeout: AXIOS_TIMEOUT
        });
        return response.data.choices[0].message.content;
    } catch (error) {
        // Surface le vrai motif (ex. 413 "prompt trop volumineux pour ce fournisseur",
        // clé invalide, modèle inconnu...) au lieu du générique axios
        // "Request failed with status code XXX" — cf. logique équivalente de
        // l'ancien flux streaming avant l'intégration APM.
        if (error.response) {
            const data = error.response.data;
            const dataStr = typeof data === 'string' ? data.slice(0, 300)
                : (data && typeof data === 'object' ? JSON.stringify(data).slice(0, 300) : '');
            const hint = error.response.status === 413
                ? ' — la transcription est trop volumineuse pour ce fournisseur, réduisez « Limite de contexte » dans /admin (section IA) ou passez sur API Ville (APM)'
                : '';
            throw new Error(`Erreur IA locale AppDSI (${provider}, HTTP ${error.response.status})${hint}${dataStr ? ' : ' + dataStr : ''}`);
        }
        if (error.code === 'ECONNABORTED') {
            throw new Error(`Délai dépassé en contactant l'IA locale AppDSI (${provider})`);
        }
        throw new Error(`Erreur réseau vers l'IA locale AppDSI (${provider}) : ${error.message}`);
    }
}

/**
 * Rapprochement du destinataire d'une tâche IA avec une personne réelle.
 * Par défaut, on recherche dans l'Active Directory (référentiel complet de la
 * ville) — « fixer » la personne. En repli (AD non configuré/pas de match fiable),
 * on retombe sur la liste des agents DSI (hub_calendrier.agents_dsi).
 */
const AD_MATCH_THRESHOLD = 0.55;

async function getAdSettingsSafe() {
    try {
        const sqlite = getSqlite();
        if (!sqlite) return null;
        const row = await sqlite.get('SELECT * FROM ad_settings WHERE id = 1');
        return row || null;
    } catch (e) {
        return null;
    }
}

async function matchTaskAssignee(rawName, agents, adSettings) {
    const name = (rawName || '').trim();
    if (!name) return null;

    if (adSettings && adSettings.is_enabled) {
        try {
            const adUsers = await searchADUsersByQuery(name, adSettings);
            if (adUsers.length) {
                let best = null;
                let bestScore = 0;
                for (const u of adUsers) {
                    const score = nameSimilarity(name, u.displayName || u.username || '');
                    if (score > bestScore) { bestScore = score; best = u; }
                }
                if (best && bestScore >= AD_MATCH_THRESHOLD) {
                    return {
                        username: best.username,
                        displayName: best.displayName || best.username,
                        email: best.email || null,
                        service: best.service || null,
                        score: Math.round(bestScore * 100) / 100,
                    };
                }
            }
        } catch (e) {
            console.error('[TranscriptManager] Rapprochement AD des tâches échoué :', e.message);
        }
    }

    const dsiMatch = matchDsiAgent(name, agents);
    if (dsiMatch) return dsiMatch;

    return null;
}

async function processFullText(meetingId, fullText) {
    const db = pgDb;
    let displayText = fullText;
    let tasksJson = "[]";

    const jsonMatch = fullText.match(/```json\s*([\s\S]*?)\s*```/);
    if (jsonMatch) {
        tasksJson = jsonMatch[1];
        displayText = fullText.replace(jsonMatch[0], "").split(/##\s*(?:Plan d'action|Tâches|Actions)/i)[0].trim();
    }

    // Régénération : repart de zéro comme la toute première analyse (cf. modale de
    // confirmation côté app, runGenerateSummary — annonce explicitement cette suppression avant
    // validation). Supprime l'historique des amendements + couleurs attribuées, réinitialise
    // summary_annotated_spans (sinon la prochaine fusion d'amendement comparerait à un
    // historique périmé, désynchronisé du nouveau texte) et TOUTES les tâches liées à cette
    // réunion (IA et manuelles — pas seulement 'ai' comme avant, une tâche ajoutée manuellement
    // sur l'ancien résumé n'a plus de sens une fois celui-ci remplacé). Fait uniquement APRÈS
    // que fullText soit obtenu (génération IA déjà réussie) : rien n'est perdu si l'appel IA
    // échoue avant d'arriver ici.
    try {
        await db.run('DELETE FROM transcript.summary_amendments WHERE meeting_id = ?', [meetingId]);
        await db.run('DELETE FROM transcript.amenders WHERE meeting_id = ?', [meetingId]);
        await db.run('DELETE FROM transcript_tasks WHERE meeting_id = ?', [meetingId]);
        await db.run('UPDATE transcript_meetings SET summary_annotated_spans = NULL, summary_edited_by = NULL, summary_edited_at = NULL WHERE id = ?', [meetingId]);
    } catch (e) { console.error('[TranscriptManager] réinitialisation (régénération) échouée :', e.message); }

    await db.run('UPDATE transcript_meetings SET summary = ? WHERE id = ?', [displayText, meetingId]);

    const savedTasks = [];
    try {
        const tasks = JSON.parse(tasksJson);
        const agents = await listDsiAgents();
        const adSettings = await getAdSettingsSafe();
        for (const t of tasks) {
            const match = await matchTaskAssignee(t.who, agents, adSettings);
            const assigneeName = match?.displayName || match?.nom || t.who;
            const result = await db.run(
                `INSERT INTO transcript_tasks
                    (meeting_id, description, assignee, requester, deadline, origin, start_seconds, assignee_username, assignee_match_score)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [meetingId, t.what, assigneeName, t.req, t.when, 'ai', timeToSeconds(t.ts || "00:00:00"), match?.username || null, match?.score ?? null]
            );
            savedTasks.push({
                id: result.lastID,
                description: t.what,
                assignee: assigneeName,
                requester: t.req,
                deadline: t.when,
                start_seconds: timeToSeconds(t.ts || "00:00:00"),
                assignee_username: match?.username || null,
                assignee_match_score: match?.score ?? null,
                assignee_agent: match?.username ? { username: match.username, nom: match.displayName || match.nom, email: match.email, service: match.service } : null,
            });
        }
    } catch (e) {
        console.error('Error parsing tasks JSON:', e.message);
    }

    return { summary: displayText, tasks: savedTasks };
}

/**
 * Exécute la génération de résumé en arrière-plan (appelée par summarizeMeeting,
 * qui répond immédiatement). Met à jour le job passé en paramètre pour que le
 * front puisse suivre l'avancement via /summarize-status/:jobId. Ne lève pas
 * d'exception non capturée : les erreurs sont reportées dans job.error.
 */
async function runSummarizeJob(meetingId, model, job, niveau = 'normal', contexte = '') {
    const db = pgDb;
    const sqlite = getSqlite();
    try {
        const meeting = await db.get('SELECT * FROM transcript_meetings WHERE id = ?', [meetingId]);
        if (!meeting) throw new Error('Réunion non trouvée');

        const cues = await db.all('SELECT * FROM transcript_cues WHERE meeting_id = ? ORDER BY start_seconds', [meetingId]);
        let transcriptText = cues.map(c => `[${formatTime(c.start_seconds)}] ${c.speaker_name}: ${c.text}`).join('\n');
        console.log(`[TranscriptManager] Transcript length: ${transcriptText.length} chars for meeting ${meetingId}`);
        if (job) { job.status = 'analyse de la transcription'; job.progress = 10; }

        const source = await getAiSource();

        // Limite de contexte : le réglage "max_chars_context" (si renseigné) prime
        // toujours. Sans réglage explicite, l'API Ville (APM) — des modèles hébergés
        // avec un grand contexte — utilise un défaut large, tandis que l'IA locale
        // AppDSI (Groq/Gemini/OpenRouter/Anthropic/Ollama, fenêtre de contexte et
        // limites de requête bien plus restreintes) retombe sur des défauts par
        // fournisseur — sinon un prompt volumineux se fait rejeter (ex. 413 côté Groq).
        const DEFAULT_MAX_BY_LOCAL_PROVIDER = { groq: 24000, openrouter: 80000, gemini: 80000, anthropic: 120000, ollama: 40000 };
        const maxCharsRow = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['max_chars_context']);
        let MAX_TRANSCRIPT_CHARS = maxCharsRow?.setting_value ? parseInt(maxCharsRow.setting_value, 10) : null;
        if (!MAX_TRANSCRIPT_CHARS) {
            if (source === 'local') {
                const providerRow = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['ai_provider']);
                const provider = providerRow?.setting_value || 'groq';
                MAX_TRANSCRIPT_CHARS = DEFAULT_MAX_BY_LOCAL_PROVIDER[provider] || 24000;
            } else {
                MAX_TRANSCRIPT_CHARS = 100000;
            }
        }
        if (transcriptText.length > MAX_TRANSCRIPT_CHARS) {
            console.warn(`[TranscriptManager] Truncating transcript from ${transcriptText.length} to ${MAX_TRANSCRIPT_CHARS} chars (source: ${source})`);
            transcriptText = transcriptText.substring(0, MAX_TRANSCRIPT_CHARS) + "\n... (Transcription tronquée car trop longue) ...";
        }

        // Prompt : réglage centralisé (persisté), partagé par les deux sources IA.
        const customPromptRow = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['custom_prompt']);
        const promptTemplate = (customPromptRow?.setting_value) || DEFAULT_PROMPT_TEMPLATE;
        // Assemblage (niveau de détail, consigne dédiée aux réunions à un seul
        // orateur avec participants et contexte saisi, puis prompt d'analyse) :
        // cf. buildSummaryPrompt. Le prompt « un seul orateur » peut être
        // personnalisé en admin (/admin/transcript, réglage `physical_prompt`).
        const meetingMode = meeting.meeting_mode || computeMeetingMode(
            (await db.get(`SELECT COUNT(DISTINCT speaker_name) AS n FROM transcript_cues WHERE meeting_id = ? AND speaker_name IS NOT NULL AND speaker_name <> 'Inconnu'`, [meetingId]))?.n
        );
        let participantsText = '';
        let physicalTemplate = '';
        if (meetingMode === 'physique') {
            try {
                const known = await buildParticipantsList(db, meetingId);
                if (known.length) {
                    participantsText = known.map(p => {
                        const details = [p.fonction, [p.direction, p.service].filter(Boolean).join(' / ')].filter(Boolean).join(' — ');
                        return `- ${p.name || p.email}${details ? ` (${details})` : ''}${p.email ? ` <${p.email}>` : ''}`;
                    }).join('\n');
                }
            } catch (e) {
                console.error('[TranscriptManager] participants (prompt présentiel) indisponibles :', e.message);
            }
            const physicalRow = await sqlite.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['physical_prompt']);
            physicalTemplate = (physicalRow?.setting_value || '').trim();
        }
        const prompt = buildSummaryPrompt({
            promptTemplate,
            title: meeting.title,
            transcriptText,
            niveau,
            meetingMode,
            physicalTemplate,
            participantsText,
            contexte,
        });

        // Sans modèle explicite dans la requête (ex. appel direct à l'API), on
        // retombe sur le modèle par défaut choisi en admin pour le Transcript
        // Manager — jamais sur le "défaut" propre à APM, qui est global à
        // toutes les applications qui l'appellent.
        const effectiveModel = model || (source === 'apm' ? await getTranscriptApmDefaultModel() : undefined);

        // Restriction admin « modèles locaux uniquement » : contrôle serveur, pas
        // seulement côté liste proposée dans l'UI — refuse toute génération APM sur
        // un modèle non conforme, même appelée directement (hors dropdown standard).
        if (source === 'apm' && await isTranscriptRestrictedToLocal() && !isLocalOnlyCompliantModel(effectiveModel)) {
            throw new Error("Ce module est restreint aux modèles locaux (Llama interne, hors Groq/Nvidia) — aucun modèle conforme n'est sélectionné. Choisissez un modèle Llama dans les réglages (section IA, Transcript Manager).");
        }

        console.log(`[TranscriptManager] Prompt length: ${prompt.length} chars — source: ${source} — model: ${effectiveModel || '(défaut)'} — niveau: ${niveau} — mode: ${meetingMode}${contexte ? ` — contexte: ${contexte.length} car.` : ''}`);
        if (job) { job.status = `Envoi du prompt (${effectiveModel || 'défaut'})`; job.progress = 40; }

        // Mode APM : appel asynchrone + polling de progression (queryApmWithProgress) plutôt
        // qu'un seul long appel bloquant (queryAi) — remonte tokens/texte partiel en direct dans
        // `job` pendant la génération, déjà pollé par le front toutes les ~2s via
        // GET /summarize-status/:jobId (cf. "fenêtre noire" de génération, MeetingDetail.tsx).
        const fullText = source === 'local'
            ? await callLocalAi(prompt)
            : await apmAi.queryApmWithProgress(prompt, effectiveModel || undefined, job);
        if (job) { job.status = 'enregistrement du résumé'; job.progress = 80; }

        const result = await processFullText(meetingId, fullText);
        const durationMs = Date.now() - ((job && job.createdAt) || Date.now());
        const modelLabel = source === 'local'
            ? await describeLocalModel()
            : (effectiveModel || 'défaut APM');
        const finalSummary = await finalizeSummaryWithMeta(meetingId, result.summary, {
            requester: job?.userName || null,
            model: modelLabel,
            requestedAt: job?.requestedAt || null,
            durationMs,
        });
        if (job) {
            job.status = 'completed';
            job.progress = 100;
            job.summary = finalSummary;
            job.tasks = result.tasks;
        }
        return { ...result, summary: finalSummary };
    } catch (error) {
        console.error('Summarize error:', error.message);
        if (job) { job.status = 'error'; job.error = error.message; }
        throw error;
    }
}

/**
 * Purge les jobs terminés/en échec de plus de 35 min (le front arrête de poll
 * au bout de 26 min) — évite la fuite mémoire sur les longs uptimes.
 */
function pruneSummarizeJobs() {
    const cutoff = Date.now() - 35 * 60 * 1000;
    for (const key of Object.keys(summarizeJobs)) {
        const job = summarizeJobs[key];
        if (job.createdAt < cutoff) {
            delete summarizeJobs[key];
        }
    }
}

/**
 * Lien de partage : permet à n'importe quel agent de la ville d'accéder UNIQUEMENT
 * au Transcript Manager (lecture + import), sans les autres modules du DSI Hub.
 * Le jeton est un JWT signé avec un scope 'transcript' et un rôle 'transcript_guest'.
 */
transcriptController.getShareLink = async (req, res) => {
    try {
        if (!isAdminLike(req.user)) {
            return res.status(403).json({ message: 'Admin requis pour générer un lien de partage' });
        }
        const shareToken = jwt.sign({
            id: 0,
            username: 'partage-transcript',
            displayName: 'Transcript Manager',
            role: 'transcript_guest',
            email: null,
            is_approved: 1,
            scope: 'transcript',
        }, SECRET_KEY);
        let appBaseUrl = await getAppBaseUrl(req);
        res.json({ url: `${appBaseUrl}/transcript/${shareToken}` });
    } catch (err) {
        console.error('[TranscriptManager] Erreur génération du lien de partage:', err);
        res.status(500).json({ message: err.message || 'Erreur génération du lien de partage' });
    }
};

module.exports = transcriptController;

// Prompts par défaut exposés à l'admin (/admin/transcript) pour affichage et
// réinitialisation, sans dupliquer le texte côté frontend.
transcriptController.__defaultPrompts = {
    default: DEFAULT_PROMPT_TEMPLATE,
    physical: PHYSICAL_MEETING_INSTRUCTIONS,
};

// Assemblage du prompt exposé pour les tests (choix de la consigne dédiée aux
// réunions à un seul orateur, injection du contexte saisi).
transcriptController.__buildSummaryPrompt = buildSummaryPrompt;
