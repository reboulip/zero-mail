export const DEFAULT_SETTINGS = Object.freeze({
  time_zone: 'Europe/Paris',
  urgency_hours: 48,
  soon_days: 7,
  aging_watch_days: 15,
  aging_strong_days: 30,
  initial_sort: 'priority',
  attachment_preview: false,
  cache_retention_days: 7,
  rex_retention_days: 90,
});

const NUMERIC_KEYS = [
  'urgency_hours',
  'soon_days',
  'aging_watch_days',
  'aging_strong_days',
  'cache_retention_days',
  'rex_retention_days',
];
const SORT_VALUES = new Set(['priority', 'date', 'sender', 'subject', 'urgency', 'aging']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertKnownKeys(value, allowed) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`Réglage interdit ou inconnu : ${key}`);
  }
}

export function validateSettings(candidate) {
  if (!isObject(candidate)) throw new Error('Validation des réglages impossible : objet requis');
  assertKnownKeys(candidate, new Set([...Object.keys(DEFAULT_SETTINGS), 'version', 'updated_at']));
  const result = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (candidate[key] !== undefined) result[key] = candidate[key];
  }

  if (typeof result.time_zone !== 'string' || result.time_zone.length === 0) {
    throw new Error('Le fuseau doit être une zone IANA valide');
  }
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: result.time_zone }).format(new Date(0));
  } catch {
    throw new Error(`Fuseau IANA invalide : ${result.time_zone}`);
  }

  for (const key of NUMERIC_KEYS) {
    if (typeof result[key] !== 'number' || !Number.isFinite(result[key]) || result[key] <= 0) {
      throw new Error(`Le réglage ${key} doit être un nombre strictement positif`);
    }
  }
  if (result.urgency_hours > result.soon_days * 24) {
    throw new Error('Le seuil d’urgence ne peut pas dépasser le seuil d’échéance proche');
  }
  if (result.aging_watch_days > result.aging_strong_days) {
    throw new Error('Le seuil de surveillance ne peut pas dépasser l’ancienneté forte');
  }
  if (!SORT_VALUES.has(result.initial_sort)) {
    throw new Error(`Tri initial invalide : ${result.initial_sort}`);
  }
  if (typeof result.attachment_preview !== 'boolean') {
    throw new Error('Le réglage d’aperçu des pièces jointes doit être booléen');
  }
  return result;
}

function parseValue(key, value) {
  if (NUMERIC_KEYS.includes(key)) return Number(value);
  if (key === 'attachment_preview') return value === '1' || value === 'true';
  return value;
}

function serializeValue(value) {
  if (typeof value === 'boolean') return value ? '1' : '0';
  return String(value);
}

export function readSettings(db) {
  const rows = db.prepare('SELECT key, value, version, updated_at FROM settings').all();
  const candidate = { ...DEFAULT_SETTINGS };
  let version = 1;
  let updatedAt = null;
  for (const row of rows) {
    if (Object.hasOwn(DEFAULT_SETTINGS, row.key)) candidate[row.key] = parseValue(row.key, row.value);
    version = Math.max(version, Number(row.version) || 1);
    if (row.updated_at && (!updatedAt || row.updated_at > updatedAt)) updatedAt = row.updated_at;
  }
  return { ...validateSettings(candidate), version, updated_at: updatedAt };
}

function timestamp(now) {
  const date = new Date(now);
  if (Number.isNaN(date.getTime())) throw new Error('Horodatage des réglages invalide');
  return date.toISOString();
}

function saveSettings(db, settings, version, updatedAt) {
  const upsert = db.prepare(`INSERT INTO settings (key, value, version, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value,
      version = excluded.version, updated_at = excluded.updated_at`);
  for (const [key, value] of Object.entries(settings)) {
    upsert.run(key, serializeValue(value), version, updatedAt);
  }
}

export function writeSettings(db, patch, { now = Date.now() } = {}) {
  if (!isObject(patch)) throw new Error('Validation des réglages impossible : objet requis');
  assertKnownKeys(patch, new Set(Object.keys(DEFAULT_SETTINGS)));
  db.exec('BEGIN IMMEDIATE;');
  try {
    const current = readSettings(db);
    const settings = validateSettings({ ...current, ...patch });
    const version = current.version + 1;
    saveSettings(db, settings, version, timestamp(now));
    db.exec('COMMIT;');
    return readSettings(db);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}

export function resetSettings(db, { now = Date.now(), confirm = false } = {}) {
  if (confirm !== true) throw new Error('Confirmation explicite requise pour réinitialiser les réglages');
  db.exec('BEGIN IMMEDIATE;');
  try {
    const current = readSettings(db);
    const settings = validateSettings(DEFAULT_SETTINGS);
    saveSettings(db, settings, current.version + 1, timestamp(now));
    db.exec('COMMIT;');
    return readSettings(db);
  } catch (error) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw error;
  }
}
