const { pgDb, getSqlite } = require('../../shared/database');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');
const stockService = require('./consommables_stock.service');
const recapService = require('./consommables_recap.service');

let sendMailFn = null;
const setSendMail = (fn) => { sendMailFn = fn; recapService.setSendMail(fn); };

function sendStockError(res, error, fallback) {
  if (error instanceof stockService.StockError) return res.status(error.status).json({ error: error.message });
  console.error(`[Consommables] ${fallback}:`, error);
  return res.status(500).json({ error: fallback, details: error.message });
}

/** Stock saisi dans le catalogue : entier positif, null si non fourni. */
function parseStock(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}

const quantityCell = (a) => a.quantite_stock > 0
  ? `${a.quantite} (dont ${a.quantite_stock} fourni(s) depuis le stock)`
  : a.quantite;

// Détermine la table organigramme à utiliser : v2 en priorité, repli sur v1 si vide.
// Aligné sur /api/admin/rh/organisation-chart (page Organigramme & Hiérarchie).
async function getOrgTable() {
  const v2Count = await pgDb.get('SELECT COUNT(*) c FROM oracle.rh_siim_organigramme_v2').catch(() => ({ c: 0 }));
  return Number(v2Count.c) > 0 ? 'oracle.rh_siim_organigramme_v2' : 'oracle.rh_siim_organigramme';
}

async function getUserEmail(username) {
  try {
    const db = getSqlite();
    const user = await db.get('SELECT email FROM users WHERE username = ?', [username]);
    return user?.email || '';
  } catch { return ''; }
}

function renderTemplate(template, vars) {
  let result = template;
  for (const [key, val] of Object.entries(vars)) {
    result = result.replaceAll(`{{${key}}}`, val);
  }
  return result;
}

