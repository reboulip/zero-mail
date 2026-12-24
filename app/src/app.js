import {
  attentionFor,
  countConversations,
  emptyState,
  filterConversations,
  groupConversations,
  sortConversations,
} from './model.mjs';
import { extractLinks, linkText } from './links.mjs';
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
  const unanalyzed = make('span', '', `${state.counts.unanalyzed ?? 0} analyse(s) indisponible(s)`);
  container.append(sync, decisions, gaps, unanalyzed);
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
  const summary = conversation.analysis_state === 'revalidate'
    ? `Analyse à revalider — ${conversation.one_liner ?? 'candidats conservés sans gagnant automatique'}`
    : conversation.one_liner ?? (conversation.analysis_state === 'unavailable' ? 'Analyse indisponible' : 'Résumé indisponible');
  oneliner.append(make('span', '', summary));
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
  article.append(bar, unread, content, treatment, right);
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
  byId('dashboard-view').hidden = view !== 'dashboard';
  byId('detail-view').hidden = view !== 'detail';
  byId('settings-view').hidden = view !== 'settings';
  if (view === 'dashboard') byId('nav-dashboard').setAttribute('aria-current', 'page');
  else byId('nav-dashboard').removeAttribute('aria-current');
  if (view === 'settings') byId('nav-settings').setAttribute('aria-current', 'page');
  else byId('nav-settings').removeAttribute('aria-current');
  byId('page-title').textContent = view === 'detail' ? 'Conversation' : view === 'settings' ? 'Réglages locaux' : 'À traiter';
  document.title = `zero-mail — ${byId('page-title').textContent}`;
}

function addKv(container, label, value) {
  const row = make('div', 'kv');
  row.append(make('strong', '', label), make('span', '', value ?? 'Indisponible'));
  container.append(row);
}

function renderAnalysis(container, conversation, analyses) {
  container.replaceChildren(make('h2', '', 'Analyse de la conversation'));
  const analysis = conversation.analysis;
  addKv(container, 'Type', TYPE_LABELS[conversation.type] ?? 'Indisponible');
  addKv(container, 'Importance', analysis?.importance ?? conversation.importance);
  addKv(container, 'Thème', conversation.theme ?? 'Sans thème');
  addKv(container, 'Confiance', analysis?.confidence);
  addKv(container, 'Justification', analysis?.justification);
  addKv(container, 'Échéance', analysis?.deadline_at ? formatDate(analysis.deadline_at) : 'Sans échéance déclarée');
  addKv(container, 'Origine de l’échéance', analysis?.deadline_origin);
  addKv(container, 'Texte source', analysis?.deadline_source);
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
      article.append(make('p', 'hint', 'Métadonnées seules par défaut. Un aperçu exige une option et une demande explicite ; aucun contenu n’est récupéré par l’app.'), list);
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
    article.append(copy);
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
  container.append(make('p', 'hint', 'Les actions Gmail et leur exécution sont hors de ce lot. Aucun envoi de mail n’est possible.'));
}

function renderDetail(detail) {
  const { conversation } = detail;
  byId('detail-title').textContent = conversation.subject || 'Objet indisponible';
  byId('detail-meta').textContent = `${conversation.sender} · ${formatDate(conversation.last_message_at)} · ${conversation.message_count} message(s)`;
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
  byId('calendar-timezone').value = state.settings.time_zone;
  try {
    byId('correction-deadline').value = conversation.analysis?.deadline_at
      ? utcToZonedDateTime(conversation.analysis.deadline_at, state.settings.time_zone)
      : '';
  } catch {
    byId('correction-deadline').value = '';
  }

  const taskForm = byId('task-form');
  taskForm.hidden = !(conversation.type === 'action' || detail.task);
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
  } catch (error) {
    showToast(`Conversation indisponible : ${error.message}`, true);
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

async function showSettings() {
  try {
    state.settings = await api('/api/settings');
    fillSettingsForm(state.settings);
    showView('settings');
  } catch (error) {
    showToast(`Réglages indisponibles : ${error.message}`, true);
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
    await createExplicitRequest('ingestion', { full: true, query: 'in:inbox' });
  } catch (error) {
    showToast(`Actualisation non enregistrée : ${error.message}`, true);
  }
}

async function requestReanalysis() {
  try {
    await createExplicitRequest('reanalysis', { threadId: selectedThreadId() });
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
  byId('reanalysis-request').addEventListener('click', requestReanalysis);
  byId('correction-form').addEventListener('submit', saveCorrection);
  byId('feedback-form').addEventListener('submit', saveFeedback);
  byId('rex-report-form').addEventListener('submit', proposeRexReport);
  byId('calendar-form').addEventListener('submit', requestCalendar);
  byId('nav-dashboard').addEventListener('click', () => showView('dashboard'));
  byId('nav-settings').addEventListener('click', showSettings);
  byId('back-to-list').addEventListener('click', () => {
    showView('dashboard');
    location.hash = '';
  });
  byId('task-form').addEventListener('submit', saveTask);
  byId('settings-form').addEventListener('submit', saveSettings);
  byId('reset-settings').addEventListener('click', resetSettings);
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
