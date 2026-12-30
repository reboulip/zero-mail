import {
  attentionFor,
  countConversations,
  emptyState,
  filterConversations,
  groupConversations,
  sortConversations,
} from './model.mjs';
import { extractLinks, linkText } from './links.mjs';
import { actionsForConversation } from './actions.mjs';
import { DEFAULT_SETTINGS } from './settings.mjs';
import { utcToZonedDateTime, zonedDateTimeToUtc } from './timezone.mjs';

const TYPE_LABELS = {
  alire: 'À lire',
  action: 'Action à faire',
  reponse: 'Réponse attendue',
  inclassable: 'Inclassable',
};
const EMPTY_LABELS = {
  inbox_empty: 'Inbox vide : aucune conversation locale à traiter.',
  no_results: 'Aucun résultat pour ces filtres. Utilisez « Réinitialiser » pour retrouver toutes les conversations.',
  no_inclassable: 'Aucune conversation inclassable dans les données locales.',
  analysis_pending: 'Analyse en attente pour cette conversation.',
  analysis_unavailable: 'Analyse indisponible : les candidats conservés sont à revalider, aucun résumé vide n’est inventé.',
};
const SESSION_KEY = 'zero-mail-session-v1';
const state = {
  conversations: [],
  counts: null,
  settings: { ...DEFAULT_SETTINGS },
  filters: {
    type: 'all',
    read: '',
    theme: '',
    sender: '',
    attention: '',
    decision: '',
    treatment: '',
    gapOpen: false,
    search: '',
  },
  sort: 'priority',
  group: 'none',
  selected: null,
  rex: null,
  decisions: [],
  applicationRequests: [],
  selectedApplication: null,
  themeProposals: [],
  maintenance: null,
};

function byId(id) {
  return document.getElementById(id);
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function showToast(message, error = false) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, error ? 8000 : 4000);
}

async function api(path, options = {}) {
  const config = {
    ...options,
    headers: { Accept: 'application/json', ...(options.headers ?? {}) },
  };
  if (config.body && typeof config.body !== 'string') {
    config.body = JSON.stringify(config.body);
    config.headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(path, config);
  const data = await response.json().catch(() => ({ error: 'Réponse JSON illisible' }));
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

async function createExplicitRequest(type, scope) {
  const data = await api('/api/requests', {
    method: 'POST',
    body: { type, scope, confirm: true },
  });
  showToast(`Demande #${data.request.id} confirmée et enregistrée. L’app n’a appelé aucun service externe ; le skill local peut maintenant la traiter.`);
  return data.request;
}

function formatDate(value) {
  if (!value) return 'Date indisponible';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date invalide';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: state.settings.time_zone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatRelative(value) {
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return 'Date indisponible';
  const delta = Date.now() - timestamp;
  const abs = Math.abs(delta);
  if (abs < 60_000) return 'à l’instant';
  const duration = abs < 3_600_000
    ? `${Math.floor(abs / 60_000)} min`
    : abs < 86_400_000
      ? `${Math.floor(abs / 3_600_000)} h`
      : `${Math.floor(abs / 86_400_000)} j`;
  return delta >= 0 ? `il y a ${duration}` : `dans ${duration}`;
}

function signalClass(signal) {
  if (signal.code === 'failed') return 'badge b-rose-fort';
  if (signal.code === 'estimated') return 'badge b-violet-clair';
  if (signal.level <= 3) return 'badge b-rose';
  if (signal.level <= 6) return 'badge b-violet';
  if (signal.level === 7) return 'badge b-bleu';
  return 'badge';
}

function saveSession() {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ sort: state.sort, group: state.group }));
  } catch {}
}

function restoreSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null');
    if (saved && ['priority', 'date', 'sender', 'subject', 'urgency', 'aging'].includes(saved.sort)) {
      state.sort = saved.sort;
    }
    if (saved && ['none', 'theme', 'sender', 'subject', 'date'].includes(saved.group)) {
      state.group = saved.group;
    }
  } catch {}
  byId('sort').value = state.sort;
  byId('group').value = state.group;
}

function fillSelect(id, values, current) {
  const select = byId(id);
  const first = select.querySelector('option');
  select.replaceChildren(first);
  for (const value of values) {
    const option = make('option', '', value);
    option.value = value;
    select.append(option);
  }
  select.value = values.includes(current) ? current : '';
  return select.value;
}

