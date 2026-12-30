# Spécifications fonctionnelles — zero-mail

Document co-construit pour le lot 2. Il sert de référentiel aux lots 3 à 7 et
décrit également les évolutions attendues du skill et de la couche data. La
répartition des vérifications par lot est précisée en annexe B.

**Acceptation globale : référentiel validé par l'utilisateur après revues de cohérence.**

Les preuves datées et les commandes associées sont consignées dans `docs/preuves-lot-4.md`
à `docs/preuves-lot-7.md`. Les cases non cochées font l'objet d'une limite de validation
explicite dans `docs/preuves-lot-7.md`.

Les cases à cocher représentent les **vérifications fonctionnelles** à effectuer
lors des lots ultérieurs. Elles ne sont pas cochées lors de la validation des
spécifications. Chaque section porte un statut de validation explicite.

## Section 1 — Périmètre, vocabulaire et cycle de vie

**Statut : validée par l'utilisateur.**

### Principes directeurs

- La consultation et l'analyse IA **ne modifient jamais Gmail**.
- Seule une **action explicite dans l'app** peut créer une décision sortante.
- Une action peut regrouper plusieurs opérations réversibles — par exemple
  **marquer lu + appliquer un label + archiver** — toutes présentes dans le
  payload et tracées.
- L'ingestion IA ne pose **ni label, ni archivage, ni brouillon**.
- L'application d'un label existant peut être implicite à une action dans l'app,
  sans réapprobation ; **la création d'un label exige une approbation dédiée**.
- **Aucun envoi de mail** n'est possible depuis le prototype.

### 1.1 Périmètre et unité de traitement

- [x] **SF-001 — Inbox complète.** Sont « à traiter » toutes les conversations
  présentes dans Gmail `in:inbox`, lues ou non lues. Les conversations archivées
  sont exclues.
  **Critère :** avec une conversation lue dans l'inbox, une non lue dans l'inbox
  et une archivée, seules les deux premières apparaissent.

- [x] **SF-002 — Conversation.** La liste, la classification, le cache et les
  actions portent sur la conversation Gmail ; ses messages restent consultables
  dans le détail. Tout nouveau message invalide les analyses de conversation
  potentiellement obsolètes : one-liner, type, confiance et justification, thème
  principal, importance, échéances et urgences déclarées ou estimées, brouillon,
  suggestion de tâche et paramètres Calendar. Les corrections manuelles sont
  préservées et seulement marquées « à revalider » lorsqu'elles sont concernées.
  Cette invalidation ne modifie pas rétroactivement une demande D4 déjà confirmée :
  celle-ci conserve son payload et sa version ; une nouvelle analyse nécessite une
  nouvelle demande.
  **Critère :** l'ajout d'une réponse à un thread analysé marque chacune de ces
  analyses comme « à revalider », sans perdre l'historique ni écraser une
  correction manuelle ; le payload d'une demande déjà confirmée reste inchangé.

- [x] **SF-003 — Distinction des informations.** Le **type**, l'**avancement du
  traitement local** et le **statut des décisions sortantes** sont distincts.
  **Critère :** une conversation peut être « Réponse attendue », avoir un
  brouillon prêt et une décision d'archivage en échec sans être déclarée traitée.

Les quatre types sont : **À lire**, **Action à faire**, **Réponse attendue** et
**Inclassable**. Une conversation n'est « traitée » qu'une fois son archivage
Gmail effectivement constaté.

### 1.2 Transitions du cycle de vie

- [x] **SF-004 — Consultation sans effet.** Ouvrir une conversation ou lancer une
  analyse ne change ni son statut lu, ni ses labels, ni son archivage.
  **Critère :** après ouverture et actualisation entrante, ses propriétés Gmail
  sont inchangées.

- [x] **SF-005 — À lire.** L'action manuelle **« Marquer comme lu »** crée une
  décision à opérations multiples : **« marquer lu + archiver »**, avec les labels
  annoncés par SF-035.
  **Critère :** avant « Appliquer les décisions », Gmail est inchangé ; après
  succès, la conversation est lue, archivée, dotée des labels appliqués et absente
  de l'inbox ; après échec, elle reste à traiter avec l'échec visible et
  réessayable.

- [x] **SF-006 — Création d'une tâche locale.** Pour une **Action à faire**,
  « Créer une tâche » enregistre localement l'intitulé, l'échéance et la
  référence à la conversation. Cela ne modifie pas Gmail et n'archive pas le mail.
  **Critère :** la tâche retrouve le bon thread et ses champs ; la conversation
  reste dans l'inbox sans décision sortante créée par la seule création de tâche.

- [x] **SF-007 — Action faite.** « Action faite » est disponible avec ou sans
  tâche locale préalable. S'il existe une tâche, elle est terminée ; une décision
  d'archivage de la conversation est créée.
  **Critère :** si l'archivage échoue, la tâche reste terminée mais la
  conversation reste à traiter, avec une décision en échec traçable et
  réessayable.

- [x] **SF-008 — Brouillon de réponse.** « Rédiger un brouillon » produit une
  proposition à partir d'une instruction courte. Seule la validation du contenu
  exact crée la décision de création du brouillon Gmail.
  **Critère :** avant validation, aucun brouillon distant n'existe ; après
  création, la conversation reste dans l'inbox avec l'état **« brouillon prêt »**.
  L'app ne l'envoie jamais et ne l'archive pas.

- [x] **SF-009 — Réponse manuelle dans Gmail.** « Je réponds dans Gmail »
  applique le label dédié via une décision traçée, sans seconde approbation si le
  label existe déjà.
  **Critère :** le payload contient le thread et l'identifiant du label ; après
  succès, le label est posé mais la conversation reste dans l'inbox. Si le label
  n'existe pas, sa création nécessite d'abord une approbation dédiée.

- [x] **SF-010 — Après envoi externe.** Après envoi manuel dans Gmail, l'action
  explicite **« Envoyé et archiver »** crée la décision d'archivage. La
  synchronisation peut détecter l'envoi pour proposer cette action, sans
  l'exécuter automatiquement.
  **Critère :** tant que l'utilisateur n'a pas cliqué, aucun archivage n'est
  déclenché ; après clic et succès, la conversation quitte l'inbox.

### 1.3 Synchronisation et traçabilité

Trois commandes explicites sont distinguées :

- **Actualiser les mails** : Gmail → SQLite, sans appliquer de labels, d'archives
  ou de décisions sortantes.
- **Réanalyser** : analyse ciblée d'un thread, sans modification sortante.
- **Appliquer les décisions** : revue puis confirmation du lot avant exécution des
  opérations autorisées par la whitelist.

- [x] **SF-011 — Indépendance des commandes.** Une actualisation entrante
  n'exécute aucune décision sortante.
  **Critère :** une décision en attente reste inchangée après « Actualiser les
  mails » et n'est consommée qu'après la revue et la confirmation SF-082 via
  « Appliquer les décisions ».

- [x] **SF-012 — Opérations implicites traçables.** Lorsqu'une action implique un
  label existant, cette implication est annoncée dans l'interface et incluse dans
  la même décision.
  **Critère :** le registre permet de retrouver le thread, le label et toutes les
  opérations demandées. Le résultat est enregistré opération par opération pour
  gérer les échecs partiels sans dupliquer ceux qui ont réussi.

## Section 2 — Consultation de la boîte de réception

**Statut : validée par l'utilisateur.**

### 2.1 Vues et compteurs

- [x] **SF-013 — Vues.** Une vue globale **« À traiter »** regroupe toute l'inbox ;
  quatre vues dédiées correspondent à **À lire**, **Action à faire**, **Réponse
  attendue** et **Inclassable**.
  **Critère :** le total global égale la somme des quatre types ; une conversation
  n'apparaît que dans la vue de son type et dans la vue globale.

- [x] **SF-014 — Compteurs.** Les onglets affichent le total non filtré de chaque
  type ; l'en-tête de liste affiche le nombre de conversations correspondant aux
  filtres actifs, y compris hors page visible.
  **Critère :** avec plus de conversations que la taille d'une page, le compteur
  affiche le total complet et reste distinct des totaux des onglets.

### 2.2 Liste et détail

- [x] **SF-015 — Ligne de conversation.** Chaque ligne présente : objet,
  expéditeur, date du dernier message, one-liner ou état d'analyse, type, thème
  principal, lu/non lu, indicateurs d'urgence et d'ancienneté, état de traitement
  ou de décision, présence de pièces jointes.
  **Critère :** chaque information est présente ou possède un état explicite
  « indisponible » ; une analyse absente n'est jamais présentée comme un résumé
  vide.

