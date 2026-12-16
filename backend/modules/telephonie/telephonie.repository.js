'use strict';
/*
 * Accès en LECTURE SEULE à la base de taxation de l'OmniVista 8770 (MariaDB, base « nmc5 »,
 * table « ticket »). Sert le module Statistiques téléphonie (/api/telephonie).
 *
 * La connexion est configurée dans app_settings (SQLite) sous les clés telephonie.db.* :
 * voir setup-db-config.js pour l'initialisation. Jamais d'identifiants en clair dans le code.
 */
const mariadb = require('mariadb');
const { getSqlite } = require('../../shared/database');

const KEYS = {
  host: 'telephonie.db.host',
  port: 'telephonie.db.port',
  user: 'telephonie.db.user',
  password: 'telephonie.db.password',
  database: 'telephonie.db.database',
};

let pool = null;
let cfgCache = null;

async function loadConfig() {
  if (cfgCache) return cfgCache;
  const cfg = {
    host: process.env.OV_DB_HOST || null,
    port: process.env.OV_DB_PORT || '3306',
    user: process.env.OV_DB_USER || null,
    password: process.env.OV_DB_PASSWORD || null,
    database: process.env.OV_DB_NAME || 'nmc5',
  };
  const db = getSqlite();
  if (db) {
    for (const [k, key] of Object.entries(KEYS)) {
      try {
        const row = await db.get('SELECT setting_value FROM app_settings WHERE setting_key = ?', key);
        if (row && row.setting_value) cfg[k] = row.setting_value;
      } catch { /* table absente : on garde l'env */ }
    }
  }
  cfgCache = cfg;
  return cfg;
}

async function getPool() {
  if (pool) return pool;
  const cfg = await loadConfig();
  if (!cfg.host || !cfg.user) {
    throw new Error('Connexion à la taxation 8770 non configurée (app_settings telephonie.db.*).');
  }
  pool = mariadb.createPool({
    host: cfg.host,
    port: Number(cfg.port || 3306),
    user: cfg.user,
    password: cfg.password,
    database: cfg.database || 'nmc5',
    connectionLimit: 3,
    connectTimeout: 6000,
    bigIntAsNumber: true,
    decimalAsNumber: true,
  });
  return pool;
}

/** Requête en lecture seule sur nmc5. Les paramètres sont liés (préparés), pas inlinés. */
async function query(sql, params) {
  const p = await getPool();
  const conn = await p.getConnection();
  try {
    return await conn.query(sql, params);
  } finally {
    conn.release();
  }
}

/** Vide le cache de config (après modification des réglages). */
function resetConfig() { cfgCache = null; if (pool) { pool.end().catch(() => {}); pool = null; } }

/** Configuration affichable à l'écran : jamais le mot de passe, seulement s'il est renseigné. */
async function getPublicConfig() {
  const c = await loadConfig();
  return { host: c.host || '', port: String(c.port || '3306'), user: c.user || '', database: c.database || 'nmc5', password_set: !!c.password };
}

/** Complète une saisie : champs vides = valeur enregistrée (le mot de passe n'est jamais renvoyé, il peut donc rester vide). */
async function mergeInput(input) {
  const cur = await loadConfig();
  const v = (k) => (input && typeof input[k] === 'string' && input[k].trim() !== '' ? input[k].trim() : null);
  return {
    host: v('host') || cur.host || '',
    port: v('port') || String(cur.port || '3306'),
    user: v('user') || cur.user || '',
    password: (input && typeof input.password === 'string' && input.password !== '') ? input.password : (cur.password || ''),
    database: v('database') || cur.database || 'nmc5',
  };
}

/** Essaie une connexion (sans l'enregistrer) et vérifie que la table de taxation est lisible. */
async function testConfig(input) {
  const c = await mergeInput(input);
  if (!c.host || !c.user) throw new Error('Renseignez au moins le serveur et le compte.');
  if (!/^\d{1,5}$/.test(String(c.port))) throw new Error('Port invalide.');
  let conn;
  try {
    conn = await mariadb.createConnection({ host: c.host, port: Number(c.port), user: c.user, password: c.password, database: c.database, connectTimeout: 6000, bigIntAsNumber: true });
    const rows = await conn.query('SELECT COUNT(*) AS n, MAX(StartDateTime) AS dernier FROM ticket WHERE StartDateTime >= NOW() - INTERVAL 7 DAY');
    return { ok: true, tickets_7j: Number(rows[0]?.n || 0), dernier: rows[0]?.dernier || null };
  } finally { if (conn) try { await conn.end(); } catch { /* ignore */ } }
}

/** Enregistre la connexion dans app_settings (SQLite de cette instance) puis recharge le pool. */
async function saveConfig(input) {
  const c = await mergeInput(input);
  if (!c.host || !c.user) throw new Error('Renseignez au moins le serveur et le compte.');
  if (!/^\d{1,5}$/.test(String(c.port))) throw new Error('Port invalide.');
  const db = getSqlite();
  if (!db) throw new Error('Base de réglages (SQLite) indisponible.');
  const upsert = `INSERT INTO app_settings (setting_key, setting_value, description) VALUES (?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, description = excluded.description`;
  for (const [k, key] of Object.entries(KEYS)) {
    await db.run(upsert, [key, String(c[k] || ''), 'Connexion lecture seule à la taxation OmniVista 8770 (nmc5)']);
  }
  resetConfig();
  return getPublicConfig();
}

module.exports = { query, loadConfig, resetConfig, getPublicConfig, testConfig, saveConfig };
