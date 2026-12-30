import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../app/public/index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../app/src/app.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../app/public/app.css', import.meta.url), 'utf8');
const protoStyles = readFileSync(new URL('../app/public/proto/proto.css', import.meta.url), 'utf8');
const links = readFileSync(new URL('../app/src/links.mjs', import.meta.url), 'utf8');
const actions = readFileSync(new URL('../app/src/actions.mjs', import.meta.url), 'utf8');

test('la page utilise des modules locaux sans script inline ni ressource externe', () => {
  assert.match(index, /<script type="module" src="\/src\/app\.js"><\/script>/);
  assert.doesNotMatch(index, /<script(?![^>]*src=)[^>]*>/i);
  assert.doesNotMatch(index, /(?:src|href)=["']https?:\/\//i);
  assert.doesNotMatch(index, /\son[a-z]+\s*=/i);
  assert.match(index, /href="\/proto\/proto\.css"/);
  assert.match(index, /href="\/app\.css"/);
});

test('le logo local est présent dans la navigation et le favicon', () => {
  assert.match(index, /<link rel="icon" href="\/assets\/zero-mail\.svg" type="image\/svg\+xml">/);
  assert.match(index, /<img class="logo-mark" src="\/assets\/zero-mail\.svg" alt="" width="28" height="28">/);
  assert.match(styles, /\.logo-mark\s*\{/);
});

test('le frontend rend les données comme du texte et ne charge aucun contenu actif', () => {
  for (const pattern of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /window\.open/, /new Image/, /XMLHttpRequest/]) {
    assert.doesNotMatch(script, pattern);
    assert.doesNotMatch(links, pattern);
  }
  assert.match(script, /textContent/);
  assert.match(script, /createElement/);
  assert.doesNotMatch(script, /createElement\(['"]img/);
  assert.doesNotMatch(script, /fetch\(\s*['"]https?:\/\//);
  assert.doesNotMatch(script, /\/api\/(?:ingest|calendar)(?:\/|['"])/);
  assert.doesNotMatch(script, /\/api\/(?:requests|decisions|application-requests)\/[^'"]*(?:process|execute)/);
  assert.doesNotMatch(script, /executeApplicationRequest|tools\.connector_/);
  assert.match(script, /body: \{ type, scope, confirm: true \}/);
  assert.match(script, /sessionStorage/);
});

test('les vues, filtres, détail, tâche et réglages sont présents et étiquetés', () => {
  for (const id of [
    'conversation-list', 'result-count', 'empty-state', 'detail-view', 'settings-view',
    'filters', 'search', 'sort', 'group', 'task-form', 'settings-form', 'freshness',
  ]) {
    assert.match(index, new RegExp(`id="${id}"`), id);
  }
  assert.match(index, /role="tablist"/);
  assert.match(index, /aria-label="Rechercher dans la base locale/);
  assert.match(index, /<label for="settings-time-zone"/);
  assert.match(index, /<label for="task-title"/);
  assert.match(styles, /@media\s*\(max-width:\s*900px\)/);
  assert.match(styles, /:focus-visible/);
});

test('les demandes D4 et le REX local sont présents sans exécution externe', () => {
  for (const id of [
    'refresh-request', 'reanalysis-request', 'correction-form', 'feedback-form',
    'rex-report-form', 'rex-reports', 'calendar-form', 'detail-slots',
  ]) {
    assert.match(index, new RegExp(`id="${id}"`), id);
  }
  assert.match(script, /createExplicitRequest/);
  assert.match(script, /rex\/consultation/);
  assert.match(script, /Copier le créneau/);
  assert.doesNotMatch(script, /tools\.connector_/);
});

test('les décisions et la revue sont présentes sans bouton d’exécution', () => {
  for (const id of [
    'apply-decisions', 'decisions-view', 'decision-filters', 'decisions-list',
    'application-review', 'draft-decision-form', 'label-decision-form',
  ]) {
    assert.match(index, new RegExp(`id="${id}"`), id);
  }
  assert.match(script, /createApplicationReview/);
  assert.match(script, /renderApplicationReview/);
  assert.doesNotMatch(index, /id="[^"]*execute[^"]*"/i);
});

test('les actions sortantes et les réglages de skill ne sont pas exposés', () => {
  assert.doesNotMatch(index, /id="(?:send-mail|create-event|refresh-gmail)"/);
  assert.doesNotMatch(script, /send_mail|create_event|update_event|delete_event|report_spam/);
  assert.doesNotMatch(index, /name="(?:prompt|analysis_version|skill)"/);
});

test('le lot 7 expose fraîcheur, envoi constaté, thèmes et insertion locale sans exécution', () => {
  for (const id of [
    'calendar-suggestion-justification', 'theme-proposal-form', 'theme-proposals', 'detail-slots',
  ]) {
    assert.match(index, new RegExp(`id="${id}"`), id);
  }
  for (const id of ['sent-archive-button', 'action-done-button', 'reply-external-button']) {
    assert.match(actions, new RegExp(`'${id}'`), id);
  }
  assert.match(script, /lastSyncError/);
  assert.match(script, /openSyncGaps/);
  assert.match(script, /choice: 'apply_local'/);
  assert.match(script, /choice: 'adopt_remote'/);
  assert.match(script, /slots\/\$\{slot\.id\}\/insert/);
  assert.match(script, /Insérer dans le brouillon local/);
  assert.doesNotMatch(script, /tools\.connector_|executeApplicationRequest/);
});

test('les lignes exposent des actions contextuelles sur le bon thread sans ouvrir le détail', () => {
  assert.match(script, /renderActionButtons\(actions, conversation, 'list'\)/);
  assert.match(script, /article\.append\(bar, unread, content, treatment, right, actions\)/);
  assert.match(script, /button\.dataset\.threadId = conversation\.thread_id/);
  assert.match(script, /event\.target\.closest\('a, button, input, select, textarea'\)/);
  assert.match(script, /body: \{ threadId: targetThreadId, actionType, \.\.\.options \}/);
  assert.match(script, /byId\('list-decision-feedback'\)/);
  assert.match(styles, /\.mail-actions\s*\{/);
});

test('le détail place les informations essentielles et les actions avant les contenus secondaires', () => {
  for (const id of [
    'detail-tags', 'detail-oneliner', 'detail-signals', 'analysis-panel',
    'detail-actions', 'detail-action-buttons', 'detail-messages',
  ]) {
    assert.match(index, new RegExp(`id="${id}"`), id);
  }
  const header = index.indexOf('class="detail-header"');
  const actionbar = index.indexOf('id="detail-actions"');
  const messages = index.indexOf('id="detail-messages"');
  const correction = index.indexOf('id="correction-panel"');
  assert.ok(header >= 0 && header < actionbar && actionbar < messages && messages < correction);
  assert.match(script, /function renderDetailSummary\(conversation\)/);
  assert.match(script, /renderActionButtons\(byId\('detail-action-buttons'\), conversation, 'detail'\)/);
  assert.match(protoStyles, /\.actionbar\s*\{[^}]*position:\s*sticky/);
  assert.match(styles, /#detail-view \.actionbar\s*\{[^}]*max-height:/);
});

test('les informations secondaires du détail sont dans des replis fermés par défaut', () => {
  for (const id of [
    'analysis-panel', 'links-panel', 'correction-panel', 'calendar-panel',
    'draft-panel', 'candidates-panel', 'tracking-panel',
  ]) {
    const tag = index.match(new RegExp(`<details[^>]*id="${id}"[^>]*>`, 'i'))?.[0];
    assert.ok(tag, id);
    assert.doesNotMatch(tag, /\sopen(?:\s|=|>)/i, id);
    assert.match(index, new RegExp(`<details[^>]*id="${id}"[^>]*>[\\s\\S]*?<summary[ >]`, 'i'), id);
  }
  assert.match(script, /Pièces jointes · \$\{message\.attachments\.length\}/);
});

test('les identifiants statiques de la page restent uniques', () => {
  const ids = [...index.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});
