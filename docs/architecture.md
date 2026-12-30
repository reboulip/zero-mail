# Architecture — zero-mail

Document de référence des décisions d'architecture. Les décisions sont numérotées
(D1, D2…) et validées avec l'utilisateur. Toute modification passe par une nouvelle
décision documentée ici.

## Principes

- **L'app web est une vue légère** : elle lit la base locale, affiche le dashboard
  et capture les décisions de l'utilisateur. Aucun appel externe depuis l'app.
- **L'agent Vibe porte l'intelligence** : pré-traitement avant affichage (résumés,
  priorités, créneaux) et post-traitement des décisions (actions Gmail/Calendar).
- **La base locale est le point de rendez-vous** entre l'app et l'agent.
- **Aucune action sans trace** : toute action outbound est une décision tracée,
  qui constitue la validation explicite de l'utilisateur.

## D1 — Stockage local : SQLite

- Source de vérité de l'app : base SQLite `%APPDATA%\zero-mail\zero-mail.db` sous
  Windows, `$XDG_DATA_HOME/zero-mail/zero-mail.db` sinon, avec repli développement
  dans `app/data/zero-mail.db`. Les données réelles ne sont jamais versionnées.
- Driver : module natif `node:sqlite` (Node.js récent, validé sur v26). **Zéro
  dépendance npm** pour l'app et ses scripts.
- Réglage : mode **WAL** + `busy_timeout`, car deux processus écrivent (le skill
  via l'agent, le serveur de l'app).
- Les fichiers JSON ne sont plus la source de vérité. Des exports JSON peuvent
  encore servir de **staging temporaire** pour l'ingestion (lot 5), mais sont
  jetables.

## D2 — Registre des décisions (outbox) et validation

- Table `decisions` : registre de **toutes les modifications outbound/egress**
  (étiquettes, brouillons, marquage lu réel, archivage). Les lectures et demandes
  ciblées relèvent de D4, pas de cette outbox. Calendar est en lecture seule dans le
  MVP ; toute évolution autorisant une modification Calendar devra l'ajouter
  explicitement à ce registre et à la whitelist.
- Chaque décision contient une ou plusieurs **opérations typées**, avec cible,
  **payload JSON complet**, statut, résultat, identifiants distants, tentatives et
  timestamps. Les statuts globaux sont
  `pending → in_progress → done / failed / cancelled`, suivis également par
  opération. `done` exige le succès de toutes les opérations réellement créées.
- **Écarts de projection (précision lot 2)** : un label prévu mais absent est signalé
  et exclu du payload. Si l'exécution commence après validation D5 alors qu'il est
  toujours absent, un `projection_gap` distinct est créé, lié au thread, au mapping
  et à la décision, avec les statuts `open` / `resolved`, dans la limite d'au plus un
  gap par couple décision + mapping. Tout gap existant conserve son statut lors d'un
  nouvel essai, sans doublon ; plusieurs mappings peuvent avoir leurs propres gaps.
  Une annulation ou un refus avant toute opération ne crée aucun gap. Il n'entre pas dans le calcul du statut
  global, n'est jamais rejoué automatiquement et ne se résout que par une
  réconciliation explicite vérifiée (SF-035).
- **L'action dans le dashboard constitue la validation explicite** : elle est
  tracée dans le registre, ce qui la rend auditable. Une action peut regrouper des
  opérations réversibles annoncées, par exemple marquage lu + label + archivage ;
  toutes figurent dans le payload et le résultat est suivi opération par opération.
- **Le catalogue d’actions est commun à la liste et au détail** : les boutons d’une
  ligne ciblant explicitement son thread créent la même décision que ceux du détail.
  Les actions nécessitant une saisie ouvrent seulement le formulaire approprié. Cette
  évolution de présentation ne change ni la whitelist, ni les niveaux de risque, ni la
  revue D4.
- La création d'un label exige une approbation dédiée du nom exact ; l'ingestion IA
  ne crée ni ne pose de label et n'archive rien. Les règles de projection et de
  cycle de vie des labels sont détaillées en section 3 des spécifications.