const controller = {
  // Importer les données du fichier Excel dans la base de données
  async importFromExcel(req, res) {
    try {
      const filePath = path.join(__dirname, '../../../BONDECOMMANDE.xlsx');

      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'Fichier BONDECOMMANDE.xlsx non trouvé' });
      }

      const workbook = XLSX.readFile(filePath);
      const sheetNames = workbook.SheetNames.filter(name => name !== 'INFORMATIONS');

      let importedTypes = 0;
      let importedArticles = 0;

      for (const sheetName of sheetNames) {
        // Vérifier/créer le type
        const existingType = await pgDb.get(
          'SELECT id FROM consumable_types WHERE name = $1',
          [sheetName]
        );

        let typeId = existingType?.id;
        if (!typeId) {
          const result = await pgDb.run(
            'INSERT INTO consumable_types (name, display_name) VALUES ($1, $2)',
            [sheetName, sheetName]
          );
          typeId = result.lastID;
          importedTypes++;
        }

        // Importer les articles
        const worksheet = workbook.Sheets[sheetName];
        const data = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });

        // Supprimer les articles existants pour ce type (rafraîchir)
        await pgDb.run('DELETE FROM consumable_catalog WHERE type_id = $1', [typeId]);

        for (let i = 1; i < data.length; i++) {
          const row = data[i];
          if (row[1] && String(row[1]).trim()) {
            await pgDb.run(
              'INSERT INTO consumable_catalog (type_id, article, code_fabricant, ref_commande) VALUES ($1, $2, $3, $4)',
              [typeId, String(row[1]).trim(), row[2] ? String(row[2]).trim() : '', row[3] ? String(row[3]).trim() : '']
            );
            importedArticles++;
          }
        }
      }

      res.json({
        message: 'Import réussi',
        types_imported: importedTypes,
        articles_imported: importedArticles,
      });
    } catch (error) {
      console.error('[Consommables] Error importing Excel:', error);
      res.status(500).json({ error: 'Erreur lors de l\'import', details: error.message });
    }
  },

  // Récupérer les types de consommables
  async getTypes(req, res) {
    try {
      console.log('[Consommables] GET /types - User:', req.user?.username, 'User ID:', req.user?.user_id);

      const query = `
        SELECT id, name, display_name
        FROM consumable_types
        ORDER BY name
      `;
      const result = await pgDb.all(query);
      console.log('[Consommables] Types fetched:', result.length, 'items');

      if (result.length === 0) {
        console.warn('[Consommables] ⚠️ No types found - run /api/consumable/import first!');
      }

      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting types:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des types', details: error.message });
    }
  },

  // Récupérer les désignations uniques pour un type
  async getDesignations(req, res) {
    try {
      const { typeId } = req.params;
      const query = `
        SELECT DISTINCT designation
        FROM consumable_catalog
        WHERE type_id = $1 AND designation IS NOT NULL AND designation != ''
        ORDER BY designation
      `;
      const result = await pgDb.all(query, [typeId]);
      res.json(result.map(r => r.designation));
    } catch (error) {
      console.error('[Consommables] Error getting designations:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des désignations', details: error.message });
    }
  },

  // Récupérer les articles d'un type (optionnellement filtré par désignation)
  async getArticles(req, res) {
    try {
      const { typeId } = req.params;
      const { designation } = req.query;

      let query;
      let params;

      if (designation) {
        query = `
          SELECT id, designation, article, code_fabricant, ref_commande
          FROM consumable_catalog
          WHERE type_id = $1 AND designation = $2
          ORDER BY article
        `;
        params = [typeId, designation];
      } else {
        query = `
          SELECT id, designation, article, code_fabricant, ref_commande
          FROM consumable_catalog
          WHERE type_id = $1
          ORDER BY article
        `;
        params = [typeId];
      }

      const result = await pgDb.all(query, params);
      console.log('[Consommables] Articles fetched for type', typeId, ':', result.length);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting articles:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des articles', details: error.message });
    }
  },

  // Compteur de demandes en attente (pour badge dashboard)
  async getPendingCount(req, res) {
    try {
      const result = await pgDb.all(`SELECT count(*) as count FROM hub_consommables.consumable_requests WHERE status = 'pending'`);
      console.log('[Consommables] Pending count from DB:', result);
      res.json({ count: Number(result[0].count) });
    } catch (error) {
      console.error('[Consommables] Error getting pending count:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération du compteur', details: error.message });
    }
  },

  // Directions depuis l'organigramme RH (accessible à tous les users)
  async getOrgDirections(req, res) {
    try {
      const orgTable = await getOrgTable();
      const rows = await pgDb.all(`
        SELECT DISTINCT "DIRECTION" AS code, "DIRECTION_L" AS label
        FROM ${orgTable}
        WHERE "DIRECTION" IS NOT NULL
          AND "DIRECTION" != ''
          AND "DIRECTION" NOT LIKE '$%'
          AND "DIRECTION" NOT IN ('AA', 'BZ')
        ORDER BY "DIRECTION"
      `);
      res.json(rows.map(r => ({ code: r.code?.trim(), label: r.label?.trim() })));
    } catch (error) {
      res.status(500).json({ error: 'Erreur chargement directions', details: error.message });
    }
  },

  // Liste des écoles (hub.ecoles)
  async getEcoles(req, res) {
    try {
      const rows = await pgDb.all(`
        SELECT id, nom, type FROM hub.ecoles ORDER BY type, nom
      `);
      res.json(rows);
    } catch (error) {
      res.status(500).json({ error: 'Erreur chargement écoles', details: error.message });
    }
  },

  // Services d'une direction depuis l'organigramme RH
  async getOrgServices(req, res) {
    try {
      const { directionCode } = req.params;
      const orgTable = await getOrgTable();
      const rows = await pgDb.all(`
        SELECT DISTINCT "SERVICE" AS code, "SERVICE_L" AS label
        FROM ${orgTable}
        WHERE "DIRECTION" = $1
          AND "SERVICE" IS NOT NULL
          AND "SERVICE" != ''
          AND "SERVICE" NOT LIKE '$%'
        ORDER BY "SERVICE"
      `, [directionCode]);
      res.json(rows.map(r => ({ code: r.code?.trim(), label: r.label?.trim() })));
    } catch (error) {
      res.status(500).json({ error: 'Erreur chargement services', details: error.message });
    }
  },

  // Récupérer les demandes de l'utilisateur
  async getRequests(req, res) {
    try {
      const user_id = req.user.id;
      const query = `
        SELECT
          cr.id,
          cr.user_id,
          cr.username,
          cr.email,
          cr.date_commande,
          cr.direction,
          cr.service,
          cr.nom_referent,
          cr.tel_complet,
          ct.name as type_consommable,
          cr.status,
          cr.order_number,
          cr.tier,
          cr.total_amount_ttc,
          cr.is_school,
          cr.user_comment,
          cr.archived,
          cr.source,
          cr.mail_subject,
          cr.mail_from,
          cr.mail_received_at,
          cr.source_document_id,
          cr.ticket_id,
          cr.to_archive,
          cr.ar_code,
          cr.ar_sent_at,
          cr.ar_reply_at,
          cr.ar_reply_document_id,
          cr.created_at,
          json_agg(
            json_build_object(
              'id', ra.id,
              'article', cc.article,
              'quantite', ra.quantite,
              'ref_commande', cc.ref_commande
            )
          ) as articles
        FROM consumable_requests cr
        JOIN consumable_types ct ON cr.type_id = ct.id
        LEFT JOIN request_articles ra ON cr.id = ra.request_id
        LEFT JOIN consumable_catalog cc ON ra.catalog_id = cc.id
        WHERE cr.user_id = $1
        GROUP BY 
          cr.id, cr.user_id, cr.username, cr.email, cr.date_commande, 
          cr.direction, cr.service, cr.nom_referent, cr.tel_complet, 
          ct.name, cr.status, cr.order_number, cr.tier, 
          cr.total_amount_ttc, cr.is_school, cr.user_comment, cr.archived, cr.created_at
        ORDER BY cr.created_at DESC
      `;
      const result = await pgDb.all(query, [user_id]);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting requests:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des demandes', details: error.message });
    }
  },

  // Récupérer toutes les demandes (pour l'interface de gestion)
  async getAllRequestsForUsers(req, res) {
    try {
      const query = `
        SELECT
          cr.id,
          cr.user_id,
          cr.username,
          cr.email,
          cr.date_commande,
          cr.direction,
          cr.service,
          cr.nom_referent,
          cr.tel_complet,
          ct.name as type_consommable,
          cr.status,
          cr.order_number,
          cr.tier,
          cr.total_amount_ttc,
          cr.is_school,
          cr.user_comment,
          cr.archived,
          cr.source,
          cr.mail_subject,
          cr.mail_from,
          cr.mail_received_at,
          cr.source_document_id,
          cr.ticket_id,
          cr.to_archive,
          cr.ar_code,
          cr.ar_sent_at,
          cr.ar_reply_at,
          cr.ar_reply_document_id,
          cr.created_at,
          COALESCE((
            SELECT json_agg(json_build_object(
              'id', d.id,
              'title', d.title,
              'original_name', v.original_name,
              'mimetype', v.mimetype,
              'size', v.size,
              'version', v.version,
              'kind', COALESCE(d.metadata->>'kind', 'attachment')
            ) ORDER BY d.id)
            FROM hub_docs.documents d
            JOIN hub_docs.document_versions v
              ON v.document_id = d.id AND v.version = d.current_version
            WHERE d.module = 'consommables'
              AND d.entity_type = 'request'
              AND d.entity_id = cr.id::text
          ), '[]'::json) AS documents,
          json_agg(
            json_build_object(
              'id', ra.id,
              'catalog_id', cc.id,
              'article', cc.article,
              'designation', cc.designation,
              'code_fabricant', cc.code_fabricant,
              'quantite', ra.quantite,
              'quantite_stock', ra.quantite_stock,
              'stock', cc.stock,
              'ref_commande', cc.ref_commande
            )
            ORDER BY ra.id
          ) FILTER (WHERE ra.id IS NOT NULL) as articles
        FROM consumable_requests cr
        JOIN consumable_types ct ON cr.type_id = ct.id
        LEFT JOIN request_articles ra ON cr.id = ra.request_id
        LEFT JOIN consumable_catalog cc ON ra.catalog_id = cc.id
        GROUP BY
          cr.id, cr.user_id, cr.username, cr.email, cr.date_commande,
          cr.direction, cr.service, cr.nom_referent, cr.tel_complet,
          ct.name, cr.status, cr.order_number, cr.tier,
          cr.total_amount_ttc, cr.is_school, cr.user_comment, cr.archived, cr.created_at
        ORDER BY cr.created_at DESC
      `;
      const result = await pgDb.all(query);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting all requests:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des demandes', details: error.message });
    }
  },

  // Créer une demande
  async createRequest(req, res) {
    try {
      const user_id = req.user.id;
      const username = req.user.username;
      const userEmail = req.user.email || (await getUserEmail(username));
      const { date_commande, direction, service, nom_referent, tel_complet, type_id, articles, user_comment } = req.body;

      const insertRequestQuery = `
        INSERT INTO consumable_requests (user_id, username, email, date_commande, direction, service, nom_referent, tel_complet, type_id, status, user_comment)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10)
      `;

      const requestResult = await pgDb.run(insertRequestQuery, [
        user_id, username, userEmail, date_commande, direction, service, nom_referent, tel_complet, type_id, user_comment || null
      ]);

      const requestId = requestResult.lastID;

      for (const article of articles) {
        await pgDb.run(
          'INSERT INTO request_articles (request_id, catalog_id, quantite) VALUES ($1, $2, $3)',
          [requestId, article.id, article.quantite]
        );
      }

      // Email de confirmation
      if (userEmail && sendMailFn) {
        try {
          const db = getSqlite();
          const template = await db.get(
            "SELECT subject, body FROM email_templates WHERE slug = 'consumable_confirmation'"
          );
          const articlesHtml = articles.map(a =>
            `<tr><td style="padding:8px;border:1px solid #e2e8f0">${a.article}</td><td style="padding:8px;border:1px solid #e2e8f0;text-align:center">${a.quantite}</td></tr>`
          ).join('');
          const subject = template ? renderTemplate(template.subject, { request_id: requestId }) : `[Consommables] Confirmation de votre commande n°${requestId}`;
          const body = template ? renderTemplate(template.body, {
            request_id: requestId,
            nom_referent,
            direction,
            service,
            date_commande,
            articles: articlesHtml,
            app_name: 'DSI Hub'
          }) : `
            <h2>Demande de consommables n°${requestId}</h2>
            <p>Bonjour ${nom_referent},</p>
            <p>Votre demande a bien été enregistrée.</p>
            <table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
              <tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Quantité</th></tr>
              ${articlesHtml}
            </table>
            <p>Direction: ${direction} | Service: ${service}</p>
            <p>Nous vous tiendrons informé de l'évolution de votre commande.</p>
          `;
          await sendMailFn(userEmail, subject, body);
          console.log(`[Consommables] Confirmation email sent to ${userEmail} for request #${requestId}`);
        } catch (emailError) {
          console.error('[Consommables] Error sending confirmation email:', emailError);
        }
      }

      res.status(201).json({ id: requestId, message: 'Demande créée avec succès' });
    } catch (error) {
      console.error('[Consommables] Error creating request:', error);
      res.status(500).json({ error: 'Erreur lors de la création de la demande', details: error.message });
    }
  },

  // Mettre à jour le statut d'une demande (admin)
  async updateRequestStatus(req, res) {
    try {
      const { requestId } = req.params;
      const { status, order_number, tier, total_amount_ttc, is_school, articles } = req.body;

      // Si des articles sont fournis (cas d'une commande avec modification de quantité),
      // ce sont les quantités à commander : la part servie par le stock est conservée.
      if (articles && Array.isArray(articles)) {
        await stockService.replaceRequestLines(requestId, articles, status === 'ordered' ? 'toOrder' : 'total');
      }

      const query = `
        UPDATE consumable_requests
        SET status = $1, 
            order_number = $2, 
            tier = $3, 
            total_amount_ttc = $4,
            is_school = $5,
            updated_at = NOW()
        WHERE id = $6
        RETURNING *
      `;
      const result = await pgDb.all(query, [status, order_number || null, tier || null, total_amount_ttc || null, is_school || false, requestId]);
      const updated = result[0];

      // Email de validation (l'AR de commande est envoyé séparément ci-dessous).
      if (updated && status === 'approved' && updated.email && sendMailFn) {
        try {
          const db = getSqlite();
          const slug = 'consumable_validated';
          const template = await db.get(
            `SELECT subject, body FROM email_templates WHERE slug = $1`, [slug]
          ) || await db.get(
            "SELECT subject, body FROM email_templates WHERE slug = 'consumable_validated'"
          );

          const updatedArticles = await pgDb.all(`
            SELECT cc.article, ra.quantite, ra.quantite_stock FROM request_articles ra
            JOIN consumable_catalog cc ON ra.catalog_id = cc.id
            WHERE ra.request_id = $1
          `, [requestId]);
          
          const articlesHtml = updatedArticles.map(a =>
            `<tr><td style="padding:8px;border:1px solid #e2e8f0">${a.article}</td><td style="padding:8px;border:1px solid #e2e8f0;text-align:center">${quantityCell(a)}</td></tr>`
          ).join('');

          const vars = {
            request_id: requestId,
            nom_referent: updated.nom_referent,
            direction: updated.direction,
            articles: articlesHtml,
            order_number: updated.order_number || 'N/A',
            tier: updated.tier || 'N/A',
            total_amount_ttc: updated.total_amount_ttc ? `${updated.total_amount_ttc} €` : 'N/A',
            is_school: updated.is_school ? 'Oui' : 'Non',
            app_name: 'DSI Hub'
          };

          const subject = template ? renderTemplate(template.subject, vars) : `[Consommables] Commande n°${requestId} ${status === 'ordered' ? 'passée' : 'validée'}`;
          const body = template ? renderTemplate(template.body, vars) : `
            <h2>Commande n°${requestId} - ${status === 'ordered' ? 'Passée' : 'Validée'}</h2>
            <p>Bonjour ${updated.nom_referent},</p>
            <p>Votre demande de consommables a été ${status === 'ordered' ? 'passée en commande' : 'validée'}.</p>
            ${status === 'ordered' ? `
              <div style="background:#f8fafc;padding:15px;border-radius:8px;margin-bottom:20px;border:1px solid #e2e8f0">
                <p style="margin:0 0 5px"><strong>Numéro de commande :</strong> ${updated.order_number || 'En attente'}</p>
                <p style="margin:0 0 5px"><strong>Tiers :</strong> ${updated.tier || 'UGAP'}</p>
                <p style="margin:0 0 5px"><strong>Montant TTC :</strong> ${updated.total_amount_ttc ? updated.total_amount_ttc + ' €' : 'N/A'}</p>
                <p style="margin:0"><strong>Type :</strong> ${updated.is_school ? 'Commande École' : 'Commande Standard'}</p>
              </div>
            ` : ''}
            <table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
              <tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Quantité</th></tr>
              ${articlesHtml}
            </table>
          `;
          await sendMailFn(updated.email, subject, body);
          console.log(`[Consommables] ${status} email sent to ${updated.email} for request #${requestId}`);
        } catch (emailError) {
          console.error('[Consommables] Error sending status email:', emailError);
        }
      }

      // AR de commande : envoyé automatiquement au passage en « commandée »,
      // depuis la boîte consommables, avec le code de suivi pour le BL.
      if (updated && status === 'ordered' && updated.email) {
        try {
          const ack = await controller.sendOrderAckForRequest(parseInt(requestId, 10));
          if (ack?.sent) console.log(`[Consommables] AR commande #${requestId} envoyé (${ack.code})`);
        } catch (emailError) {
          console.error('[Consommables] Error sending order ack:', emailError);
        }
      }

      res.json(updated);
    } catch (error) {
      sendStockError(res, error, 'Erreur lors de la mise à jour');
    }
  },

  // Supprimer une demande
  async deleteRequest(req, res) {
    try {
      const { requestId } = req.params;
      await stockService.deleteRequestWithStock(requestId);
      res.json({ message: 'Demande supprimée' });
    } catch (error) {
      sendStockError(res, error, 'Erreur lors de la suppression');
    }
  },

  // Prélever (ou remettre) dans le stock tout ou partie d'une demande
  async setRequestStock(req, res) {
    try {
      const requestId = parseInt(req.params.requestId, 10);
      const lines = req.body?.lines;
      if (!requestId || !Array.isArray(lines)) return res.status(400).json({ error: 'Données invalides' });
      res.json(await stockService.setStockForRequest(requestId, lines));
    } catch (error) {
      sendStockError(res, error, 'Erreur lors du prélèvement dans le stock');
    }
  },

  // ===== RESPONSABLES DES CONSOMMABLES =====

  async getManagers(req, res) {
    try {
      res.json(await recapService.listManagers());
    } catch (error) {
      sendStockError(res, error, 'Erreur lors de la récupération des responsables');
    }
  },

  async addManager(req, res) {
    try {
      const username = String(req.body?.username || '').trim();
      const displayName = String(req.body?.displayName || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!/^[^\s@,;]+@[^\s@,;]+$/.test(email)) {
        return res.status(400).json({ error: "Cet agent n'a pas d'adresse e-mail exploitable" });
      }
      const existing = await pgDb.get('SELECT id FROM hub_consommables.managers WHERE LOWER(email) = $1', [email]);
      if (existing) return res.status(409).json({ error: 'Cet agent est déjà responsable des consommables' });
      await pgDb.run(
        'INSERT INTO hub_consommables.managers (username, display_name, email, added_by) VALUES ($1, $2, $3, $4)',
        [username || null, displayName || username || email, email, req.user?.username || null]
      );
      res.status(201).json({ message: 'Responsable ajouté' });
    } catch (error) {
      sendStockError(res, error, "Erreur lors de l'ajout du responsable");
    }
  },

  async deleteManager(req, res) {
    try {
      await pgDb.run('DELETE FROM hub_consommables.managers WHERE id = $1', [parseInt(req.params.managerId, 10) || 0]);
      res.json({ message: 'Responsable retiré' });
    } catch (error) {
      sendStockError(res, error, 'Erreur lors du retrait du responsable');
    }
  },

  async sendRecapNow(req, res) {
    try {
      const result = await recapService.sendRecap();
      if (!result.sent) return res.status(400).json({ error: result.reason || 'Aucun envoi' });
      res.json(result);
    } catch (error) {
      sendStockError(res, error, "Erreur lors de l'envoi du récap");
    }
  },

  // Modifier les articles d'une demande
  // Modification des informations d'une commande à n'importe quelle étape (y compris
  // archivée) : coordonnées du demandeur, commentaire, infos de commande et quantités.
  // Le statut n'est pas touché et aucun email n'est envoyé.
  async updateRequestInfo(req, res) {
    try {
      const { requestId } = req.params;
      const b = req.body || {};
      const existing = await pgDb.get('SELECT id, status FROM consumable_requests WHERE id = $1', [requestId]);
      if (!existing) return res.status(404).json({ error: 'Demande introuvable' });

      const text = (k) => (b[k] === undefined ? undefined : String(b[k] ?? '').trim());
      const sets = [];
      const params = [];
      const add = (col, val) => { if (val !== undefined) { params.push(val); sets.push(`${col} = $${params.length}`); } };
      for (const k of ['direction', 'service', 'nom_referent', 'tel_complet', 'email']) {
        const v = text(k);
        if (v !== undefined && v === '' && k !== 'email') return res.status(400).json({ error: `Le champ ${k} ne peut pas être vide` });
        add(k, v);
      }
      add('user_comment', b.user_comment === undefined ? undefined : (String(b.user_comment || '').trim() || null));
      add('order_number', b.order_number === undefined ? undefined : (String(b.order_number || '').trim() || null));
      add('tier', b.tier === undefined ? undefined : (String(b.tier || '').trim() || null));
      if (b.total_amount_ttc !== undefined) {
        const n = b.total_amount_ttc === '' || b.total_amount_ttc === null ? null : Number(b.total_amount_ttc);
        if (n !== null && Number.isNaN(n)) return res.status(400).json({ error: 'Montant invalide' });
        add('total_amount_ttc', n);
      }
      if (b.is_school !== undefined) add('is_school', !!b.is_school);
      if (sets.length) {
        params.push(requestId);
        await pgDb.run(`UPDATE consumable_requests SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`, params);
      }

      if (Array.isArray(b.articles)) {
        await stockService.updateLineQuantities(requestId, b.articles);
      }
      res.json({ message: 'Demande mise à jour' });
    } catch (error) {
      sendStockError(res, error, 'Erreur lors de la mise à jour');
    }
  },

  async updateRequest(req, res) {
    try {
      const { requestId } = req.params;
      const { articles } = req.body;

      await stockService.replaceRequestLines(requestId, articles || []);
      await pgDb.run('UPDATE consumable_requests SET updated_at = NOW() WHERE id = $1', [requestId]);

      // Récupérer la demande mise à jour
      const requestData = await pgDb.get('SELECT * FROM consumable_requests WHERE id = $1', [requestId]);

      // Email de modification
      if (requestData && requestData.email && sendMailFn) {
        try {
          const db = getSqlite();
          const template = await db.get(
            "SELECT subject, body FROM email_templates WHERE slug = 'consumable_modified'"
          );
          const updatedArticles = await pgDb.all(`
            SELECT cc.article, ra.quantite FROM request_articles ra
            JOIN consumable_catalog cc ON ra.catalog_id = cc.id
            WHERE ra.request_id = $1
          `, [requestId]);
          const articlesHtml = updatedArticles.map(a =>
            `<tr><td style="padding:8px;border:1px solid #e2e8f0">${a.article}</td><td style="padding:8px;border:1px solid #e2e8f0;text-align:center">${a.quantite}</td></tr>`
          ).join('');
          const subject = template ? renderTemplate(template.subject, { request_id: requestId }) : `[Consommables] Commande n°${requestId} modifiée`;
          const body = template ? renderTemplate(template.body, {
            request_id: requestId,
            nom_referent: requestData.nom_referent,
            direction: requestData.direction,
            articles: articlesHtml,
            app_name: 'DSI Hub'
          }) : `
            <h2>Commande n°${requestId} - Modifiée</h2>
            <p>Bonjour ${requestData.nom_referent},</p>
            <p>Votre demande de consommables a été modifiée.</p>
            <table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
              <tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Quantité</th></tr>
              ${articlesHtml}
            </table>
          `;
          await sendMailFn(requestData.email, subject, body);
          console.log(`[Consommables] Modification email sent to ${requestData.email} for request #${requestId}`);
        } catch (emailError) {
          console.error('[Consommables] Error sending modification email:', emailError);
        }
      }

      res.json({ message: 'Demande mise à jour' });
    } catch (error) {
      sendStockError(res, error, 'Erreur lors de la mise à jour');
    }
  },

  // Archiver une demande
  async archiveRequest(req, res) {
    try {
      const { requestId } = req.params;
      await pgDb.run(
        'UPDATE consumable_requests SET archived = TRUE, to_archive = FALSE, updated_at = NOW() WHERE id = $1',
        [requestId]
      );
      res.json({ message: 'Demande archivée' });
    } catch (error) {
      console.error('[Consommables] Error archiving request:', error);
      res.status(500).json({ error: 'Erreur lors de l\'archivage', details: error.message });
    }
  },

  // Lister tous les consommables à commander (validés, non archivés)
  async getRequestsToOrder(req, res) {
    try {
      const query = `
        SELECT
          cr.id as request_id,
          cr.direction,
          cr.service,
          cr.nom_referent,
          cr.email,
          cr.date_commande,
          cr.created_at,
          cr.user_comment,
          ct.name as type_consommable,
          json_agg(
            json_build_object(
              'catalog_id', cc.id,
              'article', cc.article,
              'designation', cc.designation,
              'code_fabricant', cc.code_fabricant,
              'ref_commande', cc.ref_commande,
              'quantite', ra.quantite,
              'quantite_stock', ra.quantite_stock,
              'stock', cc.stock,
              'line_id', ra.id
            )
            ORDER BY cc.article
          ) FILTER (WHERE ra.id IS NOT NULL) as articles
        FROM consumable_requests cr
        JOIN consumable_types ct ON cr.type_id = ct.id
        LEFT JOIN request_articles ra ON cr.id = ra.request_id
        LEFT JOIN consumable_catalog cc ON ra.catalog_id = cc.id
        WHERE cr.status = 'approved' AND (cr.archived IS NULL OR cr.archived = FALSE)
        GROUP BY cr.id, ct.name, cr.direction, cr.service, cr.nom_referent, cr.email, cr.date_commande, cr.created_at, cr.user_comment
        ORDER BY cr.direction, cr.service, cr.nom_referent
      `;
      const result = await pgDb.all(query);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting requests to order:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération', details: error.message });
    }
  },

  // Récupérer toutes les demandes (admin)
  async getAllRequests(req, res) {
    try {
      const query = `
        SELECT
          cr.id,
          cr.user_id,
          cr.username,
          cr.email,
          cr.date_commande,
          cr.direction,
          cr.service,
          cr.nom_referent,
          cr.tel_complet,
          ct.name as type_consommable,
          cr.status,
          cr.order_number,
          cr.tier,
          cr.total_amount_ttc,
          cr.is_school,
          cr.user_comment,
          cr.created_at,
          cr.archived,
          cr.source,
          cr.mail_subject,
          cr.mail_from,
          cr.mail_received_at,
          cr.source_document_id,
          cr.ticket_id,
          cr.to_archive,
          cr.ar_code,
          cr.ar_sent_at,
          cr.ar_reply_at,
          cr.ar_reply_document_id,
          COALESCE((
            SELECT json_agg(json_build_object(
              'id', d.id,
              'title', d.title,
              'original_name', v.original_name,
              'mimetype', v.mimetype,
              'size', v.size,
              'version', v.version,
              'kind', COALESCE(d.metadata->>'kind', 'attachment')
            ) ORDER BY d.id)
            FROM hub_docs.documents d
            JOIN hub_docs.document_versions v
              ON v.document_id = d.id AND v.version = d.current_version
            WHERE d.module = 'consommables'
              AND d.entity_type = 'request'
              AND d.entity_id = cr.id::text
          ), '[]'::json) AS documents,
          json_agg(
            json_build_object(
              'id', ra.id,
              'catalog_id', cc.id,
              'article', cc.article,
              'quantite', ra.quantite,
              'ref_commande', cc.ref_commande
            )
            ORDER BY ra.id
          ) FILTER (WHERE ra.id IS NOT NULL) as articles
        FROM consumable_requests cr
        JOIN consumable_types ct ON cr.type_id = ct.id
        LEFT JOIN request_articles ra ON cr.id = ra.request_id
        LEFT JOIN consumable_catalog cc ON ra.catalog_id = cc.id
        GROUP BY 
          cr.id, cr.user_id, cr.username, cr.email, cr.date_commande, 
          cr.direction, cr.service, cr.nom_referent, cr.tel_complet, 
          ct.name, cr.status, cr.order_number, cr.tier, 
          cr.total_amount_ttc, cr.is_school, cr.user_comment, cr.archived, cr.created_at
        ORDER BY cr.created_at DESC
      `;
      const result = await pgDb.all(query);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting all requests:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des demandes', details: error.message });
    }
  },

  // ===== GESTION DU CATALOGUE =====

  // Récupérer tous les articles du catalogue (admin)
  async getAllArticles(req, res) {
    try {
      const query = `
        SELECT
          cc.id,
          cc.type_id,
          ct.name as type_name,
          ct.display_name as type_display_name,
          cc.designation,
          cc.article,
          cc.code_fabricant,
          cc.ref_commande,
          cc.stock,
          cc.created_at,
          (SELECT COUNT(*) FROM consumable_requests cr WHERE cr.type_id = cc.type_id) as type_request_count
        FROM consumable_catalog cc
        JOIN consumable_types ct ON cc.type_id = ct.id
        ORDER BY ct.name, cc.article
      `;
      const result = await pgDb.all(query);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting all articles:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des articles', details: error.message });
    }
  },

  // Récupérer les articles d'un type (admin)
  async getArticlesByType(req, res) {
    try {
      const { typeId } = req.params;
      const query = `
        SELECT
          cc.id,
          cc.type_id,
          cc.designation,
          cc.article,
          cc.code_fabricant,
          cc.ref_commande,
          cc.stock,
          cc.created_at
        FROM consumable_catalog cc
        WHERE cc.type_id = $1
        ORDER BY cc.article
      `;
      const result = await pgDb.all(query, [typeId]);
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error getting articles by type:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des articles', details: error.message });
    }
  },

  // Ajouter un nouvel article
  async addArticle(req, res) {
    try {
      const { type_id, designation, article, code_fabricant, ref_commande } = req.body;

      // Certains articles "DIVERS" (ex. CD-R, DVD+R) n'ont pas de nom d'article
      // distinct de leur désignation — le nom complet vit alors uniquement dans
      // designation. On exige donc l'un des deux, pas systématiquement article.
      if (!type_id || (!article && !designation)) {
        return res.status(400).json({ error: 'type_id et (désignation ou article) sont requis' });
      }
      const stock = parseStock(req.body.stock);
      if (Number.isNaN(stock)) return res.status(400).json({ error: 'Le stock doit être un entier positif' });

      const query = `
        INSERT INTO consumable_catalog (type_id, designation, article, code_fabricant, ref_commande, stock)
        VALUES ($1, $2, $3, $4, $5, $6)
      `;

      const result = await pgDb.run(query, [type_id, designation || '', article, code_fabricant || '', ref_commande || '', stock ?? 0]);

      res.status(201).json({
        id: result.lastID,
        message: 'Article ajouté avec succès',
        type_id,
        designation: designation || '',
        article,
        code_fabricant: code_fabricant || '',
        ref_commande: ref_commande || ''
      });
    } catch (error) {
      console.error('[Consommables] Error adding article:', error);
      res.status(500).json({ error: 'Erreur lors de l\'ajout de l\'article', details: error.message });
    }
  },

  // Modifier un article
  async updateArticle(req, res) {
    try {
      const { articleId } = req.params;
      const { designation, article, code_fabricant, ref_commande } = req.body;

      // cf. addArticle ci-dessus : certains articles "DIVERS" n'ont pas de nom
      // distinct de leur désignation (ex. CD-R) — on exige l'un des deux.
      if (!article && !designation) {
        return res.status(400).json({ error: 'Désignation ou article requis' });
      }
      // Stock absent = inchangé (évite d'écraser un prélèvement fait entre-temps).
      const stock = parseStock(req.body.stock);
      if (Number.isNaN(stock)) return res.status(400).json({ error: 'Le stock doit être un entier positif' });

      const query = `
        UPDATE consumable_catalog
        SET designation = $1, article = $2, code_fabricant = $3, ref_commande = $4, stock = COALESCE($6, stock)
        WHERE id = $5
        RETURNING *
      `;

      const result = await pgDb.all(query, [designation || '', article, code_fabricant || '', ref_commande || '', articleId, stock]);

      if (result.length === 0) {
        return res.status(404).json({ error: 'Article non trouvé' });
      }

      res.json({ message: 'Article mis à jour avec succès', data: result[0] });
    } catch (error) {
      console.error('[Consommables] Error updating article:', error);
      res.status(500).json({ error: 'Erreur lors de la mise à jour de l\'article', details: error.message });
    }
  },

  // Supprimer un article
  async deleteArticle(req, res) {
    try {
      const { articleId } = req.params;

      // Vérifier si l'article est utilisé dans une demande
      const checkQuery = `SELECT COUNT(*) as count FROM request_articles WHERE catalog_id = $1`;
      const checkResult = await pgDb.get(checkQuery, [articleId]);

      if (checkResult.count > 0) {
        return res.status(400).json({
          error: 'Impossible de supprimer cet article',
          message: `Cet article est utilisé dans ${checkResult.count} demande(s)`
        });
      }

      const query = `DELETE FROM consumable_catalog WHERE id = $1 RETURNING id`;
      const result = await pgDb.all(query, [articleId]);

      if (result.length === 0) {
        return res.status(404).json({ error: 'Article non trouvé' });
      }

      res.json({ message: 'Article supprimé avec succès' });
    } catch (error) {
      console.error('[Consommables] Error deleting article:', error);
      res.status(500).json({ error: 'Erreur lors de la suppression de l\'article', details: error.message });
    }
  },

  // Ajouter plusieurs articles à la fois
  async bulkAddArticles(req, res) {
    try {
      const { type_id, articles } = req.body;

      if (!type_id || !Array.isArray(articles) || articles.length === 0) {
        return res.status(400).json({ error: 'type_id et un tableau d\'articles sont requis' });
      }

      let addedCount = 0;
      const errors = [];

      for (const item of articles) {
        try {
          const { article, code_fabricant, ref_commande } = item;
          if (article) {
            const query = `
              INSERT INTO consumable_catalog (type_id, article, code_fabricant, ref_commande)
              VALUES ($1, $2, $3, $4)
            `;
            await pgDb.run(query, [type_id, article, code_fabricant || '', ref_commande || '']);
            addedCount++;
          }
        } catch (error) {
          errors.push(`Article "${item.article}": ${error.message}`);
        }
      }

      res.status(201).json({
        message: `${addedCount} article(s) ajouté(s) avec succès`,
        added: addedCount,
        errors: errors.length > 0 ? errors : undefined
      });
    } catch (error) {
      console.error('[Consommables] Error bulk adding articles:', error);
      res.status(500).json({ error: 'Erreur lors de l\'ajout des articles', details: error.message });
    }
  },

  /**
   * Envoie l'accusé de réception d'une demande (utilisé par le collecteur mail
   * quand l'option est activée). Ne fait rien si l'e-mail du demandeur manque.
   */
  async sendMailConfirmationForRequest(requestId) {
    const request = await pgDb.get(
      `SELECT cr.*, ct.name AS type_name
       FROM hub_consommables.consumable_requests cr
       JOIN hub_consommables.consumable_types ct ON ct.id = cr.type_id
       WHERE cr.id = $1`,
      [requestId]
    );
    if (!request || !request.email || !sendMailFn) return false;
    const articles = await pgDb.all(
      `SELECT ra.quantite, cc.article
       FROM hub_consommables.request_articles ra
       JOIN hub_consommables.consumable_catalog cc ON cc.id = ra.catalog_id
       WHERE ra.request_id = $1 ORDER BY ra.id`,
      [requestId]
    );
    const articlesHtml = articles.length
      ? articles.map(a => `<tr><td style="padding:8px;border:1px solid #e2e8f0">${String(a.article || '').replace(/[<>&]/g, '')}</td><td style="padding:8px;border:1px solid #e2e8f0;text-align:center">${Number(a.quantite) || 0}</td></tr>`).join('')
      : '<tr><td colspan="2" style="padding:8px;border:1px solid #e2e8f0;color:#64748b">Demande reçue par mail — pièce jointe consultable dans le Hub.</td></tr>';

    let subject = `[Consommables] Prise en compte de votre demande n°${requestId}`;
    let body = `
      <h2>Demande de consommables n°${requestId}</h2>
      <p>Bonjour,</p>
      <p>Votre demande concernant <b>${String(request.nom_referent || '').replace(/[<>&]/g, '')}</b> a bien été prise en compte.</p>
      <table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:500px">
        <tr style="background:#003366;color:white"><th style="padding:8px;border:1px solid #003366">Article</th><th style="padding:8px;border:1px solid #003366">Quantité</th></tr>
        ${articlesHtml}
      </table>
      <p>Direction : ${String(request.direction || '').replace(/[<>&]/g, '')} | Service : ${String(request.service || '').replace(/[<>&]/g, '')}</p>
      <p>Le service informatique reviendra vers vous pour la suite.</p>
    `;
    try {
      const db = getSqlite();
      const template = await db.get("SELECT subject, body FROM email_templates WHERE slug = 'consumable_confirmation'");
      if (template) {
        const vars = {
          request_id: requestId,
          nom_referent: request.nom_referent || '',
          direction: request.direction || '',
          service: request.service || '',
          date_commande: request.date_commande || '',
          articles: articlesHtml,
          app_name: 'DSI Hub',
        };
        subject = renderTemplate(template.subject, vars);
        body = renderTemplate(template.body, vars);
      }
    } catch { /* template indisponible : contenu par défaut */ }
    await sendMailFn(request.email, subject, body);
    return true;
  },

  /**
   * Accusé de réception de COMMANDE (statut « ordered ») envoyé depuis la
   * boîte consommables. Il contient un code de suivi permettant au collecteur
   * de rattacher la réponse (bordereau de livraison) à la bonne demande.
   */
  async sendOrderAckForRequest(requestId, { force = false } = {}) {
    const request = await pgDb.get(
      `SELECT cr.*, ct.name AS type_name
       FROM hub_consommables.consumable_requests cr
       JOIN hub_consommables.consumable_types ct ON ct.id = cr.type_id
       WHERE cr.id = $1`,
      [requestId]
    );
    if (!request || !request.email || !sendMailFn) return { sent: false, reason: 'email ou messagerie indisponible' };
    if (request.ar_sent_at && !force) return { sent: false, already: true, code: request.ar_code };

    const articles = await pgDb.all(
      `SELECT ra.quantite, ra.quantite_stock, cc.article, cc.designation, cc.ref_commande, cc.code_fabricant, cc.prix_ttc
       FROM hub_consommables.request_articles ra
       JOIN hub_consommables.consumable_catalog cc ON cc.id = ra.catalog_id
       WHERE ra.request_id = $1 ORDER BY ra.id`,
      [requestId]
    );
    const code = request.ar_code || `CONSO-${requestId}-${require('crypto').randomBytes(3).toString('hex').toUpperCase()}`;
    const esc = (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const rows = articles.length
      ? articles.map(a => `<tr>
          <td style="padding:8px;border:1px solid #e2e8f0">${esc(a.article)}</td>
          <td style="padding:8px;border:1px solid #e2e8f0">${esc(a.designation || '')}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;text-align:center">${quantityCell(a)}</td>
          <td style="padding:8px;border:1px solid #e2e8f0;text-align:right">${a.prix_ttc != null ? Number(a.prix_ttc).toFixed(2) + ' €' : '—'}</td>
        </tr>`).join('')
      : '<tr><td colspan="4" style="padding:8px;border:1px solid #e2e8f0;color:#64748b">Aucun article détaillé.</td></tr>';
    const total = request.total_amount_ttc != null
      ? `<p style="text-align:right"><b>Total TTC : ${Number(request.total_amount_ttc).toFixed(2)} €</b></p>`
      : '';

    const subject = `AR Commande consommables n°${requestId} [${code}]`;
    const body = `
      <h2>Accusé de réception de votre commande n°${requestId}</h2>
      <p>Bonjour,</p>
      <p>Nous accusons réception de votre commande de consommables
        ${request.nom_referent ? `pour <b>${esc(request.nom_referent)}</b>` : ''}.</p>
      <table border="0" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:720px">
        <tr style="background:#003366;color:white">
          <th style="padding:8px;border:1px solid #003366">Article</th>
          <th style="padding:8px;border:1px solid #003366">Désignation</th>
          <th style="padding:8px;border:1px solid #003366">Qté</th>
          <th style="padding:8px;border:1px solid #003366">Prix TTC</th>
        </tr>
        ${rows}
      </table>
      ${total}
      <p style="margin-top:20px;padding:12px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px">
        <b>Code de suivi de la commande : ${code}</b>
      </p>
      <p>Lorsque le matériel sera livré, <b>répondez à ce mail</b> en conservant ce code dans l'objet
        et en joignant le <b>bordereau de livraison</b> (PDF, photo ou scan).</p>
      <p>Le document sera automatiquement rattaché à votre commande et transmis au service pour archivage.</p>
      <p>Si le document dont vous disposez n'est pas un bordereau de livraison, vous pouvez tout de même
        répondre à ce mail : votre réponse sera rattachée à la commande et pourra être consultée par le service.</p>
      <p>Cordialement,<br>Service consommables — Ville d'Ivry-sur-Seine</p>
    `;

    await sendMailFn(request.email, subject, body, [], 'consommables', {
      fromEmail: 'consoivry@ivry94.fr',
      fromName: 'Service consommables - Ville d\'Ivry-sur-Seine',
      replyTo: { email: 'consoivry@ivry94.fr', name: 'Service consommables' },
    });
    await pgDb.run(
      `UPDATE hub_consommables.consumable_requests
       SET ar_code = $1, ar_sent_at = NOW(), updated_at = NOW()
       WHERE id = $2`,
      [code, requestId]
    );
    return { sent: true, code, subject };
  },

  /** Envoi manuel (ou renvoi) de l'AR de commande. */
  async sendOrderAck(req, res) {
    try {
      const requestId = parseInt(req.params.requestId, 10);
      if (!requestId) return res.status(400).json({ error: 'Identifiant de demande invalide' });
      const result = await controller.sendOrderAckForRequest(requestId, { force: true });
      if (!result.sent) return res.status(400).json({ error: result.reason || 'Envoi impossible' });
      res.json(result);
    } catch (error) {
      console.error('[Consommables] Error sending order ack:', error);
      res.status(500).json({ error: 'Erreur lors de l\'envoi de l\'AR', details: error.message });
    }
  },

  /** Ajout manuel de pièces jointes (BL, facture, photo…) à une demande commandée. */
  async uploadRequestAttachments(req, res) {
    try {
      const requestId = parseInt(req.params.requestId, 10);
      if (!requestId) return res.status(400).json({ error: 'Identifiant de demande invalide' });
      const request = await pgDb.get('SELECT id, email, nom_referent FROM hub_consommables.consumable_requests WHERE id = $1', [requestId]);
      if (!request) return res.status(404).json({ error: 'Demande introuvable' });
      const files = req.files || (req.file ? [req.file] : []);
      if (!files.length) return res.status(400).json({ error: 'Aucun fichier reçu' });

      const storage = require('../../shared/storage');
      const docsService = require('../../shared/documents.service');
      const created = [];
      for (const file of files) {
        const name = String(file.originalname || 'piece-jointe').replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 120);
        const saved = await storage.saveFile('consommables', requestId, {
          buffer: file.buffer, originalname: name, mimetype: file.mimetype,
        });
        const reg = await docsService.registerExternalUpload({
          module: 'consommables', entityType: 'request', entityId: requestId,
          title: name, filename: saved.filename, originalName: name,
          mimetype: file.mimetype, size: file.buffer.length, storageRef: saved.dbPath,
          storageBackend: saved.backend || 'filesystem',
          uploadedBy: req.user?.username || 'admin',
          metadata: { kind: 'delivery_note', source: 'upload' },
        });
        if (reg?.document?.id) created.push({ id: reg.document.id, name });
      }
      if (!created.length) return res.status(500).json({ error: 'Aucun document enregistré' });
      await pgDb.run(
        `UPDATE hub_consommables.consumable_requests
         SET to_archive = TRUE,
             ar_reply_at = COALESCE(ar_reply_at, NOW()),
             ar_reply_document_id = COALESCE(ar_reply_document_id, $1),
             updated_at = NOW()
         WHERE id = $2`,
        [created[0].id, requestId]
      );
      res.status(201).json({ request_id: requestId, documents: created, to_archive: true });
    } catch (error) {
      console.error('[Consommables] Error uploading request attachments:', error);
      res.status(500).json({ error: 'Erreur lors de l\'ajout des pièces jointes', details: error.message });
    }
  },

  /**
   * Documents GED rattachés à une demande (message d'origine .eml + pièces
   * jointes du collecteur mail). Le frontend ouvre la visionneuse avec l'id.
   */
  async getRequestDocuments(req, res) {
    try {
      const requestId = parseInt(req.params.requestId, 10);
      if (!requestId) return res.status(400).json({ error: 'Identifiant de demande invalide' });
      const docsService = require('../../shared/documents.service');
      const docs = await docsService.listByEntity('consommables', 'request', requestId);
      res.json(docs.map(d => ({
        id: d.id,
        title: d.title,
        filename: d.current_version_row?.filename || null,
        original_name: d.current_version_row?.original_name || null,
        mimetype: d.current_version_row?.mimetype || null,
        size: d.current_version_row?.size || null,
        kind: (d.metadata && d.metadata.kind) || 'attachment',
        created_at: d.created_at,
      })));
    } catch (error) {
      console.error('[Consommables] Error getting request documents:', error);
      res.status(500).json({ error: 'Erreur lors de la récupération des documents', details: error.message });
    }
  },

  /**
   * Construit le brouillon du ticket (titre + corps en texte) à partir d'une
   * demande de consommables. Sert à l'aperçu modifiable avant création.
   */
  async getTicketDraft(req, res) {
    try {
      const requestId = parseInt(req.params.requestId, 10);
      if (!requestId) return res.status(400).json({ error: 'Identifiant de demande invalide' });
      const draft = await buildTicketDraft(requestId);
      if (!draft) return res.status(404).json({ error: 'Demande introuvable' });
      res.json(draft);
    } catch (error) {
      console.error('[Consommables] Error building ticket draft:', error);
      res.status(500).json({ error: 'Erreur lors de la préparation du ticket', details: error.message });
    }
  },

  /**
   * Crée un ticket à partir d'une demande de consommables puis clôture la
   * demande (statut « closed », archivée) en conservant le lien ticket_id.
   * Le titre et le corps peuvent être modifiés depuis l'aperçu.
   * Réservé aux administrateurs consommables.
   */
  async createTicketFromRequest(req, res) {
    try {
      const requestId = parseInt(req.params.requestId, 10);
      if (!requestId) return res.status(400).json({ error: 'Identifiant de demande invalide' });

      const request = await pgDb.get(
        `SELECT cr.* FROM hub_consommables.consumable_requests cr WHERE cr.id = $1`,
        [requestId]
      );
      if (!request) return res.status(404).json({ error: 'Demande introuvable' });
      if (request.ticket_id) {
        return res.json({ ticket_id: request.ticket_id, request_id: requestId, already: true });
      }

      const draft = await buildTicketDraft(requestId, request);
      const title = String(req.body?.title || draft.title).trim().slice(0, 250) || draft.title;
      const bodyText = String(req.body?.content ?? draft.content).trim() || draft.content;
      const content = textToHtml(bodyText);

      const ticketService = require('../tickets/services/ticket.service');
      const ticketId = await ticketService.create({
        title,
        content,
        type: 2, // demande
        requester_name: request.nom_referent || request.username,
        requester_email: request.email || undefined,
        requester_phone: request.tel_complet || undefined,
        source: request.source === 'mail' ? 'Mail' : 'Consommables',
      }, req.user);

      await pgDb.run(
        `UPDATE hub_consommables.consumable_requests
         SET status = 'closed', archived = TRUE, ticket_id = $1, updated_at = NOW()
         WHERE id = $2`,
        [ticketId, requestId]
      );

      res.json({ ticket_id: ticketId, request_id: requestId });
    } catch (error) {
      console.error('[Consommables] Error creating ticket from request:', error);
      res.status(500).json({ error: 'Erreur lors de la création du ticket', details: error.message });
    }
  },
};

