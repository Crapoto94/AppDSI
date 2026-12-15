/**
 * Assistant IA du signataire : analyse du ou des documents d'un parapheur, puis
 * questions / réponses (chat) en conservant le contexte de la conversation.
 *
 * Réservé aux usages INTERNES :
 *  - seuls les signataires internes (agents de la Ville) y ont accès — jamais un
 *    signataire extérieur, ni un jeton « parapheur_external » (contrôle dans le contrôleur) ;
 *  - seule une IA interne est interrogée : l'API IA Ville (APM) avec un modèle Llama
 *    hébergé par la collectivité, jamais un fournisseur cloud (Groq, Nvidia…) ni le
 *    fournisseur « local AppDSI » (qui peut être Groq, Gemini, Anthropic…).
 *    Sans modèle interne disponible, l'analyse est refusée plutôt que d'envoyer le
 *    document à l'extérieur.
 *
 * Fiabilité : le texte du PDF est découpé en pages et paragraphes numérotés
 * ([p. 3 § 2]) ; l'IA doit répondre uniquement d'après ce texte, citer la page et
 * le paragraphe, et dire quand le document ne contient pas la réponse.
 *
 * L'API IA Ville ne prend qu'un prompt (pas d'historique de messages) : le contexte
 * est conservé côté serveur (texte des documents + échanges précédents) et rejoué
 * à chaque question. Conversations et jobs vivent en mémoire, rattachés au jeton du
 * signataire, et expirent ; rien n'est versé au dossier de preuves.
 */
const crypto = require('crypto');
const apmAi = require('../../shared/apm_ai');
const { getSqlite } = require('../../shared/database');

// pdfjs-dist (>=4.x, ESM uniquement) : import() dynamique, comme pdf-tools.
let _pdfjsPromise = null;
const loadPdfjs = () => (_pdfjsPromise ||= import('pdfjs-dist/legacy/build/pdf.mjs'));

// Modèle « interne » : famille Llama, non servie par un fournisseur externe identifiable
// dans son nom (même règle que la restriction « modèles locaux » du Transcript Manager).
const INTERNAL_MODEL_RE = /llama/i;
const EXTERNAL_VENDOR_RE = /groq|nvidia/i;
function isInternalModel(name) {
    return !!name && INTERNAL_MODEL_RE.test(name) && !EXTERNAL_VENDOR_RE.test(name);
}

/** Angles d'analyse proposés au signataire (le libellé est affiché, la consigne envoyée à l'IA). */
const ANGLES = {
    synthese: {
        label: 'Synthèse générale',
        consigne: "Fais une synthèse fidèle du document : objet, parties concernées, contenu essentiel et ce que la signature engage concrètement.",
    },
    engagements: {
        label: 'Engagements et obligations',
        consigne: "Liste précisément les engagements, obligations, délais et échéances que la signature fait prendre à la Ville (et à l'autre partie le cas échéant).",
    },
    financier: {
        label: 'Impact financier',
        consigne: "Analyse l'impact financier : montants (HT/TTC), durée, reconductions, révisions de prix, pénalités, imputation budgétaire si elle est indiquée. Signale tout montant incohérent ou manquant.",
    },
    juridique: {
        label: 'Points juridiques et risques',
        consigne: "Repère les clauses sensibles ou inhabituelles, les risques juridiques pour la Ville (responsabilité, résiliation, pénalités, propriété, confidentialité), et ce qui mériterait une vérification par le service juridique.",
    },
    rgpd: {
        label: 'Données personnelles (RGPD) et sécurité',
        consigne: "Analyse le document sous l'angle des données personnelles et de la sécurité de l'information : données traitées, finalités, durées de conservation, sous-traitance, hébergement, transferts hors UE, mesures de sécurité. Signale ce qui manque.",
    },
    coherence: {
        label: 'Cohérence et erreurs',
        consigne: "Relis le document comme un relecteur attentif avant signature : incohérences (dates, montants, noms, références), erreurs matérielles, pièces ou mentions annoncées mais absentes, champs non remplis.",
    },
};

const MAX_DOC_CHARS = 60000;       // texte des documents envoyé à l'IA
const MAX_HISTORY_CHARS = 16000;   // échanges précédents rejoués
const MAX_TEXT_CHARS = 1000;       // consigne / question du signataire
const MAX_TURNS = 30;              // questions par conversation

