# Design — zero-mail

Document de référence du style visuel et des prototypes d'écrans (lot 3).
Réutilisable directement par le lot 4 (développement TDD).

**Statut : LOT 3 VALIDÉ UTILISATEUR.** D-01→D-13 ont été validées le 2026-12-23,
puis **D-14 (révision v7)** et **D-15 (neuf compléments)** le 2026-12-24. Direction
artistique et prototypes d'écrans (00 → 08) validés. Style documenté et directement
réutilisable par le lot 4 (développement TDD). Les prototypes ne cochent **aucun**
critère fonctionnel (annexe B des specs) : les 104 cases sont à prouver au fil des
lots 4 à 7.

**Révision graphique v7 validée (D-14).** Elle change l'habillage, pas les décisions
de fond : thème sombre, trois teintes et leur sens, anatomie des lignes, barre de type,
colonne « Traitement » et code de confiance sont conservés. Source unique des variables
et composants : `app/public/proto/proto.css`.

**Compléments validés (D-15).** La planche `08-complements.html` couvre les neuf
maquettes du ticket #9. Le libellé « Marquer comme phishing manqué — retour local »
a été ajusté pendant la validation pour exclure toute confusion avec un signalement
Gmail. Cette validation ne constitue pas une preuve fonctionnelle.

**Traitement rapide (D-17).** À la demande utilisateur du 2026-12-30, l’application
ajoute des actions contextuelles dans les lignes et réaligne le détail sur la
hiérarchisation validée : informations essentielles visibles, actions collantes et
contenus secondaires repliés. Le catalogue partagé est implémenté dans
`app/src/actions.mjs`.

---

## 1. Principes directeurs

### 1.1 Densité maîtrisée
C'est un outil de **traitement de flux** : l'utilisateur doit scanner rapidement
de nombreuses conversations. On privilégie la densité d'information avec une
hiérarchie visuelle claire, sans surcharge.

### 1.2 Accessibilité d'abord (SF-054)
**Aucune information essentielle n'est portée uniquement par une couleur.**
Chaque indicateur sémantique (type, urgence, importance, statut) combine :
- une **couleur** (repérage rapide),
- un **libellé textuel** explicite (compréhension),
- une **forme/icône** distinctive (différenciation sans couleur).

Tous les couples texte/fond visent le **ratio WCAG AA 4,5:1 minimum**. Les
teintes sont légèrement désaturées (v7) et gardent au moins 6:1 sur tous les fonds. Quand plusieurs niveaux
partagent une teinte, ils sont distingués par **icône, libellé, position et
intensité** — jamais par la seule couleur.

### 1.3 Thème sombre, sobre et professionnel
Interface **sombre par défaut** : repose les yeux lors de sessions longues de
traitement, et fait ressortir les signaux colorés. Pas d'effets superflus, pas
d'animations gratuites. **La structure vient de l'espace et de traits fins, pas de cartes
empilées** (v7) : un cadre signale toujours quelque chose à décider. L'interface doit inspirer confiance et sérénité.

### 1.4 Confiance et transparence
L'utilisateur doit **comprendre** pourquoi une conversation est classée ainsi,
ce qui va se passer quand il clique, et où en sont ses décisions. Les états
sont toujours explicites, jamais ambigus.

---

## 2. Palette — thème sombre, 3 teintes + neutre

### 2.1 Logique sémantique (validée utilisateur, v3)
Trois teintes, une lecture immédiate :

| Teinte | Valeur | Signification |
|--------|--------|---------------|
| **Rose** | `#F0809F` | **Le plus important / critique** — attire l'œil, action requise |
| **Violet** | `#B3A2E0` | **Intermédiaire** — à surveiller de près, sans urgence immédiate |
| **Bleu** | `#82B1E6` | **Normal / pas urgent** — information, état sain, interactivité |
| **Neutre (gris)** | `#A9ACB3` / `#8E929A` | **Négligeable / indéterminé / désactivé** — se met en retrait |

Variantes claires pour les signaux **discrets** (estimation « à vérifier ») :
violet clair `#CBC0EA`.

**Pas de rouge, pas d'orange, pas de vert** (décision utilisateur v3) : le
succès (`done`, gap résolu) est porté par le **bleu** ✓, l'échec critique par
le **rose** ✗.

### 2.2 Fonds et textes (gris neutres, v7)

