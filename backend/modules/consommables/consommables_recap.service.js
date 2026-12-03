/**
 * Responsables des consommables et récap matinal : demandes à valider, puis
 * demandes validées à commander (hors quantités servies par le stock).
 */
const { pgDb } = require('../../shared/database');
const { getAppBaseUrl } = require('../../shared/app_url');

let sendMailFn = null;
const setSendMail = (fn) => { sendMailFn = fn; };

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const listManagers = () => pgDb.all(
  `SELECT id, username, display_name, email, added_by, created_at
   FROM hub_consommables.managers ORDER BY display_name`
);

/**
 * Lignes des demandes non archivées d'un statut donné (une ligne sans article =
 * demande à qualifier). Pour les demandes validées, seules les quantités restant
 * à commander sont retenues.
 */
const getLines = (status) => pgDb.all(`
  SELECT cr.id AS request_id, cr.nom_referent, cr.direction, cr.service, cr.created_at,
         ct.name AS type_name, cc.id AS catalog_id, cc.article, cc.designation,
         COALESCE(NULLIF(cc.ref_commande, ''), cc.code_fabricant) AS reference,
         cc.stock, ra.quantite - COALESCE(ra.quantite_stock, 0) AS reste
  FROM hub_consommables.consumable_requests cr
  JOIN hub_consommables.consumable_types ct ON ct.id = cr.type_id
  LEFT JOIN hub_consommables.request_articles ra ON ra.request_id = cr.id
  LEFT JOIN hub_consommables.consumable_catalog cc ON cc.id = ra.catalog_id
  WHERE cr.status = $1 AND (cr.archived IS NULL OR cr.archived = FALSE)
    AND (cr.status <> 'approved' OR ra.id IS NULL OR ra.quantite > ra.quantite_stock)
  ORDER BY cr.created_at, cr.id, cc.article
`, [status]);

const td = 'style="padding:8px;border:1px solid #e2e8f0"';
const tdNum = 'style="padding:8px;border:1px solid #e2e8f0;text-align:center"';
const table = (cols, rows) => {
  const head = cols.map(c => `<th style="padding:8px;border:1px solid #003366">${c}</th>`).join('');
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:720px"><tr style="background:#003366;color:white">${head}</tr>${rows}</table>`;
};

function groupByRequest(lines) {
  const byRequest = new Map();
  for (const l of lines) {
    if (!byRequest.has(l.request_id)) byRequest.set(l.request_id, { ...l, items: [] });
    if (l.catalog_id) byRequest.get(l.request_id).items.push(`${l.article || l.designation} × ${l.reste}`);
  }
  return [...byRequest.values()];
}

const requestTable = (requests) => table(['N°', 'Date', 'Demandeur', 'Articles'], requests
  .map(r => `<tr><td ${tdNum}>${r.request_id}</td><td ${td}>${new Date(r.created_at).toLocaleDateString('fr-FR')}</td><td ${td}>${esc(r.nom_referent)}<br><span style="color:#64748b">${esc(r.direction)} / ${esc(r.service)}</span></td><td ${td}>${r.items.length ? r.items.map(esc).join('<br>') : 'À qualifier (aucun article détaillé)'}</td></tr>`)
  .join(''));

function articleTable(lines) {
  const byArticle = new Map();
  for (const l of lines) {
    if (!l.catalog_id) continue;
    const a = byArticle.get(l.catalog_id) || { ...l, total: 0 };
    a.total += Number(l.reste);
    byArticle.set(l.catalog_id, a);
  }
  if (!byArticle.size) return '';
  const rows = [...byArticle.values()]
    .sort((a, b) => String(a.type_name).localeCompare(b.type_name) || String(a.article).localeCompare(b.article))
    .map(a => `<tr><td ${td}>${esc(a.article)}</td><td ${td}>${esc(a.designation || '—')}</td><td ${td}>${esc(a.reference || '—')}</td><td ${tdNum}><b>${a.total}</b></td><td ${tdNum}>${Number(a.stock) || 0}</td></tr>`)
    .join('');
  return table(['Article', 'Désignation', 'Référence', 'À commander', 'En stock'], rows);
}

function buildRecap(toValidateLines, toOrderLines, url) {
  const toValidate = groupByRequest(toValidateLines);
  const toOrder = groupByRequest(toOrderLines);
  const plural = (n) => (n > 1 ? 's' : '');
  const summary = [
    toValidate.length && `${toValidate.length} demande${plural(toValidate.length)} à valider`,
    toOrder.length && `${toOrder.length} demande${plural(toOrder.length)} à commander`,
  ].filter(Boolean).join(', ');
  const articles = articleTable(toOrderLines);

  return {
    toValidate: toValidate.length,
    toOrder: toOrder.length,
    subject: `[Consommables] ${summary}`,
    body: `
      <h2>Consommables : demandes en attente</h2>
      <p>Bonjour,</p>
      <p>${summary}.</p>
      ${toValidate.length ? `<h3>Demandes à valider</h3>${requestTable(toValidate)}` : ''}
      ${articles ? `<h3>Articles à commander</h3>${articles}` : ''}
      ${toOrder.length ? `<h3>Demandes validées à commander</h3>${requestTable(toOrder)}` : ''}
      <p style="margin-top:20px"><a href="${esc(url)}/consommables">Ouvrir la gestion des consommables</a></p>
    `,
  };
}

/** Envoie le récap à chaque responsable ; rien n'est envoyé s'il n'y a ni demande à valider ni à commander. */
async function sendRecap() {
  const managers = await listManagers();
  if (!managers.length) return { sent: 0, reason: 'Aucun responsable des consommables désigné' };
  const [toValidate, toOrder] = await Promise.all([getLines('pending'), getLines('approved')]);
  if (!toValidate.length && !toOrder.length) return { sent: 0, reason: 'Aucune demande à valider ni à commander' };
  if (!sendMailFn) return { sent: 0, reason: 'Messagerie indisponible' };

  const recap = buildRecap(toValidate, toOrder, await getAppBaseUrl());
  let sent = 0;
  const errors = [];
  for (const m of managers) {
    try {
      await sendMailFn(m.email, recap.subject, recap.body, [], 'consommables');
      sent++;
    } catch (error) {
      errors.push(`${m.email} : ${error.message}`);
    }
  }
  return { sent, toValidate: recap.toValidate, toOrder: recap.toOrder, errors, reason: sent ? undefined : errors.join(' ; ') };
}

module.exports = { setSendMail, listManagers, sendRecap, buildRecap, getLines };
