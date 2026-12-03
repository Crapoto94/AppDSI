/**
 * Stock des consommables.
 *
 * `consumable_catalog.stock` : quantité disponible en réserve pour une référence.
 * `request_articles.quantite_stock` : part de la ligne servie depuis cette réserve
 * (le reste, quantite - quantite_stock, est à commander).
 *
 * Tous les mouvements passent par une transaction avec verrouillage de la
 * demande : le stock ne peut ni devenir négatif ni être décompté deux fois.
 */
const { pool } = require('../../shared/database');

/** Statuts dans lesquels on peut encore prélever (ou rendre) du stock. */
const STOCK_OPEN_STATUSES = ['pending', 'approved', 'served'];

class StockError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function withRequestLock(requestId, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, status, archived FROM hub_consommables.consumable_requests WHERE id = $1 FOR UPDATE',
      [requestId]
    );
    if (!rows[0]) throw new StockError('Demande introuvable', 404);
    const result = await work(client, rows[0]);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getLines(client, requestId) {
  const { rows } = await client.query(
    `SELECT id, catalog_id, quantite, quantite_stock
     FROM hub_consommables.request_articles WHERE request_id = $1 ORDER BY id`,
    [requestId]
  );
  return rows;
}

/** delta > 0 : on prélève dans le stock ; delta < 0 : on remet en stock. */
async function moveStock(client, catalogId, delta) {
  if (!delta) return;
  const res = await client.query(
    `UPDATE hub_consommables.consumable_catalog
     SET stock = stock - $1 WHERE id = $2 AND stock - $1 >= 0`,
    [delta, catalogId]
  );
  if (!res.rowCount) {
    const { rows } = await client.query(
      'SELECT article, designation, stock FROM hub_consommables.consumable_catalog WHERE id = $1',
      [catalogId]
    );
    const a = rows[0];
    throw new StockError(
      a ? `Stock insuffisant pour « ${a.article || a.designation} » (disponible : ${a.stock})` : 'Article introuvable',
      409
    );
  }
}

/**
 * Une demande entièrement couverte par le stock n'a plus rien à commander : elle
 * passe au statut « served » et rejoint « À archiver ». Si elle ne l'est plus
 * (quantité augmentée, stock rendu), elle redevient « approved ».
 */
async function syncServedStatus(client, request) {
  if (request.archived || !STOCK_OPEN_STATUSES.includes(request.status)) return request.status;
  const lines = await getLines(client, request.id);
  const full = lines.length > 0 && lines.every(l => l.quantite_stock >= l.quantite);
  let status = request.status;
  if (full && status !== 'served') status = 'served';
  else if (!full && status === 'served') status = 'approved';
  if (status !== request.status) {
    await client.query(
      `UPDATE hub_consommables.consumable_requests
       SET status = $1, to_archive = $2, updated_at = NOW() WHERE id = $3`,
      [status, status === 'served', request.id]
    );
  }
  return status;
}

/** Fixe, ligne par ligne, la quantité servie depuis le stock : [{ id, quantite_stock }]. */
function setStockForRequest(requestId, wanted) {
  return withRequestLock(requestId, async (client, request) => {
    if (request.archived || !STOCK_OPEN_STATUSES.includes(request.status)) {
      throw new StockError('Cette demande n\'est plus modifiable depuis le stock (commandée, clôturée ou archivée)', 409);
    }
    const lines = await getLines(client, requestId);
    for (const w of wanted) {
      const line = lines.find(l => l.id === Number(w.id));
      if (!line) throw new StockError('Ligne de demande introuvable : rechargez la page', 409);
      const target = Number(w.quantite_stock);
      if (!Number.isInteger(target) || target < 0 || target > line.quantite) {
        throw new StockError('Quantité à prendre dans le stock invalide');
      }
      await moveStock(client, line.catalog_id, target - line.quantite_stock);
      await client.query('UPDATE hub_consommables.request_articles SET quantite_stock = $1 WHERE id = $2', [target, line.id]);
      line.quantite_stock = target;
    }
    await client.query('UPDATE hub_consommables.consumable_requests SET updated_at = NOW() WHERE id = $1', [requestId]);
    return { status: await syncServedStatus(client, request) };
  });
}

