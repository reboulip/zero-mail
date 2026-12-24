function domainOf(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.hostname : null;
  } catch {
    return null;
  }
}

export function describeLink(value, label = '') {
  let url;
  try {
    url = new URL(value);
  } catch {
    return { url: String(value), label: String(label), domain: null, blocked: true, divergent: false };
  }
  const blocked = !['http:', 'https:'].includes(url.protocol);
  const domain = blocked ? null : url.hostname;
  const labelDomain = domainOf(String(label).match(/https?:\/\/[^\s]+/)?.[0] ?? '');
  return {
    url: url.href,
    label: String(label),
    domain,
    blocked,
    divergent: Boolean(!blocked && labelDomain && labelDomain !== domain),
  };
}

export function extractLinks(text) {
  const source = String(text ?? '');
  const found = [];
  const occupied = [];
  const patterns = [
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    /<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const markdown = pattern.source.startsWith('\\[');
      const url = markdown ? match[2] : match[1];
      const label = markdown ? match[1] : match[2].replace(/<[^>]*>/g, '');
      found.push({ index: match.index, link: describeLink(url, label) });
      occupied.push([match.index, match.index + match[0].length]);
    }
  }
  for (const match of source.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    if (occupied.some(([start, end]) => match.index >= start && match.index < end)) continue;
    const url = match[0].replace(/[.,;!?)\]]+$/g, '');
    found.push({ index: match.index, link: describeLink(url, url) });
  }
  return found.sort((a, b) => a.index - b.index).map(item => item.link);
}

export function linkText(link) {
  if (link.blocked) return `Lien bloqué : ${link.url}`;
  const base = `${link.label ? `${link.label} — ` : ''}${link.url} (${link.domain})`;
  return link.divergent
    ? `${base} — Attention : le domaine affiché diffère du domaine réel.`
    : base;
}
