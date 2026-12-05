/**
 * Cartographie du SI — registre déclaratif des types d'objets et des relations.
 *
 * C'est LA source de vérité du module : les formulaires, les fiches, les vues
 * (applicative, flux, technique, physique…) et l'import Mercator sont tous
 * pilotés par ce fichier. Ajouter un champ ou un type = une ligne ici, aucune
 * migration SQL (les valeurs sont stockées dans carto.objects.attrs en JSONB).
 *
 * Couches (inspirées du guide de cartographie ANSSI, comme Mercator) :
 *   ecosysteme  → entités (directions, partenaires, éditeurs)
 *   applicatif  → blocs, applications, services, modules, bases de données
 *   administration → annuaires, forêts AD, domaines
 *   logique     → serveurs logiques, clusters, réseaux, VLAN, certificats
 *   physique    → sites, bâtiments, baies, serveurs physiques, équipements
 *
 * Types de champs : text | textarea | html | number | date | select | level
 * (besoin DICT 0..4) | bool | person | url | minutes (durée RTO/RPO en minutes).
 */

const LAYERS = [
    { key: 'ecosysteme',     label: 'Écosystème',              color: '#0ea5e9' },
    { key: 'applicatif',     label: 'Applicatif',              color: '#8b5cf6' },
    { key: 'administration', label: 'Administration',          color: '#f59e0b' },
    { key: 'logique',        label: 'Infrastructure logique',  color: '#10b981' },
    { key: 'physique',       label: 'Infrastructure physique', color: '#64748b' },
];

const LEVELS = [
    { value: 0, label: 'Non évalué' },
    { value: 1, label: 'Faible' },
    { value: 2, label: 'Moyen' },
    { value: 3, label: 'Fort' },
    { value: 4, label: 'Très fort' },
];

const LIFECYCLE = ['Projet', 'En construction', 'Production', 'Fin de vie programmée', 'Décommissionnée'];

const f = (key, label, kind = 'text', extra = {}) => ({ key, label, kind, ...extra });