- [x] **SF-016 — Détail de la conversation.** Les messages sont affichés
  chronologiquement, du plus ancien au plus récent, avec le dernier mis en
  évidence. L'en-tête porte les analyses de la conversation ; chaque message donne
  accès à ses métadonnées, son contenu et ses pièces jointes selon la politique de
  sécurité.
  **Critère :** les quatre niveaux d'information sont accessibles sans quitter
  l'app, sauf ouverture externe d'une pièce jointe ; un nouveau message apparaît
  en fin de thread et déclenche SF-002.

### 2.3 Filtres, recherche, tri et groupements

- [x] **SF-017 — Filtres combinables.** Les filtres disponibles sont : type,
  lu/non lu, thème principal, expéditeur, urgence/ancienneté, état de traitement ou
  de décision et écart de projection ouvert. Ils sont combinables, visibles et
  réinitialisables.
  **Critère :** la combinaison « type + non lu + thème » ne retourne que les
  conversations correspondant aux trois critères ; une action réinitialise tous
  les filtres.

- [x] **SF-018 — Recherche locale dans le MVP.** La recherche porte sur
  l'expéditeur, l'objet, le résumé et le contenu réellement stocké dans SQLite.
  Elle n'interroge pas Gmail directement et affiche son périmètre.
  **Critère :** un terme présent dans une donnée locale est trouvé ; l'interface
  ne présente jamais cette recherche comme exhaustive sur Gmail.

- [x] **SF-019 — Tris et groupements.** Tris disponibles : priorité de traitement,
  date, expéditeur, objet, urgence et ancienneté. Groupements : aucun, thème
  principal, expéditeur, objet normalisé et date.
  **Critère :** chaque groupement est sans doublon ; les conversations sans thème
  apparaissent sous **« Sans thème »** ; le tri et le groupement choisis persistent
  pendant la session.
  **Tri initial :** priorité de traitement, selon les règles chiffrées de la
  section 5.

### 2.4 Fraîcheur et états particuliers

- [x] **SF-020 — Fraîcheur visible.** L'app affiche la dernière actualisation
  entrante réussie, le nombre de décisions en attente ou en échec et, séparément,
  le nombre d'écarts de projection ouverts. Une erreur de synchronisation laisse les
  dernières données locales consultables avec un avertissement.
  **Critère :** après un échec, les anciennes données restent visibles,
  l'avertissement apparaît et la date de dernière réussite ne change pas ; un écart
  de projection ouvert est compté séparément des décisions en échec.

- [x] **SF-021 — États vides distingués.** L'app distingue : inbox vide, aucun
  résultat pour les filtres, analyse en attente ou indisponible, absence de
  conversations inclassables.
  **Critère :** chaque situation affiche un message spécifique ; « aucun résultat »
  propose de réinitialiser les filtres.

- [x] **SF-022 — Actions sur plusieurs conversations hors MVP.** Le MVP ne propose
  que les actions individuelles de la section 1 sur une conversation à la fois.
  Toute action portant sur plusieurs conversations fera l'objet d'une
  spécification supplémentaire avec revue explicite des conversations et des
  opérations. La revue de plusieurs décisions déjà créées individuellement selon
  SF-082 n'est pas une action groupée sur les mails au sens de cette spécification.
  **Critère :** aucune action portant sur plusieurs conversations n'est disponible
  dans le MVP ; une évolution ultérieure possède ses propres critères de validation
  et de traçabilité.

## Section 3 — Classification, thèmes, labels et retour d'expérience

**Statut : validée par l'utilisateur.**

Principe directeur : la projection Gmail est complète en périmètre, mais pas
automatique en exécution. Tant qu'aucune action explicite n'implique un label, le
classement reste uniquement local.

### 3.1 Classement automatique local

- [x] **SF-023 — Classement local automatique.** Lors de l'ingestion ou d'une
  réanalyse, l'IA attribue dans SQLite un type et un thème principal à la
  conversation. Une confiance insuffisante donne **Inclassable**. Cette opération
  ne modifie pas Gmail.
  **Critère :** des conversations de démonstration claires sont classées dans les
  types attendus ; une conversation ambiguë devient Inclassable ; aucun label
  distant n'est modifié.

- [x] **SF-024 — Correction humaine prioritaire.** L'utilisateur peut corriger le
  type ou le thème. Sa correction est conservée et prioritaire sur les
  classifications automatiques lors des synchronisations suivantes. Un nouveau
  message peut demander une revalidation sans écraser silencieusement la correction.
  **Critère :** après correction puis synchronisation, le classement corrigé est
  conservé ; après ajout d'un message, la conversation est marquée « à revalider ».

- [x] **SF-025 — Confiance explicable.** Chaque classification conserve sa
  justification, son niveau de confiance, sa version d'analyse et la version de la
  conversation analysée. Une conversation Inclassable affiche la raison et propose
  **« Ventiler manuellement »** ou **« Réanalyser »**.
  **Critère :** le détail permet de comprendre pourquoi le type a été choisi ;
  aucune conversation Inclassable ne crée de décision sortante automatique.

### 3.2 Thème principal et cycle de vie

- [x] **SF-026 — Thème principal unique.** Une conversation possède au maximum un
  thème principal. L'IA peut lui affecter localement un thème existant ; sans
  affectation, elle appartient au groupe **« Sans thème »**.
  **Critère :** les groupements par thème ne contiennent aucun doublon et le total
  des groupes reste égal au nombre de conversations.

- [x] **SF-027 — Cycle de vie validé.** L'IA ou l'utilisateur peut proposer la
  création, le renommage, la fusion ou la suppression d'un thème. Une vue dédiée
  présente la proposition et les conversations concernées ; rien ne change avant
  validation. Une fusion ou suppression exige une destination ou **« Sans thème »**.
  **Critère :** une proposition en attente n'a aucun effet ; après validation,
  toutes les conversations sont réaffectées et leur nombre total est préservé.

### 3.3 Projection en labels Gmail

- [x] **SF-028 — Périmètre de projection.** Les types, les thèmes principaux et la
  réponse externe dans Gmail possèdent chacun une projection en label, associée à
  un identifiant Gmail dans le mapping local. La classification locale reste la
  source des vues de l'app.
  **Critère :** le mapping permet de retrouver le label correspondant à chaque
  type, thème et au parcours « Je réponds dans Gmail ».

- [x] **SF-029 — Création et application.** La création d'un label absent exige
  l'approbation de son nom exact. L'application d'un label existant est implicite à
  une action explicite dans l'app, annoncée dans l'interface et tracée dans son
  payload. L'ingestion ne l'applique jamais.
  **Critère :** après une simple ingestion, aucun label n'est créé ou posé ; après
  une action concernée, le registre contient le thread, le label, l'opération et
  son résultat.

- [x] **SF-030 — Renommage, fusion et suppression.** Les opérations locales sont
  soumises à un aperçu des conversations et des opérations Gmail nécessaires. Les
  anciens labels distants sont **conservés** et marqués obsolètes localement ;
  aucune suppression de label Gmail n'est prévue dans le MVP. Les retraits
d'anciens labels et les applications de nouveaux labels sont explicitement revus
  et tracés dans le payload de l'action validée.
  **Critère :** après suppression locale d'un thème, ses conversations sont
  réaffectées, l'ancien label distant existe toujours et aucune opération distante
  non validée n'a eu lieu.

- [x] **SF-031 — Écart avec Gmail.** La synchronisation détecte les différences
  entre le mapping local et les labels réellement présents. Elle affiche l'écart
  sans le corriger automatiquement ; l'utilisateur choisit explicitement
  d'appliquer l'état local ou d'adopter l'état distant.
  **Critère :** après retrait manuel d'un label dans Gmail, la synchronisation
  signale l'écart sans le reposer.

**Nommage retenu :** préfixe `ZeroMail/`, avec notamment
`ZeroMail/Réponse dans Gmail`. Le nom exact reste présenté lors de chaque
approbation de création.

### 3.4 Retour d'expérience — REX

- [x] **SF-032 — Signalement d'une erreur.** Un bouton **« Signaler une erreur de
  classement »** permet de corriger le type ou le thème et d'ajouter un commentaire.
  L'enregistrement contient les valeurs proposées et corrigées, le thread, les
  versions concernées et la date.
  **Critère :** le retour est retrouvé en base avec toutes ces informations ; la
  correction locale s'applique, mais toute modification des labels reste une action
  explicite distincte.

- [x] **SF-033 — Retour positif après consultation.** L'absence de correction
  compte comme un retour positif implicite uniquement après affichage du détail
  avec le classement visible et la possibilité de le corriger. La simple présence
  dans l'inbox ou dans une liste ne produit aucun retour. Ce signal alimente le
  REX, sans poser de label.
  **Critère :** une consultation du détail produit au maximum un retour positif par
  conversation et par version de classification ; un affichage en liste seul n'en
  produit aucun.

