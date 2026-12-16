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

module.exports = { query, loadConfig, resetConfig };