function renderFilterOptions() {
  const themes = [...new Set(state.conversations.map(row => row.theme || 'Sans thème'))].sort((a, b) => a.localeCompare(b, 'fr'));
  const senders = [...new Set(state.conversations.map(row => row.sender).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  state.filters.theme = fillSelect('filter-theme', themes, state.filters.theme);
  state.filters.sender = fillSelect('filter-sender', senders, state.filters.sender);
}

function renderFreshness() {
  const container = byId('freshness');
  container.replaceChildren();
  if (!state.counts) {
    container.textContent = 'Données locales non chargées.';
    return;
  }
  const sync = make('span', '', `Dernière réussite : ${formatDate(state.counts.lastSuccessfulSync)}`);
  const decisions = make('span', '', `${state.counts.pendingDecisions} décision(s) en attente, ${state.counts.failedDecisions} en échec`);
  const gaps = make('span', 'violet', `${state.counts.openGaps} écart(s) de projection ouvert(s)`);
  const syncGaps = make('span', 'violet', `${state.counts.openSyncGaps ?? 0} écart(s) de labels distants ouvert(s)`);
  const unanalyzed = make('span', '', `${state.counts.unanalyzed ?? 0} analyse(s) indisponible(s)`);
  container.append(sync, decisions, gaps, syncGaps, unanalyzed);
  if (state.counts.lastSyncError) {
    container.append(make('span', 'proposition confirm', 'Dernière synchronisation en erreur : les données locales précédentes restent consultables.'));
  }
}

function hasActiveFilters() {
  return state.filters.type !== 'all' || Boolean(
    state.filters.read || state.filters.theme || state.filters.sender || state.filters.attention
    || state.filters.decision || state.filters.treatment || state.filters.gapOpen || state.filters.search,
  );
}

function renderTabs(counts) {
  document.querySelectorAll('[data-type-tab]').forEach(button => {
    const type = button.dataset.typeTab;
    const selected = state.filters.type === type;
    button.setAttribute('aria-selected', String(selected));
    const value = type === 'all' ? counts.total : counts.byType[type] ?? 0;
    button.querySelector('.count').textContent = String(value);
  });
}

function treatmentBadge(text, className = 'badge') {
  return make('span', className, text);
}

function renderActionButtons(container, conversation, context) {
  const actions = actionsForConversation(conversation, context);
  container.replaceChildren();
  for (const action of actions) {
    const className = action.primary ? 'btn btn-primary' : action.actionType ? 'btn' : 'btn-tertiary';
    const button = make('button', className, action.label);
    button.type = 'button';
    button.dataset.threadId = conversation.thread_id;
    button.title = action.description;
    if (context === 'detail') button.id = action.id;
    else button.setAttribute('aria-label', `${action.label} — ${conversation.subject || 'Objet indisponible'}`);
    if (action.actionType) button.dataset.decisionAction = action.actionType;
    else button.dataset.actionFocus = action.focusTarget;
    container.append(button);
  }
}

function conversationSummary(conversation) {
  if (conversation.analysis_state === 'revalidate') {
    return `Analyse à revalider — ${conversation.one_liner ?? 'candidats conservés sans gagnant automatique'}`;
  }
  return conversation.one_liner ?? (conversation.analysis_state === 'unavailable' ? 'Analyse indisponible' : 'Résumé indisponible');
}

function renderConversation(conversation) {
  const article = make('article', `mail ${Number(conversation.unread) === 1 ? 'unread' : 'read'}`);
  article.dataset.threadId = conversation.thread_id;
  const type = conversation.type ?? 'unknown';
  const typeLabel = TYPE_LABELS[conversation.type] ?? 'Type indisponible';
  const bar = make('span', `bar-type bar-${type}`);
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `Type : ${typeLabel}`);
  bar.title = `Type : ${typeLabel}`;
  const unread = make('span', `unread-dot ${Number(conversation.unread) === 1 ? 'dot-unread' : 'dot-read'}`);
  unread.setAttribute('role', 'img');
  unread.setAttribute('aria-label', Number(conversation.unread) === 1 ? 'Non lu' : 'Lu');

  const content = make('div');
  const head = make('div', 'head');
  const subject = make('h2', 'subject');
  const link = make('a', '', conversation.subject || 'Objet indisponible');
  link.href = `#conversation-${encodeURIComponent(conversation.thread_id)}`;
  link.addEventListener('click', event => {
    event.preventDefault();
    openDetail(conversation.thread_id);
  });
  subject.append(link);
  head.append(subject, make('span', 'from', conversation.sender), make('span', 'theme', conversation.theme || 'Sans thème'));
  const oneliner = make('p', 'oneliner');
  const attention = attentionFor(conversation, state.settings, Date.now());
  const signals = attention.signals.length > 0 ? attention.signals : [attention];
  for (const signal of signals) oneliner.append(make('span', signalClass(signal), signal.label));
  oneliner.append(make('span', '', conversationSummary(conversation)));
  content.append(head, oneliner);

  const treatment = make('div', 'treatment');
  if (conversation.decision_status === 'failed') treatment.append(treatmentBadge('Échec', 'badge b-rose-fort'));
  else if (conversation.decision_status === 'pending') treatment.append(treatmentBadge('En attente', 'badge b-bleu'));
  else if (conversation.decision_status === 'in_progress') treatment.append(treatmentBadge('En cours', 'badge b-violet'));
  else if (conversation.decision_status === 'done') treatment.append(treatmentBadge('Terminé', 'badge b-bleu'));
  else if (conversation.decision_status === 'cancelled') treatment.append(treatmentBadge('Annulé'));
  if (conversation.task) treatment.append(treatmentBadge(`Tâche · ${conversation.task.status}`));
  if (conversation.has_drafts) treatment.append(treatmentBadge('Brouillon prêt'));
  if (Number(conversation.open_gaps) > 0) treatment.append(treatmentBadge(`${conversation.open_gaps} écart(s) ouvert(s)`, 'badge b-violet'));

  const right = make('div', 'right');
  const date = make('span', 'date', formatRelative(conversation.last_message_at));
  date.title = formatDate(conversation.last_message_at);
  right.append(date, make('span', 'hint', `${conversation.message_count} message(s)`));
  if (conversation.has_attachments) right.append(make('span', 'hint', 'Pièces jointes · métadonnées seules'));
  const actions = make('div', 'mail-actions');
  actions.setAttribute('role', 'group');
  actions.setAttribute('aria-label', `Actions pour ${conversation.subject || 'cette conversation'}`);
  renderActionButtons(actions, conversation, 'list');
  article.append(bar, unread, content, treatment, right, actions);
  article.addEventListener('click', event => {
    if (event.target.closest('a, button, input, select, textarea')) return;
    openDetail(conversation.thread_id);
  });
  return article;
}

function renderDashboard() {
  const counts = countConversations(state.conversations);
  renderTabs(counts);
  const filtered = filterConversations(state.conversations, state.filters, state.settings, Date.now());
  const sorted = sortConversations(filtered, state.settings, Date.now(), state.sort);
  const groups = groupConversations(sorted, state.group, state.settings);
  const list = byId('conversation-list');
  list.replaceChildren();
  for (const group of groups) {
    if (state.group !== 'none') list.append(make('h2', 'group-title', `${group.label} · ${group.conversations.length}`));
    for (const conversation of group.conversations) list.append(renderConversation(conversation));
  }
  byId('result-count').textContent = `${filtered.length} conversation(s) sur ${counts.total} · tri : ${byId('sort').selectedOptions[0].textContent}`;
  byId('reset-filters').hidden = !hasActiveFilters();
  const analysisState = filtered.length > 0 && filtered.every(row => row.analysis_state === 'unavailable')
    ? 'unavailable'
    : null;
  const empty = emptyState({
    total: state.conversations.length,
    filtered: filtered.length,
    type: state.filters.type,
    typeCount: state.filters.type === 'all' ? counts.total : counts.byType[state.filters.type] ?? 0,
    analysisState,
  });
  const emptyElement = byId('empty-state');
  emptyElement.hidden = !empty;
  emptyElement.textContent = empty ? EMPTY_LABELS[empty] : '';
  renderFreshness();
}

function readFilters() {
  state.filters.read = byId('filter-read').value;
  state.filters.theme = byId('filter-theme').value;
  state.filters.sender = byId('filter-sender').value;
  state.filters.attention = byId('filter-attention').value;
  state.filters.decision = byId('filter-decision').value;
  state.filters.treatment = byId('filter-treatment').value;
  state.filters.search = byId('search').value;
  state.filters.gapOpen = byId('filter-gap').getAttribute('aria-pressed') === 'true';
  state.sort = byId('sort').value;
  state.group = byId('group').value;
  saveSession();
  renderDashboard();
}

function resetFilters() {
  state.filters = {
    type: 'all', read: '', theme: '', sender: '', attention: '', decision: '', treatment: '', gapOpen: false, search: '',
  };
  byId('filters').reset();
  byId('sort').value = state.sort;
  byId('group').value = state.group;
  byId('filter-gap').setAttribute('aria-pressed', 'false');
  renderFilterOptions();
  renderDashboard();
}

async function loadDashboard() {
  try {
    const [data, settings] = await Promise.all([api('/api/conversations'), api('/api/settings')]);
    state.conversations = data.conversations;
    state.counts = data.counts;
    state.settings = settings;
    renderFilterOptions();
    renderDashboard();
  } catch (error) {
    showToast(`Base locale indisponible : ${error.message}`, true);
    byId('freshness').textContent = 'Erreur de lecture. Les dernières données affichées restent consultables.';
  }
}

function showView(view) {
  byId('main').classList.toggle('reading', view === 'detail');
  byId('main').querySelector('.page-head').hidden = view === 'detail';
  byId('dashboard-view').hidden = view !== 'dashboard';
  byId('detail-view').hidden = view !== 'detail';
  byId('settings-view').hidden = view !== 'settings';
  byId('decisions-view').hidden = view !== 'decisions';
  if (view === 'dashboard') byId('nav-dashboard').setAttribute('aria-current', 'page');
  else byId('nav-dashboard').removeAttribute('aria-current');
  if (view === 'settings') byId('nav-settings').setAttribute('aria-current', 'page');
  else byId('nav-settings').removeAttribute('aria-current');
  if (view === 'decisions') byId('nav-decisions').setAttribute('aria-current', 'page');
  else byId('nav-decisions').removeAttribute('aria-current');
  byId('page-title').textContent = view === 'detail' ? 'Conversation'
    : view === 'settings' ? 'Réglages locaux'
      : view === 'decisions' ? 'Décisions et application' : 'À traiter';
  document.title = `zero-mail — ${byId('page-title').textContent}`;
}

function addKv(container, label, value) {
  const row = make('div', 'kv');
  row.append(make('strong', '', label), make('span', '', value ?? 'Indisponible'));
  container.append(row);
}

function renderAnalysis(container, conversation, analyses) {
  container.replaceChildren();
  const analysis = conversation.analysis;
  addKv(container, 'Type', TYPE_LABELS[conversation.type] ?? 'Indisponible');
  addKv(container, 'Importance', analysis?.importance ?? conversation.importance);
  addKv(container, 'Thème', conversation.theme ?? 'Sans thème');
  addKv(container, 'Confiance', analysis?.confidence);
  addKv(container, 'Justification', analysis?.justification);
  addKv(container, 'Échéance', analysis?.deadline_at ? formatDate(analysis.deadline_at) : 'Sans échéance déclarée');
  addKv(container, 'Origine de l’échéance', analysis?.deadline_origin === 'confirmed'
    ? 'confirmée'
    : analysis?.deadline_origin === 'estimated' || analysis?.deadline_relative === 1 ? 'estimée · à confirmer' : analysis?.deadline_origin);
  addKv(container, 'Texte source', analysis?.deadline_source);
  if (analysis?.phishing) {
    addKv(container, 'Phishing', analysis.phishing.status === 'suspect' ? 'suspect' : 'indéterminé · jamais garanti sûr');
    addKv(container, 'Motifs de vigilance', (analysis.phishing.motifs ?? []).join(' '));
  }
  addKv(container, 'Fuseau de l’échéance', analysis?.deadline_timezone);
  addKv(container, 'Version source', conversation.source_version);
  addKv(container, 'Version d’analyse', analysis?.analysis_version);
  if (conversation.analysis_state === 'revalidate' || conversation.needs_revalidation === 1) {
    container.append(make('p', 'proposition confirm', 'Analyse à revalider : les valeurs historiques sont visibles mais ne sont pas présentées comme validées.'));
  }
  if (analyses.length > 1) {
    container.append(make('p', 'hint', `${analyses.length} candidats conservés. Aucun gagnant n’est choisi silencieusement en cas de conflit.`));
  }
}

function renderMessages(container, messages, threadId) {
  container.replaceChildren();
  if (messages.length === 0) {
    container.append(make('p', 'empty-state', 'Aucun message disponible.'));
    return;
  }
  for (const [index, message] of messages.entries()) {
    const article = make('article', `detail-message${index === messages.length - 1 ? ' last-message' : ''}`);
    article.append(make('h3', '', message.subject || 'Objet indisponible'));
    article.append(make('p', 'metadata', `${message.sender} · ${formatDate(message.date)}${index === messages.length - 1 ? ' · Dernier message' : ''}`));
    article.append(make('p', '', message.content_text ?? message.snippet ?? 'Contenu texte indisponible. Le HTML n’est pas rendu.'));
    if (Array.isArray(message.attachments) && message.attachments.length > 0) {
      const list = make('ul', 'attachment-list');
      for (const attachment of message.attachments) {
        const text = [attachment.name ?? 'Nom indisponible', attachment.mime ?? attachment.type, attachment.size ? `${attachment.size} octets` : 'Taille inconnue', attachment.risk ?? 'Risque non évalué'].filter(Boolean).join(' · ');
        const item = make('li', '', text);
        const preview = make('button', 'btn-tertiary', 'Demander l’aperçu');
        preview.type = 'button';
        preview.disabled = !state.settings.attachment_preview;
        preview.title = state.settings.attachment_preview
          ? 'Enregistre une demande explicite, sans récupérer le contenu dans l’app.'
          : 'Activez l’option dans les réglages locaux pour demander un aperçu.';
        preview.addEventListener('click', async () => {
          try {
            await createExplicitRequest('attachment', {
              threadId,
              messageId: message.id,
              attachmentId: attachment.id ?? attachment.name,
            });
          } catch (error) {
            showToast(`Demande d’aperçu refusée : ${error.message}`, true);
          }
        });
        item.append(preview);
        list.append(item);
      }
      const details = make('details');
      details.append(make('summary', '', `Pièces jointes · ${message.attachments.length}`));
      const body = make('div', 'details-body');
      body.append(make('p', 'hint', 'Métadonnées seules par défaut. Un aperçu exige une option et une demande explicite ; aucun contenu n’est récupéré par l’app.'), list);
      details.append(body);
      article.append(details);
    }
    container.append(article);
  }
}

function renderLinks(container, messages) {
  container.replaceChildren();
  const links = extractLinks(messages.flatMap(message => [message.content_text, message.snippet]).filter(Boolean).join('\n'));
  if (links.length === 0) {
    container.append(make('p', 'hint', 'Aucun lien HTTP détecté dans les textes stockés.'));
    return;
  }
  for (const link of links) {
    const item = make('div', 'link-item');
    item.append(make('span', '', linkText(link)));
    if (!link.blocked) {
      const button = make('button', 'btn-tertiary', 'Copier le lien');
      button.type = 'button';
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(link.url);
          showToast('Lien copié. Aucune page n’a été ouverte.');
        } catch {
          showToast('Copie impossible dans ce navigateur.', true);
        }
      });
      item.append(button);
    }
    container.append(item);
  }
}