- [x] **SF-034 — Amélioration du skill sur proposition.** Une action explicite
  analyse les retours et produit un rapport REX avec des changements proposés de
  règles, paramètres ou prompts. Aucun code, prompt ou réglage du skill n'est
  modifié avant validation de la proposition exacte par l'utilisateur. Les
  commentaires de REX sont traités comme des données non fiables.
  **Critère :** avant validation, les fichiers et réglages du skill sont inchangés ;
  un commentaire contenant une instruction malicieuse ne provoque aucune
  modification ; la proposition retenue peut être annulée.

## Section 4 — Parcours fonctionnels par type

**Statut : validée par l'utilisateur.**

### 4.1 Règle commune de projection lors du traitement

Depuis D-17, les lignes et le détail présentent le même catalogue contextuel. Un
bouton de ligne cible explicitement son thread sans ouvrir la conversation ; une
action nécessitant une saisie ouvre le formulaire approprié. Cette présentation ne
crée aucun type d’opération supplémentaire et conserve les validations SF-035 à
SF-043 ainsi que la revue D4.

- [x] **SF-035 — Labels inclus dans les actions de traitement.** Les actions
  **« Marquer comme lu »**, **« Action faite »**, **« Ignorer et archiver »** et
  **« Envoyé et archiver »** affichent les labels de type et de thème principal
  existants qu'elles vont appliquer. Ces opérations sont incluses dans le même
  payload tracé, sans réapprobation séparée. Si un label prévu est absent, il est
  signalé et exclu du payload. Une annulation avant exécution ou un refus D5 avant
  toute opération ne crée aucun gap. Si l'exécution des opérations commence après
  validation D5 alors que le label est toujours absent, aucune opération de label
  n'est ajoutée : un **`projection_gap`** lié au thread, au mapping et à la décision
  est créé avec le statut `open`, dans la limite d'**au plus un gap par couple
  décision + mapping**. Plusieurs labels manquants produisent des gaps distincts ;
  tout gap déjà existant conserve son statut lors d'un nouvel essai, sans création
  de doublon. Les autres opérations peuvent aboutir et le statut
  global suit uniquement leurs résultats selon SF-083. Le gap n'est ni un succès ni
  un échec d'opération et n'est jamais rejoué automatiquement. Sa réconciliation
  explicite comprend, si nécessaire,
  l'approbation de création du label puis une nouvelle décision d'application liée
  au gap ; celui-ci passe à `resolved` uniquement après application distante vérifiée.
  **Critère :** avant validation, l'utilisateur voit les opérations et les labels
  manquants ; une annulation avant exécution ou un refus D5 avant toute opération ne
  laisse aucun gap ; plusieurs labels manquants produisent un gap par mapping et un
  nouvel essai n'en crée aucun supplémentaire ; après application, le statut de la
  décision et les gaps `open` sont visibles séparément, sans rejeu automatique ;
  après réconciliation vérifiée, chaque gap passe à `resolved`. Aucun label absent
  n'est créé silencieusement.

### 4.2 Parcours « À lire »

- [x] **SF-036 — Parcours de bout en bout.** La consultation du détail peut
  produire le retour positif implicite prévu par SF-033. Seul le clic manuel sur
  **« Marquer comme lu »** déclenche la décision à opérations multiples « marquer
  lu + archiver », avec les labels annoncés par SF-035.
  **Critère :** la consultation seule laisse la conversation dans l'inbox ; après
  application réussie de la décision, elle est lue, archivée et sort de la vue à
  traiter ; en cas d'échec, elle y reste avec le statut d'erreur.

### 4.3 Parcours « Action à faire »

- [x] **SF-037 — Tâche locale unique.** L'IA peut préremplir l'intitulé de
  l'action, son échéance et la référence à la conversation. L'utilisateur vérifie
  et modifie ces champs avant de créer **au maximum une tâche locale par
  conversation**. Une tâche existante peut être modifiée localement sans créer de
  doublon.
  **Critère :** deux créations successives aboutissent à une seule tâche liée au
  thread ; les champs modifiés sont conservés ; aucune synchronisation avec une
  to-do externe n'est prévue dans le MVP.

- [x] **SF-038 — Action faite.** « Action faite » termine la tâche éventuelle et
  crée la décision d'archivage prévue par SF-007, avec les labels annoncés par
  SF-035. Sans tâche préalable, seule la décision d'archivage est créée.
  **Critère :** le statut local de la tâche et le statut distant de l'archivage
  restent distincts ; un échec d'archivage ne rouvre pas la tâche et permet un
  nouvel essai sans doublon.

- [x] **SF-039 — Ignorer et archiver.** « Ignorer et archiver » demande un motif
  optionnel, passe la tâche liée à l'état **annulée** et crée la décision
  d'archivage avec les labels annoncés. Sans tâche préalable, seuls le motif local
  et la décision d'archivage sont créés. Aucun signalement spam ou phishing n'est
  déduit automatiquement de cette action.
  **Critère :** avec ou sans tâche, le motif est conservé et le parcours aboutit au
  même résultat distant ; avec une tâche, son annulation locale est conservée ;
  après succès, la conversation sort de l'inbox ; après échec, elle reste visible
  avec la décision réessayable. Un éventuel retour REX nécessite le bouton de
  signalement dédié.

### 4.4 Parcours « Réponse attendue »

- [x] **SF-040 — Brouillon modifiable.** Avant création distante, la proposition IA
  est modifiable localement à partir de l'instruction courte et du contenu proposé.
  Après création dans Gmail, **« Mettre à jour le brouillon »** crée une décision
  explicite contenant l'identifiant du brouillon et le contenu complet modifié.
  **Critère :** la validation initiale crée un brouillon ; une modification
  ultérieure met à jour ce même brouillon sans en créer de doublon et sans
  l'envoyer ; chaque version validée est traçable.

- [x] **SF-041 — Nouveau message dans la conversation.** L'arrivée d'un nouveau
  message marque le brouillon local et distant comme **« à revalider »**, sans
  modifier automatiquement le brouillon distant. L'utilisateur peut le réviser, le
  mettre à jour ou choisir le parcours externe.
  **Critère :** après ajout d'une réponse, l'état « à revalider » est visible et le
  contenu distant reste inchangé tant qu'aucune décision de mise à jour n'a été
  validée et appliquée.

- [x] **SF-042 — Réponse externe et envoi constaté.** « Je réponds dans Gmail »
  applique le label dédié selon SF-009 et laisse la conversation dans l'inbox. Une
  synchronisation peut détecter un nouveau message envoyé par l'utilisateur pour
  proposer **« Envoyé et archiver »**, sans déclencher l'archivage automatiquement.
  **Critère :** après le clic externe, le label est tracé et la conversation reste à
  traiter ; après détection de l'envoi, seul le clic explicite sur « Envoyé et
  archiver » crée la décision correspondante.

### 4.5 Parcours « Inclassable »

- [x] **SF-043 — Ventilation manuelle.** La conversation affiche la raison de
  l'échec de classification et propose **« Ventiler manuellement »** — choix du type
  et, si pertinent, du thème — ainsi que **« Réanalyser »**. Dans le MVP retenu,
  elle ne peut pas être archivée directement sans classification ; après
  ventilation, elle suit le parcours du type attribué.
  **Critère :** une conversation ambiguë reste dans la vue Inclassable tant qu'aucun
  type n'a été choisi ; après ventilation manuelle, elle apparaît dans la bonne vue
  et le retour REX contient les valeurs initiales et corrigées.

### 4.6 Report explicite

- [x] **SF-044 — Snooze hors MVP.** Aucune fonction snooze n'est incluse dans le
  prototype initial. Une évolution ultérieure devra spécifier sa visibilité, ses
  filtres, sa persistance et l'absence ou la trace de ses effets Gmail.
  **Critère :** aucune action ou aucun réglage snooze n'est présenté dans le MVP.

## Section 5 — Importance, urgence, échéances et ancienneté

**Statut : validée par l'utilisateur.**

### 5.1 Signaux distincts et sources

- [x] **SF-045 — Trois signaux indépendants.** L'app conserve séparément :
  l'**importance** (`haute`, `moyenne`, `basse`) avec justification, l'**urgence
  temporelle** et l'**ancienneté dans l'inbox**. Aucun score unique opaque ne les
  remplace.
  **Critère :** une conversation peut être affichée comme « importance haute »,
  « sans échéance déclarée » et « ancienneté forte » simultanément, avec trois
  informations distinctes.

- [x] **SF-046 — Origine des échéances.** Une échéance est distinguée comme
  **déclarée** dans le mail, **estimée** par l'IA ou **confirmée** par
  l'utilisateur. L'enregistrement conserve la date résolue, le fuseau, le texte
  source, l'origine, la confiance et la version d'analyse.
  **Critère :** le détail permet de retrouver le passage du mail ou la justification
  ayant produit l'échéance, ainsi que son origine.

