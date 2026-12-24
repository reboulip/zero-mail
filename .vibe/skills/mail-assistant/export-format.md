# Format des exports JSON — contrat skill ↔ app web

Les fichiers `app/data/export-*.json` sont produits par le skill `mail-assistant`
(agent Vibe) et lus par l'app web locale. L'app affiche les données de
démonstration (`app/data/demo-*.json`, **même format**) quand aucun export n'est
présent. Tout champ optionnel absent est traité comme `null` côté app.

Règles d'assainissement : aucun token, aucune pièce jointe, corps tronqués à
500 caractères. Tous les timestamps sont convertis avec `toUtcIso()` avant stockage
ou export, au format UTC `toISOString()` terminé par `Z`. Le fuseau IANA `timeZone`
est conservé séparément pour l'affichage ; il n'intervient pas dans les tris, seuils
ou purges, qui comparent les instants UTC.

## `export-mails.json` / `demo-mails.json`

```json
{
  "generatedAt": "2025-01-15T08:30:00.000Z",
  "timeZone": "Europe/Paris",
  "source": "gmail | demo",
  "mails": [
    {
      "id": "thread-001",
      "from": "Alice Martin <alice@example.com>",
      "subject": "Relance devis",
      "date": "2025-01-15T07:12:00.000Z",
      "unread": true,
      "snippet": "Bonjour, je me permets de relancer...",
      "summary": "Alice relance le devis envoyé mardi et attend une réponse avant vendredi.",
      "priority": "haute | moyenne | basse",
      "priorityReason": "Relance avec échéance explicite.",
      "proposedLabels": ["Clients", "À répondre"],
      "suggestedDraft": "Bonjour Alice, ... (ou null)"
    }
  ]
}
```

- `id` : identifiant de thread Gmail, ou identifiant arbitraire en démo.
- `priority`, `priorityReason`, `proposedLabels`, `suggestedDraft`, `summary` :
  produits par l'agent ; `null` si non disponibles.

## `export-calendar.json` / `demo-calendar.json`

```json
{
  "generatedAt": "2025-01-15T08:30:00.000Z",
  "timeZone": "Europe/Paris",
  "source": "google-calendar | demo",
  "events": [
    {
      "id": "evt-001",
      "title": "Point hebdo équipe",
      "start": "2025-01-16T09:00:00.000Z",
      "end": "2025-01-16T10:00:00.000Z",
      "location": "Visio"
    }
  ],
  "proposedSlots": [
    {
      "start": "2025-01-16T13:00:00.000Z",
      "end": "2025-01-16T13:30:00.000Z",
      "label": "Créneau libre — 30 min"
    }
  ]
}
```

- `events` : événements existants sur la fenêtre exportée.
- `proposedSlots` : créneaux libres calculés par l'agent pour une durée donnée.
- `timeZone` : fuseau IANA utilisé uniquement pour présenter les dates à
  l'utilisateur. Les valeurs `start`, `end`, `date` et `generatedAt` restent en UTC.
