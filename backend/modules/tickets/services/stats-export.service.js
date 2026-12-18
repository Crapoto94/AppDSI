/**
 * Export statistique des tickets (Markdown), réservé aux administrateurs.
 * /tickets/admin → bouton « Export statistiques ».
 *
 * Que des nombres (aucune liste de tickets), sur 3 années glissantes de 12 mois
 * se terminant aujourd'hui, avec la moyenne annuelle. Années glissantes plutôt
 * que civiles : l'année en cours serait incomplète et fausserait la moyenne.
 *
 * Conventions :
 *  - tickets rejetés (statut 8, suppression logique) exclus partout ;
 *  - dates en heure de Paris (date_* sont des timestamps naïfs en heure de Paris) ;
 *  - créations, types, catégories, directions et SLA : tickets CRÉÉS dans la période ;
 *  - délais : tickets RÉSOLUS (resp. CLOS) dans la période ;
 *  - ouverts par ancienneté : photo du jour (statuts 1 à 4) ;
 *  - détails mensuels : 36 derniers mois civils (le mois en cours est partiel) ;
 *  - directions regroupées par la concordance (direction-concordance.service.js) ;
 *  - indicateurs tirés de l'historique des tickets (prise en charge, réouverture,
 *    clôtures automatiques) : seulement depuis le début de cet historique, la
 *    période est annoncée dans la section.
 */
const { pool } = require('../../../shared/database');

const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fr = (s) => s.split('-').reverse().join('/');
const nf = (v, dec = 0) => (v == null || Number.isNaN(v) ? '–'
    : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/ | /g, ' '));
const pct = (part, total) => (total ? `${nf((part / total) * 100, 1)} %` : '–');
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();

/** Durée en heures → « 3,2 j » ou « 5,0 h ». */
function dur(hours) {
    if (hours == null || Number.isNaN(Number(hours))) return '–';
    const h = Number(hours);
    return h >= 24 ? `${nf(h / 24, 1)} j` : `${nf(h, 1)} h`;
}

function parisToday() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
}

/** Trois années glissantes [début, fin] inclusives, la plus ancienne d'abord. */
function rollingYears(today) {
    const t = new Date(`${today}T12:00:00`);
    const periods = [];
    for (let i = 2; i >= 0; i--) {
        const end = new Date(t); end.setFullYear(end.getFullYear() - i);
        const start = new Date(end); start.setFullYear(start.getFullYear() - 1); start.setDate(start.getDate() + 1);
        periods.push({ start: ymd(start), end: ymd(end), label: `${fr(ymd(start))} – ${fr(ymd(end))}` });
    }
    return periods;
}

/** CASE … → indice de période (0, 1, 2) d'une colonne date. Paramètres $1..$6. */
const periodCase = (col) => `CASE
    WHEN ${col}::date BETWEEN $1::date AND $2::date THEN 0
    WHEN ${col}::date BETWEEN $3::date AND $4::date THEN 1
    WHEN ${col}::date BETWEEN $5::date AND $6::date THEN 2 END`;

/**
 * Horodatage de l'historique (ticket_history.created_at, timestamptz) → heure de
 * Paris sans fuseau, comparable aux colonnes date_* des tickets. Les colonnes SLA
 * (ticket_sla.*) sont déjà en heure de Paris sans fuseau : utilisées telles quelles.
 */
const PARIS = (col) => `(${col} AT TIME ZONE 'Europe/Paris')`;

/** 36 derniers mois civils (le mois en cours inclus), du plus ancien au plus récent. */
function lastMonths(today, n = 36) {
    const [y, m] = today.split('-').map(Number);
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
        const d = new Date(y, m - 1 - i, 1);
        out.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
    }
    return out;
}
const MONTHS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthLabel = (ym) => `${MONTHS_FR[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

const SOURCE_CASE = `CASE
    WHEN LOWER(TRIM(COALESCE(t.source, ''))) IN ('par messagerie collecteur', 'mail') THEN 'E-mail (collecteur)'
    WHEN LOWER(TRIM(t.source)) = 'par messagerie utilisateur' THEN 'E-mail (utilisateur)'
    WHEN LOWER(TRIM(t.source)) IN ('téléphone', 'telephone') THEN 'Téléphone'
    WHEN LOWER(TRIM(t.source)) = 'hub' THEN 'DSI Hub'
    WHEN LOWER(TRIM(t.source)) = 'magapp' THEN 'MagApp'
    WHEN LOWER(TRIM(t.source)) = 'live' THEN 'Chat en direct'
    WHEN LOWER(TRIM(t.source)) IN ('formulaire', 'formcreator') THEN 'Formulaire'
    WHEN LOWER(TRIM(t.source)) = 'direct (oral)' THEN 'En direct (oral)'
    ELSE 'Autres / inconnu' END`;
const PRIORITY_LABELS = { 1: 'Très basse', 2: 'Basse', 3: 'Moyenne', 4: 'Haute', 5: 'Très haute', 6: 'Majeure' };

const REQUESTER_DIRECTION = `LEFT JOIN LATERAL (
        SELECT service_code FROM magapp.users
         WHERE LOWER(email) = LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22))
         LIMIT 1
    ) mu ON TRUE`;

/** Tableau Markdown : une ligne par libellé, colonnes = périodes + moyenne/an (+ % éventuel). */
function table(firstCol, periods, rows, { withShare = false, totals = null, dec = 0 } = {}) {
    const head = [firstCol, ...periods.map((p) => p.label), 'Moyenne / an'];
    if (withShare) head.push('Part (3 ans)');
    const lines = [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i === 0 ? ' --- ' : ' ---: ')).join('|')}|`];
    const grand = withShare ? (totals || [0, 0, 0]).reduce((a, b) => a + b, 0) : 0;
    for (const r of rows) {
        const sum = r.values.reduce((a, b) => a + (b || 0), 0);
        const cells = [esc(r.label), ...r.values.map((v) => nf(v || 0, dec)), nf(sum / 3, 1)];
        if (withShare) cells.push(pct(sum, grand));
        lines.push(`| ${cells.join(' | ')} |`);
    }
    return lines.join('\n');
}

/** Regroupe des lignes { k, p, n } en [{ label, values:[p0,p1,p2] }]. */
function pivot(rows, keys) {
    const map = new Map((keys || []).map((k) => [k, [0, 0, 0]]));
    for (const r of rows) {
        if (r.p == null) continue;
        if (!map.has(r.k)) map.set(r.k, [0, 0, 0]);
        map.get(r.k)[r.p] += r.n;
    }
    return [...map.entries()].map(([label, values]) => ({ label, values }));
}