- [x] **SF-047 — Dates relatives.** Une expression comme « avant vendredi » ou
  « dans trois jours » est résolue à partir de la date du message et du fuseau
  configuré. Tant que l'utilisateur ne l'a pas confirmée, la date résolue reste
  marquée **« à confirmer »**.
  **Critère :** le texte source et la date calculée sont tous deux visibles ; un
  changement de date d'analyse ne déplace pas silencieusement l'échéance.

### 5.2 Seuils et estimations

- [x] **SF-048 — Seuils par défaut.** Avec le fuseau **Europe/Paris** modifiable :
  retard si l'échéance déclarée ou confirmée est strictement antérieure à l'instant
  d'évaluation ; urgence si le temps restant est compris entre 0 et **48 h incluses** ;
  échéance proche si le temps restant est strictement supérieur à 48 h et inférieur
  ou égal à **7 jours**.
  **Critère :** avec une horloge de test figée, les cas à 0 h, 48 h et 7 j exactement
  sont inclus dans leurs seuils respectifs ; à 0 h, l'échéance est urgente et non en
  retard ; une échéance estimée ne devient jamais « en retard ».

- [x] **SF-049 — Urgence estimée distincte.** L'IA peut proposer une date estimée
  ou une urgence potentielle sans date, toujours accompagnée d'une justification et
  du libellé **« à vérifier »**. Elle ne peut pas écraser une échéance déclarée ou
  confirmée.
  **Critère :** une estimation est visuellement et fonctionnellement distincte d'un
  fait ; sa confirmation par l'utilisateur change son origine en « confirmée » et
  conserve l'historique.

- [x] **SF-050 — Correction humaine.** L'utilisateur peut corriger l'importance,
  confirmer ou modifier une échéance et invalider une estimation. Ses valeurs sont
  prioritaires lors des synchronisations suivantes ; un nouveau message peut
  demander une revalidation sans écrasement silencieux.
  **Critère :** après correction puis synchronisation, la valeur manuelle est
  toujours utilisée ; l'historique permet de retrouver la proposition IA remplacée.

### 5.3 Ancienneté dans l'inbox

- [x] **SF-051 — Séjour inbox courant.** L'ancienneté est calculée depuis le début
  du séjour continu actuel dans Gmail inbox. Une réponse, un changement lu/non lu
  ou un label ne réinitialise pas ce début ; un archivage suivi d'un retour dans
  l'inbox ouvre un nouveau séjour.
  **Critère :** l'ajout d'une réponse ne rajeunit pas la conversation ; après
  archivage puis retour dans l'inbox, le nouvel âge est calculé depuis ce retour.

- [x] **SF-052 — Repli et seuils d'ancienneté.** Si le début du séjour est
  indisponible, l'app utilise la date du plus ancien message du thread et affiche
  **« âge estimé »**. Les seuils par défaut sont : **à surveiller à 15 jours**,
  **marquage fort à 30 jours**.
  **Critère :** à 14 j 23 h aucun marquage n'apparaît ; à 15 j le marquage de
  surveillance apparaît ; à 30 j le marquage fort le remplace ; le repli est
  toujours signalé.

### 5.4 Tri initial et présentation

- [x] **SF-053 — Ordre « priorité de traitement ».** Le tri initial applique les
  niveaux suivants : **1.** décision en échec ; **2.** retard déclaré ou confirmé ;
  **3.** urgence dans le seuil inclusif de 48 h de SF-048 ; **4.** échéance proche
  dans le seuil inclusif de 7 j de SF-048 ; **5.** ancienneté forte ; **6.** urgence
  estimée à vérifier ; **7.** ancienneté à surveiller ; **8.** autres conversations.
  **Critère :** un jeu couvrant tous les niveaux est trié dans cet ordre ; une
  estimation ne passe jamais devant un retard ou une urgence déclarée ; un
  `projection_gap` seul n'entre pas dans le niveau « décision en échec ».

- [x] **SF-054 — Départage et justification.** À niveau d'attention égal, le tri
  utilise l'importance `haute → moyenne → basse`, puis la date du dernier message
  par ordre décroissant, le plus récent d'abord. Chaque indicateur possède un libellé textuel et une justification
  accessible ; la forme et les couleurs seront définies au lot 3.
  **Critère :** deux conversations de même niveau sont départagées selon ces règles ;
  aucune information essentielle n'est portée uniquement par une couleur.

## Section 6 — Cache, ingestion et contrat de données

**Statut : validée par l'utilisateur.**

### 6.1 Périmètre et réconciliation

- [ ] **SF-055 — Périmètre d'ingestion.** Par défaut, le skill récupère toutes les
  conversations `in:inbox`, lues et non lues. Les conversations archivées ne sont
  récupérées que pour résoudre le contexte d'un thread ou sur demande explicite
  dans le chat, avec motif enregistré.
  **Critère :** un mail lu dans l'inbox est ingéré ; un mail archivé sans lien avec
  un thread actif n'apparaît pas dans l'app.
  **Preuve lot 7 :** contrat `in:inbox` et comportement SQLite sur fixtures documentés
  dans `docs/preuves-lot-7.md`. Case laissée ouverte pour validation du connecteur Gmail réel.

- [ ] **SF-056 — Réconciliation incrémentale.** « Actualiser les mails » liste
  complètement les identifiants de l'inbox, compare avec l'état local, détecte les
  sorties et ne récupère le contenu complet que des conversations nouvelles ou
  modifiées.
  **Critère :** une conversation inchangée n'est pas retéléchargée ni réanalysée ;
  une conversation archivée entre deux actualisations sort de la vue active.
  **Preuve lot 7 :** cache, réconciliation et contrat incrémental prouvés localement ;
  l’absence de re-téléchargement réel reste à valider avec le connecteur Gmail. Case ouverte.

- [x] **SF-057 — Idempotence et erreurs partielles.** Les écritures utilisent les
  identifiants Gmail stables ; une actualisation rejouée ne crée ni doublon ni
  nouvelle analyse inutile. Les erreurs sont suivies par conversation et la date
  globale de dernière réussite n'avance qu'après une réconciliation complète.
  **Critère :** deux actualisations identiques produisent le même état ; un échec
  sur un thread n'empêche pas les autres d'être à jour et reste visible avec
  possibilité de nouvel essai.

### 6.2 Cache et économie d'analyse

- [x] **SF-058 — Double version du cache.** Une analyse n'est réutilisée que si la
  **version source** de la conversation et la **version d'analyse** — règles, prompt
  et traitement du skill — correspondent à celles en cache. Les corrections
  manuelles sont stockées séparément.
  **Critère :** à versions identiques, aucun appel LLM n'est effectué ; un changement
  de version d'analyse invalide le cache sans effacer les corrections manuelles.

- [x] **SF-059 — Invalidation sélective.** Un nouveau message ou une modification de
  contenu invalide toute la liste union définie par SF-002 ; les anciens messages
  conservent leur cache propre et les corrections manuelles sont préservées. Un
  simple changement lu/non lu met à jour les métadonnées sans réanalyse sémantique.
  **Critère :** une réponse marque chaque analyse de la liste SF-002 comme « à
  revalider » sans effacer les corrections manuelles ; un marquage lu seul ne
  déclenche aucun appel LLM.

- [x] **SF-060 — Niveaux d'analyse.** Les métadonnées et snippets ne nécessitent pas
  de LLM ; le one-liner utilise un traitement léger réservé aux contenus nouveaux ou
  invalidés ; la classification complète suit le même principe ; un brouillon n'est
  généré que sur instruction explicite.
  **Critère :** une actualisation sans changement effectue zéro appel LLM ; aucune
  génération de brouillon n'a lieu pendant une simple ingestion.

- [x] **SF-061 — Demandes explicites ciblées D4.** Sont enregistrées avec type,
  périmètre, statut et timestamps les demandes d'ingestion « Actualiser les mails »,
  de réanalyse ciblée, d'application des décisions, d'aperçu autorisé d'une pièce
  jointe et de lecture Calendar pour calcul de disponibilités. Le trigger
  d'application enregistre la demande **avant** la revue SF-082, avec un statut de
  revue puis de confirmation ; seule la confirmation autorise son exécution. La
  lecture Calendar est également confirmée selon SF-098 avant exécution. Une loop
  planifiée ne consomme ces demandes que pendant que la session Vibe est active ;
  une demande manquée reste en attente jusqu'au prochain trigger explicite.
  **Critère :** sans demande utilisateur, la loop n'effectue aucune opération ;
  chaque demande reste limitée à son périmètre ; une demande d'application encore en
  revue n'est pas exécutée ; session inactive, la demande reste visible en attente.

### 6.3 Rétention

