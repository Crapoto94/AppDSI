import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import ReactQuill from 'react-quill-new';
import { io, Socket } from 'socket.io-client';
import { useAuth } from '../../contexts/AuthContext';
import { stripDangerousHtmlTags } from '../../utils/sanitizeHtml';

/**
 * « Feuille de qualification » : le diagnostic SSD, affiché dans la colonne gauche
 * de l'écran ticket entre la description et la solution.
 *
 * Le rendu imite le bloc-note (fond jaune, lignes horizontales, marge rouge) et le
 * diagnostic s'édite avec le même moteur riche que la zone de réponse. La barre
 * d'outils n'apparaît que pendant la saisie : au repos, on ne voit pas que le champ
 * est modifiable. L'enregistrement se fait en quittant le champ (ou Ctrl+Entrée) et
 * chaque modification laisse une ligne dans le journal du ticket — pas dans l'activité.
 *
 * Deux garde-fous contre l'écrasement mutuel (deux agents SSD, ou deux onglets du même) :
 *  - la présence temps réel (socket.io) fait voir qui consulte la feuille et qui y écrit ;
 *  - l'enregistrement est conditionnel : on renvoie la valeur de départ de la saisie, et
 *    si quelqu'un a modifié entre-temps le backend refuse (409) au lieu d'écraser. L'écran
 *    garde alors le brouillon et laisse choisir : charger la version actuelle ou garder son texte.
 */

// Outils identiques à ReplyEditor : un diagnostic mis en forme se lit comme un message.
const SHEET_MODULES = {
  toolbar: [['bold', 'italic', 'underline'], [{ list: 'ordered' }, { list: 'bullet' }], ['link'], ['clean']],
};

const PLACEHOLDER = "Diagnostic SSD : symptômes constatés, utilisateur joint ou non, vérifications faites, raison de l'escalade…";

export interface QualifState {
  qualified: boolean;
  qualified_at: string | null;
  qualified_by_name: string | null;
  qualification_note: string | null;
  missing: string[];
  can_qualify: boolean;
  can_force: boolean;
  is_ssd: boolean;
  contributors?: Contributor[];
}

interface Contributor {
  username: string;
  name: string;
  edits: number;
  lastEdit: string | null;
}

// Aligné sur MIN_DIAGNOSTIC du backend (qualification.service.js) : evite un aller-retour
// pour rien — le serveur reste seul juge.
const MIN_DIAGNOSTIC = 10;

// Redimensionnement de la feuille (poignée en haut du panneau). La hauteur est mémorisée par
// agent, comme les autres réglages de l'écran ticket (ratio des volets, filtres d'activité).
const MIN_PAPER_H = 96;
const MAX_PAPER_H = 1200;
const pasPapierMax = () => Math.min(MAX_PAPER_H, Math.round(window.innerHeight * 0.7));
const bornerHauteur = (h: number) => Math.max(MIN_PAPER_H, Math.min(pasPapierMax(), Math.round(h)));

const HAUTEUR_PREFIX = 'ticket_qualif_height_';
function lireHauteur(username?: string): number | null {
  try {
    const raw = localStorage.getItem(HAUTEUR_PREFIX + (username || 'anon'));
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null; // navigation privée ou stockage désactivé : hauteur par défaut
  }
}
function memoriserHauteur(username: string | undefined, h: number | null) {
  try {
    const key = HAUTEUR_PREFIX + (username || 'anon');
    if (h === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(h));
  } catch {
    // Idem : un réglage d'affichage non mémorisé ne doit pas bloquer la saisie.
  }
}

// Répli de la feuille, mémorisé par agent : ce qu'il a laissé la dernière fois est ce qu'il
// retrouve sur le ticket suivant — un panneau replié ne se rouvre pas tout seul au rechargement.
// Absence de clé = l'agent ne s'est jamais servi du chevron, donc replié (l'aperçu du diagnostic
// reste lu sous le titre et un clic déplie). Seule l'action de l'agent écrit cette clé.
const REPLI_PREFIX = 'ticket_qualif_open_';

// L'identité peut arriver après le montage (le contexte relit « user » dans un effet) :
// on la prend en compte dès le premier rendu en la relisant du stockage, comme pour le token.
function agentCourant(username?: string): string {
  if (username) return username;
  try {
    return JSON.parse(localStorage.getItem('user') || '{}')?.username || 'anon';
  } catch {
    return 'anon';
  }
}

// null quand l'agent n'a jamais tranché : c'est ce qui distingue « jamais cliqué » d'un
// « replié » exprès, sans quoi le défaut écraserait éternellement son réglage.
function lireChoixRepli(username?: string): boolean | null {
  try {
    const v = localStorage.getItem(REPLI_PREFIX + agentCourant(username));
    return v === '1' ? true : v === '0' ? false : null;
  } catch {
    return null; // stockage inaccessible : comportement par défaut, comme un nouvel agent
  }
}