| Rôle | Variable | Valeur | Contraste sur `--bg-base` |
|------|----------|--------|---------------------------|
| Fond principal | `--bg-base` | `#111214` | — |
| Survol, menus, pièces jointes | `--bg-raised` | `#18191C` | — |
| Sélection | `--bg-subtle` | `#212327` | — |
| Séparateur | `--border` | `#292B30` | décoratif |
| Séparateur marqué, bouton secondaire | `--border-strong` | `#41454C` | décoratif |
| Contour de champ | `--control` | `#6B707A` | 3,8:1 (WCAG 1.4.11) |
| Texte principal | `--text-primary` | `#E8E9EB` | 15,4:1 |
| Texte secondaire | `--text-secondary` | `#A9ACB3` | 8,3:1 |
| Texte tertiaire | `--text-tertiary` | `#8E929A` | 6:1 (5:1 sur le fond le plus clair) |

L'ancien texte tertiaire (`#6E6880`, 3,6:1) ne tenait pas l'objectif AA de la section 1.2
alors qu'il portait les dates et les thèmes.

### 2.3 Types de conversation (amendé v4 puis v5)

Le code couleur du type est porté par la **barre latérale fine (3px)** de chaque
ligne. **Badges de type supprimés** (trop agressifs, retour v4), puis **libellés
de type retirés de la ligne** car redondants avec la barre (retour utilisateur
v5) : **la barre seule indique le type dans la liste**.

| Type | Teinte (barre) | Variable | Motif de la barre (liste, onglets, détail ; v7) |
|------|----------------|----------|--------------------------|
| À lire | Bleu | `--type-alire` `#82B1E6` | fine, 2px |
| Action à faire | Rose | `--type-action` `#F0809F` | pleine |
| Réponse attendue | Violet | `--type-reponse` `#B3A2E0` | coupée en deux |
| Inclassable | Rose (comme Action à faire — **choix utilisateur v4**) | `--type-inclassable` `#F0809F` | pointillée |

**Accessibilité du type dans la liste (choix utilisateur v5, point de vigilance
pour le lot 4)** : dans la ligne, le type est porté par la barre seule. Depuis la v7, son
**motif double la couleur** ; il distingue aussi « Action à faire » d'« Inclassable », qui
partagent le rose. La même barre remplace les glyphes ○ ◆ ◉ ? dans les onglets et le détail. L'
information reste disponible **en texte** par trois autres canaux : la
**légende permanente des onglets** au-dessus de la liste (barre +
libellé de chaque type), l'**infobulle et le `aria-label` de la barre**
(« Type : Action à faire »), et le **libellé complet dans le détail de
conversation**. SF-054 (« aucune information essentielle portée uniquement par
une couleur ») et SF-015 (type présent dans la ligne) seront **revérifiés au
lot 4** sur ce point précis : si la revue conclut à un manquement, réintroduire
un libellé de type discret dans la ligne.

### 2.4 Importance (signal indépendant, SF-045) — amendé v4

L'importance **n'est plus affichée dans la ligne de liste** (SF-015 ne l'exige
pas) : elle est conservée séparément et **visible dans le détail de conversation**
avec son libellé (« Importance haute/moyenne/basse ») et sa justification.
Elle reste utilisée pour le **départage du tri** (SF-054). La barre latérale,
auparavant dédiée à l'importance, porte désormais le **type** (section 2.3).

### 2.5 Niveaux d'attention (tri SF-053) — amendé v4

Les icônes des tableaux 2.5 à 2.7 sont désormais des tracés SVG (§4.11) ; les glyphes ci-dessous
n'en sont que la description.

Les 8 niveaux du tri sont regroupés en **3 familles de criticité**. **Leur
 emplacement dans la ligne distingue ce qui relève du mail de ce qui relève du
 traitement** (retour utilisateur v4) :