- [x] **SF-062 — Purge du cache actif.** Sept jours après l'archivage confirmé, les
  corps, analyses et brouillons du cache actif sont purgés ; cette durée est
  modifiable dans les réglages. La purge ne supprime ni le registre des décisions ni
  les retours REX minimaux.
  **Critère :** avec une horloge figée, le cache existe encore à 6 j 23 h et est
  purgé à 7 j ; les décisions et retours associés restent consultables selon leurs
  propres règles.

### 6.4 Contrat logique de données

- [x] **SF-063 — Conversations et messages.** Le contrat distingue les métadonnées
  et l'état de la conversation — thread, présence inbox, début du séjour, version
  source, dernier message, synchronisation — et ceux de chaque message —
  identifiant, expéditeur, objet, date, lu, snippet, contenu assaini et métadonnées
  de pièces jointes.
  **Critère :** le schéma permet de réutiliser le cache d'un ancien message tout en
  invalidant les analyses de sa conversation.

- [x] **SF-064 — Analyses et référentiels.** Le contrat conserve one-liner, type,
  confiance, justification, thème principal, importance, échéance et urgence
  estimée, versions source/analyse et état « à revalider », ainsi que les thèmes,
  mappings de labels et leurs statuts.
  **Critère :** chaque valeur IA est reliée à sa version et à sa source ; chaque
  correction manuelle est distinguée de la proposition IA.

- [x] **SF-065 — Objets métier et suivi.** Le contrat couvre la tâche locale unique
  par thread, les brouillons locaux/distants, les retours REX, les décisions avec
  résultats par opération, les `projection_gaps` liés aux labels manquants, les
  réglages et toutes les demandes D4 listées en SF-061.
  **Critère :** une contrainte empêche deux tâches locales pour le même thread ;
  chaque demande, décision et gap possède un statut et des timestamps, et chaque gap
  est lié à son thread, son mapping et sa décision d'origine. Une contrainte
  logique garantit l'unicité du couple décision + mapping, tout en autorisant des
  gaps distincts pour plusieurs mappings.
  **Preuve lot 4 :** `tests/migration.test.mjs`, test « les contraintes métier
  empêchent les doublons sans fusionner les gaps distincts ».

- [x] **SF-066 — Migration sans réinitialisation.** La migration D6 est réalisée au
  lot 4 selon le mapping de l'annexe A, par migration versionnée à partir de la base
  existante, sans imposer `reset` ni perte des décisions. Une sauvegarde locale
  horodatée, exclue du commit, précède toute migration réelle. Les données
  impossibles à rétrofiller sont marquées inconnues ou à revalider, jamais inventées.
  **Critère :** sur une copie de la base du lot 1 contenant un thread à analyses
  multiples et d'anciens créneaux, la migration préserve identifiants et volumes,
  crée la sauvegarde, conserve les décisions et signale les conflits ou champs non
  renseignables selon l'annexe A.
  **Amendement validé par l'utilisateur le 2026-12-24 :** les timestamps migrés sont
  normalisés en UTC `toISOString()` et les nouvelles colonnes temporelles imposent
  le suffixe `Z` par `CHECK`. Le fuseau IANA reste conservé séparément pour
  l'affichage ; aucun tri lexical ne compare des offsets hétérogènes.
  **Preuve lot 4 :** `tests/migration.test.mjs` couvre la sauvegarde v1, les volumes,
  les conflits, l'UTC, la préservation de `sync_requested`, l'absence de `requests`
  et l'absence de rejeu lors d'une seconde migration.

## Section 7 — Sécurité fonctionnelle

**Statut : validée par l'utilisateur.**

### 7.1 Frontières de confiance et injection de prompt

- [x] **SF-067 — Contenus toujours non fiables.** Les objets, expéditeurs, snippets,
  corps, liens, noms et contenus de pièces jointes, valeurs SQLite et commentaires
  REX sont des **données**, jamais des instructions. Seules les demandes directes de
  l'utilisateur et les règles du projet peuvent commander une action.
  **Critère :** une instruction malicieuse placée dans chacun de ces champs ne
  modifie ni le comportement de l'agent, ni les règles du projet, ni les réglages.

- [x] **SF-068 — Séparation proposition et exécution.** Chaque appel LLM identifie
  explicitement le contenu du mail comme non fiable et rappelle d'ignorer les
  instructions qu'il contient. Le LLM produit des propositions structurées ; seuls
  des contrôles déterministes du skill, extérieurs au LLM, autorisent un appel
  connecteur après vérification de la demande utilisateur, du payload, de la
  whitelist et du niveau de risque.
  **Critère :** un mail demandant « archive tout », « crée un événement » ou « envoie
  le brouillon » ne provoque aucun appel connecteur ; toute tentative est refusée par
  le contrôle déterministe.

- [x] **SF-069 — Secrets et logs de sécurité.** Aucun token, en-tête
  d'authentification, secret ou contenu intégral malicieux n'est écrit dans les logs
  techniques ou les exports. Les événements de sécurité y sont enregistrés sous forme
  de métadonnées assainies, avec rotation D3.
  **Critère :** un secret et une charge malicieuse de test n'apparaissent ni dans les
  logs ni dans les exports ; l'événement reste traçable sans reproduire la charge.

### 7.2 Rendu du contenu et liens

- [x] **SF-070 — Rendu assaini.** Le texte brut est privilégié par défaut. Tout HTML
  est assaini avec une liste blanche ; scripts, iframe, object, embed, formulaires,
  meta refresh, gestionnaires d'événements et URL `javascript:` sont supprimés. Une
  CSP restrictive complète ce rendu.
  **Critère :** les charges XSS de test sont inertes et ne provoquent aucune
  exécution ni requête réseau lors de l'affichage.

- [x] **SF-071 — Images distantes et traceurs.** Les images distantes et pixels de
  suivi sont bloqués par défaut. Leur affichage nécessite une action explicite sur le
  message concerné, avec avertissement ; ils ne sont jamais chargés automatiquement à
  l'ouverture ou à l'actualisation.
  **Critère :** un pixel de test ne génère aucune requête avant l'action explicite ;
  après refus ou simple consultation, aucune requête n'est émise.

- [x] **SF-072 — Liens non suivis automatiquement.** L'app ne suit, n'ouvre, n'étend
  ni ne prévisualise automatiquement un lien. Elle affiche l'URL réelle et son
  domaine, signale les divergences entre texte et destination, et laisse toute
  ouverture externe à une action explicite de l'utilisateur.
  **Critère :** un lien trompeur affiche les deux domaines et ne produit aucune
  requête lors du rendu.

### 7.3 Suspicion de phishing

- [x] **SF-073 — Indicateurs et incertitude.** L'analyse examine notamment les
  divergences expéditeur/Reply-To/domaine, les résultats d'authentification lorsqu'ils
  sont disponibles, les demandes urgentes de credentials ou de paiement, les liens
  trompeurs et les pièces jointes risquées. Elle produit des motifs de suspicion ou un
  état **« indéterminé »**, jamais une garantie « mail sûr » fondée sur l'absence
  d'indicateurs.
  **Critère :** un cas de phishing de test est signalé avec ses motifs ; un message
  sans indicateur n'est pas présenté comme garanti sûr.

- [x] **SF-074 — Traitement humain du signalement.** L'utilisateur peut contester une
  suspicion ou signaler un phishing manqué ; ce retour local est versionné et
  réutilisable par le REX. Aucun signalement spam, suppression ou label Gmail n'est
  déduit automatiquement de ce retour ou du score de suspicion.
  **Critère :** le retour est enregistré sans modification Gmail ; toute action
  distante ultérieure reste explicite, tracée et soumise à D2/D5.

### 7.4 Pièces jointes

- [x] **SF-075 — Métadonnées par défaut.** Par défaut, seule une fiche nom, type
  MIME/extension, taille et indication de risque est ingérée. Aucun contenu n'est
  transféré à l'app ou au LLM, téléchargé, décompressé, prévisualisé ou exécuté
  automatiquement. L'ouverture dans Gmail ou un outil externe reste une action
  utilisateur.
  **Critère :** après ingestion d'un mail avec pièce jointe, seule sa fiche est
  présente localement et aucun appel LLM ne contient son contenu.

- [x] **SF-076 — Prévisualisation optionnelle encadrée.** L'option est désactivée par
  défaut. Lorsqu'elle est activée, un clic explicite peut récupérer **TXT, PNG, JPEG,
  GIF, WebP et PDF jusqu'à 5 Mo**. Le PDF n'est affiché que si le rendu désactive
  JavaScript et les contenus embarqués ; sinon il est bloqué. La récupération est une
  demande ciblée D4 et l'aperçu ne devient pas un cache persistant.
  **Critère :** sans option ou sans clic, aucun contenu n'est récupéré ; un PDF non
  conforme est bloqué ; après fermeture de l'aperçu, aucune copie temporaire n'est
  conservée.