const TYPES = [
    // ── Écosystème ─────────────────────────────────────────────────────────
    {
        key: 'entity', label: 'Entité', plural: 'Entités', layer: 'ecosysteme', icon: 'Building2', color: '#0ea5e9',
        mercator: 'entities',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('entity_type', 'Type d\'entité', 'select', { group: 'Identité', options: ['Interne', 'Externe', 'Éditeur', 'Prestataire', 'Partenaire', 'Usagers'] }),
            f('is_external', 'Entité externe', 'bool', { group: 'Identité' }),
            f('reference', 'Référence', 'text', { group: 'Identité' }),
            f('contact_point', 'Point de contact', 'html', { group: 'Contact' }),
            f('security_level', 'Niveau de sécurité', 'html', { group: 'Sécurité' }),
        ],
    },
    // ── Applicatif ─────────────────────────────────────────────────────────
    {
        key: 'block', label: 'Bloc applicatif', plural: 'Blocs applicatifs', layer: 'applicatif', icon: 'LayoutGrid', color: '#a855f7',
        mercator: 'application_blocks',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('responsible', 'Responsable', 'person', { group: 'Identité' }),
        ],
    },
    {
        key: 'application', label: 'Application', plural: 'Applications', layer: 'applicatif', icon: 'AppWindow', color: '#8b5cf6',
        mercator: 'applications',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('lifecycle', 'Cycle de vie', 'select', { group: 'Identité', options: LIFECYCLE }),
            f('editor', 'Éditeur', 'text', { group: 'Identité' }),
            f('vendor', 'Fournisseur (CPE)', 'text', { group: 'Identité' }),
            f('product', 'Produit (CPE)', 'text', { group: 'Identité' }),
            f('version', 'Version', 'text', { group: 'Identité' }),
            f('attributes', 'Étiquettes', 'text', { group: 'Identité', help: 'Mots-clés séparés par des espaces' }),
            f('responsible', 'Responsable technique (DSI)', 'person', { group: 'Responsabilités' }),
            f('functional_referent', 'Référent fonctionnel (métier)', 'person', { group: 'Responsabilités' }),
            f('users', 'Nombre d\'utilisateurs', 'select', { group: 'Responsabilités', options: ['<5', '<10', '<20', '<100', '>100', '>200', '>1000', '>10 000'], allowFree: true }),
            f('external', 'Exposition', 'select', { group: 'Responsabilités', options: ['Interne', 'Externe', 'Interne et Externe'] }),
            f('type', 'Hébergement', 'select', { group: 'Technique', options: ['On Premise', 'SaaS', 'Hébergé (IaaS/PaaS)', 'Mutualisé (syndicat)'] }),
            f('technology', 'Technologie', 'select', { group: 'Technique', options: ['Web', 'Client serveur', 'Client lourd', 'Monoposte', 'Application mobile', 'Web / Client serveur'], allowFree: true }),
            f('mail_relay', 'Envoi de mails', 'select', { group: 'Technique', options: ['Relais SMTP de la Ville', "Envoi par l'éditeur (hors relais)", "N'envoie pas de mails"], help: 'Le badge SMTP des schémas de domaine signifie « passe par le relais SMTP de la Ville »' }),
            f('auth_mode', 'Authentification', 'select', { group: 'Technique', options: ['SSO (Entra ID / ADFS)', 'Annuaire AD (LDAP)', 'Comptes locaux', 'FranceConnect', 'Mixte'] }),
            f('backup', 'Sauvegarde', 'textarea', { group: 'Technique' }),
            f('documentation', 'Documentation (lien ou chemin)', 'url', { group: 'Technique' }),
            f('vibecoded', "Application vibecodée (développée avec l'IA)", 'bool', { group: 'Développement', help: 'Si oui, le dépôt du code est obligatoire' }),
            f('repository', 'Dépôt du code (Git)', 'url', { group: 'Développement', help: 'URL du dépôt (GitHub, GitLab…) ou chemin du code source' }),
            f('dev_team', 'Développé / maintenu par', 'text', { group: 'Développement' }),
            f('security_need_c', 'Confidentialité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_i', 'Intégrité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_a', 'Disponibilité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_t', 'Traçabilité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_auth', 'Authenticité', 'level', { group: 'Sécurité (DICT)' }),
            f('rto', 'RTO (durée max. d\'interruption)', 'minutes', { group: 'Sécurité (DICT)' }),
            f('rpo', 'RPO (perte de données max.)', 'minutes', { group: 'Sécurité (DICT)' }),
            f('personal_data', 'Traite des données personnelles (RGPD)', 'bool', { group: 'Sécurité (DICT)' }),
            f('install_date', 'Date de mise en service', 'date', { group: 'Cycle de vie' }),
            f('update_date', 'Dernière mise à jour', 'date', { group: 'Cycle de vie' }),
            f('next_update', 'Prochaine mise à jour', 'date', { group: 'Cycle de vie' }),
            f('patching_frequency', 'Fréquence de mise à jour (jours)', 'number', { group: 'Cycle de vie' }),
            f('end_of_support', 'Fin de support éditeur', 'date', { group: 'Cycle de vie' }),
            f('contract_ref', 'Contrat / marché', 'text', { group: 'Cycle de vie' }),
            f('annual_cost', 'Coût annuel (€ TTC)', 'number', { group: 'Cycle de vie' }),
        ],
    },
    {
        key: 'service', label: 'Service applicatif', plural: 'Services applicatifs', layer: 'applicatif', icon: 'Plug', color: '#7c3aed',
        mercator: 'application_services',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('exposition', 'Exposition', 'text', { group: 'Identité' }),
        ],
    },
    {
        key: 'module', label: 'Module applicatif', plural: 'Modules applicatifs', layer: 'applicatif', icon: 'Puzzle', color: '#6d28d9',
        mercator: 'application_modules',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('vendor', 'Fournisseur', 'text', { group: 'Identité' }),
            f('product', 'Produit', 'text', { group: 'Identité' }),
            f('version', 'Version', 'text', { group: 'Identité' }),
        ],
    },
    {
        key: 'database', label: 'Base de données', plural: 'Bases de données', layer: 'applicatif', icon: 'Database', color: '#db2777',
        mercator: 'databases',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('type', 'Moteur / version', 'text', { group: 'Identité' }),
            f('responsible', 'Responsable', 'person', { group: 'Identité' }),
            f('external', 'Exposition', 'select', { group: 'Identité', options: ['Interne', 'Externe', 'Interne et Externe'] }),
            f('security_need_c', 'Confidentialité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_i', 'Intégrité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_a', 'Disponibilité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_t', 'Traçabilité', 'level', { group: 'Sécurité (DICT)' }),
            f('security_need_auth', 'Authenticité', 'level', { group: 'Sécurité (DICT)' }),
        ],
    },
    // ── Administration ─────────────────────────────────────────────────────
    {
        key: 'annuaire', label: 'Annuaire', plural: 'Annuaires', layer: 'administration', icon: 'BookUser', color: '#f59e0b',
        mercator: 'annuaires',
        fields: [f('description', 'Description', 'html'), f('solution', 'Solution', 'text')],
    },
    {
        key: 'forest_ad', label: 'Forêt AD', plural: 'Forêts AD', layer: 'administration', icon: 'Trees', color: '#d97706',
        mercator: 'forest_ads',
        fields: [f('description', 'Description', 'html')],
    },
    {
        key: 'domain', label: 'Domaine AD', plural: 'Domaines AD', layer: 'administration', icon: 'Globe', color: '#b45309',
        mercator: 'domains',
        fields: [
            f('description', 'Description', 'html'),
            f('domain_ctrl_cnt', 'Contrôleurs de domaine', 'number'),
            f('user_count', 'Comptes utilisateurs', 'number'),
            f('machine_count', 'Comptes machines', 'number'),
            f('relation_inter_domaine', 'Relations inter-domaines', 'text'),
        ],
    },
    // ── Infrastructure logique ─────────────────────────────────────────────
    {
        key: 'logical_server', label: 'Serveur logique', plural: 'Serveurs logiques', layer: 'logique', icon: 'Server', color: '#10b981',
        mercator: 'logical_servers',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('type', 'Rôle', 'text', { group: 'Identité' }),
            f('environment', 'Environnement', 'select', { group: 'Identité', options: ['Production', 'Production/Test', 'Recette', 'Test', 'Développement'] }),
            f('active', 'Actif', 'bool', { group: 'Identité' }),
            f('operating_system', 'Système d\'exploitation', 'text', { group: 'Configuration' }),
            f('address_ip', 'Adresse(s) IP', 'text', { group: 'Configuration' }),
            f('cpu', 'vCPU', 'text', { group: 'Configuration' }),
            f('memory', 'Mémoire', 'text', { group: 'Configuration' }),
            f('disk', 'Disque (Go)', 'number', { group: 'Configuration' }),
            f('disk_used', 'Disque utilisé (Go)', 'number', { group: 'Configuration' }),
            f('net_services', 'Services réseau', 'text', { group: 'Configuration' }),
            f('configuration', 'Configuration', 'html', { group: 'Configuration' }),
            f('install_date', 'Date d\'installation', 'date', { group: 'Cycle de vie' }),
            f('update_date', 'Dernière mise à jour', 'date', { group: 'Cycle de vie' }),
            f('next_update', 'Prochaine mise à jour', 'date', { group: 'Cycle de vie' }),
            f('patching_frequency', 'Fréquence de patch (jours)', 'number', { group: 'Cycle de vie' }),
            f('attributes', 'Étiquettes', 'text', { group: 'Identité' }),
        ],
    },
    {
        key: 'cluster', label: 'Cluster', plural: 'Clusters', layer: 'logique', icon: 'Boxes', color: '#059669',
        mercator: 'clusters',
        fields: [f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('address_ip', 'Adresse IP', 'text'), f('attributes', 'Étiquettes', 'text')],
    },
    {
        key: 'certificate', label: 'Certificat', plural: 'Certificats', layer: 'logique', icon: 'BadgeCheck', color: '#047857',
        mercator: 'certificates',
        fields: [
            f('description', 'Description', 'html'), f('type', 'Type', 'text'),
            f('start_validity', 'Début de validité', 'date'), f('end_validity', 'Fin de validité', 'date'),
        ],
    },
    {
        key: 'dnsserver', label: 'Serveur DNS', plural: 'Serveurs DNS', layer: 'logique', icon: 'Signpost', color: '#0d9488',
        mercator: 'dnsservers',
        fields: [f('description', 'Description', 'html'), f('address_ip', 'Adresse IP', 'text')],
    },
    {
        key: 'subnetwork', label: 'Sous-réseau', plural: 'Sous-réseaux', layer: 'logique', icon: 'Network', color: '#14b8a6',
        mercator: 'subnetworks',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('address', 'Adresse (CIDR)', 'text', { group: 'Adressage' }),
            f('default_gateway', 'Passerelle par défaut', 'text', { group: 'Adressage' }),
            f('ip_allocation_type', 'Allocation IP', 'text', { group: 'Adressage' }),
            f('zone', 'Zone', 'text', { group: 'Adressage' }),
            f('type', 'Type', 'text', { group: 'Identité' }),
            f('dmz', 'DMZ', 'text', { group: 'Adressage' }),
            f('wifi', 'Wi-Fi', 'text', { group: 'Adressage' }),
            f('responsible_exp', 'Responsable d\'exploitation', 'person', { group: 'Identité' }),
            f('attributes', 'Étiquettes', 'text', { group: 'Identité' }),
        ],
    },
    {
        key: 'vlan', label: 'VLAN', plural: 'VLAN', layer: 'logique', icon: 'Waypoints', color: '#0f766e',
        mercator: 'vlans',
        fields: [f('description', 'Description', 'html'), f('vlan_id', 'Numéro de VLAN', 'number')],
    },
    // ── Infrastructure physique ────────────────────────────────────────────
    {
        key: 'site', label: 'Site', plural: 'Sites', layer: 'physique', icon: 'MapPin', color: '#64748b',
        mercator: 'sites',
        fields: [f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('attributes', 'Étiquettes', 'text')],
    },
    {
        key: 'building', label: 'Bâtiment / salle', plural: 'Bâtiments / salles', layer: 'physique', icon: 'Building', color: '#475569',
        mercator: 'buildings',
        fields: [f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('attributes', 'Étiquettes', 'text')],
    },
    {
        key: 'bay', label: 'Baie', plural: 'Baies', layer: 'physique', icon: 'Archive', color: '#334155',
        mercator: 'bays',
        fields: [f('description', 'Description', 'html')],
    },
    {
        key: 'physical_server', label: 'Serveur physique', plural: 'Serveurs physiques', layer: 'physique', icon: 'HardDrive', color: '#1e293b',
        mercator: 'physical_servers',
        fields: [
            f('description', 'Description', 'html', { group: 'Identité' }),
            f('type', 'Type', 'text', { group: 'Identité' }),
            f('vendor', 'Constructeur', 'text', { group: 'Identité' }),
            f('product', 'Modèle', 'text', { group: 'Identité' }),
            f('version', 'Version', 'text', { group: 'Identité' }),
            f('responsible', 'Responsable', 'person', { group: 'Identité' }),
            f('operating_system', 'Système / hyperviseur', 'text', { group: 'Configuration' }),
            f('address_ip', 'Adresse(s) IP', 'text', { group: 'Configuration' }),
            f('cpu', 'CPU', 'text', { group: 'Configuration' }),
            f('memory', 'Mémoire', 'text', { group: 'Configuration' }),
            f('disk', 'Disque', 'text', { group: 'Configuration' }),
            f('disk_used', 'Disque utilisé', 'text', { group: 'Configuration' }),
            f('configuration', 'Configuration', 'html', { group: 'Configuration' }),
            f('install_date', 'Date d\'installation', 'date', { group: 'Cycle de vie' }),
            f('update_date', 'Dernière mise à jour', 'date', { group: 'Cycle de vie' }),
            f('next_update', 'Prochaine mise à jour', 'date', { group: 'Cycle de vie' }),
            f('patching_group', 'Groupe de patch', 'text', { group: 'Cycle de vie' }),
            f('paching_frequency', 'Fréquence de patch (jours)', 'number', { group: 'Cycle de vie' }),
        ],
    },
    {
        key: 'storage_device', label: 'Stockage', plural: 'Stockages', layer: 'physique', icon: 'Container', color: '#475569',
        mercator: 'storage_devices',
        fields: [f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('vendor', 'Constructeur', 'text'), f('product', 'Modèle', 'text'), f('version', 'Version', 'text'), f('address_ip', 'Adresse IP', 'text')],
    },
    {
        key: 'router', label: 'Routeur', plural: 'Routeurs', layer: 'physique', icon: 'Router', color: '#475569',
        mercator: 'physical_routers',
        fields: [f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('vendor', 'Constructeur', 'text'), f('product', 'Modèle', 'text'), f('version', 'Version', 'text')],
    },
    {
        key: 'security_device', label: 'Équipement de sécurité', plural: 'Équipements de sécurité', layer: 'physique', icon: 'ShieldCheck', color: '#475569',
        mercator: 'physical_security_devices',
        fields: [f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('address_ip', 'Adresse IP', 'text'), f('attributes', 'Étiquettes', 'text')],
    },
    {
        key: 'peripheral', label: 'Périphérique', plural: 'Périphériques', layer: 'physique', icon: 'Printer', color: '#64748b',
        mercator: 'peripherals',
        fields: [
            f('description', 'Description', 'html'), f('type', 'Type', 'text'), f('vendor', 'Constructeur', 'text'),
            f('product', 'Modèle', 'text'), f('version', 'Version', 'text'), f('responsible', 'Responsable', 'person'), f('address_ip', 'Adresse IP', 'text'),
        ],
    },
];