const escHtml = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function textToHtml(text) {
  return escHtml(String(text || ''))
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function formatFrDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Récupère la demande + ses articles et produit le récapitulatif du ticket. */
async function buildTicketDraft(requestId, existingRequest = null) {
  const request = existingRequest || await pgDb.get(
    `SELECT cr.*, ct.name AS type_name
     FROM hub_consommables.consumable_requests cr
     JOIN hub_consommables.consumable_types ct ON ct.id = cr.type_id
     WHERE cr.id = $1`,
    [requestId]
  );
  if (!request) return null;
  if (!request.type_name) {
    const t = await pgDb.get(`SELECT name FROM hub_consommables.consumable_types WHERE id = $1`, [request.type_id]);
    request.type_name = t?.name || 'demande';
  }
  const articles = await pgDb.all(
    `SELECT ra.quantite, ra.quantite_stock, cc.article, cc.designation, cc.ref_commande, cc.code_fabricant
     FROM hub_consommables.request_articles ra
     JOIN hub_consommables.consumable_catalog cc ON cc.id = ra.catalog_id
     WHERE ra.request_id = $1 ORDER BY ra.id`,
    [requestId]
  );

  const title = `Consommables n°${requestId} — ${request.type_name || 'demande'}${request.nom_referent ? ` — ${request.nom_referent}` : ''}`.slice(0, 250);
  const lines = [
    `Demande de consommables n°${requestId} — ${request.type_name || 'demande'}`,
    '',
    `Demandeur : ${request.nom_referent || request.username || '—'}${request.email ? ` <${request.email}>` : ''}`,
    `Direction : ${request.direction || '—'}`,
    `Service : ${request.service || '—'}`,
    `Téléphone : ${request.tel_complet || '—'}`,
    `Date de la demande : ${formatFrDate(request.date_commande)}`,
    '',
    'Articles :',
  ];
  if (articles.length) {
    for (const a of articles) {
      const ref = a.ref_commande || a.code_fabricant || '—';
      lines.push(`- ${a.article || '—'}${a.designation ? ` — ${a.designation}` : ''} — réf. ${ref} — qté ${quantityCell(a)}`);
    }
  } else {
    lines.push('- Aucun article détaillé : demande reçue par mail, à qualifier depuis la pièce jointe.');
  }
  if (request.user_comment) {
    lines.push('', 'Annotation / message d\'origine :', request.user_comment);
  }
  if (request.source === 'mail') {
    lines.push('', `Reçue par mail le ${formatFrDate(request.mail_received_at)} — objet : ${request.mail_subject || '—'} — expéditeur : ${request.mail_from || '—'}`);
  }

  return {
    request_id: requestId,
    ticket_id: request.ticket_id || null,
    title,
    content: lines.join('\n'),
    request: {
      id: requestId,
      nom_referent: request.nom_referent,
      email: request.email,
      direction: request.direction,
      service: request.service,
      tel_complet: request.tel_complet,
      type_name: request.type_name,
      date_commande: request.date_commande,
      source: request.source,
      mail_subject: request.mail_subject,
      mail_from: request.mail_from,
    },
    articles: articles.map(a => ({
      article: a.article,
      designation: a.designation,
      ref: a.ref_commande || a.code_fabricant || '',
      quantite: Number(a.quantite) || 0,
    })),
  };
}

module.exports = controller;
module.exports.setSendMail = setSendMail;
