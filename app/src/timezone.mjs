function zonedParts(date, timeZone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const values = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== 'literal') values[part.type] = Number(part.value);
    }
    return {
      year: values.year,
      month: values.month,
      day: values.day,
      hour: values.hour,
      minute: values.minute,
      second: values.second,
    };
  } catch {
    throw new Error(`Fuseau IANA invalide : ${timeZone}`);
  }
}

function utcValue(parts) {
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second ?? 0,
  );
}

function parseLocal(value) {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) throw new Error('Format de date locale invalide : AAAA-MM-JJTHH:mm attendu');
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? 0),
  };
  const date = new Date(utcValue(parts));
  if (date.getUTCFullYear() !== parts.year || date.getUTCMonth() + 1 !== parts.month
    || date.getUTCDate() !== parts.day || date.getUTCHours() !== parts.hour
    || date.getUTCMinutes() !== parts.minute || date.getUTCSeconds() !== parts.second) {
    throw new Error('Date locale invalide');
  }
  return { parts, guess: utcValue(parts) };
}

function sameParts(a, b) {
  return a.year === b.year && a.month === b.month && a.day === b.day
    && a.hour === b.hour && a.minute === b.minute && a.second === b.second;
}

export function zonedDateTimeToUtc(value, timeZone) {
  const { parts, guess } = parseLocal(value);
  let candidate = guess;
  for (let attempt = 0; attempt < 4; attempt++) {
    const actual = zonedParts(new Date(candidate), timeZone);
    const offset = utcValue(actual) - candidate;
    const next = guess - offset;
    if (next === candidate) break;
    candidate = next;
  }
  const actual = zonedParts(new Date(candidate), timeZone);
  if (!sameParts(actual, { ...parts, second: parts.second ?? 0 })) {
    throw new Error('Heure locale inexistante ou ambiguë dans ce fuseau');
  }
  return new Date(candidate).toISOString();
}

export function utcToZonedDateTime(value, timeZone) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Date UTC invalide');
  const parts = zonedParts(date, timeZone);
  const pad = number => String(number).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}
