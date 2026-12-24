// Comportements communs des prototypes : onglets, ouverture des formulaires, menus déroulants.

// --- Onglets : clic, flèches, Début/Fin ; data-target affiche la section associée ---
document.querySelectorAll('[role="tablist"]').forEach(list => {
  const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
  const select = tab => tabs.forEach(t => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (t.dataset.target) document.getElementById(t.dataset.target).classList.toggle('hidden', !on);
  });
  tabs.forEach((tab, i) => {
    if (tab.dataset.target) tab.setAttribute('aria-controls', tab.dataset.target);
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', e => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const t = tabs[(next + tabs.length) % tabs.length];
      t.focus();
      t.click();
    });
  });
  select(tabs.find(t => '#' + t.dataset.target === location.hash)
    || tabs.find(t => t.getAttribute('aria-selected') === 'true') || tabs[0]);
});

// --- Boutons qui ouvrent un formulaire replié ---
document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => {
  const d = document.getElementById(b.dataset.open);
  d.open = true;
  d.scrollIntoView({ block: 'nearest' });
  d.querySelector('summary').focus({ preventScroll: true });
}));

// --- Menus déroulants dans le thème (design.md §4.5) ---
// Sans JavaScript, le <select class="dz"> natif reste visible : repli correct.
document.querySelectorAll('select.dz').forEach(sel => {
  const wrap = document.createElement('div');
  wrap.className = 'dz';
  const labelledby = document.getElementById(sel.getAttribute('aria-labelledby'));
  const name = sel.getAttribute('aria-label') || (labelledby && labelledby.textContent) || 'Liste déroulante';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dz-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  const label = document.createElement('span');
  const chev = document.createElement('i');
  chev.className = 'i i-chev dz-chev';
  btn.append(label, chev);
  const menu = document.createElement('ul');
  menu.className = 'dz-menu';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', name);
  const items = Array.from(sel.options).map(o => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.tabIndex = -1;
    li.textContent = o.dataset.menu || o.textContent;   // « Tous » dans le menu, nom du filtre sur le bouton
    menu.appendChild(li);
    return li;
  });

  const refresh = () => {
    items.forEach((li, i) => {
      li.classList.toggle('sel', i === sel.selectedIndex);
      li.setAttribute('aria-selected', String(i === sel.selectedIndex));
    });
    label.textContent = sel.options[sel.selectedIndex].textContent;
    btn.setAttribute('aria-label', name + ' : ' + items[sel.selectedIndex].textContent);
    wrap.classList.toggle('active', sel.value === '' ? false : sel.options[0].value === '');
  };
  const toggle = open => {
    menu.hidden = !open;
    wrap.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open) items[sel.selectedIndex].focus();
  };
  const choose = i => {
    sel.selectedIndex = i;
    sel.dispatchEvent(new Event('change'));
    toggle(false);
    btn.focus();
  };

  items.forEach((li, i) => {
    li.addEventListener('click', () => choose(i));
    li.addEventListener('keydown', e => {
      const move = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
      if (move !== undefined) { e.preventDefault(); items[(move + items.length) % items.length].focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(i); }
      else if (e.key === 'Escape') { e.preventDefault(); toggle(false); btn.focus(); }
    });
  });
  btn.addEventListener('click', () => toggle(menu.hidden));
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); toggle(true); }
  });
  wrap.addEventListener('focusout', e => { if (!wrap.contains(e.relatedTarget)) toggle(false); });
  sel.addEventListener('change', refresh);

  refresh();
  toggle(false);
  sel.style.display = 'none';
  sel.after(wrap);
  wrap.append(btn, menu);
});

document.querySelectorAll('[data-dialog-open]').forEach(button => {
  button.addEventListener('click', () => {
    const dialog = document.getElementById(button.dataset.dialogOpen);
    if (dialog && !dialog.open) dialog.showModal();
  });
});

document.querySelectorAll('[data-dialog-close]').forEach(button => {
  button.addEventListener('click', () => {
    const dialog = document.getElementById(button.dataset.dialogClose);
    if (dialog?.open) dialog.close();
  });
});