function renderCandidates(container, analyses, drafts) {
  container.replaceChildren();
  for (const analysis of analyses) {
    const details = make('details');
    details.append(make('summary', '', `Analyse ${analysis.id} · ${analysis.selected === 1 ? 'sélectionnée' : 'candidate'}${analysis.needs_revalidation === 1 ? ' · à revalider' : ''}`));
    details.append(make('pre', '', JSON.stringify(analysis, null, 2)));
    container.append(details);
  }
  for (const draft of drafts) {
    const details = make('details');
    details.append(make('summary', '', `Brouillon ${draft.id} · ${draft.status}${draft.needs_revalidation === 1 ? ' · à revalider' : ''}`));
    details.append(make('p', '', draft.content_text));
    container.append(details);
  }
  if (analyses.length === 0 && drafts.length === 0) container.append(make('p', 'hint', 'Aucune analyse ou brouillon disponible.'));
}

function renderRex(rex) {
  state.rex = rex;
  byId('rex-status').textContent = `${rex.events.length} signal(aux) REX · ${rex.reports.length} rapport(s) · ${rex.slots.length} créneau(x) local(aux).`;
  const events = byId('rex-events');
  events.replaceChildren();
  for (const event of rex.events) {
    const detail = event.event_type === 'feedback' ? ` · ${event.payload.feedback ?? ''}` : '';
    events.append(make('p', 'hint', `${formatDate(event.created_at)} · ${event.event_type}${detail}`));
  }
  const reports = byId('rex-reports');
  reports.replaceChildren();
  for (const report of rex.reports) {
    const article = make('article', 'rex-report');
    article.append(make('h3', '', `Rapport #${report.id} · ${report.status}`));
    article.append(make('p', '', report.payload.reason || 'Sans motif'));
    article.append(make('p', 'hint', `${(report.payload.actions ?? []).length} action(s) · ${(report.payload.changes ?? []).length} changement(s) proposé(s) · skill modifié : non`));
    for (const change of report.payload.changes ?? []) {
      article.append(make('pre', '', JSON.stringify(change, null, 2)));
    }
    if (report.status === 'proposed') {
      const apply = make('button', 'btn', 'Appliquer après confirmation');
      apply.type = 'button';
      apply.addEventListener('click', async () => {
        if (!window.confirm(`Appliquer uniquement les actions listées du rapport #${report.id} ? Aucun fichier de skill ne sera modifié.`)) return;
        try {
          await api(`/api/rex-reports/${report.id}/apply`, { method: 'POST', body: { confirm: true } });
          await loadRex(report.thread_id);
          showToast('Rapport REX appliqué localement. Le skill est inchangé.');
        } catch (error) {
          showToast(`Application REX refusée : ${error.message}`, true);
        }
      });
      const cancel = make('button', 'btn-tertiary', 'Annuler le rapport');
      cancel.type = 'button';
      cancel.addEventListener('click', async () => {
        try {
          await api(`/api/rex-reports/${report.id}/cancel`, { method: 'POST', body: {} });
          await loadRex(report.thread_id);
          showToast('Rapport REX annulé sans effet sur les mappings.');
        } catch (error) {
          showToast(`Annulation REX refusée : ${error.message}`, true);
        }
      });
      article.append(apply, cancel);
    }
    reports.append(article);
  }
  const slots = byId('detail-slots');
  slots.replaceChildren();
  for (const slot of rex.slots) {
    const article = make('article', 'slot-item');
    article.append(make('h3', '', `${formatDate(slot.start)} → ${formatDate(slot.end)}`));
    article.append(make('p', '', slot.label));
    article.append(make('p', 'hint', `Expiration : ${formatDate(slot.expires_at)} · ${slot.status}${slot.needs_revalidation === 1 ? ' · à revalider' : ''}`));
    for (const overlap of slot.overlaps ?? []) {
      article.append(make('p', 'proposition confirm', `Chevauchement : ${overlap.title} · ${formatDate(overlap.start)} → ${formatDate(overlap.end)}`));
    }
    const copy = make('button', 'btn-tertiary', 'Copier le créneau');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(slot.label);
        showToast('Créneau copié. Aucun événement ni invitation n’a été créé.');
      } catch {
        showToast('Copie impossible dans ce navigateur.', true);
      }
    });
    const insert = make('button', 'btn-tertiary', 'Insérer dans le brouillon local');
    insert.type = 'button';
    insert.addEventListener('click', async () => {
      try {
        const threadId = selectedThreadId();
        const data = await api(`/api/conversations/${encodeURIComponent(threadId)}/slots/${slot.id}/insert`, {
          method: 'POST', body: {},
        });
        byId('draft-content').value = data.draft.content_text;
        showToast('Créneau inséré dans le brouillon local. Aucun événement, invitation ou envoi n’a été créé.');
      } catch (error) {
        showToast(`Insertion locale refusée : ${error.message}`, true);
      }
    });
    article.append(copy, insert);
    slots.append(article);
  }
}