/**
 * Relations. `from`/`to` = types autorisés. `dependency` indique le sens de
 * dépendance utilisé par l'analyse d'impact : 'from' = la source dépend de la
 * cible (ex. une application dépend du serveur qui l'héberge).
 */
const APP_LIKE = ['application', 'service', 'module', 'database'];
const LOCATED = ['physical_server', 'storage_device', 'router', 'security_device', 'peripheral', 'bay', 'building'];
const RELATIONS = [
    { kind: 'bloc',        label: 'Bloc applicatif',        inverse: 'Applications du bloc',      from: ['application'], to: ['block'], single: true },
    { kind: 'entite_resp', label: 'Entité responsable',     inverse: 'Responsable de',            from: ['application', 'database'], to: ['entity'], single: true },
    { kind: 'utilise_par', label: 'Entités utilisatrices',  inverse: 'Applications utilisées',    from: ['application', 'database', 'module'], to: ['entity'] },
    { kind: 'expose',      label: 'Services applicatifs',   inverse: 'Application',               from: ['application'], to: ['service'] },
    { kind: 'compose',     label: 'Modules',                inverse: 'Services',                  from: ['service'], to: ['module'] },
    { kind: 'remplacee_par', label: 'Remplacée par', inverse: 'Remplace', from: ['application'], to: ['application'], single: true },
    { kind: 'ecosysteme',  label: "Fait partie de l'écosystème", inverse: "Composants de l'écosystème", from: ['application'], to: ['application'], single: true, dependency: 'to' },
    { kind: 'utilise_bdd', label: 'Bases de données',       inverse: 'Applications',              from: ['application'], to: ['database'], dependency: 'from' },
    { kind: 'heberge_sur', label: 'Hébergée sur',           inverse: 'Héberge',                   from: ['application', 'database'], to: ['logical_server', 'physical_server'], dependency: 'from' },
    { kind: 'virtualise',  label: 'S\'exécute sur',          inverse: 'Serveurs logiques',         from: ['logical_server'], to: ['physical_server'], dependency: 'from' },
    { kind: 'membre_de',   label: 'Cluster',                inverse: 'Membres',                   from: ['logical_server', 'physical_server'], to: ['cluster'], dependency: 'both' },
    { kind: 'certificat',  label: 'Certificats',            inverse: 'Utilisé par',               from: ['application', 'logical_server'], to: ['certificate'], dependency: 'from' },
    { kind: 'domaine',     label: 'Domaine AD',             inverse: 'Serveurs',                  from: ['logical_server', 'peripheral'], to: ['domain'], single: true },
    { kind: 'zone_admin',  label: 'Forêt / annuaire',       inverse: 'Domaines',                  from: ['domain', 'annuaire'], to: ['forest_ad'] },
    { kind: 'localise',    label: 'Localisation',           inverse: 'Contient',                  from: LOCATED, to: ['site', 'building', 'bay'], single: true, dependency: 'from' },
    { kind: 'vlan',        label: 'VLAN',                   inverse: 'Sous-réseaux',              from: ['subnetwork'], to: ['vlan'], single: true },
    { kind: 'reseau',      label: 'Sous-réseau',            inverse: 'Équipements',               from: ['logical_server', 'physical_server', 'peripheral', 'security_device', 'storage_device'], to: ['subnetwork'] },
    { kind: 'parent',      label: 'Rattaché à',             inverse: 'Composé de',                from: ['entity', 'subnetwork', 'building', 'site'], to: ['entity', 'subnetwork', 'building', 'site'], single: true },
    {
        kind: 'flux', label: 'Flux sortants', inverse: 'Flux entrants', from: [...APP_LIKE, 'entity', 'annuaire'], to: [...APP_LIKE, 'entity', 'annuaire'], dependency: 'to', isFlow: true,
        fields: [
            f('name', 'Intitulé du flux', 'text'),
            f('description', 'Description', 'textarea'),
            f('nature', 'Nature des données', 'text'),
            f('protocol', 'Protocole / technologie', 'select', { options: ['HTTPS / API REST', 'SOAP', 'SFTP', 'FTP', 'SMB (partage)', 'Base à base (SQL)', 'Fichier plat', 'Email', 'LDAP', 'Manuel'], allowFree: true }),
            f('frequency', 'Fréquence', 'select', { options: ['Temps réel', 'Quotidien', 'Hebdomadaire', 'Mensuel', 'À la demande', 'Annuel'], allowFree: true }),
            f('crypted', 'Chiffré', 'bool'),
            f('bidirectional', 'Bidirectionnel', 'bool'),
        ],
    },
];