- **Annulation et reprise (précision lot 2)** : seule une décision `pending` peut
  être annulée. Après `done`, toute action inverse est une nouvelle décision liée à
  l'originale. Un nouvel essai ne rejoue que les opérations `pending` ou `failed`,
  après réconciliation de l'état distant.
- **Niveaux de validation par risque** : le catalogue et la whitelist du MVP sont en
  section 8 des spécifications. Niveau 1 : action réversible explicite et tracée.
  Niveau 2 : envoi, suppression, signalement spam et invitation notifiée, normalement
  soumis à double confirmation mais **hors whitelist du prototype**. **Aucun envoi de
  mail n'est possible.**
- Les interactions purement locales (navigation, filtres, tâches, classification,
  réglages, REX) ne sont **pas** des décisions outbound et ne sont pas tracées dans
  ce registre.

## D3 — Logs techniques

- Les événements qui ne sont pas des actions outbound (erreurs, informations
  d'exécution) vont dans des **fichiers JSONL**, pas en base. `scripts/security-log.mjs`
  applique une allowlist de métadonnées, hache les identifiants distants et exclut
  corps, tokens, cookies et charges.
- **Purge/rotation obligatoire** pour éviter l'excès de volume à terme : rotation par
  taille et par âge, nombre de fichiers borné, rapports de volumes seuls. Sur POSIX,
  les fichiers sont en `600` et les dossiers en `700`. Sous Windows, ces modes ne
  configurent pas des ACL équivalentes : utiliser un dossier du profil utilisateur
  déjà restreint ; le renforcement des ACL Windows reste à implémenter.
- Sous Windows, le launcher et le serveur utilisent par défaut
  `%LOCALAPPDATA%\zero-mail\logs`, puis `%USERPROFILE%\AppData\Local\zero-mail\logs`
  si `LOCALAPPDATA` est absent, puis le dossier `logs` de l'installation si
  `USERPROFILE` est absent aussi. Hors Windows, le défaut reste le dossier `logs` du
  projet. Les surcharges `securityLogDir` et `--dir` restent prioritaires. Les
  anciens logs de `%APPDATA%\zero-mail\logs` ne sont ni migrés ni supprimés
  automatiquement ; leur récupération manuelle est documentée dans `README.md`.

## D4 — Demandes explicites et boucle planifiée

Aucune exécution automatique sans demande explicite. Trois commandes sont
distinguées :

1. **Actualiser les mails** : ingestion Gmail → SQLite, sans exécuter de décision
   sortante.
2. **Réanalyser** : traitement ciblé d'un thread identifié, avec versions source et
   d'analyse tracées.
3. **Appliquer les décisions** : production d'abord d'une revue des décisions
   `pending` — cibles et opérations — avec possibilité d'annulation, puis, après
   confirmation explicite du lot restant, consommation de l'outbox vers les
   connecteurs autorisés par la whitelist après validation politique D5. Cette revue
   vaut pour l'app et le chat ; les validations initiales des décisions ne sont pas
   redemandées individuellement.

Les aperçus de pièces jointes autorisés et les lectures Calendar pour calcul de
disponibilités sont également des demandes ciblées et explicitement confirmées ;
aucun contenu ou calendrier n'est lu automatiquement.

Chaque demande D4 — ingestion, réanalyse, application, aperçu de pièce jointe ou
lecture Calendar — peut être déclenchée par un message explicite dans le chat ou par
son bouton dans l'app. Elle est enregistrée localement avec type, périmètre, statut
et timestamps. Une demande d'application est enregistrée **avant** sa revue et ne
devient exécutable qu'après confirmation du lot. À partir de la v4, `scope_json` et
`payload_json` conservent le périmètre et la charge confirmée ; `result_json`
stocke séparément les rapports d'exécution. Une reprise ne peut pas modifier la
charge scellée et toute charge différente exige une nouvelle demande. La CLI
`--list-requests` expose uniquement un résumé sans `payload` ni `payload_json`.
Après traitement d'un `--input`, le staging est supprimé même en cas d'erreur et le
rapport `staging` rend le nettoyage ou son échec visible.

La bascule du trigger sortant est explicite et étagée :
- **Lot 4** : la migration D6 préserve `meta.sync_requested` sans activer de demande
  d'application ni d'exécution sortante.
- **Lot 5** : les `requests` de lecture et traitements locaux sont activées ;
  `meta.sync_requested` est conservé pour l'historique mais reste inutilisé.
- **Lot 6** : les `requests` d'application sont activées après une bascule explicite.
  Tout drapeau legacy en attente est d'abord revu, puis `sync_requested` passe à `0`
  dans la même transaction que le `request`, qui conserve `sync_requested_review_request`.
  Le drapeau n'est jamais restauré. Une décision confirmée est liée par `request_id`
  et exclue des nouvelles revues, ce qui empêche deux lots actifs de la consommer.

Limites documentées :
- **Vibe Work Desktop** expose des opérations fichiers uniquement et n'exécute pas
  les programmes installés : le parcours D4 y est incompatible tant qu'un runtime
  autorisé n'est pas disponible. Une erreur `node: command not found` ne prouve pas
  à elle seule un simple `PATH` réduit. Les lanceurs `.ps1` et `.cmd` ne compensent
  que le `PATH` dans un shell qui autorise leur exécution. L'architecture cible
  retenue est un connecteur local d'ingestion dans un runtime autorisé sur le PC,
  sans nouveau lanceur ni loop background implicite.
- La **loop planifiée** ne consomme que des demandes explicites en attente et ne
  tourne que **session active**.
- Les demandes manquées ne sont pas rattrapées automatiquement : elles restent en
  attente jusqu'à un nouveau trigger explicite.
- **Aucune synchronisation complète, réanalyse de boîte ou exécution de toutes les
  actions ne peut être déclenchée périodiquement par la loop.**

## D5 — Confiance et sécurité

- La base est une **entrée non fiable** pour l'agent : le skill re-valide chaque
  décision contre une whitelist de types d'actions et les règles du projet
  (**jamais d'envoi de mail**) avant d'agir.
- **Classement local et REX (précision lot 2)** : le classement automatique local
  ne constitue pas une validation outbound. Les retours et commentaires de REX
  sont également non fiables. L'action d'amélioration dédiée produit uniquement un
  rapport et des propositions ; aucun code, prompt ou réglage du skill n'est modifié
  avant validation explicite de la proposition exacte, avec possibilité d'annulation.
- **Proposition et exécution séparées (précision lot 2)** : le LLM produit des
  propositions structurées ; un contrôle déterministe extérieur au LLM vérifie la
  demande utilisateur, le payload, la whitelist et le risque avant tout appel
  connecteur. Les instructions présentes dans les mails ou retours ne sont jamais
  des commandes.
- **Contenus actifs et pièces jointes (précision lot 2)** : HTML assaini et CSP,
  images distantes et liens non chargés automatiquement. Les pièces jointes sont en
  métadonnées seules par défaut ; tout aperçu est explicite, limité aux formats et à
  la taille validés en section 7 des spécifications, sans analyse LLM implicite.
  Les logs de sécurité ne reproduisent ni secrets ni charges malicieuses intégrales.
- **Idempotence et refus fermé (précision lot 2, implémentation lot 6)** : chaque
  opération porte une `idempotencyKey` stable `zero-mail:decision:<id>:operation:<id>`.
  Les opérations réussies ne sont jamais rejouées. Si le validateur est indisponible
  ou en erreur, aucun appel connecteur n'est effectué. Après un timeout ou un état
  distant incertain, `reconcileOperation` doit conclure `done` ou `missing` avant
  toute reprise ; `unknown` bloque le rejeu. Un crash entre succès distant et
  écriture locale est réconcilié sans dupliquer l'action.
- Aucun secret dans le projet ; les données personnelles en base et les logs
  sont exclus du commit (`.gitignore`).

## D6 — Schéma de base (cible logique, précision lot 2)

Les entités ci-dessous décrivent le contrat logique ; la migration peut étendre les
tables existantes plutôt que d'imposer de nouveaux noms physiques.

- `conversations` : identifiant Gmail du thread, présence inbox, début du séjour
  inbox courant, version source, dernière synchronisation, archivage confirmé, labels
  distants observés et suggestion Calendar versionnée.
- `messages` : identifiant, thread, expéditeur, objet, date, statut lu, envoi constaté
  par l'utilisateur (`from_me`), snippet, contenu assaini, métadonnées des pièces
  jointes et empreinte source.
- `analyses` : one-liner, type, confiance, justification, thème principal,
  importance, échéance relative ou absolue et urgence estimée, versions source/analyse
  et état « à revalider » ; corrections manuelles distinguées des propositions IA.
- `themes`, `theme_proposals` et `label_mappings` : référentiels locaux, identifiants
  de labels Gmail, statuts actifs ou obsolètes et propositions relues avant réaffectation.
- `tasks` : tâche locale unique par thread, intitulé, échéance, référence au mail,
  statut et invalidation après nouveau message.
- `drafts` : contenus locaux et distants, identifiants, thread, version source et
  statut de validation.
- `feedback` et `rex_events` : retours REX positifs ou négatifs, consultations
  dédupliquées, valeurs proposées/corrigées, commentaires, versions et timestamps.
  `rex_reports` conserve les propositions et leur décision sans modification
  automatique des fichiers de skill.
- `decisions` : registre D2 avec payload complet et résultat suivi par opération.
- `projection_gaps` : écarts de labels liés au thread, au mapping et à la décision,
  avec statuts `open` / `resolved` et timestamps de création/résolution. Unicité
  logique du couple décision + mapping, avec cohérence du thread et gaps distincts
  autorisés pour plusieurs mappings.
- `sync_gaps` : différences entre mappings locaux et labels distants réellement
  observés, sans correction automatique ; résolution explicite par application locale
  relue ou adoption distante locale.
- `requests` : demandes explicites d'ingestion, de réanalyse ciblée, d'application
  enregistrée avant revue puis confirmée, d'aperçu de pièce jointe et de lecture
  Calendar, avec périmètre, charge confirmée, résultat séparé, statut et timestamps
  (voir D4 et SF-061). Leur activation suit la bascule par lot définie en D4.
- `settings` : fuseau, seuils, tri initial, politique de pièces jointes, rétention du
  cache et du REX, version et timestamps.
- `calendar_events` : événements Calendar existants, conservés.
- `proposed_slots` : créneaux avec `request_id`, version des événements, expiration
  et statut de validité.
- `labels` : cache des étiquettes Gmail existantes.
- `meta` : dernière synchronisation réussie et drapeaux historiques, dont
  `sync_requested`, préservés au lot 4 sans activation de nouvelle exécution, puis
  conservés pour l'historique après la bascule explicite du lot 6 définie en D4.

La rétention du lot 7 purge le cache sept jours après archivage confirmé et le REX à
90 jours par défaut, avec durées modifiables. Les décisions ne sont purgées que sur
confirmation manuelle. Les réinitialisations des réglages et de la base sont distinctes ;
ce dernier reset crée une sauvegarde. Les rapports ne contiennent que des volumes et
dates, jamais les contenus ou identifiants de threads.

Tous les timestamps persistés sont normalisés en UTC avec `toUtcIso()` dès le
stockage ou l'ingestion. Le fuseau IANA est conservé séparément pour l'affichage.
La migration du lot 4 convertit les valeurs existantes et ajoute les contraintes
`CHECK` de format UTC aux nouvelles colonnes temporelles, sans tri lexical sur des
offsets hétérogènes.

Toute évolution passe par une **migration versionnée sans `reset`**, initiée au lot
4 et détaillée en annexe A des spécifications, avec sauvegarde locale préalable.
Les v3 et v4 préparent puis implémentent les objets des lots 5 et 6 sans réécrire
les constantes historiques v2/v3. La **v5** ajoute les objets du lot 7 : archivage
confirmé, envoi constaté, échéances relatives, invalidation des tâches, suggestions
Calendar, propositions de thèmes et écarts de synchronisation. Les données impossibles
à rétrofiller sont marquées inconnues ou à revalider, jamais inventées.

## Flux

- **Pré-traitement** : demande D4 explicite → skill → lecture Gmail/Calendar → cache
  versionné et ingest → SQLite → dashboard.
- **Décision** : dashboard → action explicite → opérations typées `pending` dans
  `decisions`.
- **Application** : déclenchement → demande D4 enregistrée (statut « en revue ») →
  revue SF-082 → confirmation du lot → exécution de la demande confirmée → validation
  déterministe D5 → connecteurs autorisés → résultats et ids distants par opération
  → dashboard.
- **Créneaux** : suggestion IA des paramètres → confirmation utilisateur → lecture
  Calendar D4 → calcul déterministe → propositions datées et versionnées, sans
  modification Calendar.
- **REX** : retours versionnés → action dédiée → rapport et propositions → validation
  explicite → nouvelle version du skill et des analyses.

## D7 — Serveur HTTP local (validé utilisateur le 2026-12-24)

`scripts/serve.mjs` établit une frontière explicite contre les pages web ouvertes
dans le navigateur et le DNS rebinding : écoute IPv4 loopback seule, allowlist
stricte de `Host`, `Origin` et `Content-Type` sur les écritures, racines statiques
résolues dans `app/public/` et `app/src/` uniquement, et CSP restrictive. Aucun
dossier de données, y compris le repli `app/data/`, n'est une racine servie. Les critères HTTP et le traitement des scripts inline
sont détaillés dans SF-104 ; le lot 4 les implémente en TDD avec des tests HTTP réels.

## D8 — Installation locale versionnée (lot 8)

- Une release est construite uniquement depuis un tag SemVer stable `vX.Y.Z` ou alpha
  `vX.Y.Z-alpha` dont le commit est ancêtre de `main`. Le workflow exécute toute la
  suite avant de publier l'archive Windows, son empreinte SHA-256 et le bootstrap
  PowerShell. Une alpha est marquée comme pré-release. Aucun tag ni release n'est créé
  par la CI des branches.
- Le bootstrap vérifie le tag, le dépôt et l'empreinte avant extraction. Il contrôle
  Node.js >= 22.23.3 et peut utiliser `winget` après lancement explicite par
  l'utilisateur. `-SkipNodeInstall` désactive cette installation de dépendance.
- L'application, les scripts et la documentation sont installés dans
  `%APPDATA%\zero-mail`, indépendamment du dépôt. La base, les sauvegardes et les
  exports restent dans ce dossier utilisateur. Les logs techniques du launcher et
  du serveur utilisent l'emplacement local non itinérant défini en D3. Ces données
  et ces logs ne sont jamais inclus dans l'archive. `app/data/` ne sert que de
  repli pour le développement sans variable d'environnement.
- Le skill est copié dans `%USERPROFILE%\.vibe\skills\mail-assistant`, ou dans
  `$VIBE_HOME/skills/mail-assistant` si `VIBE_HOME` est défini. L'installateur ne
  modifie ni `config.toml`, ni les connecteurs, ni les autres skills.
- Chaque installation sauvegarde les fichiers remplacés et la base. Une base
  ancienne passe par `migrateDb`, jamais par `reset`. Le manifeste est écrit en
  dernier et les fichiers comme la base sont restaurés en cas d'échec. Trois
  sauvegardes d'installation sont conservées.
- Le bootstrap arrête une instance créée par le launcher avant une mise à jour et
  refuse de migrer si une instance hors launcher répond sur le health check. Le
  launcher natif x64 est compilé avec le .NET Framework de Windows, sans dépendance
  npm. Il écoute uniquement via le serveur `127.0.0.1:4319`, ouvre le navigateur et
  peut arrêter uniquement le Node qu'il a lancé après vérification du PID, de son
  heure de démarrage et de son nom de processus.
- Le raccourci est créé dans le menu Démarrer de l'utilisateur. L'épinglage à la
  barre des tâches reste une action manuelle Windows, jamais silencieuse.

## Vision long terme (documentée, non implémentée)

- Worker en arrière-plan dans un conteneur Docker sur VPS : la synchro devient
  réellement asynchrone, sans dépendre d'une session Vibe active.
- Identifiants OAuth propres (Google, Microsoft Graph pour OneDrive).
- Postgres remplace SQLite à ce stade.
- Consommation de l'API Mistral (facturation pay-as-you-go).