function sanitizeText(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/\r\n?/g, '\n').trim().slice(0, MAX_TEXT_CHARS).trim();
}

/**
 * Découpe le texte d'une page (lignes) en paragraphes : une ligne vide, ou une ligne
 * qui se termine par une ponctuation forte suivie d'une ligne en majuscule / numérotée,
 * ferme le paragraphe. Robuste plutôt que parfait : sert de repère de citation.
 */
function splitParagraphs(lines) {
    const paras = [];
    let cur = [];
    const flush = () => { const t = cur.join(' ').replace(/\s+/g, ' ').trim(); if (t) paras.push(t); cur = []; };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) { flush(); continue; }
        cur.push(line);
        const next = (lines[i + 1] || '').trim();
        if (/[.:;!?»]$/.test(line) && /^([A-ZÀ-Ý«•\-–]|\d+[.)°]|Article\b|ARTICLE\b)/.test(next)) flush();
    }
    flush();
    return paras;
}

/** Extrait le texte d'un PDF page par page, découpé en paragraphes : [[para, …], …]. */
async function extractPages(buffer) {
    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, verbosity: 0 });
    const doc = await task.promise;
    const pages = [];
    try {
        for (let p = 1; p <= doc.numPages; p++) {
            const page = await doc.getPage(p);
            const content = await page.getTextContent();
            let text = '';
            for (const it of content.items) {
                text += it.str;
                text += it.hasEOL ? '\n' : (it.str && !it.str.endsWith(' ') ? ' ' : '');
            }
            pages.push(splitParagraphs(text.split('\n')));
            page.cleanup();
        }
    } finally {
        await doc.destroy();
    }
    return pages;
}

/**
 * Met en forme le texte des documents avec des repères citables (fonction pure).
 * `docs` : [{ name, pages: [[para, …], …] }]. Borne le total à MAX_DOC_CHARS,
 * réparti entre les documents ; indique si le texte a été tronqué.
 */
function formatDocuments(docs) {
    const list = (Array.isArray(docs) ? docs : []).filter(d => d && Array.isArray(d.pages));
    const perDoc = Math.max(4000, Math.floor(MAX_DOC_CHARS / Math.max(1, list.length)));
    let truncated = false;
    const multi = list.length > 1;
    const blocks = list.map((d, i) => {
        const label = multi ? `D${i + 1}` : '';
        const header = `===== DOCUMENT${multi ? ` ${label}` : ''} : ${d.name} (${d.pages.length} page${d.pages.length > 1 ? 's' : ''}) =====`;
        let out = header;
        let used = 0;
        for (let p = 0; p < d.pages.length && !truncated; p++) {
            const paras = d.pages[p] || [];
            out += `\n--- Page ${p + 1} ---`;
            if (!paras.length) out += '\n(page sans texte exploitable : image, signature ou page blanche)';
            for (let k = 0; k < paras.length; k++) {
                const line = `\n[${label ? `${label} ` : ''}p. ${p + 1} § ${k + 1}] ${paras[k]}`;
                if (used + line.length > perDoc) { truncated = true; out += '\n[… suite du document non transmise : texte trop long …]'; break; }
                out += line;
                used += line.length;
            }
        }
        return out;
    });
    return { text: blocks.join('\n\n'), truncated, multi };
}

/** Consignes permanentes de l'assistant (fonction pure). */
function systemRules({ title, multi }) {
    const ref = multi ? '(D1, p. 3, § 2)' : '(p. 3, § 2)';
    return `Tu es l'assistant d'aide à la lecture d'un agent de la Mairie d'Ivry-sur-Seine qui doit SIGNER le ou les documents ci-dessous dans le parapheur électronique${title ? ` (parapheur « ${title} »)` : ''}.

RÈGLES ABSOLUES — À RESPECTER À CHAQUE RÉPONSE
1. Tu réponds UNIQUEMENT à partir du texte des documents fournis ci-dessous. Tu n'utilises aucune connaissance extérieure pour affirmer ce que dit le document.
2. Tu n'inventes RIEN : aucun chiffre, montant, date, nom, article, clause ni engagement qui ne figure pas mot pour mot ou sans ambiguïté dans le texte.
3. Chaque affirmation tirée du document est suivie de sa référence entre parenthèses, au format ${ref}, à partir des repères [${multi ? 'D1 ' : ''}p. N § K] du texte. Pour une citation exacte, mets-la entre guillemets « … ».
4. Si le document ne contient pas la réponse, écris clairement : « Le document ne le précise pas. » — puis, si c'est utile, indique ce qu'il faudrait vérifier ou demander. Ne comble jamais un manque par une supposition.
5. Si tu fais une remarque ou une recommandation qui n'est pas dans le document (point de vigilance, bonne pratique), présente-la à part, sous la mention « Remarque (hors document) : ».
6. Le texte a été extrait automatiquement du PDF : tableaux et colonnes peuvent être désordonnés, des pages scannées peuvent être vides. Si un passage est illisible ou ambigu, dis-le au lieu de l'interpréter.
7. Tu ne dis pas au signataire de signer ou de refuser : tu lui donnes les éléments pour décider.
8. Tu réponds en français, en Markdown, de façon concise et structurée. Si la question ne porte pas sur les documents, rappelle que tu ne réponds qu'à propos de ces documents.`;
}

