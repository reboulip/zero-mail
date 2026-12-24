import { utcToZonedDateTime, zonedDateTimeToUtc } from './timezone.mjs';

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const NUMBER_WORDS = new Map([
  ['un', 1], ['une', 1], ['deux', 2], ['trois', 3], ['quatre', 4], ['cinq', 5],
  ['six', 6], ['sept', 7], ['huit', 8], ['neuf', 9], ['dix', 10],
]);

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function latestMessage(messages) {
  return [...messages].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).at(-1) ?? null;
}

function localDay(value, timeZone) {
  return utcToZonedDateTime(value, timeZone).slice(0, 10);
}

function addDays(day, amount) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function atLocalTime(day, hour, minute, timeZone) {
  return zonedDateTimeToUtc(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, timeZone);
}

function extractedTime(match, fallbackHour = 18) {
  const time = match.match(/(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i);
  if (!time) return { hour: fallbackHour, minute: 0 };
  const hour = Number(time[1]);
  const minute = Number(time[2] ?? 0);
  if (hour > 23 || minute > 59) return { hour: fallbackHour, minute: 0 };
  return { hour, minute };
}

export function resolveFrenchDeadline(messages, timeZone = 'Europe/Paris') {
  const message = latestMessage(messages);
  if (!message) return null;
  const source = [message.subject, message.snippet, message.contentText].filter(Boolean).join('\n');
  const normalized = normalize(source);
  const messageDay = localDay(message.date, timeZone);
  let day = null;
  let hour = 18;
  let minute = 0;
  let matched = null;

  const relative = normalized.match(/dans\s+(\d+|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+jours?/i);
  if (relative) {
    const amount = NUMBER_WORDS.get(relative[1]) ?? Number(relative[1]);
    if (Number.isSafeInteger(amount) && amount >= 0 && amount <= 365) {
      day = addDays(messageDay, amount);
      matched = relative[0];
    }
  }
  if (!day && /apres[- ]demain/.test(normalized)) {
    day = addDays(messageDay, 2);
    matched = 'après-demain';
  } else if (!day && /demain/.test(normalized)) {
    day = addDays(messageDay, 1);
    matched = 'demain';
  } else if (!day && /aujourd[' ]hui/.test(normalized)) {
    day = messageDay;
    hour = 23;
    minute = 59;
    matched = "aujourd'hui";
  }
  if (!day) {
    const weekday = normalized.match(/(?:avant\s+)?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?:\s+(\d{1,2})\s*(?:h|:)\s*(\d{2})?)?/i);
    if (weekday) {
      const current = new Date(`${messageDay}T00:00:00.000Z`).getUTCDay();
      const target = WEEKDAYS.indexOf(weekday[1]);
      let delta = (target - current + 7) % 7;
      const time = extractedTime(weekday[0]);
      hour = time.hour;
      minute = time.minute;
      if (delta === 0 && atLocalTime(messageDay, hour, minute, timeZone) <= message.date) delta = 7;
      day = addDays(messageDay, delta);
      matched = weekday[0];
    }
  }
  if (!day) return null;
  return {
    deadlineAt: atLocalTime(day, hour, minute, timeZone),
    deadlineSource: matched,
    deadlineOrigin: 'estimated',
    deadlineTimezone: timeZone,
    deadlineRelative: true,
  };
}

function classify(source) {
  const normalized = normalize(source);
  if (/(pouvez[- ]vous|peux[- ]tu|merci de (?:repondre|répondre)|question|\?)/.test(normalized)
    && !/(newsletter|desinscription|desabonnement)/.test(normalized)) {
    return {
      type: 'reponse',
      confidence: 0.88,
      justification: 'Règle locale : une question ou une demande de réponse explicite est présente.',
    };
  }
  if (/(veuillez|merci de|action requise|a faire|afin de|signer|payer|facture|avant\s+(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))/.test(normalized)) {
    return {
      type: 'action',
      confidence: 0.8,
      justification: 'Règle locale : une action ou une échéance explicite est demandée.',
    };
  }
  if (/(newsletter|desinscription|desabonnement|no[- ]reply|pour information|\bfyi\b)/.test(normalized)) {
    return {
      type: 'alire',
      confidence: 0.74,
      justification: 'Règle locale : le message est informatif ou automatique, sans action explicite détectée.',
    };
  }
  return {
    type: 'inclassable',
    confidence: 0.2,
    justification: 'Règle locale : aucun indice suffisant ; ventilation humaine requise.',
  };
}

function detectTheme(source) {
  const normalized = normalize(source);
  const themes = [
    ['Finance', /facture|paiement|budget|devis|iban|bank|banque/],
    ['Admin', /administratif|certificat|attestation|impot| assurance |mutuelle/],
    ['Projet', /projet|reunion|livrable|planning|deadline|milestone/],
    ['Client', /client|commande|support|incident|contrat/],
    ['Personnel', /famille|ami|sante|medecin|vacances/],
  ];
  return themes.find(([, pattern]) => pattern.test(normalized))?.[0] ?? null;
}

function addressDomain(value) {
  return String(value ?? '').match(/@([A-Z0-9.-]+\.[A-Z]{2,})/i)?.[1]?.toLowerCase() ?? null;
}

function hasMisleadingLink(messages) {
  for (const message of messages) {
    const html = message.contentHtml ?? '';
    for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = match[1].match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i)?.[1];
      if (!href) continue;
      const visible = match[2].replace(/<[^>]+>/g, ' ');
      const visibleUrl = visible.match(/https?:\/\/[^\s<]+/i)?.[0]
        ?? (visible.match(/\b(?:[A-Z0-9-]+\.)+[A-Z]{2,}\b/i)?.[0] ? `https://${visible.match(/\b(?:[A-Z0-9-]+\.)+[A-Z]{2,}\b/i)[0]}` : null);
      if (!visibleUrl) continue;
      try {
        if (new URL(href).hostname.toLowerCase() !== new URL(visibleUrl).hostname.toLowerCase()) return true;
      } catch {}
    }
  }
  return false;
}

