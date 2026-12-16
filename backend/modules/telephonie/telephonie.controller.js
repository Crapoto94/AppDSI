'use strict';
/*
 * Statistiques téléphonie — données issues de la taxation OmniVista 8770 (nmc5.ticket).
 *
 * Directions déduites du CallType observé sur cette installation :
 *   sortant = 0,6,7,9 (un poste compose) · renvoi externe = 4 (appel abouti sur un renvoi
 *   vers l'extérieur, souvent un mobile) · interne = 14 (poste à poste) ·
 *   entrant CCD = 3 (appel d'un centre de contact pris/abandonné par un agent).
 *
 * LIMITES connues : les entrants « classiques » (externe → poste décroché) ne sont PAS tracés
 * par cette installation (taxation entrante inactive) ; le numéro appelant externe n'est donc pas
 * disponible pour les entrants. Les renvois (type 4) ne portent aucun coût dans la taxation.
 * Données collectées en différé (~la veille).
 */
const repo = require('./telephonie.repository');

const SORTANT = '(0,6,7,9)';
// Pilotes CCD connus (SDA interne → libellé).
const CCD = { 2988: 'Hot-line', 2403: 'Pôle Famille', 2780: 'Habitat' };

function resolveRange(req) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  let from = req.query.from;
  let to = req.query.to;
  if (!re.test(from || '')) {
    const y = new Date(Date.now() - 86400000);
    from = y.toISOString().slice(0, 10); // hier par défaut
  }
  if (!re.test(to || '')) to = from;
  if (to < from) { const t = from; from = to; to = t; }
  return { from, to, params: [`${from} 00:00:00`, `${to} 23:59:59`] };
}

