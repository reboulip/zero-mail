import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/public/proto/08-complements.html', import.meta.url), 'utf8');
const design = readFileSync(new URL('../docs/design.md', import.meta.url), 'utf8');
const script = readFileSync(new URL('../app/public/proto/proto.js', import.meta.url), 'utf8');

test('la planche 08 couvre chaque maquette demandée par le ticket #9', () => {
  const coverage = new Map([
    ['phishing avec motifs et contestation', [/Suspicion de phishing/, /Indéterminé/, /Contester la suspicion/, /Marquer comme phishing manqué — retour local/]],
    ['correction importance et échéance', [/id="review-importance"/, /id="review-deadline"/, /Confirmer les valeurs affichées/]],
    ['approbation du nom exact du label', [/id="label-dialog"/, /Nom exact/, /Approuver « ZeroMail\/Client »/]],
    ['label absent avant le clic', [/Label prévu mais absent/, /Poursuivre sans ZeroMail\/Client/]],
    ['rapport après application', [/id="application-report"/, /Lot R-013 terminé/, /gap ouvert · hors calcul/]],
    ['échec actualisation avec nouvel essai', [/Échec sur une conversation/, /Réessayer cette conversation/]],
    ['âge estimé', [/Âge estimé · 32 j/, /plus ancien message du thread/]],
    ['filtre expéditeur', [/aria-label="Filtrer par expéditeur"/]],
    ['filtre date historique', [/type="date" aria-label="Historique à partir du"/, /type="date" aria-label="Historique jusqu'au"/]],
  ]);
  for (const [name, patterns] of coverage) {
    for (const pattern of patterns) assert.match(page, pattern, name);
  }
});

test('D-14 et D-15 sont validées sans cocher les critères fonctionnels', () => {
  assert.match(design, /- \[x\] \*\*D-14\*\*/);
  assert.match(design, /- \[x\] \*\*D-15\*\*/);
  assert.doesNotMatch(design, /- \[ \] \*\*D-1[45]\*\*/);
  assert.match(page, /D-15 validée · maquettes statiques, aucun critère fonctionnel coché/);
});

test('les modales utilisent le dialogue natif et le contrôle commun', () => {
  assert.match(page, /<dialog id="label-dialog"/);
  assert.match(page, /<dialog id="phishing-dialog"/);
  assert.match(script, /dialog\.showModal\(\)/);
  assert.match(script, /dialog\.close\(\)/);
});