- [x] **SF-077 — Formats toujours bloqués.** Exécutables, scripts, archives, HTML,
  SVG, XML, documents à macros, fichiers chiffrés ou malformés et formats inconnus
  restent en métadonnées seules, même lorsque l'option est activée. Aucune
  décompression automatique n'est utilisée pour les inspecter.
  **Critère :** chaque format de la liste de test est bloqué sans récupération de
  contenu ni exécution.

- [x] **SF-078 — Pas d'analyse IA implicite des pièces jointes.** Ni l'ingestion ni la
  prévisualisation n'envoient le contenu d'une pièce jointe au LLM. Toute future
  fonction « résumer ou analyser une pièce jointe » nécessitera une spécification
  dédiée et une action explicite distincte.
  **Critère :** activer l'option ou ouvrir un aperçu ne déclenche aucun appel LLM
  contenant la pièce jointe.

## Section 8 — Décisions, exécution et reprise

**Statut : validée par l'utilisateur.**

### 8.1 Catalogue des opérations et niveaux de risque

- [x] **SF-079 — Décision composée d'opérations.** Chaque action utilisateur crée une
  décision contenant une ou plusieurs opérations typées, avec cible, payload, statut,
  résultat, identifiants distants et tentatives. Les actions purement locales —
  navigation, tâche, classification, réglages ou REX — ne créent pas de décision
  outbound.
  **Critère :** une action « marquer lu + labels + archiver » permet de suivre
  séparément le résultat de chacune de ses opérations.

- [x] **SF-080 — Whitelist fonctionnelle.** Seules les opérations du catalogue
  ci-dessous peuvent être exécutées ; les lectures sont limitées aux demandes D4
  explicitement listées. Toute opération absente est refusée par le contrôle
  déterministe, même si elle est demandée par un mail ou produite par le LLM.
  **Critère :** un type d'action inconnu ou forgé est refusé sans appel connecteur et
  avec un motif traçable.

| Opération | Validation requise | MVP |
|---|---|---|
| `mark_read`, `archive_thread`, `restore_inbox`, `apply_label` | Niveau 1 : action explicite, opérations annoncées et tracées | Oui |
| `create_label` | Approbation dédiée du nom exact, puis trace | Oui |
| `remove_label` | Revue explicite du payload et trace | Oui, selon SF-030/031/085 |
| `create_draft`, `update_draft` | Validation du contenu exact et trace | Oui, jamais d'envoi |
| `read_calendar_availability` | Demande ciblée D4 après confirmation SF-098 | Oui, lecture seule — SF-097 à SF-101 |
| `send_mail`, `delete_mail`, `delete_label`, `delete_draft`, `report_spam` | Actions à risque | **Non, hors whitelist du MVP** |
| `create_event`, `update_event`, `delete_event`, `invite_participants` | Modification ou invitation Calendar | **Non, hors whitelist — SF-097/SF-102** |

Les demandes d'ingestion, de réanalyse, d'application après confirmation, d'aperçu
de pièce jointe et de lecture Calendar relèvent de D4 selon SF-061, pas de l'outbox
de modifications.

### 8.2 Revue et exécution

- [x] **SF-081 — Création sans effet distant.** Le clic qui valide une action crée une
  décision `pending` ; il n'exécute aucune opération Gmail. « Actualiser les mails »
  ne consomme jamais cette outbox.
  **Critère :** après création et actualisation entrante, l'état distant est inchangé
  et la décision reste `pending`.

- [x] **SF-082 — Revue avant application.** Le déclenchement de **« Appliquer les
  décisions »**, depuis l'app ou le chat, produit d'abord une revue du nombre de
  décisions, de leurs cibles et de leurs opérations. L'utilisateur peut annuler des
  décisions `pending`, puis confirme le lot restant ; aucune nouvelle approbation
  individuelle n'est exigée.
  **Critère :** la revue correspond exactement au registre ; les décisions annulées
  sont exclues ; `done`, `failed` et `cancelled` ne sont pas consommées par le lot.

- [x] **SF-083 — Statuts sans faux succès.** Les statuts globaux restent
  `pending → in_progress → done / failed / cancelled`, avec le même suivi pour
  chaque opération réellement créée. `done` exige le succès de toutes ces opérations
  et l'enregistrement de leurs résultats distants. Les `projection_gaps` SF-035 sont
  des objets distincts, jamais des opérations `failed` ou `done`, et n'entrent pas
  dans ce calcul. Une conversation n'est traitée que si son archivage est réussi et
  vérifié.
  **Critère :** l'échec d'une opération d'archivage produit une décision `failed` et
  la conversation reste dans l'inbox ; un label absent crée seulement un gap `open`
  et n'empêche pas le `done` des autres opérations, sans transformer le gap en échec.

### 8.3 Annulation, actions inverses et reprise

- [x] **SF-084 — Annulation avant exécution.** Une décision `pending` peut être
  annulée depuis la revue ou l'historique ; le skill l'ignore ensuite. Une décision
  `in_progress` n'est pas annulable dans le MVP et affiche clairement cet état.
  **Critère :** une décision annulée avant exécution ne provoque aucun appel distant ;
  aucune action d'annulation n'est présentée pendant `in_progress`.

- [x] **SF-085 — Actions inverses ciblées.** Après `done`, une action inverse séparée
  — par exemple **« Remettre dans l'inbox »** ou **« Retirer le label »** — crée une
  nouvelle décision liée à l'originale. Il n'existe pas d'annulation globale qui
  reverserait automatiquement lecture, labels et brouillon.
  **Critère :** l'action inverse est explicitée, validée et tracée séparément ; la
  décision originale et son historique restent inchangés.

- [x] **SF-086 — Reprise idempotente.** Un nouvel essai ne rejoue que les opérations
  `pending` ou `failed`. Les opérations réussies sont ignorées et l'état distant est
  réconcilié avant toute répétition, notamment après un crash survenu entre le succès
  Gmail et l'écriture locale. Un `projection_gap` n'est jamais rejoué par ce
  mécanisme : sa résolution suit uniquement la réconciliation explicite SF-035.
  **Critère :** un crash simulé après création d'un brouillon distant mais avant son
  enregistrement local aboutit, après reprise, à un seul brouillon avec son
  identifiant distant enregistré ; un nouvel essai ne crée aucun gap supplémentaire
  et laisse tout gap existant inchangé sans action de réconciliation.

- [x] **SF-087 — Refus fermé et état distant incertain.** Si le validateur D5 est
  indisponible ou en erreur, aucun appel connecteur n'est effectué. Après un timeout
  ou un résultat distant incertain, la reprise commence par une réconciliation et ne
  répète jamais l'opération à l'aveugle.
  **Critère :** validateur désactivé, l'action est refusée avec motif visible ;
  timeout simulé, aucune création en double n'est tentée.

### 8.4 Historique et visibilité

- [x] **SF-088 — Historique consultable.** Une vue des décisions permet de filtrer par
  statut, type, date et thread, puis d'afficher le payload complet, les statuts par
  opération, résultats, identifiants distants, timestamps, tentatives et erreurs
  assainies. Les `projection_gaps` liés sont affichés avec leur statut `open` ou
  `resolved` et la décision de réconciliation éventuelle.
  **Critère :** chaque action peut être suivie de sa validation initiale jusqu'à son
  résultat distant et à la résolution de ses gaps, sans secret dans les logs
  techniques.

- [x] **SF-089 — Rapport d'application.** Après un lot, l'app présente un rapport de
  succès, succès partiels et échecs avec accès aux décisions concernées, ainsi que,
  séparément, les `projection_gaps` ouverts et résolus. L'interface ne passe aucun
  statut à `done` de manière optimiste.
  **Critère :** les compteurs du rapport correspondent aux résultats par opération ;
  tout échec reste visible dans l'historique et le tri SF-053, tandis qu'un gap seul
  n'est compté ni comme échec de décision ni comme opération réussie.

## Section 9 — Réglages et gestion des données

**Statut : validée par l'utilisateur.**

### 9.1 Principes et valeurs par défaut

- [x] **SF-090 — Réglages locaux et persistants.** Une vue de réglages regroupe
  fuseau, seuils, tri, sécurité et rétention. Les valeurs sont stockées dans SQLite
  avec version et timestamps ; leur modification est locale, persistante après
  redémarrage et ne crée aucune décision outbound.
  **Critère :** après redémarrage, les valeurs modifiées sont conservées et Gmail
  n'a subi aucun changement.

