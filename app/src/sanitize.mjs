const ALLOWED_TAGS = new Set(['p', 'br', 'strong', 'em', 'u', 'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'a']);
const DROP_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'head']);
const VOID_TAGS = new Set(['br', 'img', 'meta', 'link', 'input', 'hr']);

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function decodeEntities(value) {
  return String(value ?? '')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function safeHref(attributes) {
  const match = attributes.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  if (!match) return null;
  const value = decodeEntities(match[1] ?? match[2] ?? match[3] ?? '');
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function sanitizeHtml(value) {
  const input = String(value ?? '');
  const tokens = input.match(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+|</g) ?? [];
  let output = '';
  let droppedTag = null;
  let droppedDepth = 0;

  for (const token of tokens) {
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('</')) {
      const match = token.match(/^<\/\s*([a-zA-Z0-9]+)\s*>$/);
      const tag = match?.[1]?.toLowerCase();
      if (droppedTag) {
        if (tag === droppedTag) {
          droppedDepth -= 1;
          if (droppedDepth === 0) droppedTag = null;
        }
        continue;
      }
      if (tag && ALLOWED_TAGS.has(tag) && !VOID_TAGS.has(tag)) output += `</${tag}>`;
      continue;
    }
    if (token.startsWith('<')) {
      const match = token.match(/^<\s*([a-zA-Z0-9]+)([\s\S]*?)>$/);
      if (!match) {
        if (!droppedTag) output += '&lt;';
        continue;
      }
      const tag = match[1].toLowerCase();
      const attributes = match[2] ?? '';
      const selfClosing = /\/\s*>$/.test(token) || VOID_TAGS.has(tag);
      if (droppedTag) {
        if (!selfClosing && tag === droppedTag) droppedDepth += 1;
        continue;
      }
      if (DROP_CONTENT_TAGS.has(tag)) {
        if (!selfClosing) {
          droppedTag = tag;
          droppedDepth = 1;
        }
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) continue;
      if (tag === 'a') {
        const href = safeHref(attributes);
        output += href
          ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">`
          : '<a>';
      } else {
        output += `<${tag}>`;
      }
      continue;
    }
    if (!droppedTag) output += escapeHtml(token);
  }
  return output;
}

export function htmlToText(value) {
  return decodeEntities(
    sanitizeHtml(value)
      .replace(/<br\s*>/gi, '\n')
      .replace(/<\/(?:p|li|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  ).trim();
}
