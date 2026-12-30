function decision(id, label, actionType, primary, description) {
  return { id, label, actionType, primary, description };
}

function focus(id, label, focusTarget, primary, description) {
  return { id, label, focusTarget, primary, description };
}

export function actionsForConversation(conversation, context = 'list') {
  const detail = context === 'detail';
  if (conversation.type === 'alire') {
    return [decision(
      'mark-read-button',
      'Marquer comme lu',
      'mark_read_archive',
      true,
      'Marque comme lu, applique les labels annoncés et archive la conversation après revue.',
    )];
  }
  if (conversation.type === 'action') {
    const actions = [decision(
      'action-done-button',
      'Action faite',
      'action_done',
      true,
      'Termine la tâche liée si elle existe, applique les labels annoncés et archive après revue.',
    )];
    if (detail) {
      actions.push(focus(
        'task-action-button',
        conversation.task ? 'Modifier la tâche' : 'Créer une tâche',
        'task-panel',
        false,
        'Ouvre le formulaire local, sans modifier Gmail.',
      ));
    }
    actions.push(decision(
      'ignore-archive-button',
      'Ignorer et archiver',
      'ignore_archive',
      false,
      'Demande un motif optionnel, annule la tâche liée et archive après revue.',
    ));
    return actions;
  }
  if (conversation.type === 'reponse') {
    const sent = conversation.sent_archive_suggested === true;
    const draft = focus(
      'draft-action-button',
      'Rédiger un brouillon',
      'draft-panel',
      detail && !sent,
      'Ouvre le brouillon modifiable ; sa validation explicite reste requise.',
    );
    if (sent) {
      return [
        decision(
          'sent-archive-button',
          'Envoyé et archiver',
          'sent_archive',
          true,
          'Archive la conversation après revue, uniquement parce que le dernier message est un envoi constaté.',
        ),
        { ...draft, primary: false },
      ];
    }
    const reply = decision(
      'reply-external-button',
      'Je réponds dans Gmail',
      'reply_external',
      !detail,
      'Applique le label de réponse après revue et laisse la conversation dans l’inbox.',
    );
    return detail ? [draft, reply] : [reply, draft];
  }
  return [focus(
    'classify-action-button',
    conversation.type === 'inclassable' ? 'Ventiler manuellement' : 'Classifier manuellement',
    'correction-panel',
    true,
    'Ouvre le choix du type et du thème ; aucun archivage direct n’est proposé sans classification.',
  )];
}
