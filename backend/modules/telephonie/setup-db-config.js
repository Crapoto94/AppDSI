'use strict';
/*
 * Écrit la configuration de connexion à la taxation OmniVista 8770 (nmc5) dans app_settings (SQLite),
 * en la lisant depuis tools/ccs-supervision/8770.env (hors git). À lancer une fois :
 *   node backend/modules/telephonie/setup-db-config.js
 * Les identifiants restent dans la base SQLite locale (non commitée), jamais dans le code.
 */
const path = require('path');
const fs = require('fs');
const setupSqlite = require('../../shared/sqlite_db');

(async () => {
  const envPath = path.join(__dirname, '..', '..', '..', 'tools', 'ccs-supervision', '8770.env');
  if (!fs.existsSync(envPath)) {
    console.error(`Fichier introuvable : ${envPath}`);
    process.exit(1);
  }
  const env = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) env[m[1]] = m[2].trim();
  }
  const db = await setupSqlite();
  const upsert = `INSERT INTO app_settings (setting_key, setting_value, description)
    VALUES (?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, description = excluded.description`;
  const map = {
    'telephonie.db.host': env.OV_DB_HOST,
    'telephonie.db.port': env.OV_DB_PORT || '3306',
    'telephonie.db.user': env.OV_DB_USER,
    'telephonie.db.password': env.OV_DB_PASSWORD,
    'telephonie.db.database': env.OV_DB_NAME || 'nmc5',
  };
  for (const [k, v] of Object.entries(map)) {
    await db.run(upsert, [k, v || '', 'Connexion lecture seule à la taxation OmniVista 8770 (nmc5)']);
  }
  console.log('Configuration taxation 8770 écrite dans app_settings (telephonie.db.*).');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