async function getStats(req, res) {
  try {
    const { from, to, params } = resolveRange(req);
    const W = 'StartDateTime BETWEEN ? AND ?';
    const one = async (sql) => (await repo.query(sql, params))[0];
    const jours = Math.round((new Date(to) - new Date(from)) / 86400000) + 1;

    const categories = await one(
      `SELECT COUNT(*) total, SUM(CallType IN ${SORTANT}) sortant, SUM(CallType=4) renvoi, SUM(CallType=14) interne, SUM(CallType=3) entrantCCD FROM ticket WHERE ${W}`);

    const serie = jours <= 1
      ? await repo.query(
          `SELECT LPAD(HOUR(StartDateTime),2,'0') k, SUM(CallType IN ${SORTANT}) sortant, SUM(CallType=4) renvoi, SUM(CallType=14) interne, SUM(CallType=3) entrantCCD FROM ticket WHERE ${W} GROUP BY k ORDER BY k`, params)
      : await repo.query(
          `SELECT DATE_FORMAT(StartDateTime,'%Y-%m-%d') k, SUM(CallType IN ${SORTANT}) sortant, SUM(CallType=4) renvoi, SUM(CallType=14) interne, SUM(CallType=3) entrantCCD FROM ticket WHERE ${W} GROUP BY k ORDER BY k`, params);

    const sortant = await one(
      `SELECT COUNT(*) total, SUM(Duration>0) repondus, SUM(Duration=0) sansReponse,
         SUM(CalledNumber REGEXP '^0[67]') mobile, SUM(CalledNumber REGEXP '^0[1-5]') fixe, SUM(CalledNumber REGEXP '^0[89]') special,
         SUM(CalledNumber REGEXP '^00') international, SUM(CalledNumber NOT REGEXP '^0[1-9]') interneCourt,
         COALESCE(ROUND(AVG(NULLIF(Duration,0))),0) dureeMoy, COALESCE(SUM(Duration),0) dureeTot,
         COALESCE(ROUND(SUM(FacturedCostT),2),0) coutTTC, COALESCE(ROUND(SUM(FacturedCost),2),0) coutHT
       FROM ticket WHERE CallType IN ${SORTANT} AND ${W}`);

    const renvoi = await one(
      `SELECT COUNT(*) total, SUM(CalledNumber REGEXP '^0[67]') versMobile, SUM(Duration>0) aboutis, COALESCE(SUM(Duration),0) dureeTot FROM ticket WHERE CallType=4 AND ${W}`);

    const interne = await one(
      `SELECT COUNT(*) total, SUM(Duration>0) repondus, SUM(Duration=0) sansReponse FROM ticket WHERE CallType=14 AND ${W}`);

    // Regroupe les entrants sur les 3 centres de contact ; tout le reste (appels
    // composés directement vers un poste d'agent, ou pilote inconnu) va dans « Autres ».
    const parCCDraw = await repo.query(
      `SELECT CASE WHEN InitialDialledNumber IN ('2988','2403','2780') THEN InitialDialledNumber ELSE '__autres__' END pilote,
         COUNT(*) recus, SUM(Duration>0) pris, SUM(Duration=0) nonPris, COALESCE(ROUND(AVG(NULLIF(Duration,0))),0) dureeMoy
       FROM ticket WHERE CallType=3 AND ${W} GROUP BY pilote`, params);
    const ordreCCD = ['2988', '2403', '2780', '__autres__'];
    const parCCD = parCCDraw.map((r) => {
      const estCCD = r.pilote !== '__autres__';
      return {
        pilote: estCCD ? r.pilote : null,
        nom: estCCD ? CCD[r.pilote] : 'Autres (appels directs)',
        estCCD, recus: r.recus, pris: r.pris, nonPris: r.nonPris, dureeMoy: r.dureeMoy,
      };
    }).sort((a, b) => ordreCCD.indexOf(a.pilote || '__autres__') - ordreCCD.indexOf(b.pilote || '__autres__'));

    const topPostes = await repo.query(
      `SELECT ActingExtensionNumber poste, COUNT(*) n, COALESCE(SUM(Duration),0) dureeTot, COALESCE(ROUND(SUM(FacturedCostT),2),0) coutTTC
       FROM ticket WHERE CallType IN (0,4,6,7,9) AND ActingExtensionNumber REGEXP '^[0-9]' AND ${W} GROUP BY ActingExtensionNumber ORDER BY n DESC LIMIT 15`, params);

    res.json({
      from, to, jours, granularite: jours <= 1 ? 'heure' : 'jour',
      categories, serie, sortant, renvoi, interne, parCCD, topPostes,
      note: "Entrants « classiques » (externe → poste décroché) non tracés par cette installation. Renvois (type 4) non facturés dans la taxation. Données J-1 (collecte différée).",
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

async function searchNumber(req, res) {
  try {
    const { from, to, params } = resolveRange(req);
    const q = String(req.query.q || '').replace(/[^0-9+]/g, '');
    if (q.length < 3) return res.status(400).json({ error: 'Numéro trop court (au moins 3 chiffres).' });
    const W = 'StartDateTime BETWEEN ? AND ?';
    const like = `%${q}%`;
    const rows = await repo.query(
      `SELECT TicketId, StartDateTime, CallType, CallingNumber, CalledNumber, InitialDialledNumber, ActingExtensionNumber,
         Duration, WaitingDuration, ROUND(FacturedCostT,3) coutTTC
       FROM ticket WHERE ${W} AND (CalledNumber LIKE ? OR CallingNumber LIKE ? OR InitialDialledNumber LIKE ? OR ActingExtensionNumber LIKE ?)
       ORDER BY StartDateTime DESC LIMIT 500`, [...params, like, like, like, like]);

    const appels = rows.map((r) => {
      let sens = 'autre';
      if (r.CallType === 14) sens = 'interne';
      else if (r.CallType === 3) sens = 'entrant_ccd';
      else if ([0, 6, 7, 9].includes(r.CallType)) sens = 'sortant';
      else if (r.CallType === 4) sens = 'renvoi';
      return { ...r, sens, nonPris: Number(r.Duration) === 0 };
    });
    const resume = {
      total: appels.length,
      sortant: appels.filter((x) => x.sens === 'sortant').length,
      entrantCCD: appels.filter((x) => x.sens === 'entrant_ccd').length,
      interne: appels.filter((x) => x.sens === 'interne').length,
      renvoi: appels.filter((x) => x.sens === 'renvoi').length,
      nonPris: appels.filter((x) => x.nonPris).length,
    };
    res.json({
      from, to, q, resume, appels,
      note: "Les appels entrants externes « classiques » ne sont pas tracés : un numéro externe n'apparaît que lorsqu'il a été appelé (sortant) ou renvoyé. Les « non pris » = durée nulle.",
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

// Paramétrage de la connexion à la taxation (administrateurs). Le mot de passe n'est jamais renvoyé.
async function getConfig(req, res) {
  try { res.json(await repo.getPublicConfig()); } catch (e) { res.status(500).json({ message: e.message }); }
}
async function testConfig(req, res) {
  try { res.json(await repo.testConfig(req.body || {})); } catch (e) { res.status(400).json({ message: `Connexion impossible : ${e.message}` }); }
}
async function saveConfig(req, res) {
  try { res.json(await repo.saveConfig(req.body || {})); } catch (e) { res.status(400).json({ message: e.message }); }
}

module.exports = { getStats, searchNumber, getConfig, testConfig, saveConfig };
