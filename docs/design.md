# Design — zero-mail

Document de référence du style visuel et des prototypes d'écrans (lot 3).
Réutilisable directement par le lot 4 (développement TDD).

**Statut : LOT 3 VALIDÉ UTILISATEUR le 2026-12-23.** Direction artistique et tous les
prototypes d'écrans (00 → 07) validés écran par écran. Style documenté et directement
réutilisable par le lot 4 (développement TDD). Critère d'acceptation du lot 3 atteint :
chaque écran des spécifications a un prototype validé. Les prototypes ne cochent
**aucun** critère fonctionnel (annexe B des specs) : les 103 cases restent à prouver
au fil des lots 4 à 7.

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
teintes sont choisies dans les variantes claires (niveau 400 des échelles
usuelles) pour garantir ce contraste sur fond sombre. Quand plusieurs niveaux
partagent une teinte, ils sont distingués par **icône, libellé, position et
intensité** — jamais par la seule couleur.

### 1.3 Thème sombre, sobre et professionnel
Interface **sombre par défaut** : repose les yeux lors de sessions longues de
traitement, et fait ressortir les signaux colorés. Pas d'effets superflus, pas
d'animations gratuitoices. L'interface doit inspirer confiance et sérénité.

### 1.4 Confiance et transparence
L'utilisateur doit **comprendre** pourquoi une conversation est classée ainsi,
ce qui va se passer quand il clique, et où en sont ses décisions. Les états
sont toujours explicites, jamais ambigus.

---

## 2. Palette — thème sombre, 3 teintes + neutre

### 2.1 Logique sémantique (validée utilisateur, v3)
Trois teintes, une lecture immédiat :

| Teinte | Valeur | Signification |
|--------|--------|---------------|
| **Rose** | `#F472B6` | **Le plus important / critique** — attire l'œil, action requise |
| **Violet** | `#A78BFA` | **Intermédiaire** — à surveiller de près, sans urgence immédiate |
| **Bleu** | `#60A5FA` | **Normal / pas urgent** — information, état sain, interactivité |
| **Neutre (gris)** | `#A39DB0` / `#6E6880` | **Négligeable / indéterminé / désactivé** — se met en retrait |

Variantes claires pour les signaux **discrets** (estimation « à vérifier ») :
rose clair `#F9A8D4`, violet clair `#C4B5FD`.

**Pas de rouge, pas d'orange, pas de vert** (décision utilisateur v3) : le
succès (`done`, gap résolu) est porté par le **bleu** ✓, l'échec critique par
le **rose** ✗.

### 2.2 Fonds et textes (neutres teinte violette)

| Rôle | Variable | Valeur | Contraste sur `--bg-base` |
|------|----------|--------|---------------------------|
| Fond principal | `--bg-base` | `#0F0D13` | — |
| Fond surélevé | `--bg-raised` | `#1A1622` | — |
| Fond subtil (hover, zones alternées) | `--bg-subtle` | `#252030` | — |
| Bordure | `--border` | `#332C40` | — |
| Bordure forte (focus, séparateurs marqués) | `--border-strong` | `#4A4160` | — |
| Texte principal | `--text-primary` | `#EDEAF2` | ≈ 16:1 |
| Texte secondaire | `--text-secondary` | `#A39DB0` | ≈ 7:1 |
| Texte tertiaire (infos discrètes uniquement) | `--text-tertiary` | `#6E6880` | ≈ 3,6:1 |

### 2.3 Types de conversation (amendé v4 puis v5)

Le code couleur du type est porté par la **barre latérale fine (3px)** de chaque
ligne. **Badges de type supprimés** (trop agressifs, retour v4), puis **libellés
de type retirés de la ligne** car redondants avec la barre (retour utilisateur
v5) : **la barre seule indique le type dans la liste**.

| Type | Teinte (barre) | Variable | Icône (onglets, détail) |
|------|----------------|----------|--------------------------|
| À lire | Bleu | `--type-alire` `#60A5FA` | ○ |
| Action à faire | Rose | `--type-action` `#F472B6` | ◆ |
| Réponse attendue | Violet | `--type-reponse` `#A78BFA` | ◉ |
| Inclassable | Rose (comme Action à faire — **choix utilisateur v4**) | `--type-inclassable` `#F472B6` | ? |