export function detectPhishing(messages) {
  const suspicion = [];
  const uncertainty = [];
  const source = normalize(messages.map(message => [
    message.sender, message.replyTo, message.subject, message.snippet, message.contentText, message.contentHtml,
  ].filter(Boolean).join('\n')).join('\n'));
  const authentication = {};
  for (const key of ['spf', 'dkim', 'dmarc']) {
    const values = messages.map(message => message.authentication?.[key]).filter(Boolean);
    if (values.length > 0) authentication[key] = values.includes('fail') ? 'fail' : values.includes('unknown') ? 'unknown' : 'pass';
  }
  const credential = /(mot de passe|password|identifiant|credentials|code confidentiel)/.test(source);
  const payment = /(paiement urgent|verifier votre compte|compte suspendu|iban|rib|carte bancaire)/.test(source);
  const urgent = /(urgent|immediatement|sous 24|derniere chance|suspendu)/.test(source);
  const riskyAttachment = messages.some(message => (message.attachments ?? []).some(attachment => {
    const risk = normalize(attachment.risk);
    const name = normalize(attachment.name);
    return /eleve|risque|suspect/.test(risk) || /\.(?:exe|scr|js|jar|bat|cmd)$/.test(name);
  }));
  const replyMismatch = messages.some(message => {
    const sender = addressDomain(message.sender);
    const replyTo = addressDomain(message.replyTo);
    return sender && replyTo && sender !== replyTo;
  });
  if (replyMismatch) suspicion.push('Domaine de Reply-To différent du domaine de l’expéditeur.');
  if (Object.values(authentication).includes('fail')) suspicion.push('Échec d’authentification SPF, DKIM ou DMARC.');
  if (credential) suspicion.push('Demande de credentials ou d’informations sensibles.');
  if (payment) suspicion.push('Demande de paiement ou de coordonnées bancaires.');
  if (urgent && (credential || payment)) suspicion.push('Pression urgente associée à une demande sensible.');
  if (hasMisleadingLink(messages)) suspicion.push('Domaine visible différent du domaine réel d’un lien.');
  if (riskyAttachment) suspicion.push('Pièce jointe au format ou au risque nécessitant une vigilance renforcée.');
  if (suspicion.length === 0) {
    uncertainty.push('Authentification indisponible ou indicateurs insuffisants : aucun mail n’est garanti sûr.');
  }
  return {
    status: suspicion.length > 0 ? 'suspect' : 'indeterminate',
    motifs: [...suspicion, ...uncertainty],
    authentication: Object.keys(authentication).length > 0 ? authentication : null,
  };
}

export function suggestCalendar(messages, deadline, timeZone = 'Europe/Paris') {
  const message = latestMessage(messages);
  if (!message) return null;
  const source = normalize([message.subject, message.snippet, message.contentText].filter(Boolean).join('\n'));
  if (!/(rendez[- ]vous|reunion|visio|appel|entretien|creneau)/.test(source)) return null;
  const baseDay = localDay(message.date, timeZone);
  const windowStart = atLocalTime(addDays(baseDay, 1), 9, 0, timeZone);
  const windowEnd = atLocalTime(addDays(baseDay, 8), 18, 0, timeZone);
  return {
    durationMinutes: 30,
    windowStart,
    windowEnd,
    location: /visio|visoconference/.test(source) ? 'Visio' : 'À définir',
    timeZone,
    justification: deadline
      ? 'Règle locale : demande de rendez-vous avec une échéance détectée ; paramètres à confirmer.'
      : 'Règle locale : demande de rendez-vous détectée ; paramètres à confirmer.',
  };
}

export function deriveLocalAnalysis(messages, { timeZone = 'Europe/Paris' } = {}) {
  const message = latestMessage(messages);
  if (!message) return null;
  const source = [message.sender, message.subject, message.snippet, message.contentText]
    .filter(Boolean).join('\n');
  const classification = classify(source);
  const deadline = resolveFrenchDeadline(messages, timeZone);
  const urgent = /(urgent|immediat|derniere chance|avant\s+(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))/.test(normalize(source));
  return {
    oneLiner: message.snippet ?? message.subject ?? 'Analyse locale disponible.',
    ...classification,
    theme: detectTheme(source),
    importance: urgent ? 'haute' : classification.type === 'alire' ? 'basse' : 'moyenne',
    deadlineAt: deadline?.deadlineAt ?? null,
    deadlineSource: deadline?.deadlineSource ?? null,
    deadlineOrigin: deadline?.deadlineOrigin ?? null,
    deadlineTimezone: deadline?.deadlineTimezone ?? null,
    deadlineRelative: deadline?.deadlineRelative ?? false,
    urgencyEstimatedAt: null,
    proposedLabels: [],
    suggestedDraft: null,
    phishing: detectPhishing(messages),
    calendarSuggestion: suggestCalendar(messages, deadline, timeZone),
  };
}