async function loadRex(threadId, record = false) {
  if (record) {
    await api(`/api/conversations/${encodeURIComponent(threadId)}/rex/consultation`, { method: 'POST', body: {} });
  }
  const rex = await api(`/api/conversations/${encodeURIComponent(threadId)}/rex`);
  renderRex(rex);
  return rex;
}

function renderTracking(container, detail) {
  container.replaceChildren();
  addKv(container, 'Tâche locale', detail.task ? `${detail.task.title} · ${detail.task.status}` : 'Aucune');
  addKv(container, 'Écarts de projection', detail.gaps.length === 0 ? 'Aucun' : `${detail.gaps.length} · ${detail.gaps.map(gap => gap.status).join(', ')}`);
  addKv(container, 'Décisions tracées', detail.decisions.length === 0 ? 'Aucune' : `${detail.decisions.length} · ${detail.decisions.map(decision => decision.status).join(', ')}`);
  for (const gap of detail.syncGaps ?? []) {
    const row = make('div', 'projection-gap');
    row.append(make('p', '', `Écart distant #${gap.id} · ${gap.kind} · ${gap.label_name} · ${gap.status}`));
    if (gap.status === 'open') {
      row.append(applicationButton('Appliquer l’état local après revue', async () => {
        if (!window.confirm(`Créer une décision relue pour appliquer « ${gap.label_name} » ? Aucune exécution distante immédiate.`)) return;
        try {
          await api(`/api/sync-gaps/${gap.id}/resolve`, {
            method: 'POST', body: { choice: 'apply_local', confirm: true, doubleConfirm: true },
          });
          await openDetail(detail.conversation.thread_id);
          showToast('Décision de réconciliation créée en pending. L’écart reste ouvert jusqu’au succès distant vérifié.');
        } catch (error) {
          showToast(`Résolution refusée : ${error.message}`, true);
        }
      }));
      row.append(applicationButton('Adopter l’état distant localement', async () => {
        if (!window.confirm('Adopter cet état distant dans SQLite, sans aucun appel Gmail ?')) return;
        try {
          await api(`/api/sync-gaps/${gap.id}/resolve`, {
            method: 'POST', body: { choice: 'adopt_remote', confirm: true, doubleConfirm: false },
          });
          await openDetail(detail.conversation.thread_id);
          showToast('État distant adopté localement. Aucun appel Gmail n’a été effectué.');
        } catch (error) {
          showToast(`Adoption refusée : ${error.message}`, true);
        }
      }));
    }
    container.append(row);
  }
  container.append(make('p', 'hint', 'Les actions créées restent pending jusqu’à une revue confirmée et une exécution explicite par le skill. Aucun envoi de mail n’est possible.'));
}

function renderDetailSummary(conversation) {
  const analysis = conversation.analysis;
  const tags = byId('detail-tags');
  tags.replaceChildren();
  const type = conversation.type ?? 'unknown';
  const typeTag = make('span', 'badge b-neutre', TYPE_LABELS[conversation.type] ?? 'Type indisponible');
  const bar = make('span', `bar-type bar-${type}`);
  bar.setAttribute('aria-hidden', 'true');
  typeTag.prepend(bar);
  tags.append(typeTag, make('span', 'badge b-neutre', conversation.theme || 'Sans thème'));
  const importance = analysis?.importance ?? conversation.importance;
  if (importance) {
    const labels = { haute: 'Importance haute', moyenne: 'Importance moyenne', basse: 'Importance basse' };
    const classes = { haute: 'badge b-rose', moyenne: 'badge b-violet', basse: 'badge b-bleu' };
    tags.append(make('span', classes[importance] ?? 'badge', labels[importance] ?? `Importance ${importance}`));
  }
  const attention = attentionFor(conversation, state.settings, Date.now());
  for (const signal of attention.signals) tags.append(make('span', signalClass(signal), signal.label));
  if (analysis?.phishing?.status === 'suspect') tags.append(make('span', 'badge b-rose-fort', 'Vigilance phishing'));
  byId('detail-oneliner').textContent = conversationSummary(conversation);

  const signals = byId('detail-signals');
  signals.replaceChildren();
  if (analysis?.deadline_at) {
    const origins = { declared: 'déclarée', confirmed: 'confirmée', estimated: 'estimée · à vérifier' };
    const origin = analysis.deadline_relative === 1 ? origins.estimated : origins[analysis.deadline_origin] ?? analysis.deadline_origin;
    signals.append(make('span', '', `Échéance : ${formatDate(analysis.deadline_at)} · ${origin ?? 'origine indisponible'}`));
  }
  if (attention.signals.some(signal => ['aging_strong', 'aging_watch'].includes(signal.code)) && attention.ageDays !== null) {
    signals.append(make('span', '', `${attention.ageEstimated ? 'Âge estimé' : 'Ancienneté'} · ${Math.floor(attention.ageDays)} j`));
  }
  if (conversation.analysis_state === 'revalidate' || conversation.needs_revalidation === 1) {
    signals.append(make('span', 'proposition confirm', 'Analyse à revalider'));
  }
}