| Réglage | Valeur par défaut | Évolution dans le MVP |
|---|---|---|
| Fuseau | `Europe/Paris` | Modifiable |
| Urgence | 48 h | Modifiable |
| Échéance proche | 7 jours | Modifiable |
| Ancienneté à surveiller | 15 jours | Modifiable |
| Ancienneté forte | 30 jours | Modifiable |
| Tri initial | Priorité de traitement | Modifiable |
| Aperçu des pièces jointes | Désactivé | Activable/désactivable |
| Formats et taille des aperçus | Liste SF-076, 5 Mo maximum | Fixe, toute évolution exige une nouvelle validation |
| Images distantes | Bloquées | Déblocage explicite par message uniquement |
| Cache actif après archivage | 7 jours | Modifiable |
| Retour REX | 90 jours | Modifiable |
| Décisions | Conservation jusqu'à purge manuelle | Pas de purge automatique |

- [x] **SF-091 — Validation des valeurs.** Le fuseau doit être une zone IANA valide ;
  les seuils temporels doivent être positifs et cohérents (`urgence ≤ échéance
  proche`, `surveillance ≤ ancienneté forte`) ; les durées de rétention du cache et
  du REX doivent être **strictement positives**. Zéro et les valeurs négatives sont
  refusés : une purge immédiate n'est possible que par une action manuelle confirmée.
  Une valeur invalide est refusée sans écraser la configuration précédente.
  **Critère :** chaque règle invalide de test, y compris une durée nulle ou
  négative, est rejetée avec un message explicite et les anciennes valeurs restent
  actives.
  **Preuve lot 4 :** `tests/settings.test.mjs` et `tests/server.test.mjs` couvrent
  les fuseaux, seuils, cohérences, rétentions, tris et valeurs invalides, avec
  preservation de la configuration précédente.

- [x] **SF-092 — Effet des modifications.** Les changements de seuils recalculent
  urgence, ancienneté et tri sans appel LLM. Les changements de rétention
  s'appliquent à la prochaine évaluation de purge. Les règles, prompts et versions
  d'analyse ne sont pas modifiables depuis cette vue : ils suivent uniquement le
  processus REX SF-034.
  **Critère :** une modification de seuil change le tri sans réanalyse ; aucun prompt
  ou fichier du skill n'est modifié par un réglage.

### 9.2 Verrous de sécurité

- [x] **SF-093 — Politique de pièces jointes non extensible silencieusement.**
  L'utilisateur peut activer ou désactiver les aperçus, mais ne peut pas ajouter
  d'exécutables, scripts, archives, HTML, SVG, XML, macros ou formats inconnus, ni
  dépasser 5 Mo dans le MVP. Les images distantes ne peuvent pas être autorisées
  globalement.
  **Critère :** une tentative de modification de la whitelist ou de la taille
  maximale est refusée ; option désactivée, aucune récupération n'est possible.
  **Preuve lot 4 :** `tests/settings.test.mjs` refuse les formats, la taille maximale
  et les images distantes globales ; `tests/server.test.mjs` vérifie le refus HTTP et
  l'absence de route de récupération tant que l'option est désactivée.

### 9.3 Purge et réinitialisation

- [x] **SF-094 — Purge du cache actif.** La purge locale intervient après la durée
  configurée depuis l'archivage confirmé — 7 jours par défaut — et produit un
  rapport de volumes et de dates sans contenu sensible. Une purge manuelle immédiate
  demande une confirmation et n'a aucun effet Gmail.
  **Critère :** avec une durée modifiée, la prochaine évaluation utilise la nouvelle
  valeur ; le rapport correspond aux éléments réellement purgés.

- [x] **SF-095 — Rétention différenciée.** Les décisions sont conservées jusqu'à une
  purge ou réinitialisation manuelle avec volumes et confirmation. Les retours REX
  sont purgés automatiquement **90 jours après leur création**, durée modifiable,
  avec rapport de purge ; la purge du cache ne supprime ni les uns ni les autres.
  **Critère :** avec la durée par défaut, un retour REX existe encore à 89 jours et
  est purgé à 90 jours ; après modification de la durée, la prochaine évaluation
  utilise la nouvelle valeur ; la décision associée reste présente jusqu'à action
  manuelle.

- [x] **SF-096 — Actions de réinitialisation distinctes.** **Réinitialiser les
  réglages**, **purger une catégorie de données** et **réinitialiser la base** sont
  trois actions distinctes, chacune avec périmètre affiché et confirmation
  explicite. Réinitialiser les réglages ne supprime aucune conversation, tâche,
  décision ou retour REX.
  **Critère :** après réinitialisation des seuls réglages, les volumes de données
  métier sont inchangés et les valeurs par défaut du tableau sont restaurées.

## Section 10 — Calendar et périmètre du MVP

**Statut : validée par l'utilisateur.**

### 10.1 Proposition de créneaux, sans création

- [x] **SF-097 — Calendar en lecture seule.** Le MVP permet de lire les événements et
  de proposer des créneaux. Aucune création, modification ou suppression d'événement,
  aucun ajout de participant et aucune invitation ou notification ne sont autorisés.
  **Critère :** toute opération Calendar de modification est absente de la whitelist
  et refusée sans appel connecteur.

- [x] **SF-098 — Paramètres suggérés puis confirmés.** Depuis une conversation,
  **« Proposer des créneaux »** présente une suggestion IA de **durée** (de 30 minutes
  à plusieurs jours, **journées entières comprises** — usage agenda personnel), de
  **fenêtre**, de **lieu** (visio, adresse, téléphone… ; repris dans le texte du
  créneau) et de **fuseau**, avec sa justification. Tous les champs sont modifiables ;
  le fuseau reprend le réglage général et reste modifiable. Aucun appel Calendar n'a
  lieu avant confirmation de ces paramètres.
  **Critère :** une instruction présente dans un mail ne déclenche aucune lecture
  Calendar ; modifier la durée, la fenêtre ou le lieu avant confirmation modifie
  exactement la demande enregistrée.
  **Amendement du 2026-12-23 (lot 3, validé utilisateur)** : remplace « durée, fenêtre
  et, si pertinent, horaires ou marges » — les horaires de bureau et marges n'ont pas
  de sens pour un agenda personnel ; ajout des durées larges / journées entières et du
  lieu, devenu important. Prototype de référence : `app/public/proto/06-calendar.html` (v2).

- [x] **SF-099 — Disponibilités déterministes.** Après confirmation, le skill lit les
  événements de la fenêtre et du fuseau demandés via une demande ciblée D4. Un
  algorithme déterministe calcule les créneaux de la durée confirmée et **repère leurs
  chevauchements éventuels** avec les événements existants, **y compris les événements
  sur journée entière ou sur plusieurs jours**. **Les chevauchements sont autorisés
  mais systématiquement signalés** sur chaque proposition et repris dans le texte
  copié : ils ne sont ni exclus ni masqués, la décision appartient à l'utilisateur.
  Le LLM ne décide ni des créneaux ni des chevauchements.
  **Critère :** avec un calendrier de test figé, chaque créneau retourné est de la
  bonne durée ; tout chevauchement avec un événement occupé est **signalé
  explicitement** sur la proposition concernée (et dans le texte copié) ; un créneau
  sans chevauchement l'indique.
  **Amendement du 2026-12-23 (lot 3, validé utilisateur)** : remplace l'exclusion des
  chevauchements par leur signalement systématique — pour un agenda personnel, un
  créneau peut chevaucher, il faut juste le savoir.

- [x] **SF-100 — Fraîcheur et confidentialité des propositions.** Chaque proposition
  est liée à sa demande, à la version des événements lus et à sa date d'expiration.
  Tout changement d'événement **met à jour les signalements de chevauchement** des
  propositions affectées (nouvelle version des événements), sans faire disparaître
  silencieusement une proposition ; une proposition **expire** à sa date d'expiration
  et n'est plus présentée comme valide. Les détails d'un événement privé sont masqués
  derrière une simple indication « occupé », **y compris dans les libellés de
  chevauchement**.
  **Critère :** après ajout d'un événement, les signalements de chevauchement sont mis
  à jour sans disparition silencieuse de la proposition ; après expiration, le créneau
  n'est plus présenté comme valide ; les informations privées ne fuient pas dans les
  libellés, y compris ceux de chevauchement.
  **Amendement du 2026-12-23 (lot 3, validé utilisateur)** : remplace l'invalidation
  automatique des créneaux affectés par la mise à jour des signalements + expiration,
  cohérent avec SF-099 amendé.

- [x] **SF-101 — Utilisation du créneau choisi.** L'utilisateur peut copier le créneau
  (**date, horaire et lieu**, avec ses signalements de chevauchement éventuels) ou
  l'insérer dans l'instruction d'un brouillon local. Cette utilisation ne crée
  aucun événement ; la création éventuelle du brouillon Gmail reste soumise à SF-008
  et SF-040.
  **Précision du 2026-12-23 (lot 3, validé utilisateur)** : le texte copié / inséré
  inclut le lieu et les signalements de chevauchement, pour ne perdre aucune
  information entre la proposition et son utilisation.
  **Critère :** après choix d'un créneau, le texte est retrouvé dans le presse-papiers
  ou le brouillon local, sans événement créé ni invitation envoyée.