| Niv. | Signal | Teinte | Icône | Emplacement dans la ligne |
|------|--------|--------|-------|---------------------------|
| 1 | Décision en échec | **Rose** (badge renforcé) | ✗ | Colonne **« Traitement »** (état d'une décision, pas du mail) |
| 2 | Retard déclaré ou confirmé | **Rose** | ▲ | Badge dans le contenu, près du one-liner |
| 3 | Urgence ≤ 48 h | **Rose** | ● | Badge dans le contenu |
| 4 | Échéance proche ≤ 7 j | **Violet** | ◐ | Badge dans le contenu |
| 5 | Ancienneté forte ≥ 30 j | **Violet** | ⏳ | **Petit texte coloré à droite, collé à la date, avec la durée** (« ⏳ 32 j ») |
| 6 | Urgence estimée à vérifier | **Violet clair** `#CBC0EA`, discret | ◌ | Badge pointillé dans le contenu |
| 7 | Ancienneté à surveiller ≥ 15 j | **Bleu** | 🕐 | **Petit texte coloré à droite avec la durée** (« 🕐 15 j ») |
| 8 | Autres conversations | Neutre — **rien affiché** | — | — |

Règles de distinction **au sein d'une même teinte** (accessibilité SF-054) :
- **Icônes toujours différentes** et **libellés toujours présents**.
- **Positions différentes** : l'échec et les gaps sont dans la colonne
  « Traitement » ; les échéances (niv. 2–4, 6) dans le contenu du mail ;
  l'ancienneté (niv. 5, 7) à droite, **au plus près de la date** (proximité de
  l'information, retour utilisateur v4).
- **Intensité** : le niveau 1 (échec) est le **seul signal à fond plein** (rose, texte
  sombre) ; le niveau 6 (estimée) utilise le violet
  **clair** et l'icône pointillée ◌ pour rester discret (SF-049).
- L'urgence **estimée** ne passe jamais devant une échéance déclarée (SF-053).
- Un `projection_gap` seul n'entre pas dans le niveau 1 : indicateur propre en
  colonne « Traitement », section 2.7.

### 2.6 Statuts de décision

| Statut | Teinte | Variable | Icône | Libellé |
|--------|--------|----------|-------|---------|
| Pending | Bleu | `--decision-pending` `#82B1E6` | ⏳ | « En attente » |
| In progress | Violet | `--decision-progress` `#B3A2E0` | ⟳ | « En cours » |
| Done | Bleu | `--decision-done` `#82B1E6` | ✓ | « Terminé » |
| Failed | Rose | `--decision-failed` `#F0809F` | ✗ | « Échec » |
| Cancelled | Neutre | `--decision-cancelled` `#A9ACB3` | ⊘ | « Annulé » |

Pending et Done partagent le bleu (états « normaux ») : distingués par l'icône
(⏳ / ✓), le libellé et le contexte. Failed est le seul statut rose : c'est le
seul qui exige une action corrective.

### 2.7 Projection gaps

| Statut | Teinte | Variable | Icône | Libellé |
|--------|--------|----------|-------|---------|
| Open | Violet | `--gap-open` `#B3A2E0` | ⚠ | « Écart ouvert » |
| Resolved | Bleu | `--gap-resolved` `#82B1E6` | ✓ | « Écart résolu » |

Un gap ouvert est **intermédiaire** (violet) : il signale un écart à réconcilier
sans être un échec (SF-083) ni entrer dans le niveau 1 du tri (SF-053).

### 2.8 Actions et liens

| Rôle | Variable | Valeur | Usage |
|------|----------|--------|-------|
| Action primaire (fond) | `--action-primary-bg` | `#E8E9EB` | Bouton principal : fond clair, texte sombre `#111214`. **Neutre volontaire** : le rose reste réservé aux signaux sémantiques |
| Action primaire (hover) | `--action-primary-hover` | `#FFFFFF` | |
| Action secondaire (bordure) | `--border-strong` | `#41454C` | Fond transparent, bordure, texte `--text-primary` |
| Action destructive | `--action-danger` | `#F0809F` | Hors MVP ; rose = critique, exige confirmation dédiée |
| Lien | `--link` | `#82B1E6` | Liens textuels, soulignés au hover |
| Focus (anneau) | `--focus-ring` | `#82B1E6` | Anneau de focus clavier 2px, visible partout |

---

## 3. Typographie

### 3.1 Familles
- **Texte courant** : `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` (stack système, zéro dépendance)
- **Code/données** : `ui-monospace, "SF Mono", "Cascadia Code", monospace` (identifiants, timestamps)

### 3.2 Échelle typographique

| Niveau | Taille | Poids | Usage |
|--------|--------|-------|-------|
| Titre page | 22px | 600 | Titre de vue ou de conversation (un seul `h1` visible) |
| Titre section | 16px | 600 | Sections dans une page, one-liner du détail (400) |
| Corps | 14px | 400 | Texte courant, lignes de liste |
| Petit | 13px | 400 | One-liner de liste, expéditeur, boutons, champs |
| Micro | 12px | 500 | Badges, labels, compteurs |

### 3.3 Règles d'usage
- **Line-height** : 1,5 pour le texte courant, 1,3 pour les titres
- **Pas de texte en majuscules** (v7 : sans exception)
- **Chiffres tabulaires** pour les dates, durées et compteurs
- **Pas de référence interne visible** (SF, D) : elle est masquée derrière la case
  « Annotations » de la barre de prototype
- **Troncature** : les objets longs sont tronqués avec ellipsis, avec le texte
  complet accessible (title ou détail)
- **Hiérarchie** : une vue = un titre de page, des sections, du corps. Pas plus
  de trois niveaux de titre imbriqués.

---

## 4. Composants de base

### 4.1 Signal — icône + libellé, sans pastille (amendé v7)
Un signal est une **icône et un libellé dans sa teinte**, en 12px / 500, **sans fond ni
bordure** : douze pastilles bordées à l'écran se neutralisaient. **Seul l'échec (niveau 1)
est plein** : fond rose, texte sombre, radius 3px. C'est donc le premier élément vu.
L'estimation (niveau 6) reste discrète : violet clair et icône en pointillé.

Restent des signaux : les **échéances** (retard, urgent, échéance proche, à vérifier) devant
le one-liner, et les **états de traitement** (échec, en attente, écart ouvert, tâche,
brouillon) dans leur colonne. Le type n'est jamais un signal : il est porté par la barre.

### 4.2 Barre latérale = code couleur du TYPE (amendé v4 puis v5)
Barre verticale de 4px (2px pour « À lire »), au motif propre à chaque type (§2.3), à gauche de chaque ligne, couleur du **type**
(rose action, bleu à lire, violet réponse, rose inclassable). **Seule
porteuse du type dans la ligne** depuis v5 (libellé retiré, choix utilisateur) :
elle porte `role="img"`, un `aria-label` (« Type : Action à faire ») et une
infobulle ; la légende couleur ↔ type est affichée en permanence dans les
onglets, et le libellé complet figure dans le détail. Voir le point de
vigilance SF-054 en section 2.3.

### 4.3 Ligne de conversation — anatomie v4, actions ajoutées en D-17
Grille horizontale en **6 colonnes**, séparateur 1px `--border`, avec des
**en-têtes de colonnes discrets** au-dessus de la liste :
```
12 conversations, triées par priorité                 Traitement   Date       Actions
[barre] [lu] [objet  expéditeur  thème              ] [Échec     ] [il y a 2 h] [Action faite]
             [signal d'échéance  one-liner          ] [En attente] [32 j      ] [Ignorer et archiver]
```
- **Toute la ligne hors contrôles est cliquable** vers le détail ; l'objet porte le
  lien et son nom accessible. Les boutons ne déclenchent jamais l'ouverture du détail.
- **Colonne « Traitement »** (largeur fixe ~150px) : états de **tes décisions et
  de l'avancement local** — ✗ échec, ⏳ en attente, ⚠ écart ouvert, ✎ brouillon
  prêt, ☑ tâche. **Jamais des propriétés du mail** (retour utilisateur v4) ;
  sert la distinction SF-003 type / avancement local / statut des décisions.
- **Colonne « Actions »** (D-17) : une action primaire contextuelle et, si utile,
  des actions secondaires. Les décisions ciblent explicitement le thread de la ligne ;
  les actions nécessitant une saisie ouvrent le formulaire approprié du détail.
- **Non lu** : pastille pleine **neutre** + objet en poids 600 ; **lu** :
  pastille vide + objet en poids 400 (retour utilisateur v4 : plus de bleu).
- **Ancienneté** : petit texte coloré **à droite, collé à la date**, avec la
  durée (« ⏳ 32 j » violet, « 🕐 15 j » bleu).
- **Importance** : absente de la ligne, visible dans le détail.
- **Hover** : fond `--bg-subtle`. **Focus clavier** : anneau `--focus-ring`.
- **Ligne courante** : liseré gauche 2px `--link`.
- **Responsive** : les actions passent sous le contenu sous 1200px et conservent une
  cible tactile d’au moins 40px sous 900px.

### 4.4 Boutons
Hiérarchie à trois niveaux, hauteur unique de 34px (40px minimum sous 900px), radius 5px :

| Type | Apparence | Usage |
|------|-----------|-------|
| **Primaire** | Fond `--action-primary-bg`, texte `#111214`, poids 600 | **Une seule action primaire par vue/contexte** (ex. « Marquer comme lu ») |
| **Secondaire** | Fond transparent, bordure 1px `--border-strong`, texte `--text-primary` | Actions alternatives (« Réanalyser », « Ignorer et archiver ») |
| **Tertiaire (lien)** | Pas de fond ni bordure, texte `--link` | Actions discrètes (« Voir le payload », « Copier ») |
| **Destructif** | Fond transparent, bordure et texte `--action-danger` (rose) | Hors MVP ; exige confirmation dédiée |

Règles :
- Libellé **verbe + complément explicite** (« Marquer comme lu », jamais « OK »).
- Icône possible à gauche du libellé, jamais seule sans label (sauf bouton
  d'icône standard : fermeture, avec `aria-label`).
- **Focus clavier** : anneau 2px `--focus-ring` + offset 2px.
- **Disabled** : opacité 45 %, curseur `not-allowed`, infobulle expliquant
  pourquoi (ex. « Indisponible pendant l'application »).

### 4.5 Menus déroulants (composant custom, ajouté v6)
Les `<select>` natifs sont **rendus par l'OS** (menu souvent clair, hors thème) :
ils sont proscrits au profit d'un **composant custom dans le thème** —
bouton bordé `--control` dans les formulaires, **sans bordure dans la barre de filtres** tant
que le filtre est inactif (v7), chevron qui pivote à l'ouverture, menu en panel `--bg-raised` bordé
`--border-strong`, radius 6px, ombre portée discrète, options survolées en
`--bg-subtle`, **option sélectionnée en gras avec ✓ bleu** à droite.
Accessibilité : `aria-haspopup="listbox"` / `aria-expanded`, `role="listbox"` /
`role="option"`, le nom du bouton contient la **valeur choisie** (v7), navigation **flèches + Début/Fin + Entrée +
Échap**, fermeture à la perte du focus, focus rendu au bouton. Repli sans JavaScript : le `<select>` natif
reste visible (amélioration progressive). Filtre inactif : le bouton porte le nom du filtre, le
menu propose « Tous ». « Réinitialiser » s'affiche près du compteur : filtrer ne décale pas la liste. Implémentation de référence :
`app/public/proto/proto.js`.

### 4.6 Onglets de vue
Onglets horizontaux : barre de type, libellé, compteur en `micro` `--text-tertiary`.
Onglet actif : texte `--text-primary` + bordure inférieure 2px `--text-primary` ;
onglet inactif : texte `--text-secondary`. Navigation clavier ← / → / Début / Fin.

### 4.7 Bandeau de fraîcheur (SF-020)
Ligne discrète sous le titre de page, texte `petit` `--text-secondary`, éléments séparés par
l'espace : synchronisation, décisions en attente (dont échecs), écarts ouverts.
En cas d'erreur de synchro : encadré violet (intermédiaire),
icône ⚠ et libellé explicite ; les dernières données restent consultables.

### 4.8 Sections et encadrés (amendé v7)
Pas de carte. Les sections sont séparées par un **trait** `--border` ; dans un formulaire, titre à
gauche et champs à droite. Les messages d'une conversation se suivent, séparés par un trait ; le
dernier est en `--text-primary` et porte « Dernier message ».

**Encadré = décision attendue** (D-12) : bordure violette pour une proposition sans effet, rose
pour un choix à trancher. Sans fond teinté, radius 6px.

### 4.9 Toast (feedback local uniquement)
Bas-droite, fond `--bg-raised`, bordure `--border-strong`, texte `--text-primary`,
icône de statut. Uniquement pour les **actions locales** (tâche créée, réglage
enregistré). Les décisions outbound ne produisent **pas** de toast : leur statut
est visible dans le bandeau de fraîcheur et l'historique.

### 4.10 États vides (SF-021)
Bloc centré dans la zone de liste : titre 15px / 600, message `petit`
`--text-secondary`, action secondaire proposée. Un message **spécifique par
situation** (inbox vide, aucun résultat, analyse en attente, aucun inclassable).

### 4.11 Icônes (v7)
Tracés SVG 16px, trait 1,4, dans la couleur du texte (`<i class="i i-…" aria-hidden="true">`), à la
place des emojis et glyphes Unicode dont le rendu change selon l'OS. Toujours avec un libellé.
Ce sont des masques CSS en `data:` : la CSP du lot 4 (SF-070) devra autoriser `img-src 'self' data:`,
ou servir ces tracés en fichiers.

### 4.12 Logo zero-mail (D-16)
Le logo est une enveloppe ouverte et vide, sans message ni croisement, avec une
étincelle à quatre branches pour évoquer le retour à zéro. Le fond `#111214`, le
contour `#E8E9EB`, le séparateur `#292B30`, le rabat violet `#B3A2E0` et la poche
bleue `#82B1E6` reprennent uniquement la palette v7. Le rose reste réservé aux
signaux critiques et n'apparaît pas dans le logo.

Les fichiers `app/public/assets/zero-mail.svg`, `zero-mail.png`, `zero-mail-32.png`
et `zero-mail.ico` sont générés par `node scripts/generate-assets.mjs`, sans
dépendance. L'ICO contient les tailles 16, 32, 48, 64, 128 et 256 pixels. Le SVG
sert de favicon et de marque dans la navigation ; l'ICO est intégré au launcher
Windows. Toute modification graphique passe par le générateur puis par la revue du
diff, jamais par une retouche isolée d'un binaire.

---

## 5. Principes ergonomiques

### 5.1 Navigation
- **Onglets** pour les 5 vues principales (À traiter + 4 types) — validé.
- **Navigation latérale discrète** (icônes + libellés, `--bg-base`) pour les vues
  secondaires : Thèmes, Historique, REX, Réglages.
- **Fil d'Ariane** dans le détail : « À traiter / {objet tronqué} » avec retour
  à la liste en un clic. Touche `Échap` pour revenir à la liste.

### 5.2 Actions sur une conversation (amendé v6 puis D-17)
Les lignes et le détail partagent le catalogue `app/src/actions.mjs`, avec **une
seule action primaire par contexte**. Dans la liste, les actions réversibles créent
directement la décision du thread ; les actions nécessitant une saisie ouvrent le
formulaire adapté. Une action « Inclassable » ne propose jamais d’archivage direct.

Barre d'action contextuelle **dans le bloc du haut du détail**, en
**position sticky** : elle reste visible pendant le défilement des messages
(validé utilisateur v6). Sous 900px, elle est fixe au-dessus de la navigation et
reste dans une zone défilante bornée. L'annonce des opérations tracées (SF-035) tient
en **une ligne discrète**, le détail complet en infobulle — pas de paragraphe
explicatif permanent.

- **À lire** : [Marquer comme lu] (primaire), avec archivage annoncé dans l’infobulle.
- **Action à faire** : [Action faite] (primaire) [Créer ou modifier la tâche] [Ignorer et archiver].
- **Réponse attendue** : [Rédiger un brouillon] (primaire dans le détail) [Je réponds dans Gmail]
  ; après envoi constaté, [Envoyé et archiver] devient primaire.
- **Inclassable** : [Ventiler manuellement] (primaire) et réanalyse dans les détails.

Toute action outbound annonce **avant le clic** les opérations qu'elle va tracer
(labels inclus, SF-035) : visible dans une ligne de texte sous les boutons ou
dans une infobulle détaillée. Le clic dans la liste ne change pas de vue et affiche
le statut de la décision dans la liste.

### 5.3 Feedback et confirmation
- **Niveau 1 (réversible)** : clic unique → décision tracée, pas de modale.
- **Niveau 2 (à risque)** : double confirmation dédiée — **hors MVP**.
- **Création de label** : approbation dédiée du nom exact, dans une modale.
- Clavier : `Entrée` valide l'action primaire du contexte, `Échap` ferme
  modale/détail. Focus piégé dans les modales, rendu au déclencheur à la fermeture.

### 5.4 Hiérarchisation de l'information (règles de scan) — amendé v4
1. **Barre latérale** : le type se repère en périphérie, par sa couleur et son motif.
2. **Objet** en premier, poids 600 si non lu — c'est ce que l'utilisateur scanne.
3. **One-liner** juste en dessous, `--text-secondary` : le résumé IA en un coup d'œil.
4. **Méta sobre** : signal d'**échéance** devant le one-liner, thème après l'expéditeur (v7).
5. **Colonne « Traitement »** alignée verticalement entre les lignes : les états
   de décisions se scannent en colonne, séparément du contenu des mails.
6. **Date** en `--text-secondary`, format relatif (« il y a 2 h ») avec date
   exacte au survol, **immédiatement suivie de l'ancienneté colorée et de sa durée**.
7. Les indicateurs secondaires (PJ 📎) en fin de ligne, discrets.
8. **Dans le détail (D-17)** : objet, expéditeur, résumé, type, thème, importance,
   signaux et échéance d’abord ; barre d’actions ensuite ; messages immédiatement
   après. Les justifications, identifiants, versions et outils secondaires ne
   sont visibles qu’à la demande.

### 5.5 Divulgation progressive — information repliable (validé utilisateur, v6)
**L'interface reste simple et orientée décision/action : l'essentiel est visible,
le détail se déplie à la demande.** Règle générale pour tous les écrans :
- **Visible par défaut** : ce qui sert à décider (objet, one-liner, badges de
  signaux, actions, dates, ancienneté). Dans le détail, le type, le thème,
  l’importance et l’échéance exacte rejoignent ce socle (D-17).
- **Replié par défaut** (`<details>` natif, résumé explicites « Détails de
  l'analyse », « Métadonnées du message », « Payload complet »…) : justifications
  IA, versions de cache, textes sources, identifiants techniques, payloads,
  historique détaillé. Les liens, pièces jointes, corrections, REX, Calendar,
  brouillons, tâches et suivis du détail suivent la même règle et se referment
  lors du changement de conversation (D-17).
- **Jamais d'information essentielle uniquement dans un repli** : ce qui
  conditionne une décision reste visible. Les replis sont accessibles au clavier
  (natif) et leur résumé est un libellé explicite, pas une icône seule.
- Les infobulles (`title`) complètent pour les détails courts au survol.

### 5.6 Densité et responsive
- **Desktop-first** (validé) : largeur max 1400px pour la liste, 760px pour le
  détail, taille de police de base 14px.
- **Responsive** (prototypé en v7) : sous 900px, repli en une colonne, navigation secondaire en
  bas d'écran, barre d'action collante en bas du détail, filtres et tri repliés derrière
  « Filtrer et trier » (avec le nombre de filtres actifs). Dans la revue du lot, chaque décision
  devient un bloc : **toutes ses opérations sont visibles** sans défilement horizontal.

---

## 6. Prototypes d'écrans

Prototypes statiques HTML/CSS dans `app/public/proto/` (jetables). Chaque écran
est validé individuellement. **Un prototype ne coche aucun critère fonctionnel**
(annexe B des specs).

| # | Écran | Fichier prototype | Statut |
|---|-------|-------------------|--------|
| 0 | Planche de style (palette + composants) | `00-palette.html` | ☑ Validée (v7, D-14) |
| 1 | Dashboard « À traiter » (liste, filtres, recherche, tri y sont couverts) | `01-dashboard.html` | ☑ Validé (v7, D-14) |
| 2 | Liste avec filtres/tri | — | ☑ Couvert par 01 (tri/groupement simulés au lot 4) |
| 3 | Détail conversation | `03-detail.html` | ☑ Validé (v7, D-14 ; compact + replis + actions sticky) |
| 4 | **Parcours par type, 4 variantes regroupées** (À lire, Action à faire, Réponse attendue, Inclassable) — regroupement décidé avec l'utilisateur | `04-parcours.html` | ☑ Validé (v7, D-14, avec détail des mails intégré) |
| 5 | Vues secondaires regroupées : Thèmes, REX, Historique, Réglages | `05-vues-secondaires.html` | ☑ Validé (v7, D-14 ; dropdowns custom) |
| 6 | Créneaux Calendar (paramètres + propositions) | `06-calendar.html` | ☑ Validé (v7, D-14, agenda perso) — **amende SF-098/099/100/101** |
| 7 | Revue « Appliquer les décisions » + états vides | `07-revue-etats.html` | ☑ Validé (v7, D-14) |
| 8 | Compléments de revue : phishing, corrections, labels, filtres, rapport et erreurs | `08-complements.html` | ☑ Validé (D-15, libellé phishing ajusté) |

> **Amendement du référentiel (2026-12-23, validé utilisateur)** : l'usage Calendar
> est un **agenda personnel** — durées larges et journées entières, **lieu** repris
> dans le texte du créneau, **chevauchements autorisés mais systématiquement
> signalés** (jamais exclus ni masqués), mise à jour des signalements + expiration
> au lieu de l'invalidation automatique. SF-098, SF-099, SF-100 et SF-101 sont
> amendées en conséquence dans `docs/specs-fonctionnelles.md`, avec traçabilité.
> Prototype de référence : `06-calendar.html` v2.

**Harmonisation (v6)** : le composant de menu déroulant custom (§4.5) est injecté
dans `01-dashboard.html` (6 selects : filtres, tri, groupement — logique de
filtres préservée via `dispatchEvent('change')` et `dzRefresh` au reset),
`04-parcours.html` (thème de ventilation), `05-vues-secondaires.html` et
`06-calendar.html`. Syntaxe de chaque bloc `<script>` vérifiée par
`node --check` (script jetable `logs/check-scripts.js`, supprimé en fin de lot).

---

## 7. Décisions de design

- [x] **D-01** : Thème sombre, fonds neutres teinte violette (section 2.2) — *validé v3*
- [x] **D-02** : Palette simplifiée **3 teintes + neutre** — rose = critique,
  violet = intermédiaire, bleu = normal, gris = négligeable ; **sans rouge,
  orange ni vert** (section 2.1) — *validé utilisateur (v3)*
- [x] **D-03** : Mapping des 8 niveaux d'attention : rose (niv. 1–3), violet
  (niv. 4–6), bleu (niv. 7), rien (niv. 8) (section 2.5) — *validé utilisateur (v3),
  emplacement des indicateurs amendé v4 (colonne Traitement / texte à droite)*
- [x] **D-04** : Types portés par la barre latérale + libellé sobre
  (rose ◆ action, bleu ○ à lire, violet ◉ réponse, rose ? inclassable) ;
  importance renvoyée au détail (sections 2.3, 2.4) — *amendé et validé
  utilisateur (v4)*
- [x] **D-05** : Statuts de décision et gaps : done = bleu ✓, failed = rose ✗,
  gap ouvert = violet ⚠ (sections 2.6, 2.7) — *validé utilisateur (v3)*
- [x] **D-06** : Typographie et échelle (section 3) — *validé utilisateur (v1)*
- [x] **D-07** : Composants : badges (dont variante renforcée), boutons à
  3 niveaux, onglets, toasts (section 4) — *validés sur la planche v3,
  ajustables lors de la validation de chaque écran*
- [x] **D-08** : Navigation onglets + sidebar, desktop-first (sections 5.1, 5.5) —
  *onglets et desktop-first validés utilisateur (v1)*
- [x] **D-09** : Règles de hiérarchisation de l'information (section 5.4) —
  *validées sur la planche v3, ajustables lors de la validation de chaque écran*
- [x] **D-10** : Menus déroulants en composant custom dans le thème (§4.5), aux
  dépens des `<select>` natifs rendus par l'OS — *validé utilisateur (05 v2),
  harmonisé sur 01/04/05/06*
- [x] **D-11** : Divulgation progressive (§5.5) et actions dans le bloc du haut en
  position sticky (§5.2), interface compact orientée décision/action —
  *validé utilisateur (03 v6, 04)*
- [x] **D-12** : Code visuel de confiance — encadré violet = proposition sans effet,
  encadré rose = confirmation requise avec périmètre/volumes, 🔒 grisé = verrouillé
  MVP — *validé utilisateur (05)*
- [x] **D-13** : Type porté par la seule couleur de la barre dans les lignes (§2.3),
  avec mitigations (légende des onglets, infobulle + `aria-label`, libellé dans le
  détail) — *choix utilisateur (v5) ; **point de vigilance** : revue SF-054/SF-015
  au lot 4, réintroduire un libellé discret si la revue conclut à un manquement*
- [x] **D-14** : Révision graphique v7 — gris neutres au lieu des fonds violacés (amende la
  teinte de D-01), teintes désaturées à sens constant (D-02 à D-05), signaux sans pastille et
  échec seul plein (amende D-07), traits au lieu de cartes, icônes SVG, lignes sur deux niveaux,
  motif de barre par type (complète D-13), références SF masquées par défaut — *validé
  utilisateur le 2026-12-24*
- [x] **D-15** : Compléments de revue dans `08-complements.html` — suspicion de
  phishing avec motifs, état indéterminé et contestation ; confirmation/correction
  de l'importance et de l'échéance ; approbation du nom exact d'un label dans une
  modale ; label absent annoncé avant le clic ; rapport structuré après application ;
  échec d'actualisation avec nouvel essai ; âge estimé ; filtres expéditeur et date
  dans l'historique — *validé utilisateur le 2026-12-24, ticket #9 ; libellé « Marquer
  comme phishing manqué — retour local » ajusté*
- [x] **D-16** : Logo de l'enveloppe ouverte et vide avec étincelle, limité à la
  palette v7 et décliné en SVG, PNG et ICO pour le web et le launcher Windows —
  *validé utilisateur dans le cadrage du lot 8*
- [x] **D-17** : Actions contextuelles dans les lignes, catalogue commun avec le
  détail, barre d’actions collante et divulgation progressive de toutes les
  informations secondaires — *demandé utilisateur le 2026-12-30 ; revue visuelle
  restante à effectuer dans un navigateur*.

**Clôture du lot 3** : D-01 → D-13 validées le 2026-12-23, D-14 et D-15 le 2026-12-24. Réutilisation lot 4 :
variables CSS `--bg-*`/`--text-*`/`--rose`/`--violet`/`--bleu`, composants §4
(badges, boutons, onglets, dropdowns `dz`, panels, details), anatomie de ligne §4.3,
gabarits compacts des prototypes `app/public/proto/`. Depuis la v7, tout est dans `proto.css` et
`proto.js`, partagés par les huit pages au lieu d'être recopiés dans chacune.

---

*Document créé au lot 3. Toute modification passe par une validation utilisateur.*
*Historique : v1 (thème clair spectral complet) → v2 (thème sombre 5 teintes +
vert) → v3 (thème sombre simplifié 3 teintes + neutre, sans rouge/orange/vert,
à la demande utilisateur) → **v4** (anatomie des lignes : pastille lu/non lu
neutre, barre latérale = type avec libellé sobre au lieu des badges de type,
colonne « Traitement » dédiée aux états de décisions et gaps, ancienneté en
texte coloré à droite avec sa durée, importance renvoyée au détail ; inclassable
en rose comme action à faire, choix utilisateur) → **v5** (libellés de type
retirés des lignes, redondants avec la barre latérale ; mitigations
accessibilité documentées en section 2.3, revue SF-054/SF-015 au lot 4) → **v6**
(compact, divulgation progressive, actions sticky, dropdowns custom, code visuel de
confiance) → **validation finale du lot 3 le 2026-12-23**, avec amendement des specs
SF-098→101 (agenda personnel) → **v7** (2026-12-24, révision graphique, D-14 validée) → **planche 08** (compléments de revue, D-15 validée avec libellé phishing ajusté).*

*Révision D-17 du 2026-12-30 : actions rapides dans les listes et réalignement de
l’application sur la hiérarchie et la divulgation progressive déjà validées ; aucune
nouvelle opération sortante.*

*Accès aux prototypes : ouverture directe des fichiers `app/public/proto/*.html`
(fonctionne hors ligne). À partir du lot 4, `node scripts/serve.mjs` les servira
sur `http://localhost:4319/proto/` — **aucun déploiement**, règle du projet.*