/** Construit le prompt d'un tour (fonction pure, testée sans IA). */
function buildTurnPrompt({ title, docsText, multi, history, angle, consigne, question }) {
    const parts = [systemRules({ title, multi }), '', 'TEXTE DES DOCUMENTS (avec repères de page et de paragraphe)', docsText];

    // Échanges précédents : les plus récents d'abord retenus, dans la limite de MAX_HISTORY_CHARS.
    const kept = [];
    let size = 0;
    for (let i = (history || []).length - 1; i >= 0; i--) {
        const m = history[i];
        const line = `${m.role === 'user' ? 'SIGNATAIRE' : 'ASSISTANT'} : ${m.content}`;
        if (size + line.length > MAX_HISTORY_CHARS) break;
        kept.unshift(line);
        size += line.length;
    }
    if (kept.length) {
        parts.push('', 'CONVERSATION PRÉCÉDENTE (contexte : les réponses doivent rester cohérentes avec elle, mais le document fait foi)', ...kept);
    }

    if (question) {
        parts.push('', 'NOUVELLE QUESTION DU SIGNATAIRE', question, '', "Réponds à cette question en respectant les règles absolues (références page et paragraphe, « Le document ne le précise pas. » si besoin).");
    } else {
        const preset = ANGLES[angle] || null;
        const lines = [];
        if (preset) lines.push(`Angle choisi : ${preset.label}. ${preset.consigne}`);
        if (consigne) lines.push(`Demande précise du signataire : ${consigne}`);
        parts.push('', 'DEMANDE : ANALYSE INITIALE', ...lines, '',
            `Structure attendue :
## En bref
(2 à 4 phrases, avec références)
## Analyse
(selon l'angle demandé, chaque point avec sa référence)
## Points d'attention avant signature
(liste avec références ; « Aucun point bloquant relevé dans le document » si c'est le cas)`);
    }
    return parts.join('\n');
}

/** Choisit le modèle interne : réglage `parapheur_ai_model` s'il est interne, sinon le premier modèle interne actif. */
async function pickInternalModel() {
    let models = [];
    try {
        models = await apmAi.listModels();
    } catch (e) {
        throw { status: 503, message: `L'IA interne de la Ville est indisponible : ${e.message}` };
    }
    const internal = models.filter(isInternalModel);
    let preferred = null;
    try {
        const row = await getSqlite()?.get("SELECT setting_value FROM app_settings WHERE setting_key = 'parapheur_ai_model'");
        preferred = row?.setting_value || null;
    } catch { /* réglage facultatif */ }
    if (preferred && internal.includes(preferred)) return preferred;
    if (!internal.length) {
        throw { status: 503, message: "Aucun modèle d'IA interne (Llama hébergé par la Ville) n'est disponible : l'analyse est désactivée pour ne pas envoyer le document à l'extérieur." };
    }
    return internal[0];
}

// ─── Conversations et jobs (mémoire, rattachés au jeton du signataire) ──────────
const conversations = new Map();
const jobs = new Map();
const TTL_MS = 2 * 60 * 60 * 1000;
function prune() {
    const cutoff = Date.now() - TTL_MS;
    for (const [id, c] of conversations) if (c.touchedAt < cutoff) conversations.delete(id);
    for (const [id, j] of jobs) if (j.createdAt < cutoff) jobs.delete(id);
}
const newId = () => crypto.randomBytes(12).toString('hex');