const TYPE_MAP = Object.fromEntries(TYPES.map((t) => [t.key, t]));
const REL_MAP = Object.fromEntries(RELATIONS.map((r) => [r.kind, r]));

/** Critères de complétude d'une fiche application (utilisés pour le score et les relances). */
const APP_COMPLETENESS = [
    { key: 'description', label: 'Description', test: (o) => !!stripHtml(o.attrs.description) },
    { key: 'responsible', label: 'Responsable technique', test: (o) => !!o.attrs.responsible },
    { key: 'functional_referent', label: 'Référent fonctionnel', test: (o) => !!o.attrs.functional_referent },
    { key: 'editor', label: 'Éditeur', test: (o) => !!o.attrs.editor },
    { key: 'type', label: 'Hébergement', test: (o) => !!o.attrs.type },
    { key: 'dict', label: 'Besoins DICT', test: (o) => ['c', 'i', 'a', 't'].every((k) => Number(o.attrs['security_need_' + k]) > 0) },
    { key: 'bloc', label: 'Bloc applicatif', test: (o, rels) => rels.has('bloc') },
    { key: 'entite_resp', label: 'Entité responsable', test: (o, rels) => rels.has('entite_resp') },
    { key: 'utilise_par', label: 'Entités utilisatrices', test: (o, rels) => rels.has('utilise_par') },
    { key: 'hebergement', label: 'Hébergement technique (serveur ou SaaS)', test: (o, rels) => rels.has('heberge_sur') || /saas/i.test(o.attrs.type || '') },
    { key: 'cdp', label: 'Chef de projet (MagApp)', test: (o) => !!o.cdp },
    { key: 'documents', label: 'Au moins un document / schéma', test: (o) => o.nb_docs > 0 },
];

function stripHtml(s) { return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim(); }

module.exports = { LAYERS, LEVELS, TYPES, TYPE_MAP, RELATIONS, REL_MAP, APP_COMPLETENESS, stripHtml };