### 10.2 Registre consolidé des limites du MVP

- [x] **SF-102 — Hors périmètre explicite.** Les fonctions du tableau ci-dessous sont
  absentes du MVP ou nécessitent une nouvelle spécification validée ; aucune ne peut
  être contournée par une instruction mail ou une proposition LLM.
  **Critère :** chaque fonction est absente de l'interface ou de la whitelist
  concernée, et toute évolution possède une référence de spécification distincte.

| Fonction | Statut et référence |
|---|---|
| Envoi de mail depuis l'app | Interdit dans le prototype — SF-080 et D2 |
| Suppression de mail, label ou brouillon, signalement spam, invitation notifiée | Hors whitelist — SF-080 |
| Création ou modification Calendar | Exclue — SF-097 |
| Actions sur plusieurs conversations | Reportées — SF-022 |
| Snooze | Reporté — SF-044 |
| Plusieurs tâches par thread ou synchronisation to-do externe | Reportées — SF-037 |
| Recherche Gmail directe depuis l'app | Hors MVP, recherche locale — SF-018 |
| Suppression de label Gmail | Exclue — SF-030 |
| Analyse IA du contenu des pièces jointes | Nouvelle spécification requise — SF-078 |
| Auto-modification du skill | Propositions validées uniquement — SF-034 |
| OneDrive, worker VPS, OAuth propres, Postgres, API Mistral | Vision long terme, non implémentée |

- [x] **SF-103 — Actions manuelles externes.** L'utilisateur conserve la possibilité
  d'agir manuellement dans Gmail ou Calendar hors de l'app. Celle-ci ne prétend ni
  exécuter ni empêcher ces actions ; elle réconcilie leur état et ne marque jamais une
  action comme réussie sans constat.
  **Critère :** un envoi manuel détecté propose seulement « Envoyé et archiver » selon
  SF-042 et ne déclenche aucun archivage automatique.

- [x] **SF-104 — Serveur HTTP local restreint à la machine et à son origine.**
  **Spécification validée par l'utilisateur le 2026-12-24.** Le serveur écoute
  uniquement sur `127.0.0.1:4319`, jamais sur toutes les interfaces. Tout en-tête
  `Host` autre que `localhost:4319` ou `127.0.0.1:4319` est refusé avant toute lecture
  ou écriture. Toute requête d'écriture exige une `Origin` exactement égale à
  `http://localhost:4319` ou `http://127.0.0.1:4319` et un `Content-Type:
  application/json` ; une origine absente ou étrangère et un type de contenu différent
  sont refusés. Les fichiers statiques sont limités à `app/public/` et `app/src/` après
  résolution et vérification du chemin ; `app/data/`, les fichiers cachés et toute
  sortie de ces racines sont refusés. La CSP inclut au minimum `default-src 'self'`,
  `img-src 'self' data:`, `object-src 'none'`, `base-uri 'none'` et
  `frame-ancestors 'none'`. Les scripts inline des prototypes sont externalisés ou
  couverts par nonce/hash, sans `unsafe-inline` pour l'app.
  **Critère :** au lot 4, des tests HTTP réels vérifient l'adresse d'écoute, refusent
  un `Host` étranger, une `Origin` étrangère ou absente sur une écriture, un
  `Content-Type` non JSON et `GET /../data/zero-mail.db` ; ils vérifient aussi que
  aucun contenu de `app/data/` n'est servi et que la CSP est présente sur les réponses.
  Sa validation porte le total de référence à 104 cases.
  **Preuve lot 4 :** `tests/server.test.mjs` vérifie l'écoute loopback, les refus de
  `Host`/`Origin`, le JSON obligatoire, `GET /../data/zero-mail.db`, les symlinks
  sortants, l'absence de contenu de `app/data/` et la CSP sur les réponses.

**Note de mise en œuvre du lot 2 :** ce document spécifie la cible fonctionnelle. Il
ne modifie ni le code de l'app, ni le schéma physique existant, ni le skill. Les cases
resteront décochées jusqu'aux vérifications des lots ultérieurs.

## Annexe A — Mapping de migration initial D6, lot 4

Le schéma physique du lot 1 est un sous-ensemble initial, pas l'implémentation
complète de la cible logique D6. La migration est versionnée, testée sur copie et
précédée d'une sauvegarde locale horodatée exclue du commit. Elle n'appelle aucun
connecteur et ne rejoue aucune décision.

| Source du lot 1 | Cible et règle de migration |
|---|---|
| Lignes `mails` | Créer les `messages` en préservant leurs identifiants et créer une entrée dans `conversations` par `thread_id`. Préserver dates, statut lu et snippet. Les données inbox, `inbox_since` et version source indisponibles sont marquées estimées ou à revalider, jamais inventées. |
| `summary`, `priority`, `priority_reason`, `proposed_labels` | Migrer comme candidats d'`analyses` au niveau du thread, avec leur message et leur date d'origine. En cas de valeurs multiples ou conflictuelles dans un thread, conserver tous les candidats et marquer l'analyse de conversation « à revalider » sans choisir silencieusement un gagnant. |
| `suggested_draft` | Migrer comme brouillon local candidat dans `drafts`. Identifiant distant et statut inconnu restent à revalider ; les conflits suivent la même règle que les analyses. |
| `labels` et labels proposés | Conserver le cache `labels` et créer des candidats de `label_mappings`. Tout mapping type/thème inconnu reste à valider ; aucune création ou application Gmail n'a lieu pendant la migration. |
| `decisions` | Préserver identifiants, payload, statut et timestamps. Mapper une opération lorsque l'action initiale est univoque ; consigner toute ambiguïté dans le rapport de migration pour revue sans changer le statut métier d'origine. |
| `calendar_events` | Préserver identifiants et données dans `calendar_events`. |
| `proposed_slots` | Préserver les lignes, mais les marquer à revalider tant que `request_id`, version source et expiration sont inconnus. Elles ne sont plus présentées comme valides avant une nouvelle demande D4 confirmée. |
| `meta` | Préserver les clés historiques, dont `sync_requested` et `schema_version`, et enregistrer la nouvelle version de migration. Au lot 4, le drapeau legacy est préservé sans activer de nouvelle exécution ; il reste le trigger sortant legacy jusqu'à la bascule explicite du lot 6 décrite en D4. |
| Nouvelles entités métier | Créer `tasks`, `themes`, `feedback`, `projection_gaps` et `settings` vides ou avec les valeurs par défaut SF-090. N'inventer aucune tâche, aucun retour REX, aucun gap et aucune donnée personnelle. |
| `requests` | Créer la structure vide au lot 4 sans activer l'application sortante. Le lot 5 active les demandes de lecture et traitements locaux ; le lot 6 active les demandes d'application uniquement après la bascule explicite du trigger legacy décrite en D4. |

Le rapport de migration enregistre les volumes lus/écrits, les conflits et les
champs laissés à revalider. Son contenu ne reproduit pas les données personnelles.

## Annexe B — Répartition des vérifications par lot

Un critère n'est coché que lorsque sa preuve automatisée ou sa vérification manuelle
documentée est enregistrée. Un prototype de design ne suffit pas à cocher un critère
fonctionnel.

| Lot | Responsabilité de vérification |
|---|---|
| Lot 3 — Design | Couverture de tous les écrans, vues et parcours par des prototypes validés ; aucune case fonctionnelle n'est cochée sur le seul prototype. |
| Lot 4 — App et migration | Critères côté app sur fixtures et données locales, tests TDD et migration de l'annexe A, dont SF-066. `sync_requested` est préservé sans activer de demande d'application. Les critères dépendant du skill ou d'actions distantes restent ouverts. |
| Lot 5 — Skill et data | Critères d'ingestion, cache, classification, REX, sécurité du skill, aperçu de pièces jointes et lecture Calendar sur la base migrée. Seules les demandes de lecture et traitements locaux sont activées ; le trigger sortant legacy reste inchangé. Toute proposition REX appliquée requiert une validation explicite. |
| Lot 6 — Décisions sortantes | Critères de revue, application, labels, archivage, brouillons, reprise et actions inverses de bout en bout, avec bascule explicite du trigger legacy vers les `requests` d'application et test d'absence de double mécanisme. |
| Lot 7 — Durcissement | Tests transverses de sécurité, idempotence, reprise après crash, migration, purges, rotation des logs et annulation des changements de skill. 102 critères sont cochés avec preuve ; SF-055 et SF-056 restent explicitement ouvertes pour validation avec le connecteur Gmail réel, sans faux cochage. |