/**
 * Remplace les lignes d'une demande en conservant ce qui vient du stock.
 *  - mode 'total'   : `quantite` est la quantité totale demandée ; l'excédent
 *                     déjà prélevé est remis en stock ;
 *  - mode 'toOrder' : `quantite` est la quantité à commander, qui s'ajoute à
 *                     celle servie par le stock.
 */
function replaceRequestLines(requestId, submitted, mode = 'total') {
  return withRequestLock(requestId, async (client, request) => {
    const served = new Map();
    for (const l of await getLines(client, requestId)) {
      served.set(l.catalog_id, (served.get(l.catalog_id) || 0) + l.quantite_stock);
    }
    const asked = new Map();
    for (const a of submitted) {
      const catalogId = Number(a.catalog_id || a.id);
      const qty = Math.max(0, parseInt(a.quantite, 10) || 0);
      if (catalogId) asked.set(catalogId, (asked.get(catalogId) || 0) + qty);
    }

    await client.query('DELETE FROM hub_consommables.request_articles WHERE request_id = $1', [requestId]);
    for (const catalogId of new Set([...asked.keys(), ...served.keys()])) {
      const fromStock = served.get(catalogId) || 0;
      const qty = asked.get(catalogId) || 0;
      const total = mode === 'toOrder' ? fromStock + qty : qty;
      const kept = Math.min(fromStock, total);
      await moveStock(client, catalogId, kept - fromStock);
      if (total > 0) {
        await client.query(
          `INSERT INTO hub_consommables.request_articles (request_id, catalog_id, quantite, quantite_stock)
           VALUES ($1, $2, $3, $4)`,
          [requestId, catalogId, total, kept]
        );
      }
    }
    if (mode === 'total') await syncServedStatus(client, request);
  });
}

/** Modifie les quantités de lignes existantes [{ id, quantite }] (0 = suppression). */
function updateLineQuantities(requestId, changes) {
  return withRequestLock(requestId, async (client, request) => {
    const lines = await getLines(client, requestId);
    for (const c of changes) {
      const line = lines.find(l => l.id === Number(c.id));
      const qty = Math.trunc(Number(c.quantite));
      if (!line || Number.isNaN(qty)) continue;
      const kept = Math.min(line.quantite_stock, Math.max(0, qty));
      await moveStock(client, line.catalog_id, kept - line.quantite_stock);
      if (qty <= 0) await client.query('DELETE FROM hub_consommables.request_articles WHERE id = $1', [line.id]);
      else await client.query('UPDATE hub_consommables.request_articles SET quantite = $1, quantite_stock = $2 WHERE id = $3', [qty, kept, line.id]);
    }
    await client.query('UPDATE hub_consommables.consumable_requests SET updated_at = NOW() WHERE id = $1', [requestId]);
    await syncServedStatus(client, request);
  });
}

/**
 * Supprime une demande. Le stock réservé n'est rendu que si la demande était
 * encore ouverte : au-delà, le matériel est réputé sorti de la réserve.
 */
function deleteRequestWithStock(requestId) {
  return withRequestLock(requestId, async (client, request) => {
    if (!request.archived && ['pending', 'approved'].includes(request.status)) {
      for (const l of await getLines(client, requestId)) {
        await moveStock(client, l.catalog_id, -l.quantite_stock);
      }
    }
    await client.query('DELETE FROM hub_consommables.request_articles WHERE request_id = $1', [requestId]);
    await client.query('DELETE FROM hub_consommables.consumable_requests WHERE id = $1', [requestId]);
  });
}

module.exports = {
  StockError,
  setStockForRequest,
  replaceRequestLines,
  updateLineQuantities,
  deleteRequestWithStock,
};