function renderDetail(detail) {
  const { conversation } = detail;
  for (const id of [
    'analysis-panel', 'links-panel', 'correction-panel', 'calendar-panel',
    'draft-panel', 'task-panel', 'candidates-panel', 'tracking-panel',
  ]) {
    byId(id).open = false;
  }
  byId('detail-title').textContent = conversation.subject || 'Objet indisponible';
  byId('detail-meta').textContent = `${conversation.sender} · ${conversation.message_count} message(s) · dernier ${formatRelative(conversation.last_message_at)}`;
  byId('detail-meta').title = formatDate(conversation.last_message_at);
  renderDetailSummary(conversation);
  renderActionButtons(byId('detail-action-buttons'), conversation, 'detail');
  byId('decision-feedback').textContent = '';
  renderAnalysis(byId('detail-analysis'), conversation, detail.analyses);
  renderMessages(byId('detail-messages'), detail.messages, conversation.thread_id);
  renderLinks(byId('detail-links'), detail.messages);
  renderCandidates(byId('detail-candidates'), detail.analyses, detail.drafts);
  renderTracking(byId('detail-tracking'), detail);
  byId('correction-type').value = conversation.type ?? 'inclassable';
  byId('correction-theme').value = conversation.theme ?? '';
  byId('correction-importance').value = conversation.analysis?.importance ?? conversation.importance ?? 'moyenne';
  byId('correction-origin').value = conversation.analysis?.deadline_origin ?? 'declared';
  byId('correction-timezone').value = conversation.analysis?.deadline_timezone ?? state.settings.time_zone;
  const calendarSuggestion = conversation.calendar_suggestion;
  byId('calendar-timezone').value = calendarSuggestion?.timeZone ?? state.settings.time_zone;
  byId('calendar-duration').value = String(calendarSuggestion?.durationMinutes ?? 60);
  byId('calendar-location').value = calendarSuggestion?.location ?? 'Visio';
  byId('calendar-suggestion-justification').textContent = calendarSuggestion
    ? `${calendarSuggestion.justification}${calendarSuggestion.needsRevalidation === 1 ? ' Suggestion à revalider.' : ''}`
    : 'Aucune suggestion automatique. Les paramètres saisis seront confirmés avant toute lecture Calendar.';
  try {
    byId('calendar-start').value = calendarSuggestion?.windowStart
      ? utcToZonedDateTime(calendarSuggestion.windowStart, calendarSuggestion.timeZone)
      : '';
    byId('calendar-end').value = calendarSuggestion?.windowEnd
      ? utcToZonedDateTime(calendarSuggestion.windowEnd, calendarSuggestion.timeZone)
      : '';
  } catch {
    byId('calendar-start').value = '';
    byId('calendar-end').value = '';
  }
  try {
    byId('correction-deadline').value = conversation.analysis?.deadline_at
      ? utcToZonedDateTime(conversation.analysis.deadline_at, state.settings.time_zone)
      : '';
  } catch {
    byId('correction-deadline').value = '';
  }
  const proposedLabels = conversation.analysis?.proposed_labels ?? [];
  byId('action-labels').textContent = proposedLabels.length > 0
    ? `Labels annoncés dans les opérations : ${proposedLabels.map(label => typeof label === 'string' ? label : label.name).join(', ')}. Les labels absents seront signalés, jamais créés silencieusement.`
    : 'Aucun label proposé. Les opérations et les labels manquants seront détaillés dans la revue.';
  const draftSelect = byId('draft-id');
  draftSelect.replaceChildren();
  for (const draft of detail.drafts) {
    const option = make('option', '', `#${draft.id} · ${draft.remote_id ?? 'sans id distant'} · ${draft.status}`);
    option.value = String(draft.id);
    draftSelect.append(option);
  }
  byId('draft-content').value = detail.drafts.at(-1)?.content_text ?? '';

  const taskPanel = byId('task-panel');
  taskPanel.hidden = !(conversation.type === 'action' || detail.task);
  if (taskPanel.hidden) taskPanel.open = false;
  byId('task-title').value = detail.task?.title ?? '';
  byId('task-status').value = detail.task?.status ?? 'todo';
  try {
    byId('task-due').value = detail.task?.due_at ? utcToZonedDateTime(detail.task.due_at, state.settings.time_zone) : '';
  } catch {
    byId('task-due').value = '';
  }
  byId('task-timezone').textContent = `Échéance saisie dans le fuseau ${state.settings.time_zone}, enregistrée en UTC.`;
}

async function openDetail(threadId) {
  try {
    const detail = await api(`/api/conversations/${encodeURIComponent(threadId)}`);
    state.selected = detail;
    renderDetail(detail);
    showView('detail');
    location.hash = `conversation-${encodeURIComponent(threadId)}`;
    loadRex(threadId, true).catch(error => showToast(`REX local indisponible : ${error.message}`, true));
    return detail;
  } catch (error) {
    showToast(`Conversation indisponible : ${error.message}`, true);
    return null;
  }
}

function decisionFeedback(message, error = false) {
  const detailVisible = !byId('detail-view').hidden;
  byId('decision-feedback').textContent = detailVisible ? message : '';
  byId('list-decision-feedback').textContent = detailVisible ? '' : message;
  showToast(message, error);
}

async function createThreadAction(actionType, options = {}, threadId = null) {
  try {
    const targetThreadId = threadId ?? selectedThreadId();
    const data = await api('/api/decisions', {
      method: 'POST',
      body: { threadId: targetThreadId, actionType, ...options },
    });
    decisionFeedback(`Décision #${data.decision.id} créée en pending. Aucun appel Gmail n’a été effectué.`);
    await loadDashboard();
    return data.decision;
  } catch (error) {
    decisionFeedback(`Action refusée : ${error.message}`, true);
    return null;
  }
}

async function submitDraftDecision(event) {
  event.preventDefault();
  const actionType = byId('draft-action').value;
  const contentText = byId('draft-content').value;
  if (!window.confirm(`Valider le contenu exact du brouillon ?\n\n${contentText}`)) return;
  const draftId = actionType === 'update_draft' ? Number(byId('draft-id').value) : undefined;
  if (actionType === 'update_draft' && !Number.isSafeInteger(draftId)) {
    decisionFeedback('Sélectionnez un brouillon local à mettre à jour.', true);
    return;
  }
  await createThreadAction(actionType, { contentText, draftId, doubleConfirm: true });
}

async function submitLabelDecision(event) {
  event.preventDefault();
  const labelName = byId('label-name').value;
  if (!window.confirm(`Approuver la création du label exact « ${labelName} » ?`)) return;
  const decision = await createThreadAction('create_label', {
    labelName,
    approvedName: labelName,
    doubleConfirm: true,
  });
  if (decision) byId('label-name').value = '';
}

async function loadDecisions(filters = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  try {
    const [decisionData, applicationData, themeData] = await Promise.all([
      api(`/api/decisions${query.size ? `?${query}` : ''}`),
      api('/api/application-requests'),
      api('/api/theme-proposals'),
    ]);
    state.decisions = decisionData.decisions;
    state.applicationRequests = applicationData.requests;
    state.themeProposals = themeData.proposals;
    if (state.selectedApplication) {
      state.selectedApplication = state.applicationRequests.find(request => request.id === state.selectedApplication.id)
        ?? state.selectedApplication;
    } else if (state.applicationRequests.length > 0) {
      state.selectedApplication = state.applicationRequests[0];
    }
    renderDecisions();
    renderApplicationReview();
    renderThemeProposals();
  } catch (error) {
    showToast(`Historique indisponible : ${error.message}`, true);
  }
}