async function buildMarkdown({ generatedBy } = {}) {
    const today = parisToday();
    const periods = rollingYears(today);
    const P = periods.flatMap((p) => [p.start, p.end]);
    const q = (sql, extra = []) => pool.query(sql, [...P, ...extra]).then((r) => r.rows);
    const created = periodCase('t.date_creation');

    const [
        createdRows, typeRows, catDefs, catRows, dirRows, delaySolved, delayClosed, aging, slaDefs,
    ] = await Promise.all([
        // 1. Créations
        q(`SELECT ${created} AS p, COUNT(*)::int AS n FROM hub_tickets.tickets t
            WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1`),
        // 2. Incidents / demandes
        q(`SELECT ${created} AS p,
                  CASE t.type::text WHEN '1' THEN 'Incidents' WHEN '2' THEN 'Demandes' WHEN '3' THEN 'Problèmes' ELSE 'Autres / non renseigné' END AS k,
                  COUNT(*)::int AS n
             FROM hub_tickets.tickets t
            WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`),
        // 3a. Catégories paramétrées
        pool.query(`SELECT c.id, c.name, c.parent_id, c.is_active, p.name AS parent_name
                      FROM hub_tickets.ticket_categories c
                      LEFT JOIN hub_tickets.ticket_categories p ON p.id = c.parent_id
                     ORDER BY COALESCE(p.sort_order, c.sort_order), COALESCE(p.name, c.name), c.parent_id NULLS FIRST, c.sort_order, c.name`).then((r) => r.rows),
        // 3b. Tickets par catégorie principale (catégorie racine)
        q(`SELECT ${created} AS p, COALESCE(root.name, 'Sans catégorie') AS k, COUNT(*)::int AS n
             FROM hub_tickets.tickets t
             LEFT JOIN hub_tickets.ticket_categories c ON c.id = t.category_id
             LEFT JOIN hub_tickets.ticket_categories root ON root.id = COALESCE(c.parent_id, c.id)
            WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`),
        // 4. Direction du demandeur (libellé brut, regroupé ensuite par la concordance)
        q(`SELECT ${created} AS p, NULLIF(TRIM(mu.service_code), '') AS raw, COUNT(*)::int AS n
             FROM hub_tickets.tickets t ${REQUESTER_DIRECTION}
            WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`),
        // 5a. Délai de résolution (création → résolution), tickets résolus dans la période
        q(`SELECT ${periodCase('t.date_solved')} AS p, COUNT(*)::int AS n,
                  AVG(h)::float AS avg_h,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY h)::float AS med_h,
                  COUNT(*) FILTER (WHERE h <= 24)::int AS le_1d,
                  COUNT(*) FILTER (WHERE h <= 168)::int AS le_7d
             FROM (SELECT t.date_solved, EXTRACT(EPOCH FROM (t.date_solved - t.date_creation)) / 3600 AS h
                     FROM hub_tickets.tickets t
                    WHERE COALESCE(t.status, 0) <> 8 AND t.date_solved IS NOT NULL AND t.date_creation IS NOT NULL
                      AND t.date_solved >= t.date_creation
                      AND t.date_solved::date BETWEEN $1::date AND $6::date) t
            GROUP BY 1`),
        // 5b. Délai de clôture (création → clôture), tickets clos dans la période
        q(`SELECT ${periodCase('t.date_closed')} AS p, COUNT(*)::int AS n,
                  AVG(h)::float AS avg_h,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY h)::float AS med_h
             FROM (SELECT t.date_closed, EXTRACT(EPOCH FROM (t.date_closed - t.date_creation)) / 3600 AS h
                     FROM hub_tickets.tickets t
                    WHERE COALESCE(t.status, 0) <> 8 AND t.date_closed IS NOT NULL AND t.date_creation IS NOT NULL
                      AND t.date_closed >= t.date_creation
                      AND t.date_closed::date BETWEEN $1::date AND $6::date) t
            GROUP BY 1`),
        // 6. Ouverts à ce jour, par ancienneté
        pool.query(`SELECT
                CASE WHEN a < 1 THEN 0 WHEN a < 7 THEN 1 WHEN a < 30 THEN 2 WHEN a < 90 THEN 3 WHEN a < 365 THEN 4 ELSE 5 END AS b,
                COUNT(*)::int AS n,
                COUNT(*) FILTER (WHERE type::text = '1')::int AS inc,
                COUNT(*) FILTER (WHERE type::text = '2')::int AS dem
              FROM (SELECT t.type, EXTRACT(EPOCH FROM ((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris') - t.date_creation)) / 86400 AS a
                      FROM hub_tickets.tickets t
                     WHERE t.status IN (1, 2, 3, 4) AND t.date_creation IS NOT NULL) x
             GROUP BY 1`).then((r) => r.rows),
        // 7a. SLA configurés
        pool.query(`SELECT id, name, is_active FROM hub_tickets.sla_definitions ORDER BY name`).then((r) => r.rows).catch(() => []),
    ]);

    const md = [];
    md.push('# Statistiques des tickets — DSI Hub', '');
    md.push(`Édité le ${fr(today)}${generatedBy ? ` par ${generatedBy}` : ''}.`, '');
    md.push('Périodes : trois années glissantes de 12 mois se terminant aujourd\'hui ; « Moyenne / an » = total des trois années ÷ 3.', '');
    md.push('Tickets rejetés (supprimés) exclus. Dates en heure de Paris.', '');
    md.push('| Période | Du | Au |', '| --- | --- | --- |');
    periods.forEach((p, i) => md.push(`| Année ${i + 1} | ${fr(p.start)} | ${fr(p.end)} |`));
    md.push('');

    // 1
    const createdValues = [0, 0, 0];
    for (const r of createdRows) if (r.p != null) createdValues[r.p] += r.n;
    md.push('## 1. Nombre de tickets créés', '');
    md.push(table('Indicateur', periods, [{ label: 'Tickets créés', values: createdValues }]), '');

    // 2
    const types = pivot(typeRows, ['Incidents', 'Demandes', 'Problèmes', 'Autres / non renseigné'])
        .filter((r) => r.label === 'Incidents' || r.label === 'Demandes' || r.values.some((v) => v));
    md.push('## 2. Répartition incidents / demandes', '');
    md.push(table('Type', periods, types, { withShare: true, totals: createdValues }), '');
    md.push('Part par année :', '');
    md.push(`| Type | ${periods.map((p) => p.label).join(' | ')} |`, `| --- |${periods.map(() => ' ---: ').join('|')}|`);
    for (const r of types) md.push(`| ${r.label} | ${r.values.map((v, i) => pct(v, createdValues[i])).join(' | ')} |`);
    md.push('');

    // 3
    const roots = catDefs.filter((c) => c.parent_id == null);
    const subs = catDefs.filter((c) => c.parent_id != null);
    md.push('## 3. Catégories paramétrées et tickets par catégorie', '');
    md.push(`Catégories paramétrées : **${roots.length}** catégories principales (${roots.filter((c) => c.is_active !== false).length} actives) et **${subs.length}** sous-catégories (${subs.filter((c) => c.is_active !== false).length} actives).`, '');
    md.push('| Catégorie principale | Sous-catégories | Active |', '| --- | ---: | :---: |');
    for (const r of roots) {
        const n = subs.filter((s) => s.parent_id === r.id).length;
        md.push(`| ${esc(r.name)} | ${n} | ${r.is_active === false ? 'non' : 'oui'} |`);
    }
    md.push('');
    md.push('Tickets créés par catégorie principale (une sous-catégorie est rattachée à sa catégorie principale) :', '');
    const catOrder = [...roots.map((r) => r.name), 'Sans catégorie'];
    const cats = pivot(catRows, catOrder)
        .filter((r) => r.values.some((v) => v) || roots.some((x) => x.name === r.label && x.is_active !== false))
        .sort((a, b) => (a.label === 'Sans catégorie') - (b.label === 'Sans catégorie')
            || b.values.reduce((x, y) => x + y, 0) - a.values.reduce((x, y) => x + y, 0));
    md.push(table('Catégorie', periods, cats, { withShare: true, totals: createdValues }), '');

    // 4
    const { resolve: dirOf } = await require('./direction-concordance.service').loadResolver();
    const dirs = pivot(dirRows.map((r) => ({ p: r.p, k: dirOf(r.raw), n: r.n })))
        .sort((a, b) => (a.label === 'Non renseignée') - (b.label === 'Non renseignée')
            || b.values.reduce((x, y) => x + y, 0) - a.values.reduce((x, y) => x + y, 0));
    md.push('## 4. Tickets par direction source', '');
    md.push('Direction du demandeur (annuaire MagApp, rapproché par l\'adresse mail), libellés regroupés par la concordance des directions (/tickets/admin → Directions). C\'est la direction **actuelle** du demandeur, pas celle qu\'il avait à la date du ticket.', '');
    md.push(table('Direction', periods, dirs, { withShare: true, totals: createdValues }), '');
    {
        const months = lastMonths(today);
        const rows = (await pool.query(`
            SELECT to_char(t.date_creation, 'YYYY-MM') AS m, NULLIF(TRIM(mu.service_code), '') AS raw, COUNT(*)::int AS n
              FROM hub_tickets.tickets t ${REQUESTER_DIRECTION}
             WHERE COALESCE(t.status, 0) <> 8 AND to_char(t.date_creation, 'YYYY-MM') >= $1
             GROUP BY 1, 2`, [months[0]])).rows;
        const grid = new Map(); // direction → Map(mois → n)
        for (const r of rows) {
            const d = dirOf(r.raw);
            if (!grid.has(d)) grid.set(d, new Map());
            grid.get(d).set(r.m, (grid.get(d).get(r.m) || 0) + r.n);
        }
        const order = dirs.map((d) => d.label).filter((d) => grid.has(d));
        for (const d of grid.keys()) if (!order.includes(d)) order.push(d);
        md.push('### Détail mensuel par direction', '');
        const years = [...new Set(months.map((m) => m.slice(0, 4)))];
        for (const y of years) {
            const ms = months.filter((m) => m.startsWith(y));
            md.push(`**${y}**${ms.length < 12 ? ` (${ms.length} mois)` : ''}${ms.includes(today.slice(0, 7)) ? ' — mois en cours partiel' : ''}`, '');
            md.push(`| Direction | ${ms.map(monthLabel).join(' | ')} | Total |`, `| --- |${ms.map(() => ' ---: ').join('|')}| ---: |`);
            const totalsRow = ms.map(() => 0);
            for (const d of order) {
                const vals = ms.map((m) => grid.get(d)?.get(m) || 0);
                if (!vals.some((v) => v)) continue;
                vals.forEach((v, i) => { totalsRow[i] += v; });
                md.push(`| ${esc(d)} | ${vals.map((v) => nf(v)).join(' | ')} | ${nf(vals.reduce((a, b) => a + b, 0))} |`);
            }
            md.push(`| **Total** | ${totalsRow.map((v) => `**${nf(v)}**`).join(' | ')} | **${nf(totalsRow.reduce((a, b) => a + b, 0))}** |`, '');
        }
    }

    // 5
    const byP = (rows) => { const a = [null, null, null]; for (const r of rows) if (r.p != null) a[r.p] = r; return a; };
    const s = byP(delaySolved);
    const c = byP(delayClosed);
    const avgOf = (arr, key) => { // moyenne annuelle pondérée par le nombre de tickets
        const tot = arr.reduce((x, r) => x + (r?.n || 0), 0);
        return tot ? arr.reduce((x, r) => x + (r?.[key] || 0) * (r?.n || 0), 0) / tot : null;
    };
    md.push('## 5. Délais de résolution et de clôture', '');
    md.push('Délai calendaire depuis la création (week-ends, nuits et attentes compris). Résolution : tickets résolus dans la période ; clôture : tickets clos dans la période.', '');
    md.push(`| Indicateur | ${periods.map((p) => p.label).join(' | ')} | Sur 3 ans |`, `| --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
    const sumN = (arr) => arr.reduce((x, r) => x + (r?.n || 0), 0);
    md.push(`| Tickets résolus | ${s.map((r) => nf(r?.n || 0)).join(' | ')} | ${nf(sumN(s) / 3, 1)} / an |`);
    md.push(`| Délai moyen de résolution | ${s.map((r) => dur(r?.avg_h)).join(' | ')} | ${dur(avgOf(s, 'avg_h'))} |`);
    md.push(`| Délai médian de résolution | ${s.map((r) => dur(r?.med_h)).join(' | ')} | – |`);
    md.push(`| Résolus en moins de 24 h | ${s.map((r) => pct(r?.le_1d || 0, r?.n || 0)).join(' | ')} | ${pct(s.reduce((x, r) => x + (r?.le_1d || 0), 0), sumN(s))} |`);
    md.push(`| Résolus en moins de 7 jours | ${s.map((r) => pct(r?.le_7d || 0, r?.n || 0)).join(' | ')} | ${pct(s.reduce((x, r) => x + (r?.le_7d || 0), 0), sumN(s))} |`);
    md.push(`| Tickets clos | ${c.map((r) => nf(r?.n || 0)).join(' | ')} | ${nf(sumN(c) / 3, 1)} / an |`);
    md.push(`| Délai moyen de clôture | ${c.map((r) => dur(r?.avg_h)).join(' | ')} | ${dur(avgOf(c, 'avg_h'))} |`);
    md.push(`| Délai médian de clôture | ${c.map((r) => dur(r?.med_h)).join(' | ')} | – |`);
    md.push('');
    {
        const months = lastMonths(today);
        const delayMonthly = async (col) => (await pool.query(`
            SELECT to_char(x.d, 'YYYY-MM') AS m, COUNT(*)::int AS n, AVG(x.h)::float AS avg_h,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY x.h)::float AS med_h
              FROM (SELECT t.${col} AS d, EXTRACT(EPOCH FROM (t.${col} - t.date_creation)) / 3600 AS h
                      FROM hub_tickets.tickets t
                     WHERE COALESCE(t.status, 0) <> 8 AND t.${col} IS NOT NULL AND t.date_creation IS NOT NULL
                       AND t.${col} >= t.date_creation AND to_char(t.${col}, 'YYYY-MM') >= $1) x
             GROUP BY 1`, [months[0]])).rows;
        const [ms, mc] = await Promise.all([delayMonthly('date_solved'), delayMonthly('date_closed')]);
        const S = new Map(ms.map((r) => [r.m, r]));
        const C = new Map(mc.map((r) => [r.m, r]));
        md.push('### Détail mensuel des délais', '');
        md.push('| Mois | Résolus | Délai moyen de résolution | Délai médian de résolution | Clos | Délai moyen de clôture | Délai médian de clôture |',
            '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
        for (const m of months) {
            const a = S.get(m), b = C.get(m);
            md.push(`| ${monthLabel(m)}${m === today.slice(0, 7) ? ' (partiel)' : ''} | ${nf(a?.n || 0)} | ${dur(a?.avg_h)} | ${dur(a?.med_h)} | ${nf(b?.n || 0)} | ${dur(b?.avg_h)} | ${dur(b?.med_h)} |`);
        }
        md.push('');
    }

    // 6
    const BUCKETS = ['Moins de 1 jour', '1 à 7 jours', '7 à 30 jours', '1 à 3 mois', '3 à 12 mois', 'Plus de 1 an'];
    const ag = BUCKETS.map((label, i) => ({ label, ...(aging.find((r) => r.b === i) || { n: 0, inc: 0, dem: 0 }) }));
    const agTotal = ag.reduce((x, r) => x + r.n, 0);
    md.push(`## 6. Tickets ouverts au ${fr(today)}, par ancienneté`, '');
    md.push('Tickets non résolus (Nouveau, En cours, En attente), ancienneté depuis la création.', '');
    md.push('| Ancienneté | Tickets | dont incidents | dont demandes | Part |', '| --- | ---: | ---: | ---: | ---: |');
    for (const r of ag) md.push(`| ${r.label} | ${nf(r.n)} | ${nf(r.inc)} | ${nf(r.dem)} | ${pct(r.n, agTotal)} |`);
    md.push(`| **Total** | **${nf(agTotal)}** | **${nf(ag.reduce((x, r) => x + r.inc, 0))}** | **${nf(ag.reduce((x, r) => x + r.dem, 0))}** | 100 % |`, '');

    // 7
    const activeSla = slaDefs.filter((d) => d.is_active !== false);
    if (activeSla.length) {
        const slaRows = await q(`
            SELECT ${created} AS p,
                   COUNT(*)::int AS n,
                   COUNT(*) FILTER (WHERE ts.resolution_target IS NOT NULL)::int AS res_n,
                   COUNT(*) FILTER (WHERE ts.resolution_target IS NOT NULL AND COALESCE(ts.resolved_at, t.date_solved) IS NOT NULL
                                      AND COALESCE(ts.resolved_at, t.date_solved) <= ts.resolution_target)::int AS res_ok,
                   COUNT(*) FILTER (WHERE ts.resolution_target IS NOT NULL AND (
                                        COALESCE(ts.resolved_at, t.date_solved) > ts.resolution_target
                                     OR (COALESCE(ts.resolved_at, t.date_solved) IS NULL AND (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris') > ts.resolution_target)))::int AS res_ko,
                   COUNT(*) FILTER (WHERE ts.first_response_target IS NOT NULL)::int AS fr_n,
                   COUNT(*) FILTER (WHERE ts.first_response_target IS NOT NULL AND ts.first_response_at IS NOT NULL
                                      AND ts.first_response_at <= ts.first_response_target)::int AS fr_ok
              FROM hub_tickets.tickets t
              JOIN hub_tickets.ticket_sla ts ON ts.ticket_id = t.glpi_id
              JOIN hub_tickets.sla_definitions sd ON sd.id = ts.sla_definition_id AND sd.is_active
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date
             GROUP BY 1`);
        const sl = byP(slaRows);
        const tot = (k) => sl.reduce((x, r) => x + (r?.[k] || 0), 0);
        md.push('## 7. Respect des SLA', '');
        md.push(`SLA configurés et actifs : **${activeSla.length}** (${activeSla.map((d) => esc(d.name)).join(', ')}).`, '');
        md.push('Tickets créés dans la période et soumis à un SLA actif. « Respecté » : résolu (ou pris en charge) avant l\'échéance ; « dépassé » : résolu après l\'échéance, ou non résolu et échéance passée ; le reste est encore en cours dans les délais.', '');
        md.push(`| Indicateur | ${periods.map((p) => p.label).join(' | ')} | Sur 3 ans |`, `| --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
        md.push(`| Tickets soumis à un SLA | ${sl.map((r) => nf(r?.n || 0)).join(' | ')} | ${nf(tot('n') / 3, 1)} / an |`);
        md.push(`| Part des tickets créés | ${sl.map((r, i) => pct(r?.n || 0, createdValues[i])).join(' | ')} | ${pct(tot('n'), createdValues.reduce((a, b) => a + b, 0))} |`);
        md.push(`| Résolution : SLA respecté | ${sl.map((r) => `${nf(r?.res_ok || 0)} (${pct(r?.res_ok || 0, r?.res_n || 0)})`).join(' | ')} | ${pct(tot('res_ok'), tot('res_n'))} |`);
        md.push(`| Résolution : SLA dépassé | ${sl.map((r) => `${nf(r?.res_ko || 0)} (${pct(r?.res_ko || 0, r?.res_n || 0)})`).join(' | ')} | ${pct(tot('res_ko'), tot('res_n'))} |`);
        md.push(`| Prise en charge : SLA respecté | ${sl.map((r) => `${nf(r?.fr_ok || 0)} (${pct(r?.fr_ok || 0, r?.fr_n || 0)})`).join(' | ')} | ${pct(tot('fr_ok'), tot('fr_n'))} |`);
        md.push('');
        const byCat = await q(`
            SELECT ${created} AS p, COALESCE(root.name, 'Sans catégorie') AS k,
                   COUNT(*) FILTER (WHERE ts.resolution_target IS NOT NULL)::int AS res_n,
                   COUNT(*) FILTER (WHERE ts.resolution_target IS NOT NULL AND COALESCE(ts.resolved_at, t.date_solved) IS NOT NULL
                                      AND COALESCE(ts.resolved_at, t.date_solved) <= ts.resolution_target)::int AS res_ok
              FROM hub_tickets.tickets t
              JOIN hub_tickets.ticket_sla ts ON ts.ticket_id = t.glpi_id
              JOIN hub_tickets.sla_definitions sd ON sd.id = ts.sla_definition_id AND sd.is_active
              LEFT JOIN hub_tickets.ticket_categories c ON c.id = t.category_id
              LEFT JOIN hub_tickets.ticket_categories root ON root.id = COALESCE(c.parent_id, c.id)
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date
             GROUP BY 1, 2`);
        const cm = new Map();
        for (const r of byCat) {
            if (r.p == null) continue;
            if (!cm.has(r.k)) cm.set(r.k, { n: [0, 0, 0], ok: [0, 0, 0] });
            cm.get(r.k).n[r.p] += r.res_n; cm.get(r.k).ok[r.p] += r.res_ok;
        }
        md.push('### Respect des SLA de résolution par catégorie', '');
        md.push(`| Catégorie | ${periods.map((p) => p.label).join(' | ')} | Sur 3 ans |`, `| --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
        for (const [k, v] of [...cm.entries()].sort((a, b) => b[1].n.reduce((x, y) => x + y, 0) - a[1].n.reduce((x, y) => x + y, 0))) {
            const N = v.n.reduce((x, y) => x + y, 0), OK = v.ok.reduce((x, y) => x + y, 0);
            if (!N) continue;
            md.push(`| ${esc(k)} | ${v.n.map((n, i) => (n ? `${pct(v.ok[i], n)} (${nf(n)})` : '–')).join(' | ')} | ${pct(OK, N)} (${nf(N)}) |`);
        }
        md.push('', 'Entre parenthèses : nombre de tickets soumis à une échéance de résolution.', '');
    }

    let sec = activeSla.length ? 8 : 7;
    const sumV = (v) => v.reduce((a, b) => a + (b || 0), 0);
    const histStart = (await pool.query(`SELECT to_char(MIN(${PARIS('created_at')})::date, 'YYYY-MM-DD') AS d FROM hub_tickets.ticket_history`)).rows[0]?.d;
    const histNote = histStart ? `Indicateur tiré de l'historique des tickets, disponible depuis le ${fr(histStart)} : les périodes antérieures ne sont pas mesurées (tickets repris de GLPI sans historique).` : 'Aucun historique de tickets disponible.';

    // Délai de prise en charge
    {
        const rows = await q(`
            SELECT ${created} AS p, COUNT(*)::int AS n,
                   COUNT(x.first_at)::int AS measured,
                   AVG(x.h)::float AS avg_h,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY x.h)::float AS med_h,
                   COUNT(*) FILTER (WHERE x.h <= 1)::int AS le_1h,
                   COUNT(*) FILTER (WHERE x.h <= 4)::int AS le_4h,
                   COUNT(*) FILTER (WHERE x.h <= 24)::int AS le_1d
              FROM hub_tickets.tickets t
              LEFT JOIN LATERAL (
                  SELECT f.first_at, EXTRACT(EPOCH FROM (f.first_at - t.date_creation)) / 3600 AS h
                    FROM (SELECT LEAST(
                              (SELECT MIN(${PARIS('h.created_at')}) FROM hub_tickets.ticket_history h
                                WHERE h.ticket_id = t.glpi_id AND h.username IS NOT NULL
                                  AND h.action IN ('assigned', 'status_changed', 'solved', 'call_logged', 'technician', 'activity')),
                              (SELECT ts.first_response_at FROM hub_tickets.ticket_sla ts WHERE ts.ticket_id = t.glpi_id)
                          ) AS first_at) f
                   WHERE f.first_at IS NOT NULL AND f.first_at >= t.date_creation
              ) x ON TRUE
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date
             GROUP BY 1`);
        const r3 = byP(rows);
        md.push(`## ${sec++}. Délai de prise en charge`, '');
        md.push('Temps entre la création du ticket et la première action d\'un technicien (attribution, changement de statut, solution, appel, ou première réponse enregistrée pour le SLA). Délai calendaire.', '', histNote, '');
        md.push(`| Indicateur | ${periods.map((p) => p.label).join(' | ')} |`, `| --- |${periods.map(() => ' ---: ').join('|')}|`);
        md.push(`| Tickets mesurés / créés | ${r3.map((r) => `${nf(r?.measured || 0)} / ${nf(r?.n || 0)}`).join(' | ')} |`);
        md.push(`| Délai moyen | ${r3.map((r) => dur(r?.avg_h)).join(' | ')} |`);
        md.push(`| Délai médian | ${r3.map((r) => dur(r?.med_h)).join(' | ')} |`);
        md.push(`| Pris en charge en moins de 1 h | ${r3.map((r) => pct(r?.le_1h || 0, r?.measured || 0)).join(' | ')} |`);
        md.push(`| Pris en charge en moins de 4 h | ${r3.map((r) => pct(r?.le_4h || 0, r?.measured || 0)).join(' | ')} |`);
        md.push(`| Pris en charge en moins de 24 h | ${r3.map((r) => pct(r?.le_1d || 0, r?.measured || 0)).join(' | ')} |`, '');
    }

    // Taux de réouverture
    {
        const rows = await q(`
            SELECT ${created} AS p,
                   COUNT(*) FILTER (WHERE t.date_solved IS NOT NULL OR ro.n > 0)::int AS solved,
                   COUNT(*) FILTER (WHERE ro.n > 0)::int AS reopened,
                   COALESCE(SUM(ro.n), 0)::int AS reopen_events
              FROM hub_tickets.tickets t
              LEFT JOIN LATERAL (
                  SELECT COUNT(*)::int AS n FROM hub_tickets.ticket_history h
                   WHERE h.ticket_id = t.glpi_id
                     AND ((h.action = 'status_changed' AND h.old_value IN ('5', '6') AND h.new_value IN ('1', '2', '3', '4'))
                          OR h.action ILIKE 'reopen%')
              ) ro ON TRUE
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date
             GROUP BY 1`);
        const r3 = byP(rows);
        md.push(`## ${sec++}. Taux de réouverture`, '');
        md.push('Tickets créés dans la période, résolus au moins une fois, puis rouverts (retour de Résolu ou Clos à un statut actif).', '', histNote, '');
        md.push(`| Indicateur | ${periods.map((p) => p.label).join(' | ')} | Sur 3 ans |`, `| --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
        const T = (k) => r3.reduce((x, r) => x + (r?.[k] || 0), 0);
        md.push(`| Tickets résolus | ${r3.map((r) => nf(r?.solved || 0)).join(' | ')} | ${nf(T('solved') / 3, 1)} / an |`);
        md.push(`| Tickets rouverts | ${r3.map((r) => nf(r?.reopened || 0)).join(' | ')} | ${nf(T('reopened') / 3, 1)} / an |`);
        md.push(`| Taux de réouverture | ${r3.map((r) => pct(r?.reopened || 0, r?.solved || 0)).join(' | ')} | ${pct(T('reopened'), T('solved'))} |`);
        md.push(`| Réouvertures (un ticket peut être rouvert plusieurs fois) | ${r3.map((r) => nf(r?.reopen_events || 0)).join(' | ')} | ${nf(T('reopen_events') / 3, 1)} / an |`, '');
    }

    // Part de clôtures automatiques
    {
        const rows = await q(`
            WITH ev AS (
                SELECT DISTINCT ON (h.ticket_id) h.ticket_id, (h.username IS NULL AND h.user_id IS NULL) AS auto,
                       ${PARIS('h.created_at')} AS at
                  FROM hub_tickets.ticket_history h
                 WHERE h.action = 'status_changed' AND h.new_value = '6' AND COALESCE(h.old_value, '') <> '6'
                 ORDER BY h.ticket_id, h.created_at DESC
            )
            SELECT ${periodCase('t.date_closed')} AS p, COUNT(*)::int AS n,
                   COUNT(*) FILTER (WHERE ev.auto)::int AS auto,
                   COUNT(*) FILTER (WHERE ev.auto = false)::int AS manual,
                   COUNT(*) FILTER (WHERE ev.ticket_id IS NULL)::int AS untracked
              FROM hub_tickets.tickets t
              LEFT JOIN ev ON ev.ticket_id = t.glpi_id
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_closed IS NOT NULL
               AND t.date_closed::date BETWEEN $1::date AND $6::date
             GROUP BY 1`);
        const r3 = byP(rows);
        const T = (k) => r3.reduce((x, r) => x + (r?.[k] || 0), 0);
        md.push(`## ${sec++}. Part de clôtures automatiques`, '');
        md.push('Tickets clos dans la période. Automatique : passage de Résolu à Clos sans utilisateur (délai de clôture automatique) ; manuelle : clôture par un agent ; non tracée : ticket sans historique de clôture (reprise GLPI).', '');
        md.push(`| Clôture | ${periods.map((p) => p.label).join(' | ')} | Sur 3 ans |`, `| --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
        const tracked = (r) => (r?.auto || 0) + (r?.manual || 0);
        md.push(`| Tickets clos | ${r3.map((r) => nf(r?.n || 0)).join(' | ')} | ${nf(T('n') / 3, 1)} / an |`);
        md.push(`| Automatique | ${r3.map((r) => `${nf(r?.auto || 0)} (${pct(r?.auto || 0, tracked(r))})`).join(' | ')} | ${pct(T('auto'), T('auto') + T('manual'))} |`);
        md.push(`| Manuelle | ${r3.map((r) => `${nf(r?.manual || 0)} (${pct(r?.manual || 0, tracked(r))})`).join(' | ')} | ${pct(T('manual'), T('auto') + T('manual'))} |`);
        md.push(`| Non tracée | ${r3.map((r) => nf(r?.untracked || 0)).join(' | ')} | ${nf(T('untracked') / 3, 1)} / an |`, '');
        md.push('Les pourcentages portent sur les clôtures tracées (automatiques + manuelles).', '');
    }

    // Répartition par priorité
    {
        const rows = await q(`SELECT ${created} AS p, t.priority::int AS k, COUNT(*)::int AS n FROM hub_tickets.tickets t
            WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`);
        const pr = pivot(rows.map((r) => ({ p: r.p, k: PRIORITY_LABELS[r.k] || 'Non renseignée', n: r.n })), Object.values(PRIORITY_LABELS))
            .filter((r) => sumV(r.values));
        md.push(`## ${sec++}. Répartition par priorité`, '');
        md.push(table('Priorité', periods, pr, { withShare: true, totals: createdValues }), '');
    }

    // Répartition par canal d'entrée
    {
        const rows = await q(`SELECT ${created} AS p, ${SOURCE_CASE} AS k, COUNT(*)::int AS n FROM hub_tickets.tickets t
            WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`);
        const ch = pivot(rows).sort((a, b) => (a.label.startsWith('Autres')) - (b.label.startsWith('Autres')) || sumV(b.values) - sumV(a.values));
        md.push(`## ${sec++}. Répartition par canal d'entrée`, '');
        md.push(table('Canal', periods, ch, { withShare: true, totals: createdValues }), '');
    }

    // Répartition par application ou service impacté
    {
        const rows = await q(`SELECT ${created} AS p, COALESCE(a.name, 'Non renseignée') AS k, COUNT(*)::int AS n
              FROM hub_tickets.tickets t LEFT JOIN magapp.apps a ON a.id = t.software_id
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`);
        const all = pivot(rows);
        const none = all.find((r) => r.label === 'Non renseignée');
        const apps = all.filter((r) => r !== none).sort((a, b) => sumV(b.values) - sumV(a.values));
        const TOP = 20;
        const shown = apps.slice(0, TOP);
        const rest = apps.slice(TOP);
        if (rest.length) shown.push({ label: `Autres applications (${rest.length})`, values: [0, 1, 2].map((i) => rest.reduce((x, r) => x + r.values[i], 0)) });
        if (none) shown.push(none);
        md.push(`## ${sec++}. Répartition par application ou service impacté`, '');
        md.push(`Application renseignée sur le ticket (catalogue MagApp) : ${apps.length} applications citées sur 3 ans ; les ${Math.min(TOP, apps.length)} plus fréquentes sont détaillées.`, '');
        md.push(table('Application', periods, shown, { withShare: true, totals: createdValues }), '');
    }

    // Sujets les plus récurrents
    {
        const rows = await q(`
            SELECT ${created} AS p,
                   CASE WHEN sub.id IS NOT NULL THEN COALESCE(subp.name || ' › ', '') || sub.name
                        WHEN c.parent_id IS NOT NULL THEN COALESCE(cp.name || ' › ', '') || c.name END AS k,
                   COUNT(*)::int AS n
              FROM hub_tickets.tickets t
              LEFT JOIN hub_tickets.ticket_categories sub ON sub.id = t.subcategory_id
              LEFT JOIN hub_tickets.ticket_categories subp ON subp.id = sub.parent_id
              LEFT JOIN hub_tickets.ticket_categories c ON c.id = t.category_id
              LEFT JOIN hub_tickets.ticket_categories cp ON cp.id = c.parent_id
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`);
        const all = pivot(rows.filter((r) => r.k));
        const classified = sumV(all.map((r) => sumV(r.values)));
        const top = all.sort((a, b) => sumV(b.values) - sumV(a.values)).slice(0, 20);
        md.push(`## ${sec++}. Sujets les plus récurrents`, '');
        md.push(`Les 20 sous-catégories les plus fréquentes sur 3 ans. ${nf(classified)} tickets ont une sous-catégorie (${pct(classified, sumV(createdValues))} des tickets créés).`, '');
        md.push(table('Sujet (catégorie › sous-catégorie)', periods, top, { withShare: true, totals: createdValues }), '');
    }

    // Satisfaction après ticket
    {
        md.push(`## ${sec++}. Satisfaction après ticket`, '');
        let rows = [];
        let since = null;
        try {
            rows = await q(`SELECT ${periodCase(`(s.sent_at AT TIME ZONE 'Europe/Paris')`)} AS p,
                                   COUNT(*)::int AS sent,
                                   COUNT(*) FILTER (WHERE s.responded_at IS NOT NULL)::int AS answered,
                                   COUNT(*) FILTER (WHERE s.satisfied)::int AS yes,
                                   COUNT(*) FILTER (WHERE s.satisfied = false)::int AS no,
                                   COUNT(*) FILTER (WHERE NULLIF(TRIM(s.comment), '') IS NOT NULL)::int AS comments,
                                   COUNT(s.rating)::int AS rated,
                                   COALESCE(SUM(s.rating), 0)::int AS rating_sum
                              FROM hub_tickets.ticket_satisfaction s
                             WHERE (s.sent_at AT TIME ZONE 'Europe/Paris')::date BETWEEN $1::date AND $6::date
                             GROUP BY 1`);
            since = (await pool.query(`SELECT to_char(MIN(sent_at AT TIME ZONE 'Europe/Paris'), 'YYYY-MM-DD') AS d FROM hub_tickets.ticket_satisfaction`)).rows[0]?.d;
        } catch (e) { rows = []; }
        if (!since) {
            md.push('**Non mesurée.** Aucune enquête de satisfaction n\'a encore été envoyée après la résolution d\'un ticket. L\'enquête jointe au mail de résolution (note de 1 à 5 étoiles) alimentera cette section dès les premiers envois.', '');
        } else {
            const r3 = byP(rows);
            const T = (k) => r3.reduce((x, r) => x + (r?.[k] || 0), 0);
            md.push(`Enquête jointe au mail de résolution envoyé au demandeur, mesurée depuis le ${fr(since)} : les périodes antérieures ne sont pas mesurées.`, '');
            md.push(`| Indicateur | ${periods.map((p) => p.label).join(' | ')} | Sur 3 ans |`, `| --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
            md.push(`| Enquêtes envoyées | ${r3.map((r) => nf(r?.sent || 0)).join(' | ')} | ${nf(T('sent'))} |`);
            md.push(`| Réponses | ${r3.map((r) => `${nf(r?.answered || 0)} (${pct(r?.answered || 0, r?.sent || 0)})`).join(' | ')} | ${nf(T('answered'))} (${pct(T('answered'), T('sent'))}) |`);
            md.push(`| Satisfaits (4-5 étoiles) | ${r3.map((r) => `${nf(r?.yes || 0)} (${pct(r?.yes || 0, r?.answered || 0)})`).join(' | ')} | ${nf(T('yes'))} (${pct(T('yes'), T('answered'))}) |`);
            md.push(`| Pas satisfaits (1-3 étoiles) | ${r3.map((r) => `${nf(r?.no || 0)} (${pct(r?.no || 0, r?.answered || 0)})`).join(' | ')} | ${nf(T('no'))} (${pct(T('no'), T('answered'))}) |`);
            const avg = (sum, n) => (n ? `${(sum / n).toFixed(1).replace('.', ',')} / 5` : '—');
            md.push(`| Note moyenne (étoiles) | ${r3.map((r) => avg(r?.rating_sum || 0, r?.rated || 0)).join(' | ')} | ${avg(T('rating_sum'), T('rated'))} |`);
            md.push(`| Réponses avec commentaire | ${r3.map((r) => nf(r?.comments || 0)).join(' | ')} | ${nf(T('comments'))} |`, '');
        }
    }

    // Tickets du prestataire → par groupe de techniciens
    {
        const rows = await q(`SELECT ${created} AS p, COALESCE(g.name, 'Sans groupe') AS k, COUNT(DISTINCT t.glpi_id)::int AS n
              FROM hub_tickets.tickets t
              LEFT JOIN hub_tickets.ticket_assignments a ON a.ticket_id = t.glpi_id AND a.group_id IS NOT NULL
              LEFT JOIN hub_tickets.technician_groups g ON g.id = a.group_id
             WHERE COALESCE(t.status, 0) <> 8 AND t.date_creation::date BETWEEN $1::date AND $6::date GROUP BY 1, 2`);
        const grp = pivot(rows).sort((a, b) => (a.label === 'Sans groupe') - (b.label === 'Sans groupe') || sumV(b.values) - sumV(a.values));
        md.push(`## ${sec++}. Tickets du prestataire`, '');
        md.push('**Non identifiable en l\'état** : aucune donnée du module tickets ne désigne un prestataire. Pour aider à le repérer, voici les tickets par groupe de techniciens attribué (un ticket attribué à plusieurs groupes compte dans chacun). Si le prestataire correspond à un groupe ou à des comptes précis, l\'indicateur pourra être calculé directement.', '');
        md.push(table('Groupe attribué', periods, grp), '');
    }

    // Effectifs affectés au support
    {
        md.push(`## ${sec++}. Effectifs affectés au support`, '');
        try {
            const { getClosuresPerAgent, loadAgents, SUPPORT_GROUP_NAME, EXCLUDED_AGENTS } = require('./closures-per-agent.service');
            const prof = (await pool.query(`SELECT COALESCE(module_role, 'technician') AS role, status, COUNT(*)::int AS n
                                              FROM hub_tickets.technician_profiles GROUP BY 1, 2`)).rows;
            const active = prof.filter((r) => r.status === 'active');
            const roleFr = { technician: 'techniciens', supervisor: 'superviseurs', admin: 'administrateurs', superadmin: 'super-administrateurs' };
            md.push(`Au ${fr(today)} : **${nf(active.reduce((x, r) => x + r.n, 0))}** profils techniciens actifs (${active.map((r) => `${nf(r.n)} ${roleFr[r.role] || r.role}`).join(', ') || '–'}), ${nf(prof.filter((r) => r.status !== 'active').reduce((x, r) => x + r.n, 0))} en pause ou inactifs.`, '');

            // ── Anciens agents : auteurs de commentaires de tickets associés à leur matricule ──
            // Un agent parti n'est plus dans la liste des agents DSI ni dans le groupe support :
            // on le retrouve par ses commentaires (au moins 10 tickets commentés dont il n'est pas
            // le demandeur), puis on l'associe à sa fiche Studio RH par son adresse mail, sinon par
            // son nom (association unique seulement) pour connaître ses dates et ses absences.
            const start = periods[0].start;
            const authors = (await pool.query(`
                SELECT LOWER(TRIM(f.author_email)) AS email, MAX(f.author_name) AS name,
                       COUNT(DISTINCT f.ticket_id)::int AS n,
                       COUNT(DISTINCT f.ticket_id) FILTER (WHERE f.date_creation::date BETWEEN $1::date AND $2::date)::int AS n0,
                       COUNT(DISTINCT f.ticket_id) FILTER (WHERE f.date_creation::date BETWEEN $3::date AND $4::date)::int AS n1,
                       COUNT(DISTINCT f.ticket_id) FILTER (WHERE f.date_creation::date BETWEEN $5::date AND $6::date)::int AS n2
                  FROM hub_tickets.ticket_followups f
                  JOIN hub_tickets.tickets t ON t.glpi_id = f.ticket_id
                 WHERE f.date_creation::date BETWEEN $1::date AND $6::date
                   AND COALESCE(TRIM(f.author_email), '') <> ''
                   AND LOWER(TRIM(f.author_email)) <> LOWER(COALESCE(NULLIF(t.email_alt, ''), t.requester_email_22, ''))
                 GROUP BY 1 HAVING COUNT(DISTINCT f.ticket_id) >= 10`, P)).rows;
            let rh = [];
            try {
                rh = (await pool.query(`
                    SELECT DISTINCT ON (TRIM(matricule::text)) TRIM(matricule::text) AS matricule, nom, prenom, LOWER(TRIM(mail)) AS mail,
                           to_char(COALESCE(date_premiere_arrivee, date_arrivee)::date, 'YYYY-MM-DD') AS arrivee,
                           CASE WHEN date_depart::date < DATE '2099-01-01' THEN to_char(date_depart::date, 'YYYY-MM-DD') END AS depart
                      FROM "StudioRH"."REF_AGENTS"
                     ORDER BY TRIM(matricule::text), date_arrivee DESC NULLS LAST`)).rows;
            } catch (e) { rh = []; }
            const nameKey = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
                .replace(/[^a-z]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');
            const byMail = new Map();
            const byName = new Map();
            for (const a of rh) {
                if (a.mail) { if (!byMail.has(a.mail)) byMail.set(a.mail, []); byMail.get(a.mail).push(a); }
                const k = nameKey(`${a.nom} ${a.prenom}`);
                if (k) { if (!byName.has(k)) byName.set(k, []); byName.get(k).push(a); }
            }
            const current = (await loadAgents()).rows || [];
            const curByMatricule = new Map(current.filter((a) => a.matricule).map((a) => [String(a.matricule).trim(), a]));
            const curByU = new Map(current.map((a) => [a.u, a]));
            const associated = [];
            const unmatched = [];
            for (const au of authors) {
                const mailHits = byMail.get(au.email) || [];
                const nameHits = byName.get(nameKey(au.name)) || [];
                const hit = mailHits.length === 1 ? { a: mailHits[0], how: 'mail' }
                    : (mailHits.length === 0 && nameHits.length === 1 ? { a: nameHits[0], how: 'nom' } : null);
                if (!hit) { unmatched.push({ ...au, reason: (mailHits.length > 1 || nameHits.length > 1) ? 'plusieurs fiches RH possibles' : 'aucune fiche RH' }); continue; }
                const cur = curByMatricule.get(hit.a.matricule);
                const u = (cur?.u || au.email.split('@')[0]).toLowerCase();
                associated.push({ ...au, u, matricule: hit.a.matricule, how: hit.how, rhName: `${hit.a.nom} ${hit.a.prenom}`.trim(),
                    arrivee: hit.a.arrivee, depart: hit.a.depart || cur?.depart || null, current: !!cur || curByU.has(u) });
            }
            // Agents partis (départ dans la fenêtre) : ajoutés au support pour le calcul de présence.
            const extraAgents = associated
                .filter((a) => a.depart && a.depart >= start && a.depart <= today && !EXCLUDED_AGENTS.has(a.u))
                .map((a) => ({ u: a.u, nom: a.rhName, matricule: a.matricule, arrivee: a.arrivee, depart: a.depart }));

            const per = [];
            const runs = [];
            for (const p of periods) {
                const r = await getClosuresPerAgent({ to: p.end, weeks: 53, extraAgents, fullPresence: true });
                runs.push(r);
                const inP = (g) => g.daily.filter((d) => d.date >= p.start && d.date <= p.end && d.present != null);
                const avg = (g) => { const d = inP(g); return d.length ? d.reduce((x, y) => x + y.present, 0) / d.length : null; };
                // Fermetures : seulement depuis le début de l'historique (avant : non mesurées).
                const closedDays = (g) => inP(g).filter((d) => !r.historyStart || d.date >= r.historyStart);
                const closed = (g) => closedDays(g).reduce((x, y) => x + (y.closed || 0), 0);
                const presentDays = (g) => closedDays(g).reduce((x, y) => x + (y.present || 0), 0);
                per.push({ supMembers: r.support.members.filter((m) => !m.depart || m.depart >= p.start).filter((m) => !m.arrivee || m.arrivee <= p.end).length,
                    sup: avg(r.support), oth: avg(r.others), supClosed: closed(r.support), othClosed: closed(r.others),
                    supPresentClosedDays: presentDays(r.support), days: inP(r.support).length, closedDays: closedDays(r.support).length });
            }
            md.push(`Agents présents par jour ouvré, en équivalent journée : période d'emploi (liste des agents DSI, sinon Studio RH), absences du calendrier DSI, temps partiels et demandes d'absence RH. Support : groupe « ${SUPPORT_GROUP_NAME} » hors ${[...EXCLUDED_AGENTS].join(', ')}, **plus les agents partis** retrouvés par leurs commentaires de tickets (voir ci-dessous) ; autres : agents DSI ayant fermé au moins un ticket.`, '');
            md.push(`| Indicateur | ${periods.map((p) => p.label).join(' | ')} |`, `| --- |${periods.map(() => ' ---: ').join('|')}|`);
            md.push(`| Jours ouvrés | ${per.map((x) => nf(x.days)).join(' | ')} |`);
            md.push(`| Support : agents en poste sur la période | ${per.map((x) => nf(x.supMembers)).join(' | ')} |`);
            md.push(`| Support : présents en moyenne par jour | ${per.map((x) => nf(x.sup, 1)).join(' | ')} |`);
            md.push(`| Support : tickets fermés (historique) | ${per.map((x) => (x.closedDays ? nf(x.supClosed) : 'non mesuré')).join(' | ')} |`);
            md.push(`| Support : fermés par agent présent et par jour | ${per.map((x) => (x.supPresentClosedDays ? nf(x.supClosed / x.supPresentClosedDays, 2) : '–')).join(' | ')} |`);
            md.push(`| Autres agents : présents en moyenne par jour | ${per.map((x) => nf(x.oth, 1)).join(' | ')} |`);
            md.push(`| Autres agents : tickets fermés (historique) | ${per.map((x) => (x.closedDays ? nf(x.othClosed) : 'non mesuré')).join(' | ')} |`, '');
            const hs = runs[runs.length - 1]?.historyStart;
            md.push(`Les fermetures ne sont mesurées que depuis le début de l'historique des tickets${hs ? ` (${fr(hs)})` : ''} ; la présence l'est sur toute la période. « Autres agents » ne compte que les agents ayant fermé un ticket depuis ce début d'historique.`, '');

            // ── Agents partis ──
            const supSet = new Set(runs.flatMap((r) => r.support.members.map((m) => m.username)));
            const othSet = new Set(runs.flatMap((r) => r.others.members.map((m) => m.username)));
            const closedBy = new Map((await pool.query(`
                SELECT LOWER(h.username) AS u, COUNT(DISTINCT h.ticket_id)::int AS n
                  FROM hub_tickets.ticket_history h
                  JOIN hub_tickets.tickets t ON t.glpi_id = h.ticket_id AND COALESCE(t.status, 0) <> 8
                 WHERE h.username IS NOT NULL
                   AND (h.action = 'solved' OR (h.action = 'status_changed' AND h.new_value IN ('5', '6')
                        AND COALESCE(h.old_value, '') NOT IN ('5', '6', '8')))
                   AND ${PARIS('h.created_at')}::date >= $1::date
                 GROUP BY 1`, [start])).rows.map((r) => [r.u, r.n]));
            const commented = new Map(associated.map((a) => [a.u, a]));
            // Partis : agents DSI avec date de départ + anciens agents retrouvés par leurs commentaires.
            const departedMap = new Map();
            for (const a of current) if (a.depart && a.depart >= start && a.depart <= today) departedMap.set(a.u, { u: a.u, nom: a.nom, matricule: a.matricule, arrivee: a.arrivee, depart: a.depart, how: 'liste des agents DSI' });
            for (const a of associated) if (a.depart && a.depart >= start && a.depart <= today) departedMap.set(a.u, { ...(departedMap.get(a.u) || {}), u: a.u, nom: a.rhName, matricule: a.matricule, arrivee: a.arrivee, depart: a.depart, how: a.how === 'mail' ? 'mail' : 'nom' });
            const departed = [...departedMap.values()].sort((a, b) => a.depart.localeCompare(b.depart));
            md.push('### Agents ayant quitté la collectivité', '');
            if (!departed.length) {
                md.push(`Aucun départ trouvé depuis le ${fr(start)}.`, '');
            } else {
                md.push(`${departed.length} agent${departed.length > 1 ? 's' : ''} parti${departed.length > 1 ? 's' : ''} depuis le ${fr(start)} : agents de la liste DSI avec une date de départ, et anciens agents retrouvés par leurs commentaires de tickets puis associés à leur fiche Studio RH (matricule) par leur adresse mail, ou à défaut par leur nom. ${departed.length > 1 ? 'Ils sont comptés présents' : 'Il est compté présent'} jusqu'à ${departed.length > 1 ? 'leur' : 'son'} départ, avec ${departed.length > 1 ? 'leurs' : 'ses'} absences RH.`, '');
                md.push(`| Agent | Matricule | Association | Arrivée | Départ | Compté dans | Tickets commentés | Tickets fermés (historique) |`,
                    '| --- | --- | --- | --- | --- | --- | ---: | ---: |');
                for (const a of departed) {
                    const where = EXCLUDED_AGENTS.has(a.u) ? 'exclu du calcul' : supSet.has(a.u) ? 'support' : othSet.has(a.u) ? 'autres agents' : 'non compté';
                    md.push(`| ${esc(a.nom || a.u)} | ${esc(a.matricule || '–')} | ${esc(a.how)} | ${a.arrivee ? fr(a.arrivee) : '–'} | ${fr(a.depart)} | ${where} | ${nf(commented.get(a.u)?.n || 0)} | ${nf(closedBy.get(a.u) || 0)} |`);
                }
                md.push('');
            }
            if (unmatched.length) {
                md.push('### Auteurs de commentaires non associés à une fiche RH', '');
                md.push('Comptes ayant commenté au moins 10 tickets dont ils ne sont pas le demandeur, sans fiche Studio RH unique (prestataire, compte de service, homonymes…). Ils ne sont pas comptés dans les effectifs.', '');
                md.push(`| Auteur | Motif | ${periods.map((p) => p.label).join(' | ')} | Total |`, `| --- | --- |${periods.map(() => ' ---: ').join('|')}| ---: |`);
                for (const a of unmatched.sort((x, y) => y.n - x.n)) md.push(`| ${esc(a.name || a.email)} | ${a.reason} | ${nf(a.n0)} | ${nf(a.n1)} | ${nf(a.n2)} | ${nf(a.n)} |`);
                md.push('');
            }
        } catch (e) {
            md.push(`Calcul impossible : ${esc(e.message)}`, '');
        }
    }

    return { filename: `statistiques-tickets-${today}.md`, markdown: md.join('\n') };
}

module.exports = { buildMarkdown };