**Accessibilité du type dans la liste (choix utilisateur v5, point de vigilance
pour le lot 4)** : dans la ligne, le type est porté par la couleur seule. L'
information reste disponible **en texte** par trois autres canaux : la
**légende permanente des onglets** au-dessus de la liste (icône colorée +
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
| 6 | Urgence estimée à vérifier | **Violet clair** `#C4B5FD`, discret | ◌ | Badge pointillé dans le contenu |
| 7 | Ancienneté à surveiller ≥ 15 j | **Bleu** | 🕐 | **Petit texte coloré à droite avec la durée** (« 🕐 15 j ») |
| 8 | Autres conversations | Neutre — **rien affiché** | — | — |

Règles de distinction **au sein d'une même teinte** (accessibilité SF-054) :
- **Icônes toujours différentes** et **libellés toujours présents**.
- **Positions différentes** : l'échec et les gaps sont dans la colonne
  « Traitement » ; les échéances (niv. 2–4, 6) dans le contenu du mail ;
  l'ancienneté (niv. 5, 7) à droite, **au plus près de la date** (proximité de
  l'information, retour utilisateur v4).
- **Intensité** : le niveau 1 (échec) utilise un badge **renforcé** (fond rose
  à 20 %, bordure rose pleine) ; le niveau 6 (estimée) utilise le violet
  **clair** et l'icône pointillée ◌ pour rester discret (SF-049).
- L'urgence **estimée** ne passe jamais devant une échéance déclarée (SF-053).
- Un `projection_gap` seul n'entre pas dans le niveau 1 : indicateur propre en
  colonne « Traitement », section 2.7.

### 2.6 Statuts de décision

| Statut | Teinte | Variable | Icône | Libellé |
|--------|--------|----------|-------|---------|
| Pending | Bleu | `--decision-pending` `#60A5FA` | ⏳ | « En attente » |
| In progress | Violet | `--decision-progress` `#A78BFA` | ⟳ | « En cours » |
| Done | Bleu | `--decision-done` `#60A5FA` | ✓ | « Terminé » |
| Failed | Rose | `--decision-failed` `#F472B6` | ✗ | « Échec » |
| Cancelled | Neutre | `--decision-cancelled` `#6E6880` | ⊘ | « Annulé » |

Pending et Done partagent le bleu (états « normaux ») : distingués par l'icône
(⏳ / ✓), le libellé et le contexte. Failed est le seul statut rose : c'est le
seul qui exige une action corrective.

### 2.7 Projection gaps

| Statut | Teinte | Variable | Icône | Libellé |
|--------|--------|----------|-------|---------|
| Open | Violet | `--gap-open` `#A78BFA` | ⚠ | « Écart ouvert » |
| Resolved | Bleu | `--gap-resolved` `#60A5FA` | ✓ | « Écart résolu » |

Un gap ouvert est **intermédiaire** (violet) : il signale un écart à réconcilier
sans être un échec (SF-083) ni entrer dans le niveau 1 du tri (SF-053).

### 2.8 Actions et liens

| Rôle | Variable | Valeur | Usage |
|------|----------|--------|-------|
| Action primaire (fond) | `--action-primary-bg` | `#EDEAF2` | Bouton principal : fond clair, texte sombre `#0F0D13`. **Neutre volontaire** : le rose reste réservé aux signaux sémantiques |
| Action primaire (hover) | `--action-primary-hover` | `#FFFFFF` | |
| Action secondaire (bordure) | `--action-secondary-border` | `#4A4160` | Fond transparent, bordure, texte `--text-primary` |
| Action destructive | `--action-danger` | `#F472B6` | Hors MVP ; rose = critique, exige confirmation dédiée |
| Lien | `--link` | `#60A5FA` | Liens textuels, soulignés au hover |
| Focus (anneau) | `--focus-ring` | `#60A5FA` | Anneau de focus clavier 2px, visible partout |

---

## 3. Typographie

### 3.1 Familles
- **Texte courant** : `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` (stack système, zéro dépendance)
- **Code/données** : `ui-monospace, "SF Mono", "Cascadia Code", monospace` (identifiants, timestamps)

### 3.2 Échelle typographique

| Niveau | Taille | Poids | Usage |
|--------|--------|-------|-------|
| Titre page | 24px | 600 | Titre de vue principale |
| Titre section | 18px | 600 | Sections dans une page |
| Titre carte | 16px | 600 | Titre de conversation, de carte |
| Corps | 14px | 400 | Texte courant, lignes de liste |
| Petit | 13px | 400 | Métadonnées, descriptions |
| Micro | 12px | 500 | Badges, labels, compteurs |

### 3.3 Règles d'usage
- **Line-height** : 1,5 pour le texte courant, 1,3 pour les titres
- **Pas de texte en majuscules** sauf micro-labels de catégorie
- **Troncature** : les objets longs sont tronqués avec ellipsis, avec le texte
  complet accessible (title ou détail)
- **Hiérarchie** : une vue = un titre de page, des sections, du corps. Pas plus
  de trois niveaux de titre imbriqués.

---

## 4. Composants de base

### 4.1 Badge — réservé aux signaux d'attention et aux états de traitement (amendé v4)
Pastille arrondie (border-radius 999px) : fond = teinte sémantique à ~12 %
d'opacité sur `--bg-raised`, bordure 1px dans la teinte à ~40 %, texte et icône
dans la teinte pleine. Contenu : **icône + libellé**, toujours les deux.
Variante **renforcée** (échec, niveau 1) : fond à ~20 %, bordure pleine.

**Les badges de type sont supprimés** (trop agressifs, retour utilisateur v4) :
le type est porté par la barre latérale + un libellé sobre. Restent en badges :
les **échéances** (▲ retard, ● urgent, ◐ échéance proche, ◌ estimée) dans le
contenu, et les **états de traitement** (✗ échec, ⏳ en attente, ⚠ écart ouvert)
dans la colonne dédiée.

Tailles : `sm` (20px de haut, micro 12px) pour les lignes de liste, `md` (24px,
petit 13px) pour le détail.

### 4.2 Barre latérale = code couleur du TYPE (amendé v4 puis v5)
Barre verticale arrondie de 3px à gauche de chaque ligne, couleur du **type**
(rose action, bleu à lire, violet réponse, rose inclassable). **Seule
porteuse du type dans la ligne** depuis v5 (libellé retiré, choix utilisateur) :
elle porte `role="img"`, un `aria-label` (« Type : Action à faire ») et une
infobulle ; la légende couleur ↔ type est affichée en permanence dans les
onglets, et le libellé complet figure dans le détail. Voir le point de
vigilance SF-054 en section 2.3.

### 4.3 Ligne de conversation — anatomie v4
Grille horizontale en **5 colonnes**, padding 12px 16px, séparateur 1px `--border`,
avec des **en-têtes de colonnes discrets** au-dessus de la liste :
```
           Conversation (mail)                        Traitement      Date · ancienneté
[barre type] [pastille lu] [objet + expéditeur                  ] [✗ Échec      ] [il y a 2 h ]
                            [one-liner                          ] [⏳ En attente] [⏳ 32 j    ]
                            [thème + badges échéance            ] [⚠ Écart     ] [📎 2       ]
```
- **Colonne « Traitement »** (largeur fixe ~150px) : états de **tes décisions et
  de l'avancement local** — ✗ échec, ⏳ en attente, ⚠ écart ouvert, ✎ brouillon
  prêt, ☑ tâche. **Jamais des propriétés du mail** (retour utilisateur v4) ;
  sert la distinction SF-003 type / avancement local / statut des décisions.
- **Non lu** : pastille pleine **grise neutre** + objet en poids 600 ; **lu** :
  pastille vide + objet en poids 400 (retour utilisateur v4 : plus de bleu).
- **Ancienneté** : petit texte coloré **à droite, collé à la date**, avec la
  durée (« ⏳ 32 j » violet, « 🕐 15 j » bleu).
- **Importance** : absente de la ligne, visible dans le détail.
- **Hover** : fond `--bg-subtle`. **Focus clavier** : anneau `--focus-ring`.
- **Ligne courante** : liseré gauche 2px `--link`.

### 4.4 Boutons
Hiérarchie à trois niveaux, hauteurs 32px (sm), 38px (md), 44px (lg) :

| Type | Apparence | Usage |
|------|-----------|-------|
| **Primaire** | Fond `--action-primary-bg`, texte `#0F0D13`, poids 600 | **Une seule action primaire par vue/contexte** (ex. « Marquer comme lu ») |
| **Secondaire** | Fond transparent, bordure 1px `--action-secondary-border`, texte `--text-primary` | Actions alternatives (« Réanalyser », « Ignorer et archiver ») |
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
bouton `--bg-raised` bordé `--border` (hover `--bg-subtle`, bordure `--border-strong`),
chevron ▾ qui pivote à l'ouverture, menu en panel `--bg-raised` bordé
`--border-strong`, radius 10px, ombre portée discrète, options survolées en
`--bg-subtle`, **option sélectionnée en gras avec ✓ bleu** à droite.
Accessibilité : `aria-haspopup="listbox"` / `aria-expanded`, `role="listbox"` /
`role="option"`, navigation **flèches + Entrée + Échap**, fermeture au clic
extérieur, focus rendu au bouton. Repli sans JavaScript : le `<select>` natif
reste visible (amélioration progressive). Implémentation de référence :
`app/public/proto/05-vues-secondaires.html` (script « Menus déroulants »).

### 4.6 Onglets de vue
Onglets horizontaux : libellé + compteur en `micro` dans une pastille `--bg-subtle`.
Onglet actif : texte `--text-primary` + bordure inférieure 2px `--text-primary` ;
onglet inactif : texte `--text-secondary`. Navigation clavier ← / →.

```
 À traiter 12  │  ○ À lire 5  │  ◆ Action 3  │  ◉ Réponse 2  │  ? Inclassable 2
───────────────
```

### 4.6 Bandeau de fraîcheur (SF-020)
Ligne discrète sous le titre de page, texte `petit` `--text-secondary`, éléments
séparés par « • » :
```
Dernière synchro : il y a 5 min • 3 décisions en attente • 1 écart ouvert ⚠
```
En cas d'erreur de synchro : bandeau `--bg-subtle` bordé violet (intermédiaire),
icône ⚠ et libellé explicite ; les dernières données restent consultables.

### 4.7 Carte / panel
Fond `--bg-raised`, bordure 1px `--border`, radius 10px, padding 16–20px.
Utilisé pour le détail de conversation, les formulaires, les revues.

### 4.8 Toast (feedback local uniquement)
Bas-droite, fond `--bg-raised`, bordure `--border-strong`, texte `--text-primary`,
icône de statut. Uniquement pour les **actions locales** (tâche créée, réglage
enregistré). Les décisions outbound ne produisent **pas** de toast : leur statut
est visible dans le bandeau de fraîcheur et l'historique.

### 4.9 États vides (SF-021)
Bloc centré dans la zone de liste : icône discrète neutre, message `corps`
`--text-secondary`, action secondaire proposée. Un message **spécifique par
situation** (inbox vide, aucun résultat, analyse en attente, aucun inclassable).

---

## 5. Principes ergonomiques

### 5.1 Navigation
- **Onglets** pour les 5 vues principales (À traiter + 4 types) — validé.
- **Navigation latérale discrète** (icônes + libellés, `--bg-base`) pour les vues
  secondaires : Thèmes, Historique, REX, Réglages.
- **Fil d'Ariane** dans le détail : « À traiter / {objet tronqué} » avec retour
  à la liste en un clic. Touche `Échap` pour revenir à la liste.

### 5.2 Actions sur une conversation (amendé v6)
Barre d'action contextuelle **dans le bloc du haut du détail**, en
**position sticky** : elle reste visible pendant le défilement des messages
(validé utilisateur v6). Ordonnée par fréquence d'usage décroissante, **une
seule action primaire**. L'annonce des opérations tracées (SF-035) tient en
**une ligne discrète**, le détail complet en infobulle (ⓘ) — pas de paragraphe
explicatif permanent.

- **À lire** : [Marquer comme lu] (primaire)
- **Action à faire** : [Créer une tâche] [Action faite] (primaire) [Ignorer et archiver] (secondaire)
- **Réponse attendue** : [Rédiger un brouillon] (primaire) [Je réponds dans Gmail] [Envoyé et archiver]
- **Inclassable** : [Ventiler manuellement] (primaire) [Réanalyser] (secondaire)

Toute action outbound annonce **avant le clic** les opérations qu'elle va tracer
(labels inclus, SF-035) : visible dans une ligne de texte sous les boutons ou
dans une infobulle détaillée.

### 5.3 Feedback et confirmation
- **Niveau 1 (réversible)** : clic unique → décision tracée, pas de modale.
- **Niveau 2 (à risque)** : double confirmation dédiée — **hors MVP**.
- **Création de label** : approbation dédiée du nom exact, dans une modale.
- Clavier : `Entrée` valide l'action primaire du contexte, `Échap` ferme
  modale/détail. Focus piégé dans les modales, rendu au déclencheur à la fermeture.

### 5.4 Hiérarchisation de l'information (règles de scan) — amendé v4
1. **Barre latérale colorée** : le type se repère en periferie, sans badge aggressif.
2. **Objet** en premier, poids 600 si non lu — c'est ce que l'utilisateur scanne.
3. **One-liner** juste en dessous, `--text-secondary` : le résumé IA en un coup d'œil.
4. **Méta sobre** : thème + badges d'**échéance** uniquement (le type est déjà
   porté par la barre, v5).