function renderThemeProposals() {
  const container = byId('theme-proposals');
  container.replaceChildren();
  for (const proposal of state.themeProposals) {
    const article = make('article', 'panel');
    article.append(make('h3', '', `#${proposal.id} · ${proposal.action} · ${proposal.theme_name}${proposal.destination_name ? ` → ${proposal.destination_name}` : ''} · ${proposal.status}`));
    article.append(make('p', '', proposal.payload.reason ?? ''));
    article.append(make('p', 'hint', `${proposal.conversations.length} conversation(s) concernée(s) : ${proposal.conversations.map(row => row.subject ?? row.thread_id).join(', ') || 'aucune'}`));
    if ((proposal.payload.remoteOperationsPreview ?? []).length > 0) {
      article.append(make('pre', '', JSON.stringify(proposal.payload.remoteOperationsPreview, null, 2)));
    }
    if (proposal.status === 'proposed') {
      article.append(applicationButton('Accepter localement après relecture', async () => {
        if (!window.confirm(`Accepter la proposition de thème #${proposal.id} dans SQLite ? Aucune opération Gmail ne sera exécutée.`)) return;
        try {
          await api(`/api/theme-proposals/${proposal.id}/accept`, { method: 'POST', body: { confirm: true } });
          await loadDecisions();
          showToast('Thème accepté localement. Les opérations Gmail restent soumises à leurs décisions dédiées.');
        } catch (error) {
          showToast(`Acceptation refusée : ${error.message}`, true);
        }
      }));
      article.append(applicationButton('Annuler la proposition', async () => {
        try {
          await api(`/api/theme-proposals/${proposal.id}/cancel`, { method: 'POST', body: {} });
          await loadDecisions();
        } catch (error) {
          showToast(`Annulation refusée : ${error.message}`, true);
        }
      }));
    }
    container.append(article);
  }
  if (state.themeProposals.length === 0) container.append(make('p', 'hint', 'Aucune proposition de thème.'));
}

async function submitThemeProposal(event) {
  event.preventDefault();
  try {
    await api('/api/theme-proposals', {
      method: 'POST',
      body: {
        action: byId('theme-action').value,
        themeName: byId('theme-name').value,
        destinationName: byId('theme-destination').value || null,
        reason: byId('theme-reason').value,
      },
    });
    byId('theme-reason').value = '';
    await loadDecisions();
    showToast('Proposition enregistrée sans effet sur les conversations ni sur Gmail.');
  } catch (error) {
    showToast(`Proposition de thème refusée : ${error.message}`, true);
  }
}