function runTurn(conv, job, { angle, consigne, question }) {
    (async () => {
        try {
            if (!conv.docsText) {
                job.step = 'Lecture des documents';
                const files = await conv.loadDocs();
                const docs = [];
                for (const f of files) {
                    try { docs.push({ name: f.name, pages: await extractPages(f.buffer) }); }
                    catch (e) { console.warn('[PARAPHEUR] extraction texte IA échouée :', e.message); }
                }
                const hasText = docs.some(d => d.pages.some(p => p.length));
                if (!hasText) throw { message: "Aucun texte exploitable dans le document (PDF scanné ?) : l'analyse IA n'est pas possible." };
                const f = formatDocuments(docs);
                conv.docsText = f.text;
                conv.multi = f.multi;
                conv.truncated = f.truncated;
                delete conv.loadDocs;
            }
            job.step = "Choix de l'IA interne";
            if (!conv.model) conv.model = await pickInternalModel();
            job.model = conv.model;
            job.truncated = conv.truncated;
            job.step = question ? 'Réponse en cours' : 'Analyse en cours';
            const prompt = buildTurnPrompt({ title: conv.title, docsText: conv.docsText, multi: conv.multi, history: conv.history, angle, consigne, question });
            const response = String(await apmAi.queryApmWithProgress(prompt, conv.model, job) || '').trim();
            const userLabel = question || [ANGLES[angle]?.label ? `Analyse : ${ANGLES[angle].label}` : 'Analyse', consigne].filter(Boolean).join(' — ');
            conv.history.push({ role: 'user', content: userLabel }, { role: 'assistant', content: response });
            conv.touchedAt = Date.now();
            job.result = response;
            job.status = 'completed';
            job.step = null;
            delete job.partialText;
        } catch (e) {
            job.status = 'error';
            job.error = (e && e.message) || "Échec de l'analyse IA";
            console.warn('[PARAPHEUR] analyse IA échouée :', job.error);
        } finally {
            conv.busy = false;
        }
    })();
}

function createJob(owner, conversationId) {
    const job = { id: newId(), owner, conversationId, status: 'running', step: 'Démarrage', createdAt: Date.now() };
    jobs.set(job.id, job);
    return job;
}

/** Démarre une conversation par une analyse initiale selon l'angle choisi. */
function startConversation(ownerToken, { angle, consigne, title, loadDocs }) {
    const c = sanitizeText(consigne);
    if (!ANGLES[angle] && !c) throw { status: 400, message: "Choisissez un angle d'analyse ou précisez votre demande." };
    prune();
    const conv = { id: newId(), owner: ownerToken, title: title || null, loadDocs, history: [], busy: true, touchedAt: Date.now() };
    conversations.set(conv.id, conv);
    const job = createJob(ownerToken, conv.id);
    runTurn(conv, job, { angle: ANGLES[angle] ? angle : null, consigne: c });
    return { conversationId: conv.id, jobId: job.id };
}

/** Pose une question de suivi dans une conversation existante (contexte conservé). */
function ask(ownerToken, conversationId, question) {
    const conv = conversations.get(conversationId);
    if (!conv || conv.owner !== ownerToken) throw { status: 404, message: 'Conversation introuvable ou expirée : relancez une analyse.' };
    const q = sanitizeText(question);
    if (!q) throw { status: 400, message: 'La question est vide.' };
    if (conv.busy) throw { status: 409, message: "Une réponse est déjà en cours : patientez." };
    if (conv.history.length / 2 >= MAX_TURNS) throw { status: 429, message: 'Nombre maximal de questions atteint pour cette conversation : relancez une analyse.' };
    conv.busy = true;
    conv.touchedAt = Date.now();
    const job = createJob(ownerToken, conv.id);
    runTurn(conv, job, { question: q });
    return { jobId: job.id };
}

function getJob(ownerToken, jobId) {
    const job = jobs.get(jobId);
    if (!job || job.owner !== ownerToken) return null;
    const { owner, ...publicJob } = job;
    return publicJob;
}

module.exports = {
    ANGLES,
    isInternalModel,
    splitParagraphs,
    extractPages,
    formatDocuments,
    buildTurnPrompt,
    startConversation,
    ask,
    getJob,
    listAngles: () => Object.entries(ANGLES).map(([key, a]) => ({ key, label: a.label })),
};
