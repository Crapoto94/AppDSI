/**
 * Fil d'analyse des pièces jointes de Del-Ivry : un document à la fois, hors du fil principal du serveur.
 * Un document pathologique ne peut ainsi pas bloquer AppDSI : au-delà du délai, le fil est arrêté et remplacé.
 */
'use strict';
const { parentPort } = require('worker_threads');
const { analyserDocument } = require('./detecteurs');

parentPort.on('message', ({ id, nom, buf }) => {
    let resultat = null;
    try { resultat = analyserDocument(nom, Buffer.from(buf)); } catch { resultat = null; }
    parentPort.postMessage({ id, resultat });
});