5. **Colonne « Traitement »** alignée verticalement entre les lignes : les états
   de décisions se scannent en colonne, séparément du contenu des mails.
6. **Date** en `--text-tertiary`, format relatif (« il y a 2 h ») avec date
   exacte au survol, **immédiatement suivie de l'ancienneté colorée et de sa durée**.
7. Les indicateurs secondaires (PJ 📎) en fin de ligne, discrets.

### 5.5 Divulgation progressive — information repliable (validé utilisateur, v6)
**L'interface reste simple et orientée décision/action : l'essentiel est visible,
le détail se déplie à la demande.** Règle générale pour tous les écrans :
- **Visible par défaut** : ce qui sert à décider (objet, one-liner, badges de
  signaux, actions, dates, ancienneté).
- **Replié par défaut** (`<details>` natif, résumé explicites « Détails de
  l'analyse », « Métadonnées du message », « Payload complet »…) : justifications
  IA, versions de cache, textes sources, identifiants techniques, payloads,
  historique détaillé.
- **Jamais d'information essentielle uniquement dans un repli** : ce qui
  conditionne une décision reste visible. Les replis sont accessibles au clavier
  (natif) et leur résumé est un libellé explicite, pas une icône seule.
- Les infobulles (`title`) complètent pour les détails courts au survol.

### 5.6 Densité et responsive
- **Desktop-first** (validé) : largeur max 1400px pour la liste, 760px pour le
  détail, taille de police de base 14px.
- **Responsive** : sous 900px, repli en une colonne, navigation secondaire en
  bas d'écran, barre d'action collante en bas du détail.

---

## 6. Prototypes d'écrans

Prototypes statiques HTML/CSS dans `app/public/proto/` (jetables). Chaque écran
est validé individuellement. **Un prototype ne coche aucun critère fonctionnel**
(annexe B des specs).

| # | Écran | Fichier prototype | Statut |
|---|-------|-------------------|--------|
| 0 | Planche de style (palette + composants) | `00-palette.html` | ☑ Validée (v3), mise à jour v5 |
| 1 | Dashboard « À traiter » (liste, filtres, recherche, tri y sont couverts) | `01-dashboard.html` | ☑ Validé (v5) |
| 2 | Liste avec filtres/tri | — | ☑ Couvert par 01 (tri/groupement simulés au lot 4) |
| 3 | Détail conversation | `03-detail.html` | ☑ Validé (v6, compact + replis + actions sticky) |
| 4 | **Parcours par type, 4 variantes regroupées** (À lire, Action à faire, Réponse attendue, Inclassable) — regroupement décidé avec l'utilisateur | `04-parcours.html` | ☑ Validé (avec détail des mails intégré) |
| 5 | Vues secondaires regroupées : Thèmes, REX, Historique, Réglages | `05-vues-secondaires.html` | ☑ Validé (v2 allégée + dropdowns custom) |
| 6 | Créneaux Calendar (paramètres + propositions) | `06-calendar.html` | ☑ Validé (v2, agenda perso) — **amende SF-098/099/100/101** |
| 7 | Revue « Appliquer les décisions » + états vides | `07-revue-etats.html` | ☑ Validé |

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

## 7. Décisions de design à valider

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

**Clôture du lot 3 (2026-12-23)** : D-01 → D-13 validées. Réutilisation lot 4 :
variables CSS `--bg-*`/`--text-*`/`--rose`/`--violet`/`--bleu`, composants §4
(badges, boutons, onglets, dropdowns `dz`, panels, details), anatomie de ligne §4.3,
gabarits compacts des prototypes `app/public/proto/`.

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
SF-098→101 (agenda personnel).*

*Accès aux prototypes : ouverture directe des fichiers `app/public/proto/*.html`
(fonctionne hors ligne). À partir du lot 4, `node scripts/serve.mjs` les servira
sur `http://localhost:4319/proto/` — **aucun déploiement**, règle du projet.*