function memoriserChoixRepli(username: string | undefined, ouvrir: boolean) {
  try {
    localStorage.setItem(REPLI_PREFIX + agentCourant(username), ouvrir ? '1' : '0');
  } catch {
    // Un réglage non mémorisé ne doit pas empêcher de replier la feuille.
  }
}

interface Peer {
  username: string;
  displayName: string;
  typing: boolean;
}

interface Props {
  ticketId: string;
  qualif: QualifState | null;
  onUpdated?: (qualif: QualifState) => void;
  /** Demande au parent de relire le diagnostic côté serveur (retour sur l'onglet). */
  onRefresh?: () => void;
  /**
   * Vue empilée sur grand écran : la colonne manque de place, alors le panneau replié ne
   * laisse qu'un onglet collé au bord gauche de la page — ni en-tête, ni aperçu du
   * diagnostic. En mode fractionné (trois colonnes) la feuille garde son bandeau complet.
   */
  edgeTab?: boolean;
}

// Texte visible d'un contenu riche. Deux pièges à éviter, sous peine d'afficher du charabia
// dans l'aperçu replié ou de croire à une modification imaginaire :
//  - Quill échappe ce que tape l'agent (« d'utilisateur » part en « d&#39;utilisateur »,
//    « a & b » en « a &amp; b ») : il faut décoder les entités, pas seulement retirer les
//    balises. DOMParser le fait pour toutes (&#39;, &nbsp;, &laquo;, &#8230;…) et n'exécute
//    rien — un textarea y suffirait aussi, aucun script n'est interprété dans ce contexte.
//  - la conversion des fins de bloc en saut de ligne doit précéder le strip, sinon les
//    paragraphes se collent (« a » + « b » deviendraient « ab », deux textes distincts que
//    la comparaison tiendrait pour identiques).
const ENTITES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'",
};

