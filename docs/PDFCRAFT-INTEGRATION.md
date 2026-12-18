# Intégration de PdfCraft dans MagApp — « Modifier un PDF »

PdfCraft (https://getartcraft.com/apps/pdfcraft, dépôt https://github.com/storytold/pdfcraft) est un éditeur PDF
open-source en WebAssembly. MagApp l'héberge en **statique** et l'ouvre dans une modale plein écran.

**Principe : on ne modifie JAMAIS les fichiers de PdfCraft.** Tout est dans le code MagApp (ci-dessous) et pilote
PdfCraft de l'extérieur. Mettre à jour PdfCraft = remplacer le dossier statique, puis vérifier 4 points de contrôle.
Version intégrée à ce jour : **0.22.0** (build web `pdfcraft-web-0.22.0.zip`, retour en arrière du 18/12/2026).

> **Ne pas repasser en 0.23.x** tant que le bug amont n'est pas corrigé : depuis la 0.23.0, la version Web
> n'enregistre plus les exports (Word, Excel, PowerPoint, images…) — message « Couldn't show the file picker:
> the browser saves through Files::save ». Suivi : storytold/pdfcraft#9345 (bug), #9370 (correctif proposé),
> #10172. Avant de monter de version, ouvrir un PDF et faire Exporter ▸ Microsoft Word (.docx) (checklist §4).

**Langue : dans MagApp, PdfCraft doit toujours être en français**, quelle que soit la langue du navigateur de l'agent
(cf. automatisation 2b du §3).

## 1. Mettre à jour PdfCraft

```bash
bash magapp-frontend/scripts/update-pdfcraft.sh 0.22.0     # ou sans argument : dernière version
```

Le script télécharge l'archive officielle, vérifie son SHA256 (`SHA256SUMS.txt`) puis remplace
`magapp-frontend/public/pdfcraft/`. Ensuite : `cd magapp-frontend && npm run build`, ouvrir « Modifier un PDF »
et dérouler la **checklist du §4**. (En 0.23.2 le dossier fait ~130 Mo, dont un .wasm de ~117 Mo.)

**Fichiers de plus de 100 Mo** : GitHub les refuse. Le script compresse donc tout fichier de plus de 90 Mo en `.gz`
(`gzip -9 -n`). Une fois décompressés, les octets sont identiques, donc les empreintes SRI de `index.html` restent valides.
Le `Dockerfile` de MagApp les décompresse avant `npm run build`. En 0.23.2, seul
`pdfcraft-web-4f567adfec4b02d7_bg.wasm` est concerné (117 Mo, soit 37 Mo compressé). En dev local (`npm run dev`), il faut le
décompresser à la main (`gunzip -k`) pour utiliser « Modifier un PDF ».

## 2. Ce que MagApp ajoute (tout est à refaire si le code MagApp est perdu)

| # | Fichier | Rôle |
|---|---------|------|
| 1 | `magapp-frontend/public/pdfcraft/` | Build web de PdfCraft, copié tel quel (hors README/HOSTING). |
| 2 | `magapp-frontend/src/components/PdfTools/PdfCraftModal.tsx` | Modale plein écran + iframe `/pdfcraft/index.html?control`, bouton « Retour au magasin d'applications », bouton « Mon assistant IA », automatisations 3 et 4 ci-dessous. |
| 3 | `magapp-frontend/src/components/PdfTools/PdfAiAssistant.tsx` | Panneau « Mon assistant IA » (Résumer / Interroger / Traduire) ; source = document ouvert ou autre fichier. |
| 3b | `magapp-frontend/src/components/PdfTools/pdfCraftBridge.ts` | Pont vers l'iframe PdfCraft : capture du PDF ouvert + interception des clics du menu natif « Assistant IA ». |
| 4 | `magapp-frontend/src/App.tsx` | Import `PdfCraftModal` + icône `FilePen` ; état `showPdfCraft` ; tuile double largeur « Modifier un PDF » en tête du magasin (avant « Mes applications ») ; carte dans la modale « Mes outils DSI » ; rendu `{showPdfCraft && <PdfCraftModal … author={displayName} />}` ; `author` passé aussi à `PdfToolsHub`. |
| 5 | `magapp-frontend/src/components/PdfTools/PdfToolsHub.tsx` | Carte double largeur « Modifier un PDF » dans « Outils PDF », état `showPdfCraft`, prop `author`. |
| 6 | `backend/modules/pdf-tools/pdf-ai.controller.js` + route `POST /api/pdf-tools/ai` dans `pdf-tools.routes.js` | Extraction du texte (pdf-parse) + appel de l'API IA Ville (`shared/apm_ai.js` → `queryAi`). |

Les trois points d'entrée (magasin, Mes outils DSI, Outils PDF) sont gardés par le même réglage que « Outils PDF »
(`settings.show_pdf_tools || settings.is_beta_user`) : aucun changement base de données.

## 3. Les automatisations (le point fragile lors d'une mise à jour)

PdfCraft dessine toute son interface dans un `<canvas>` : le CSS ne peut rien masquer. MagApp utilise donc l'**API de
contrôle** de PdfCraft (activée par `?control` dans l'URL de l'iframe, même origine → `iframe.contentWindow.pdfcraft`),
documentée dans `HOSTING.md` de l'archive (« `?control` … `window.pdfcraft` »). Fonction `dismissCommunityBanner()`
de `PdfCraftModal.tsx`, exécutée par polling (500 ms, 30 s max) après le `onLoad` de l'iframe :

1. **Masquer le bandeau « Rejoindre la communauté ArtCraft »** : `pdfcraft.uiInspect({})` liste les widgets
   (`{role, label, description, rect, id}`). On repère le premier bouton dont `description` contient `discord.gg`
   avec `rect[1] > 100` (le bouton Discord du *corps* de page, pas celui de la barre de titre, à y≈3), puis on clique
   le **bouton qui le précède** dans la liste (la croix « Fermer ») via `pdfcraft.request('ui.click', {id})`.
   La croix n'est pas mémorisée par PdfCraft (le bandeau revient à chaque chargement) d'où l'automatisation.
2. **Nom des nouveaux commentaires = agent MagApp** : `pdfcraft.request('ui.set', {key:'author', value:<displayName>})`.
   (`?author=` dans l'URL n'a aucun effet hors mode `?host=parent`, qui change la gestion des fichiers : ne pas l'utiliser.)
   Le nom « bel.le inconnu.e » (utilisateur non identifié) n'est pas transmis.
2b. **Interface en français** : `pdfcraft.request('ui.set', {key:'language', value})`. On essaie `fr`, `fr-FR`, `French`
   puis `Français`, et on s'arrête à la première valeur acceptée. La clé `language` figure parmi les Préférences
   enregistrées de la 0.23.2, mais le format de sa valeur n'est pas documenté : à vérifier (checklist §4, point 3b).
3. **« Mon assistant IA »** : l'« Assistant IA » de PdfCraft (commandes `ai.summary`, `ai.ask`, `ai.translate`) affiche
   « nécessite un fournisseur d'IA (désactivé par défaut) » et n'expose aucun réglage de fournisseur dans la 0.20.0.
   MagApp fournit donc son propre panneau (§2 lignes 3 et 6) : l'agent choisit un PDF, le backend extrait le texte
   (60 000 caractères max) et interroge l'API IA Ville. La clé APM reste côté serveur (`hub.infra_apis`, key `apm_ai`,
   éditable dans /admin/infra) ; modèle = défaut de l'APM. Si une future version de PdfCraft expose un fournisseur IA
   configurable (roadmap PdfCraft : jalon M13 « AI providers », non livré en 0.20.0), on pourra le pointer vers un proxy
   backend et retirer ce contournement.
4. **Menu natif « Assistant IA » → Mon assistant IA, sur le document ouvert** (`pdfCraftBridge.ts`) :
   - *Document ouvert* : on exécute la commande native `file.save` (`pdfcraft.execute('file.save')`). PdfCraft crée alors
     un Blob PDF (`URL.createObjectURL`) puis clique un `<a download>`. Pendant la capture seulement, on remplace
     `URL.createObjectURL` et `HTMLAnchorElement.prototype.click` **dans la fenêtre de l'iframe** pour récupérer le Blob
     (402 445 octets sur le PDF de test) et supprimer le téléchargement réel. Le contenu inclut les modifications en cours.
     Effets de bord connus : le toast « … téléchargé » de PdfCraft s'affiche brièvement, et le document est considéré
     comme enregistré (plus d'avertissement de modifications non enregistrées).
   - *Clic sur Résumer / Interroger / Traduire* : ces entrées sont repérées toutes les 400 ms via `uiInspect` (widgets dont
     la `description` finit par `— ai.summary`, `— ai.ask` ou `— ai.translate`, `rect` en pixels CSS du viewport de
     l'iframe). Un listener en phase de capture sur `window` de l'iframe (`pointerdown/up`, `mousedown/up`, `click`)
     bloque le clic natif (donc pas le message « nécessite un fournisseur ») et ouvre Mon assistant IA dans le mode
     choisi ; « Résumer » se lance directement sur le document ouvert.

5. **OCR en français** (`pdfCraftBridge.ts` partie 3 + `runFrenchOcr()` de `PdfCraftModal.tsx`) : dans la version
   Web, PdfCraft n'a que son moteur intégré (ocrs), dont le modèle ne connaît que l'anglais ; les autres langues
   « nécessitent l'application de bureau avec Tesseract 5 ». Le clic sur une entrée dont la description finit par
   `— ocr.recognize` (« Reconnaître le texte ») est intercepté comme pour l'Assistant IA. MagApp récupère le document
   ouvert (`file.save`, cf. 4), l'envoie à `POST /api/pdf-tools/ocr` (Tesseract `fra`, 30 pages au plus, texte invisible
   superposé), puis **recharge l'iframe sur le résultat** avec `?control&file=<URL blob>`. Le paramètre `file` (avec
   `author`, `host` et `control`) est lu par PdfCraft au chargement ; il n'est pas documenté en 0.23.2. Les autres onglets
   ouverts dans PdfCraft sont fermés par ce rechargement. « Reconnaître le texte » sur plusieurs fichiers
   (`ocr.recognize_batch`) n'est pas intercepté : il reste en anglais.

## 4. Checklist après mise à jour de PdfCraft

1. `public/pdfcraft/index.html` référence bien les nouveaux fichiers hashés (rien à modifier à la main).
2. Ouvrir « Modifier un PDF » : **le bandeau communauté disparaît** seul. Sinon, ouvrir la console de l'iframe et
   inspecter `await pdfcraft.uiInspect({})` : si le libellé/rect du bouton Discord ou l'ordre « croix puis boutons »
   ont changé, adapter `dismissCommunityBanner()`.
3b. Avec un navigateur réglé en anglais, l'interface de PdfCraft doit s'afficher **en français**. Sinon, regarder la valeur
   de `language` dans `JSON.parse(localStorage.pdfcraft)` après avoir choisi Français à la main dans les Préférences, et
   l'utiliser dans `dismissCommunityBanner()`.
3. Préférences ▸ Commentaire ▸ « Nom sur les nouveaux commentaires » = nom de l'agent. Si `ui.set` refuse la clé
   `author`, regarder `Object.keys(JSON.parse(localStorage.pdfcraft))` (réglages persistés) pour le nouveau nom.
4. Vérifier si l'« Assistant IA » interne gère maintenant un fournisseur (Préférences, panneau Assistant IA) ; sinon
   « Mon assistant IA » (bouton violet du bandeau) reste la voie à utiliser. Si PdfCraft en gère un, retirer
   l'interception des clics (`pdfCraftBridge.ts`, partie 2) pour ne pas court-circuiter la fonction native.
4c. Ouvrir un PDF scanné, « Reconnaître le texte » : MagApp affiche « Reconnaissance du texte (OCR en français) » puis
   rouvre le document, dont le texte est sélectionnable. Sinon : la description de l'entrée finit-elle encore par
   `— ocr.recognize` ? `?file=` ouvre-t-il encore un PDF (message « PdfCraft: could not fetch » dans la console) ?
4b. Ouvrir un PDF, Assistant IA ▸ Résumer : le panneau « Mon assistant IA » doit s'ouvrir et résumer le document
   ouvert. Sinon : (a) `await pdfcraft.commands()` contient-il encore `file.save` ? (b) `file.save` produit-il encore
   un Blob via `URL.createObjectURL` + `<a download>` ? (c) les descriptions des entrées IA finissent-elles encore par
   `— ai.summary / ai.ask / ai.translate` ? Adapter `pdfCraftBridge.ts` en conséquence.
5. Les réglages de l'utilisateur sont dans `localStorage['pdfcraft']` (origine de MagApp) : ils survivent aux mises à jour.

## 5. Exploitation

- Le backend doit être **redémarré** après déploiement (nouvelle route `/api/pdf-tools/ai`).
- Nginx doit servir `.wasm` en `application/wasm` (c'est le cas dans `nginx:alpine`) et ne pas envoyer
  `X-Frame-Options: DENY` sur `/pdfcraft/`.
- Rien n'est envoyé à un service externe par PdfCraft lui-même (pas de télémétrie, pas de compte) ; seul « Mon assistant
  IA » appelle l'API IA Ville, via le backend.
- Licences de PdfCraft : MIT OU Apache-2.0 (fichiers `LICENSE-*` et `NOTICE` conservés dans `public/pdfcraft/`).