function applicationButton(label, handler, className = 'btn-tertiary') {
  const button = make('button', className, label);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function renderApplicationReview() {
  const container = byId('application-review');
  container.replaceChildren(make('h2', '', 'Revue et rapport d’application'));
  const selector = make('div', 'row');
  for (const request of state.applicationRequests) {
    selector.append(applicationButton(`#${request.id} · ${request.status}`, async () => {
      state.selectedApplication = request;
      renderApplicationReview();
    }));
  }
  container.append(selector);
  const request = state.selectedApplication;
  if (!request) {
    container.append(make('p', 'hint', 'Aucune demande d’application. Le bouton « Appliquer les décisions » produit d’abord une revue.'));
    return;
  }
  container.append(make('h3', '', `Demande #${request.id} · ${request.status}`));
  const decisions = request.payload.decisions ?? [];
  container.append(make('p', '', `${decisions.length} décision(s) dans cette revue${request.scope.legacySyncRequested ? ' · trigger legacy revu et désactivé' : ''}.`));
  for (const decision of decisions) {
    const target = decision.payload.threadId;
    const operations = decision.operations.map(operation => operation.operation_type).join(', ');
    container.append(make('p', '', `#${decision.id} · ${target} · ${decision.action_type} · ${operations}`));
  }
  if (request.status === 'review') {
    container.append(applicationButton('Confirmer ce lot', async () => {
      try {
        const data = await api(`/api/application-requests/${request.id}/confirm`, {
          method: 'POST', body: { confirm: true },
        });
        state.selectedApplication = data.request;
        renderApplicationReview();
        showToast('Lot confirmé. Le skill local peut maintenant l’exécuter avec D5 ; l’app ne l’exécute pas.');
      } catch (error) {
        showToast(`Confirmation refusée : ${error.message}`, true);
      }
    }, 'btn btn-primary'));
    container.append(applicationButton('Annuler la revue', async () => {
      try {
        const data = await api(`/api/application-requests/${request.id}/cancel`, { method: 'POST', body: {} });
        state.selectedApplication = data.request;
        renderApplicationReview();
      } catch (error) {
        showToast(`Annulation refusée : ${error.message}`, true);
      }
    }));
  }
  if (['done', 'failed'].includes(request.status)) {
    container.append(make('pre', '', JSON.stringify(request.result, null, 2)));
  }
}

async function createApplicationReview(retryDecisionId = null) {
  try {
    const data = await api('/api/application-requests', {
      method: 'POST',
      body: retryDecisionId ? { retryDecisionId } : {},
    });
    state.selectedApplication = data.request;
    showView('decisions');
    await loadDecisions();
    showToast('Revue créée. Aucune opération distante n’a été appelée.');
  } catch (error) {
    showToast(`Revue impossible : ${error.message}`, true);
  }
}

function renderDecisions() {
  const container = byId('decisions-list');
  container.replaceChildren();
  for (const decision of state.decisions) {
    const article = make('article', 'panel decision-item');
    article.append(make('h2', '', `#${decision.id} · ${decision.action_type} · ${decision.status}`));
    article.append(make('p', '', `Thread : ${decision.payload.threadId} · risque ${decision.payload.riskLevel}`));
    article.append(make('pre', '', JSON.stringify(decision.payload, null, 2)));
    for (const operation of decision.operations) {
      const result = operation.result?.error ?? operation.result?.remoteId ?? operation.remote_id ?? '';
      article.append(make('p', '', `${operation.operation_type} · ${operation.status} · tentatives ${operation.attempts} ${result}`));
    }
    for (const gap of decision.gaps) {
      const row = make('div', 'projection-gap');
      row.append(make('p', '', `Gap #${gap.id} · mapping ${gap.mapping_id} · ${gap.status}${gap.reconciliationDecisionId ? ` · réconciliation #${gap.reconciliationDecisionId} (${gap.reconciliationStatus})` : ''}`));
      if (gap.status === 'open') {
        row.append(applicationButton('Réconcilier explicitement', async () => {
          const missing = (decision.payload.missingMappings ?? []).find(mapping => mapping.mappingId === gap.mapping_id);
          const operation = decision.operations.find(item => item.payload.mappingId === gap.mapping_id);
          const suggested = missing?.labelName ?? operation?.payload.labelName ?? '';
          const labelName = window.prompt('Nom exact du label à approuver', suggested);
          if (!labelName || !window.confirm(`Approuver « ${labelName} » et créer une décision de réconciliation ?`)) return;
          try {
            await api(`/api/gaps/${gap.id}/reconcile`, {
              method: 'POST',
              body: { labelName, approvedName: labelName, doubleConfirm: true },
            });
            await loadDecisions();
            showToast('Décision de réconciliation créée en pending. Le gap reste ouvert jusqu’au succès vérifié.');
          } catch (error) {
            showToast(`Réconciliation refusée : ${error.message}`, true);
          }
        }));
      }
      article.append(row);
    }
    const actions = make('div', 'row');
    if (decision.status === 'pending') {
      actions.append(applicationButton('Annuler', async () => {
        if (!window.confirm(`Annuler la décision #${decision.id} ?`)) return;
        try {
          await api(`/api/decisions/${decision.id}/cancel`, { method: 'POST', body: {} });
          await loadDecisions();
        } catch (error) {
          showToast(`Annulation refusée : ${error.message}`, true);
        }
      }));
    }
    if (decision.status === 'failed') {
      actions.append(applicationButton('Réessayer après revue', () => createApplicationReview(decision.id)));
    }
    if (decision.status === 'done') {
      actions.append(applicationButton('Remettre dans l’inbox', async () => {
        try {
          await api(`/api/decisions/${decision.id}/inverse`, {
            method: 'POST', body: { actionType: 'restore_inbox' },
          });
          await loadDecisions();
          showToast('Action inverse créée séparément en pending.');
        } catch (error) {
          showToast(`Action inverse refusée : ${error.message}`, true);
        }
      }));
      const labelOperation = decision.operations.find(operation => operation.operation_type === 'apply_label');
      if (labelOperation) {
        actions.append(applicationButton('Retirer le label', async () => {
          const labelName = labelOperation.payload.labelName;
          if (!window.confirm(`Créer une décision séparée pour retirer « ${labelName} » ?`)) return;
          try {
            await api(`/api/decisions/${decision.id}/inverse`, {
              method: 'POST',
              body: { actionType: 'remove_label', mappingId: labelOperation.payload.mappingId, doubleConfirm: true },
            });
            await loadDecisions();
          } catch (error) {
            showToast(`Retrait refusé : ${error.message}`, true);
          }
        }));
      }
    }
    article.append(actions);
    container.append(article);
  }
  if (state.decisions.length === 0) container.append(make('p', 'hint', 'Aucune décision pour ces filtres.'));
}

async function submitDecisionFilters(event) {
  event.preventDefault();
  try {
    const dateFrom = byId('decision-from').value
      ? zonedDateTimeToUtc(byId('decision-from').value, state.settings.time_zone)
      : '';
    const dateTo = byId('decision-to').value
      ? zonedDateTimeToUtc(byId('decision-to').value, state.settings.time_zone)
      : '';
    await loadDecisions({
      status: byId('decision-status').value,
      actionType: byId('decision-type').value,
      threadId: byId('decision-thread').value,
      dateFrom,
      dateTo,
    });
  } catch (error) {
    showToast(`Filtres refusés : ${error.message}`, true);
  }
}

function fillSettingsForm(settings) {
  byId('settings-time-zone').value = settings.time_zone;
  byId('settings-initial-sort').value = settings.initial_sort;
  byId('settings-urgency-hours').value = settings.urgency_hours;
  byId('settings-soon-days').value = settings.soon_days;
  byId('settings-aging-watch-days').value = settings.aging_watch_days;
  byId('settings-aging-strong-days').value = settings.aging_strong_days;
  byId('settings-cache-days').value = settings.cache_retention_days;
  byId('settings-rex-days').value = settings.rex_retention_days;
  byId('settings-attachment-preview').checked = settings.attachment_preview;
}

function renderMaintenance() {
  if (!state.maintenance) return;
  byId('maintenance-volumes').textContent = Object.entries(state.maintenance.volumes)
    .map(([table, count]) => `${table}: ${count}`)
    .join('\n');
}

async function loadMaintenance() {
  state.maintenance = await api('/api/maintenance');
  renderMaintenance();
  return state.maintenance;
}

async function showSettings() {
  try {
    const [settings] = await Promise.all([api('/api/settings'), loadMaintenance()]);
    state.settings = settings;
    fillSettingsForm(state.settings);
    showView('settings');
  } catch (error) {
    showToast(`Réglages indisponibles : ${error.message}`, true);
  }
}

async function purgeCategory(category) {
  const scopes = {
    cache: 'Purger immédiatement les corps, analyses, brouillons et créneaux des conversations archivées ? Les décisions et le REX sont conservés.',
    rex: 'Purger immédiatement les événements et rapports REX ? Les décisions et le cache sont conservés.',
    decisions: 'Purger le registre des décisions et leurs opérations ? Les conversations et le REX sont conservés.',
  };
  if (!window.confirm(scopes[category])) return;
  try {
    const report = await api('/api/maintenance/purge', {
      method: 'POST', body: { category, confirm: true },
    });
    byId('maintenance-report').textContent = JSON.stringify(report, null, 2);
    await loadMaintenance();
    await loadDashboard();
    showToast('Purge locale terminée. Aucun effet Gmail ou Calendar.');
  } catch (error) {
    showToast(`Purge refusée : ${error.message}`, true);
  }
}

async function resetBase() {
  if (!window.confirm('Réinitialiser toute la base locale ? Une sauvegarde horodatée sera créée avant suppression. Cette action ne touche pas Gmail.')) return;
  try {
    const report = await api('/api/maintenance/reset', { method: 'POST', body: { confirm: true } });
    byId('maintenance-report').textContent = JSON.stringify(report, null, 2);
    await showSettings();
    await loadDashboard();
    showToast('Base réinitialisée après sauvegarde locale.');
  } catch (error) {
    showToast(`Réinitialisation refusée : ${error.message}`, true);
  }
}

async function saveSettings(event) {
  event.preventDefault();
  const patch = {
    time_zone: byId('settings-time-zone').value,
    initial_sort: byId('settings-initial-sort').value,
    urgency_hours: Number(byId('settings-urgency-hours').value),
    soon_days: Number(byId('settings-soon-days').value),
    aging_watch_days: Number(byId('settings-aging-watch-days').value),
    aging_strong_days: Number(byId('settings-aging-strong-days').value),
    cache_retention_days: Number(byId('settings-cache-days').value),
    rex_retention_days: Number(byId('settings-rex-days').value),
    attachment_preview: byId('settings-attachment-preview').checked,
  };
  try {
    state.settings = await api('/api/settings', { method: 'PUT', body: patch });
    state.sort = state.settings.initial_sort;
    byId('sort').value = state.sort;
    saveSession();
    fillSettingsForm(state.settings);
    await loadDashboard();
    showToast('Réglages locaux enregistrés. Les signaux ont été recalculés sans analyse IA.');
  } catch (error) {
    showToast(`Réglages refusés : ${error.message}`, true);
  }
}

async function saveTask(event) {
  event.preventDefault();
  if (!state.selected) return;
  const threadId = state.selected.conversation.thread_id;
  let dueAt = null;
  const localDue = byId('task-due').value;
  if (localDue) {
    try {
      dueAt = zonedDateTimeToUtc(localDue, state.settings.time_zone);
    } catch (error) {
      showToast(`Échéance refusée : ${error.message}`, true);
      return;
    }
  }
  try {
    await api(`/api/tasks/${encodeURIComponent(threadId)}`, {
      method: 'PUT',
      body: { title: byId('task-title').value, due_at: dueAt, status: byId('task-status').value },
    });
    showToast('Tâche locale enregistrée. Gmail est inchangé.');
    await openDetail(threadId);
    await loadDashboard();
  } catch (error) {
    showToast(`Tâche refusée : ${error.message}`, true);
  }
}

async function resetSettings() {
  if (!window.confirm('Réinitialiser uniquement les réglages locaux ? Les conversations, tâches et décisions seront conservées.')) return;
  try {
    state.settings = await api('/api/settings/reset', { method: 'POST', body: { confirm: true } });
    fillSettingsForm(state.settings);
    await loadDashboard();
    showToast('Réglages réinitialisés. Les données métier sont conservées.');
  } catch (error) {
    showToast(`Réinitialisation refusée : ${error.message}`, true);
  }
}

function selectedThreadId() {
  if (!state.selected) throw new Error('Aucune conversation sélectionnée');
  return state.selected.conversation.thread_id;
}

async function requestRefresh() {
  try {
    await createExplicitRequest('ingestion', { full: true, query: 'in:inbox', localAnalysis: true });
  } catch (error) {
    showToast(`Actualisation non enregistrée : ${error.message}`, true);
  }
}

async function requestReanalysis() {
  try {
    await createExplicitRequest('reanalysis', { threadId: selectedThreadId(), localAnalysis: true });
  } catch (error) {
    showToast(`Réanalyse non enregistrée : ${error.message}`, true);
  }
}

async function saveCorrection(event) {
  event.preventDefault();
  let threadId;
  try {
    threadId = selectedThreadId();
    const localDeadline = byId('correction-deadline').value;
    const deadlineAt = localDeadline
      ? zonedDateTimeToUtc(localDeadline, byId('correction-timezone').value)
      : null;
    await api(`/api/conversations/${encodeURIComponent(threadId)}/analysis`, {
      method: 'PUT',
      body: {
        type: byId('correction-type').value,
        theme: byId('correction-theme').value,
        importance: byId('correction-importance').value,
        deadlineAt,
        deadlineOrigin: byId('correction-origin').value,
        deadlineTimezone: byId('correction-timezone').value,
        comment: byId('correction-comment').value,
      },
    });
    showToast('Correction manuelle enregistrée. Les candidats historiques sont conservés.');
    await openDetail(threadId);
    await loadDashboard();
  } catch (error) {
    showToast(`Correction refusée : ${error.message}`, true);
  }
}

async function saveFeedback(event) {
  event.preventDefault();
  try {
    const threadId = selectedThreadId();
    await api(`/api/conversations/${encodeURIComponent(threadId)}/rex/feedback`, {
      method: 'POST',
      body: { feedback: byId('feedback-value').value },
    });
    await loadRex(threadId);
    showToast('Retour REX enregistré localement.');
  } catch (error) {
    showToast(`Retour REX refusé : ${error.message}`, true);
  }
}

async function proposeRexReport(event) {
  event.preventDefault();
  try {
    const threadId = selectedThreadId();
    const raw = byId('rex-mappings').value.trim();
    const mappingIds = raw ? raw.split(',').map(value => Number(value.trim())) : [];
    if (mappingIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('IDs de mappings invalides');
    const proposedValue = byId('rex-change-value').value;
    const changes = proposedValue ? [{
      target: byId('rex-change-target').value,
      key: byId('rex-change-key').value,
      currentValue: null,
      proposedValue,
      justification: byId('rex-reason').value,
    }] : [];
    await api(`/api/conversations/${encodeURIComponent(threadId)}/rex/reports`, {
      method: 'POST',
      body: {
        reason: byId('rex-reason').value,
        actions: mappingIds.map(mappingId => ({ action: 'validate_label_mapping', mappingId })),
        changes,
      },
    });
    byId('rex-reason').value = '';
    byId('rex-mappings').value = '';
    byId('rex-change-key').value = '';
    byId('rex-change-value').value = '';
    await loadRex(threadId);
    showToast('Rapport proposé. Il reste à appliquer explicitement ou à annuler.');
  } catch (error) {
    showToast(`Rapport REX refusé : ${error.message}`, true);
  }
}

async function requestCalendar(event) {
  event.preventDefault();
  try {
    const threadId = selectedThreadId();
    const timeZone = byId('calendar-timezone').value;
    const windowStart = zonedDateTimeToUtc(byId('calendar-start').value, timeZone);
    const windowEnd = zonedDateTimeToUtc(byId('calendar-end').value, timeZone);
    if (Date.parse(windowEnd) <= Date.parse(windowStart)) throw new Error('La fin doit suivre le début');
    await createExplicitRequest('calendar', {
      threadId,
      windowStart,
      windowEnd,
      durationMinutes: Number(byId('calendar-duration').value),
      location: byId('calendar-location').value,
      timeZone,
    });
    await loadRex(threadId);
  } catch (error) {
    showToast(`Demande Calendar refusée : ${error.message}`, true);
  }
}

function focusActionPanel(panelId) {
  const panel = byId(panelId);
  if (!panel) return;
  if (panel.tagName === 'DETAILS') panel.open = true;
  panel.scrollIntoView({ block: 'start' });
  const target = panel.querySelector('input, select, textarea, button');
  if (target) target.focus({ preventScroll: true });
}

async function handleFocusAction(button) {
  const threadId = button.dataset.threadId ?? selectedThreadId();
  if (byId('detail-view').hidden || state.selected?.conversation.thread_id !== threadId) {
    const detail = await openDetail(threadId);
    if (!detail) return;
  }
  focusActionPanel(button.dataset.actionFocus);
}

async function handleDecisionAction(button) {
  const actionType = button.dataset.decisionAction;
  const options = actionType === 'ignore_archive'
    ? { reason: window.prompt('Motif optionnel pour ignorer et archiver', '') ?? '' }
    : {};
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    await createThreadAction(actionType, options, button.dataset.threadId ?? null);
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

function bindEvents() {
  document.querySelectorAll('[data-type-tab]').forEach(button => {
    button.addEventListener('click', () => {
      state.filters.type = button.dataset.typeTab;
      renderDashboard();
    });
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const tabs = [...document.querySelectorAll('[data-type-tab]')];
      const current = tabs.indexOf(button);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next].focus();
      tabs[next].click();
    });
  });
  byId('filters').addEventListener('input', readFilters);
  byId('filters').addEventListener('change', readFilters);
  byId('filters').addEventListener('submit', event => event.preventDefault());
  byId('filter-gap').addEventListener('click', () => {
    const pressed = byId('filter-gap').getAttribute('aria-pressed') !== 'true';
    byId('filter-gap').setAttribute('aria-pressed', String(pressed));
    readFilters();
  });
  byId('reset-filters').addEventListener('click', resetFilters);
  byId('reload-local').addEventListener('click', loadDashboard);
  byId('refresh-request').addEventListener('click', requestRefresh);
  byId('apply-decisions').addEventListener('click', () => createApplicationReview());
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-decision-action], [data-action-focus]');
    if (!button) return;
    event.preventDefault();
    if (button.dataset.actionFocus) {
      handleFocusAction(button).catch(error => showToast(`Action impossible : ${error.message}`, true));
    } else {
      handleDecisionAction(button).catch(error => showToast(`Action refusée : ${error.message}`, true));
    }
  });
  byId('draft-decision-form').addEventListener('submit', submitDraftDecision);
  byId('label-decision-form').addEventListener('submit', submitLabelDecision);
  byId('decision-filters').addEventListener('submit', submitDecisionFilters);
  byId('theme-proposal-form').addEventListener('submit', submitThemeProposal);
  byId('reanalysis-request').addEventListener('click', requestReanalysis);
  byId('correction-form').addEventListener('submit', saveCorrection);
  byId('feedback-form').addEventListener('submit', saveFeedback);
  byId('rex-report-form').addEventListener('submit', proposeRexReport);
  byId('calendar-form').addEventListener('submit', requestCalendar);
  byId('nav-dashboard').addEventListener('click', () => showView('dashboard'));
  byId('nav-decisions').addEventListener('click', async () => {
    showView('decisions');
    await loadDecisions();
  });
  byId('nav-settings').addEventListener('click', showSettings);
  byId('back-to-list').addEventListener('click', () => {
    showView('dashboard');
    location.hash = '';
  });
  byId('task-form').addEventListener('submit', saveTask);
  byId('settings-form').addEventListener('submit', saveSettings);
  byId('reset-settings').addEventListener('click', resetSettings);
  document.querySelectorAll('[data-purge-category]').forEach(button => {
    button.addEventListener('click', () => purgeCategory(button.dataset.purgeCategory));
  });
  byId('reset-base').addEventListener('click', resetBase);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !byId('detail-view').hidden) {
      showView('dashboard');
      location.hash = '';
    }
  });
}

async function initialize() {
  restoreSession();
  bindEvents();
  await loadDashboard();
}

initialize().catch(error => showToast(`Initialisation impossible : ${error.message}`, true));