function decodeEntities(s: string) {
  if (typeof DOMParser !== 'undefined') {
    try {
      return new DOMParser().parseFromString(s, 'text/html').body.textContent ?? s;
    } catch {
      /* environnement sans DOM (tests) : on retombe sur la liste connue */
    }
  }
  return s.replace(/&(nbsp|amp|lt|gt|quot|apos|#39|#x27);/gi, (m, e) => ENTITES[e.toLowerCase()] ?? m);
}

function plainText(html: string | null | undefined) {
  const breaks = String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|blockquote|tr)>/gi, '\n');
  const stripped = breaks.replace(/<[^>]*>/g, '');
  return decodeEntities(stripped).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

const sameNote = (a: string | null | undefined, b: string | null | undefined) => plainText(a) === plainText(b);
// Quill laisse une ligne vide dès que l'on a tapé puis tout effacé : à traiter comme du vide.
const blankToEmpty = (html: string) => (plainText(html) ? html : '');

export default function QualificationSheet({ ticketId, qualif, onUpdated, onRefresh, edgeTab }: Props) {
  const { user, token } = useAuth();
  // note   = ce que contient l'éditeur ; base = la dernière valeur connue du serveur.
  // Le brouillon n'est « à pousser » que si les deux diffèrent une fois normalisés.
  const [model, setModel] = useState(() => {
    const note = qualif?.qualification_note || '';
    return { note, base: note };
  });
  const [focused, setFocused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Autres postes sur la même feuille, et conflit détecté à l'enregistrement.
  const [peers, setPeers] = useState<Peer[]>([]);
  const [conflict, setConflict] = useState<{ current: string } | null>(null);
  // Panneau replié ou non : ce que l'agent a laissé la dernière fois (voir lireChoixRepli) ;
  // jamais tranché ⇒ replié, l'aperçu du diagnostic restant lu sous le titre. Son réglage
  // premier n'est jamais deviné ni remplacé par l'état de qualification — sinon un panneau
  // replié se rouvrait tout seul au rechargement de la page.
  const [choice, setChoice] = useState<boolean | null>(() => lireChoixRepli(user?.username));
  // L'agent a-t-il agi lui-même sur le repli dans ce ticket ? Tant que non, l'arrivée de
  // son identité (relue plus tard par le contexte) peut encore corriger le réglage lu.
  const repliChoisi = useRef(false);
  const open = choice ?? false;
  // Validation initiale (le ticket n'est pas qualifié mais le diagnostic est écrit) et
  // liste des contributeurs.
  const [qualifying, setQualifying] = useState(false);
  const [showContributors, setShowContributors] = useState(false);
  // Liste « qui a la feuille ouverte », ouverte au clic sur la pastille de présence.
  const [showPeers, setShowPeers] = useState(false);
  const qualifyingRef = useRef(false);
  const contribRef = useRef<HTMLSpanElement | null>(null);
  const peersRef = useRef<HTMLSpanElement | null>(null);
  // Hauteur de la feuille, réglée à la poignée et mémorisée par agent.
  const [paperHeight, setPaperHeight] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  const paperRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);
  const paperHeightRef = useRef<number | null>(null);
  useEffect(() => { paperHeightRef.current = paperHeight; }, [paperHeight]);
  const hideTimer = useRef<number | null>(null);
  const savingRef = useRef(false);
  const sockRef = useRef<Socket | null>(null);

  const serverNote = qualif?.qualification_note || '';
  const dirty = !sameNote(model.note, model.base);

  // Les écouteurs d'évènements (retour sur l'onglet, socket) lisent l'état le plus récent
  // sans se réabonner à chaque frappe.
  const modelRef = useRef({ focused, conflict, saving, dirty });
  useEffect(() => { modelRef.current = { focused, conflict, saving, dirty }; }, [focused, conflict, saving, dirty]);
  const refreshRef = useRef(onRefresh);
  useEffect(() => { refreshRef.current = onRefresh; }, [onRefresh]);
  // La dernière mouture de save() : les écouteurs d'évènements (onglet qui passe en
  // arrière-plan) doivent enregistrer avec l'état courant, pas celui de leur abonnement.
  const saveRef = useRef<((force?: boolean) => Promise<void>) | null>(null);
  useEffect(() => { saveRef.current = save; });

  // Le serveur throttle et éteint le témoin tout seul : on peut signaler à chaque frappe.
  const ping = useCallback((event: 'qualif_typing' | 'qualif_idle') => {
    sockRef.current?.emit(event, { ticketId });
  }, [ticketId]);

  // Alignement sur le serveur PENDANT le rendu (et non dans un effet) : l'éditeur est
  // ainsi monté directement avec le texte du serveur. Montage sur un champ vide puis
  // remplissage différé faisait émettre à Quill un contenu vide qu'un enregistrement
  // suivant prenait pour une saisie, et effaçait le diagnostic (cf. ticket 46196).
  // On n'aligne que sur un champ propre (rien en attente) et hors conflit : le travail de
  // l'agent prime jusqu'à ce qu'il enregistre ou choisisse explicitement son sort.
  if (!focused && !conflict && !dirty && !sameNote(model.base, serverNote)) {
    setModel({ note: serverNote, base: serverNote });
  }

  useEffect(() => () => { if (hideTimer.current) window.clearTimeout(hideTimer.current); }, []);
  useEffect(() => {
    if (savedAt === null) return;
    const t = window.setTimeout(() => setSavedAt(null), 2500);
    return () => window.clearTimeout(t);
  }, [savedAt]);

  // Le petit panneau des contributeurs se ferme au clic ailleurs ou à l'Échap.
  useEffect(() => {
    if (!showContributors) return;
    const onDown = (ev: MouseEvent) => {
      if (contribRef.current && !contribRef.current.contains(ev.target as Node)) setShowContributors(false);
    };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setShowContributors(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showContributors]);

  // La liste « qui a la feuille ouverte » se ferme comme celle des contributeurs : clic
  // ailleurs ou Échap. Et si plus personne ne suit la feuille, elle n'a plus lieu d'être.
  useEffect(() => {
    if (!showPeers) return;
    const onDown = (ev: MouseEvent) => {
      if (peersRef.current && !peersRef.current.contains(ev.target as Node)) setShowPeers(false);
    };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setShowPeers(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showPeers]);
  useEffect(() => { if (!peers.length) setShowPeers(false); }, [peers.length]);

  // Hauteur choisie par l'agent, retrouvée à chaque ouverture de ticket.
  useEffect(() => {
    const raw = lireHauteur(user?.username);
    setPaperHeight(raw === null ? null : bornerHauteur(raw));
  }, [user?.username]);

  // Réglage de repli, relu dès que l'identité est connue : le contexte Auth ne la fournit
  // qu'après le montage, et il est tenu par agent. Un agent qui a cliqué dans ce ticket
  // n'est plus repris — son geste de la session prime sur ce qui est en réserve.
  useEffect(() => {
    if (repliChoisi.current) return;
    setChoice(lireChoixRepli(user?.username));
  }, [user?.username]);

  // Départ et retour de l'onglet. Le point important est le départ : Chrome ne déclenche
  // pas le « blur » de Quill quand on change d'onglet, si bien que le texte tapé resterait
  // bloqué dans l'onglet passé en arrière-plan — et l'autre onglet n'aurait donc rien à
  // afficher à son retour. Le brouillon est donc poussé dès que l'onglet ou la fenêtre
  // perd le focus. Au retour, on relit le diagnostic : un onglet laissé en arrière-plan
  // garde une copie périmée de la feuille.
  useEffect(() => {
    const lastSync = { current: 0 };
    const canSync = () => {
      const s = modelRef.current;
      return !!refreshRef.current && !s.focused && !s.conflict && !s.saving && !s.dirty;
    };
    const sync = () => {
      if (document.visibilityState !== 'visible' || !canSync()) return;
      const now = Date.now();
      if (now - lastSync.current < 2000) return; // aller-retour rapide sur l'onglet : une seule relecture
      lastSync.current = now;
      void refreshRef.current?.();
    };
    const flushDraft = () => {
      if (!modelRef.current.focused) return;
      setFocused(false);          // sinon la barre d'outils resterait affichée sur un faux focus
      ping('qualif_idle');
      void saveRef.current?.();   // save() ne fait rien si la feuille n'a pas bougé
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { flushDraft(); return; }
      // Un socket coupé pendant la mise en arrière-plan n'a pas forcément prévenu le serveur.
      sockRef.current?.emit('qualif_watch', { ticketId });
      sync();
    };
    const onBlur = () => flushDraft();
    const onFocus = () => {
      // Filet de sécurité : Chrome n'émet pas le « blur » de Quill au changement d'onglet,
      // si bien que l'on peut rester marqué « en cours de saisie » alors que le curseur
      // n'est plus dans la feuille — et donc se fermer toute relecture. On vérifie le focus
      // réel du DOM avant de refuser d'aligner le texte.
      const el = document.activeElement as HTMLElement | null;
      if (modelRef.current.focused && !el?.closest?.('.ql-container')) setFocused(false);
      sync();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [ticketId, ping]);

  // Présence temps réel : qui a la feuille sous les yeux, qui est en train d'y écrire.
  // forceNew : on garde notre propre connexion, la déconnexion de la feuille ne coupe
  // pas les autres temps réel de l'application (tchat Live, réunions de service).
  useEffect(() => {
    if (!token) return;
    const sock = io({ auth: { token }, forceNew: true, transports: ['websocket', 'polling'] });
    sockRef.current = sock;
    const onPresence = (p?: { ticketId?: unknown; viewers?: Peer[] }) => {
      if (String(p?.ticketId) !== String(ticketId)) return;
      const me = (user?.username || '').toLowerCase();
      // Sans identité chargée, impossible de se reconnaître dans la liste : on n'affiche rien.
      if (!me) { setPeers([]); return; }
      setPeers((p?.viewers || []).filter(v => (v.username || '').toLowerCase() !== me));
    };
    const watch = () => sock.emit('qualif_watch', { ticketId });
    // Un autre poste vient d'enregistrer : on relit aussitôt, sans attendre le retour
    // d'onglet. Seulement si rien n'est en cours ici — sinon le verrou optimiste se
    // chargera du partage au prochain enregistrement.
    const onPeerUpdated = (p?: { ticketId?: unknown }) => {
      if (String(p?.ticketId) !== String(ticketId)) return;
      const s = modelRef.current;
      if (s.focused || s.conflict || s.saving || s.dirty) return;
      void refreshRef.current?.();
    };
    sock.on('qualif_presence', onPresence);
    sock.on('qualif_updated', onPeerUpdated);
    sock.on('connect', watch);
    if (sock.connected) watch();
    return () => {
      sock.emit('qualif_unwatch', { ticketId });
      sock.off('qualif_presence', onPresence);
      sock.off('qualif_updated', onPeerUpdated);
      sock.off('connect', watch);
      sock.disconnect();
      sockRef.current = null;
      setPeers([]);
    };
  }, [ticketId, token, user?.username]);

  // Échec d'enregistrement ou de validation. Deux choses à ne pas rater : le message brut
  // d'axios (« Request failed with status code 404 ») ne veut rien dire pour l'utilisateur,
  // et un 409 de conflit doit proposer les deux issues plutôt que trancher tout seul.
  function reportWriteFailure(e: unknown, quoi: string) {
    const err = e as {
      response?: { status?: number; data?: { message?: string; conflict?: boolean; current_note?: string | null } };
      message?: string;
    };
    const status = err?.response?.status;
    const data = err?.response?.data;
    if (status === 409 && data?.conflict) {
      // Quelqu'un a modifié pendant la saisie : on ne tranche pas à la place de l'agent.
      const current = data.current_note || '';
      setConflict({ current });
      setChoice(true); // le bandeau de choix doit être visible, même si la feuille était repliée
      if (qualif) onUpdated?.({ ...qualif, qualification_note: current || null });
      return;
    }
    const fallback = status === 404
      ? 'Backend trop ancien : cette adresse n’existe pas (404), redémarrez-le.'
      : status === 403
        ? 'Réservé à un agent SSD (support) ou à un superviseur.'
        : (err?.message || `${quoi} impossible`);
    setError(data?.message || fallback);
  }

  async function save(force = false) {
    if (savingRef.current || sameNote(model.note, model.base)) return;
    const payload = blankToEmpty(model.note);
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const r = await axios.put(`/api/tickets/${ticketId}/qualification/note`,
        // expected = la valeur sur laquelle la saisie a été faite : le backend n'écrit que si
        // elle est toujours là. force = l'agent vient de choisir d'écraser la modification.
        force ? { note: payload, force: true } : { note: payload, expected: model.base || null },
        { headers: { Authorization: `Bearer ${token || localStorage.getItem('token')}` } });
      // La base de référence est la valeur que le serveur confirme avoir stockée, pas notre
      // brouillon : c'est elle qui servira de verrou à l'enregistrement suivant.
      setModel(m => ({ ...m, base: r.data?.qualification_note ?? payload }));
      setSavedAt(Date.now());
      setConflict(null);
      // Les autres postes ouverts sur la feuille (autre agent, autre onglet) préviennent
      // leur propre relecture : le contenu ne passe pas par le socket, seulement le signal.
      sockRef.current?.emit('qualif_updated', { ticketId });
      onUpdated?.(r.data);
    } catch (e) {
      reportWriteFailure(e, 'Enregistrement du diagnostic');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  // « Valider la qualification initiale » : le ticket n'est pas qualifié mais le diagnostic
  // est écrit dans la feuille. On passe par le même point d'entrée que la modale de
  // qualification — mêmes contrôles côté serveur (catégorie, type, diagnostic d'au moins
  // 10 caractères) — avec le verrou optimiste en plus : la modale, elle, écrirait sans
  // condition la saisie d'un collègue.
  async function validateInitial() {
    if (savingRef.current || qualifyingRef.current) return;
    const payload = blankToEmpty(model.note);
    if (!plainText(payload)) return;
    qualifyingRef.current = true;
    setQualifying(true);
    setError(null);
    try {
      const r = await axios.post(`/api/tickets/${ticketId}/qualification`,
        { diagnostic: payload, expected: model.base || null },
        { headers: { Authorization: `Bearer ${token || localStorage.getItem('token')}` } });
      const stored = r.data?.qualification_note ?? payload;
      setModel({ note: stored, base: stored });
      setSavedAt(Date.now());
      setConflict(null);
      sockRef.current?.emit('qualif_updated', { ticketId });
      onUpdated?.(r.data);
    } catch (e) {
      reportWriteFailure(e, 'Validation de la qualification');
    } finally {
      qualifyingRef.current = false;
      setQualifying(false);
    }
  }

  // La barre d'outils est masquée au repos. Le masque est différé de quelques centaines de
  // millisecondes : un clic sur un bouton de format fait passer le focus par la barre, et
  // sans ce délai l'éditeur se croirait quitté alors que la saisie continue.
  function handleFocus() {
    if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; }
    setFocused(true);
  }
  function handleBlur() {
    ping('qualif_idle');
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { setFocused(false); void save(); }, 180);
  }

  // Replier / déplier. En repliant, on pousse le brouillon : l'éditeur est démonté, son
  // contenu ne doit pas rester en l'air (le brouillon vit dans l'état du composant, il
  // réapparaîtra au dépliement, mais il serait perdu à la fermeture de l'onglet).
  function toggleOpen() {
    const next = !open;
    // Le geste est la préférence de l'agent, telle quelle : elle est écrite pour qu'un
    // panneau replié le reste au ticket suivant comme au rechargement de la page.
    repliChoisi.current = true;
    memoriserChoixRepli(user?.username, next);
    if (!next) {
      // L'éditeur est démonté sans que Quill ait eu le temps d'émettre son blur : on soldé
      // l'état « saisie en cours » et le masque différé, sinon il resterait collé.
      if (hideTimer.current) { window.clearTimeout(hideTimer.current); hideTimer.current = null; }
      setFocused(false);
      ping('qualif_idle');
      if (!sameNote(model.note, model.base)) void save();
    }
    setChoice(next);
  }

  // Déplier depuis l'aperçu replié : même geste que le chevron, donc mémorisé de même.
  function ouvrirDepuisApercu() {
    repliChoisi.current = true;
    memoriserChoixRepli(user?.username, true);
    setChoice(true);
  }

  // ---- Redimensionnement -------------------------------------------------------------
  // On tire la poignée vers le HAUT pour agrandir la feuille (le papier, pas l'en-tête :
  // c'est lui qui contient le diagnostic). La hauteur est bornée pour que le panneau
  // n'avale pas la colonne, et mémorisée par agent.

  function beginResize(e: React.PointerEvent<HTMLDivElement>) {
    const el = paperRef.current;
    if (!el) return;
    e.preventDefault();
    dragRef.current = { startY: e.clientY, startH: el.getBoundingClientRect().height };
    setResizing(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function moveResize(e: React.PointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d) return;
    const h = bornerHauteur(d.startH + (d.startY - e.clientY));
    paperHeightRef.current = h;
    setPaperHeight(h);
  }

  function endResize(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    dragRef.current = null;
    setResizing(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    memoriserHauteur(user?.username, paperHeightRef.current);
  }

  function resetResize() {
    paperHeightRef.current = null;
    setPaperHeight(null);
    memoriserHauteur(user?.username, null);
  }

  // La poignée est manipulable au clavier (flèches ±24 px, Origine = hauteur par défaut).
  function nudgeResize(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Home') return;
    e.preventDefault();
    if (e.key === 'Home') { resetResize(); return; }
    const base = paperHeightRef.current ?? paperRef.current?.getBoundingClientRect().height ?? MIN_PAPER_H;
    const h = bornerHauteur(base + (e.key === 'ArrowUp' ? 24 : -24));
    paperHeightRef.current = h;
    setPaperHeight(h);
    memoriserHauteur(user?.username, h);
  }

  if (!qualif) return null;
  const canEdit = !!qualif.can_qualify;
  const note = serverNote;
  const blank = plainText(model.note) === '';
  const typingNames = peers.filter(p => p.typing).map(p => p.displayName);

  // Vue empilée : le panneau replié ne doit rien laisser derrière lui — ni bandeau, ni
  // aperçu des premiers caractères. La colonne est déjà comptée à cet écran, chaque ligne
  // compte. Il ne reste qu'un onglet collé au bord gauche, avec une flèche pour rouvrir la
  // feuille. Deux choses survivent malgré tout, parce qu'elles se décident sans déplier :
  // la pastille d'état (y a-t-il quelque chose à lire ?) et la présence d'un collègue qui
  // écrit dans la feuille.
  if (edgeTab && !open) {
    const live = typingNames.length > 0;
    const titre = [
      qualif.qualified
        ? `Feuille de qualification — qualifié${qualif.qualified_by_name ? ` par ${qualif.qualified_by_name}` : ''}`
        : blank
          ? 'Feuille de qualification vide'
          : 'Diagnostic rédigé, ticket non encore qualifié',
      live ? `${typingNames.join(', ')} écrit${typingNames.length > 1 ? 'nt' : ''} dans la feuille` : '',
      'Cliquer pour la déplier.',
    ].filter(Boolean).join(' — ');
    return (
      <button type="button" className="quali-tab" onClick={ouvrirDepuisApercu} aria-expanded={false}
        data-direct={live ? '1' : undefined} title={titre} aria-label={titre}>
        <span className="quali-tab-arrow" aria-hidden />
        <span className="quali-tab-dot" data-etat={qualif.qualified ? 'ok' : blank ? 'vide' : 'brouillon'} aria-hidden />
        <span className="quali-tab-label" aria-hidden>Qualification</span>
      </button>
    );
  }
  // Pastille de présence : courte par construction. Le nom complet quand une seule personne
  // suit la feuille, un compteur au-delà — les noms sont dans la liste dépliée (clic) et
  // dans l'infobulle (survol). L'ancienne version énumérait les trois premiers noms et
  // débordait de l'en-tête dès que la colonne était étroite.
  const typingPeers = peers.filter(p => p.typing);
  const peersLabel = typingPeers.length
    ? typingPeers.length === 1
      ? `✍️ ${typingPeers[0].displayName}`
      : `✍️ ${typingPeers.length} écrivent`
    : peers.length === 1
      ? `👁️ ${peers[0].displayName}`
      : `👁️ ${peers.length} consultent`;
  const peersTitle = peers
    .map(p => `${p.displayName}${p.typing ? ' — rédige en ce moment' : ' — consulte la feuille'}`)
    .join('\n');

  const draft = plainText(model.note);
  const contributors = (qualif.contributors || []).filter(c => c?.username);
  const tooShort = draft.length > 0 && draft.length < MIN_DIAGNOSTIC;
  // Le ticket n'est pas qualifié et le diagnostic est écrit (brouillon compris) : on propose
  // de le valider ici plutôt que par la modale.
  const canValidateInitial = !qualif.qualified && canEdit && draft.length > 0;

  let headStateJSX: React.ReactNode;
  if (qualif.qualified && contributors.length > 1) {
    // Plusieurs mains sur le diagnostic : la pastille devient consultable.
    headStateJSX = (
      <span className="quali-contrib" ref={contribRef}>
        <button type="button" className="quali-pill quali-pill-contrib" aria-expanded={showContributors}
          onClick={() => setShowContributors(v => !v)}
          title="Cliquer pour voir qui a rédigé le diagnostic">
          👥 Plusieurs contributeur·ices ({contributors.length})
        </button>
        {showContributors && (
          <span className="quali-contrib-list" role="dialog" aria-label="Contributeurs au diagnostic">
            <span className="quali-contrib-title">Qui a rédigé ce diagnostic</span>
            {contributors.map(c => (
              <span className="quali-contrib-row" key={c.username}>
                <span className="quali-contrib-name">{c.name}</span>
                <span className="quali-contrib-meta">
                  {c.edits > 1 ? `${c.edits} modifications` : '1 modification'}
                  {c.lastEdit ? ` · ${new Date(c.lastEdit).toLocaleDateString('fr-FR')} ${new Date(c.lastEdit).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                </span>
              </span>
            ))}
          </span>
        )}
      </span>
    );
  } else if (qualif.qualified) {
    headStateJSX = (
      <span className="quali-pill quali-pill-ok" title={qualif.qualified_at ? new Date(qualif.qualified_at).toLocaleString('fr-FR') : undefined}>
        ✅ Qualifié{qualif.qualified_by_name ? ` par ${qualif.qualified_by_name}` : ''}
      </span>
    );
  } else {
    // Ticket non qualifié : la pastille reste affichée même quand le bouton de validation
    // apparaît en regard — « diagnostic écrit » et « non qualifié » sont deux informations
    // distinctes, et l'agent doit voir que la qualification n'est pas encore faite.
    headStateJSX = (
      <>
        <span className="quali-pill quali-pill-warn" title="Tant que le ticket n'est pas qualifié, l'escalade hors SSD est bloquée">
          🔍 Non qualifié{qualif.missing?.length ? ` — à renseigner : ${qualif.missing.join(', ')}` : ''}
        </span>
        {draft && !canEdit && (
          // Diagnostic rédigé par un agent qui ne peut pas qualifier : sans ce rappel, la
          // feuille donnerait l'impression que rien ne se passe.
          <span className="quali-pill quali-pill-info" title="Un agent SSD (support) doit valider la qualification">
            📝 Diagnostic rédigé — en attente de qualification
          </span>
        )}
      </>
    );
  }

  // Action à droite, comme les boutons du haut de page ; le texte est déjà saisi, il ne
  // reste qu'à le valider.
  const validateJSX = canValidateInitial ? (
    <button type="button" className="quali-validate" onClick={() => void validateInitial()}
      disabled={qualifying || tooShort}
      title={tooShort
        ? `Diagnostic trop court : ${MIN_DIAGNOSTIC} caractères minimum`
        : 'Marquer le ticket comme qualifié avec le diagnostic de la feuille'}>
      {qualifying ? 'Validation…' : '✔ Valider la qualification initiale'}
    </button>
  ) : null;

  return (
    <div className={`quali-panel${resizing ? ' is-resizing' : ''}`}>
      {open && (
        /* Poignée collée au bord supérieur du panneau : c'est le geste attendu — tirer le
           panneau vers le haut pour l'agrandir. Double-clic : hauteur par défaut. */
        <div
          className="quali-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Hauteur de la feuille de qualification"
          aria-valuenow={paperHeight ?? undefined}
          aria-valuemin={MIN_PAPER_H}
          aria-valuemax={pasPapierMax()}
          tabIndex={0}
          title="Tirer vers le haut pour agrandir la feuille — double-clic pour la taille par défaut"
          onPointerDown={beginResize}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onDoubleClick={resetResize}
          onKeyDown={nudgeResize}
        />
      )}
      <div className={`quali-sheet${focused ? ' is-editing' : ''}${typingNames.length ? ' has-peer' : ''}`}>
        {/* L'en-tête reste visible même replié et porte l'état (qualifié, contributeurs, qui
            consulte, enregistrement). Ce n'est pas un bouton : il contient le bouton de repli
            et celui de validation, et un bouton dans un bouton est invalide. */}
        <div className="quali-sheet-head">
          <button type="button" className="quali-head-toggle" onClick={toggleOpen} aria-expanded={open}
            title={open ? 'Replier la feuille de qualification' : 'Déplier la feuille de qualification'}>
            <span className={`quali-chevron${open ? ' is-open' : ''}`} aria-hidden />
            <span className="quali-title">Feuille de qualification</span>
          </button>
          {headStateJSX}
          {peers.length > 0 && (
            /* Pastille d'état (qui consulte), donc placée avec les autres pastilles et non
               dans le groupe de droite (enregistrement + action) : là, dès que l'en-tête
               manquait de place, ce groupe passait à la ligne et la pastille se retrouvait
               seule sous « Plusieurs contributeur·ices ». */
            <span className="quali-peers" ref={peersRef}>
              <button type="button" className={`quali-peer${typingPeers.length ? ' is-typing' : ''}`}
                aria-expanded={showPeers}
                onClick={() => setShowPeers(v => !v)}
                title={`${peersTitle}\n\nCliquer pour voir qui a la feuille ouverte`}>
                {peersLabel}
              </button>
              {showPeers && (
                <span className="quali-contrib-list" role="dialog" aria-label="Qui a la feuille ouverte">
                  <span className="quali-contrib-title">Qui a la feuille ouverte</span>
                  {peers.map(p => (
                    <span className="quali-contrib-row" key={p.username}>
                      <span className="quali-contrib-name">{p.displayName}</span>
                      <span className="quali-contrib-meta">
                        {p.typing ? 'rédige en ce moment' : 'consulte la feuille'}
                      </span>
                    </span>
                  ))}
                </span>
              )}
            </span>
          )}
          <span className="quali-head-right">
            <span style={{ fontSize: 10, whiteSpace: 'nowrap' }}>
              {saving
                ? <span style={{ color: '#a16207' }}>Enregistrement…</span>
                : error
                    ? <span style={{ color: '#b91c1c' }}>{error}</span>
                    : savedAt !== null
                      ? <span style={{ color: '#15803d' }}>✓ Enregistré</span>
                      : conflict
                        ? <span style={{ color: '#b45309' }}>⚠️ Conflit</span>
                        : !sameNote(model.note, model.base)
                          ? <span style={{ color: '#a16207' }}>✏️ Non enregistré</span>
                          : null}
            </span>
            {validateJSX}
          </span>
        </div>

        {open ? (
          <>
            <div
              ref={paperRef}
              className="quali-sheet-paper"
              // La hauteur de la poignée est un PLAFOND, pas une hauteur fixe : la feuille
              // colle à son texte (et rétrécit sur un diagnostic court), puis défile une fois
              // ce maximum atteint. --quali-max est lue par le CSS sur l'éditeur et la lecture seule.
              style={paperHeight ? ({ ['--quali-max']: `${paperHeight}px` } as React.CSSProperties) : undefined}
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void save(); }
                else ping('qualif_typing');
              }}
            >
              <span className="quali-sheet-margin" aria-hidden />
              {canEdit ? (
                <ReactQuill
                  value={model.note}
                  onChange={(html, _delta, source) => {
                    setModel(m => ({ ...m, note: blankToEmpty(html) }));
                    // source === 'user' seulement : un remplissage piloté par React (alignement
                    // sur le serveur) ne doit pas nous faire apparaître comme « en train d'écrire ».
                    if (focused && source === 'user') ping('qualif_typing');
                  }}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  placeholder={PLACEHOLDER}
                  modules={SHEET_MODULES}
                />
              ) : blank ? (
                <p className="quali-sheet-empty">Aucun diagnostic</p>
              ) : (
                <div className="quill-html" dangerouslySetInnerHTML={{ __html: stripDangerousHtmlTags(note) }} />
              )}
            </div>

            {qualif.qualified && blank && (
              <div style={{ fontSize: 11, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 6, padding: '5px 8px', margin: '6px 0 0', lineHeight: 1.4 }}>
                Le ticket est marqué qualifié, mais aucun diagnostic n'est enregistré : la feuille a été vidée
                (chaque modification est conservée dans le journal du ticket).
              </div>
            )}

            {canEdit && focused && (
              <div style={{ fontSize: 10, color: '#a1a1aa', padding: '4px 2px 0' }}>
                Ctrl+Entrée pour enregistrer — la barre d'outils disparaît dès que l'on quitte la feuille.
              </div>
            )}
          </>
        ) : (
          // Replié : on montre malgré tout le début du diagnostic, pour éviter d'obliger
          // à déplier juste pour savoir si la feuille est vide ou parle du bon problème.
          <button type="button" className="quali-sheet-collapsed" onClick={ouvrirDepuisApercu}
            title="Déplier la feuille de qualification">
            {draft ? `${draft.slice(0, 180)}${draft.length > 180 ? '…' : ''}` : 'Aucun diagnostic'}
          </button>
        )}

        {conflict && (
          <div className="quali-conflict">
            <div style={{ lineHeight: 1.45 }}>
              <b>Le diagnostic a été modifié pendant votre saisie</b> — personne n'a donc été écrasé.
              {plainText(conflict.current)
                ? <> La version actuellement enregistrée commence par : « {plainText(conflict.current).slice(0, 160)} ».</>
                : ' La version actuellement enregistrée est vide.'}
              {' '}Gardez votre texte, ou chargez la version actuelle avant de reprendre.
            </div>
            <div className="quali-conflict-actions">
              <button
                type="button"
                onClick={() => { setModel({ note: conflict.current, base: conflict.current }); setConflict(null); }}
              >
                Charger la version actuelle
              </button>
              <button type="button" onClick={() => void save(true)}>Garder mon texte</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
