import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function read(relative) {
  return readFileSync(join(ROOT, relative));
}

test('le launcher reste loopback et ne peut arrêter que son propre Node', () => {
  const source = read('launcher/ZeroMailLauncher.cs').toString('utf8');
  assert.match(source, /http:\/\/127\.0\.0\.1:4319\/api\/health/);
  assert.match(source, /CreateNoWindow = true/);
  assert.match(source, /server\.StartTime\.Ticks != startedTicks/);
  assert.match(source, /server\.ProcessName, "node"/);
  assert.match(source, /--stop/);
  assert.match(source, /IdentityPath = Path\.Combine\(RootDir, "server\.process"\)/);
  assert.match(source, /IsPortOpen\(\)/);
  assert.match(source, /WaitUntilHealthy\(null, 12\)/);
  assert.match(source, /Regex\.IsMatch/);
  assert.match(source, /schemaVersion/);
  assert.match(source, /aucun processus n’a été arrêté automatiquement/);
  assert.doesNotMatch(source, /0\.0\.0\.0|https?:\/\/(?!127\.0\.0\.1:4319)/);
  const installer = read('scripts/install.mjs').toString('utf8');
  assert.match(installer, /-win32icon:/);
  assert.match(installer, /System\.Windows\.Forms\.dll/);
});

test('le bootstrap vérifie la release et le workflow la construit depuis un tag de main', () => {
  const bootstrap = read('scripts/install.ps1').toString('utf8');
  assert.match(bootstrap, /Get-FileHash -Algorithm SHA256/);
  assert.match(bootstrap, /L’empreinte de l’archive ne correspond pas/);
  assert.match(bootstrap, /-PackageDir/);
  assert.match(bootstrap, /\$StartMenuDir/);
  assert.match(bootstrap, /Stop-ExistingZeroMail/);
  assert.match(bootstrap, /& \$launcher --stop/);
  assert.match(bootstrap, /vX\.Y\.Z-alpha/);
  assert.doesNotMatch(bootstrap, /Invoke-Expression|ExecutionPolicy\s+Bypass/i);

  const workflow = read('.github/workflows/release.yml').toString('utf8');
  assert.match(workflow, /tags:\s*\n\s*- 'v\*\.\*\.\*'/);
  assert.match(workflow, /git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/);
  assert.match(workflow, /node --test/);
  assert.match(workflow, /sha256sum zero-mail-win-x64\.zip/);
  assert.match(workflow, /gh release create/);
  assert.match(workflow, /args\+=\(--prerelease\)/);
  assert.match(workflow, /-x 'app\/data\/\*'/);
});

test('le README donne une procédure d’installation Windows copiable', () => {
  const readme = read('README.md').toString('utf8');
  assert.match(readme, /### 1\. Vérifier les prérequis/);
  assert.match(readme, /### 2\. Télécharger et exécuter le bootstrap/);
  assert.match(readme, /### 3\. Contrôler le résultat/);
  assert.match(readme, /### 4\. Lancer et arrêter zero-mail/);
  assert.match(readme, /Node\.js >= 22\.23\.3/);
  assert.match(readme, /\.NET Framework 4\.8/);
  assert.match(readme, /\$tag = 'v\d+\.\d+\.\d+(?:-alpha)?'/);
  assert.match(readme, /Invoke-WebRequest -Uri "https:\/\/github\.com\/reboulip\/zero-mail\/releases\/download\/\$tag\/install\.ps1" -OutFile \$installer/);
  assert.match(readme, /& \$installer -Version \$tag/);
  assert.match(readme, /ZeroMailLauncher\.exe" --stop/);
});

test('le launcher, le serveur et la rotation partagent le dossier de logs local Windows', () => {
  const launcher = read('launcher/ZeroMailLauncher.cs').toString('utf8');
  assert.match(launcher, /LogDir = ResolveLogDir\(\)/);
  assert.match(launcher, /GetEnvironmentVariable\("LOCALAPPDATA"\)/);
  assert.match(launcher, /GetEnvironmentVariable\("USERPROFILE"\)/);
  assert.match(launcher, /Path\.Combine\(userProfile, "AppData", "Local"\)/);
  assert.match(launcher, /return Path\.Combine\(RootDir, "logs"\);/);
  assert.doesNotMatch(launcher, /LogDir = Path\.Combine\(RootDir, "logs"\)/);

  const server = read('scripts/serve.mjs').toString('utf8');
  assert.match(server, /securityLogDir: resolveLogDir\(\), \.\.\.options/);
  const rotation = read('scripts/security-log.mjs').toString('utf8');
  assert.match(rotation, /directory: resolveLogDir\(\)/);
  assert.match(rotation, /if \(key === '--dir'\) args\.directory = resolve\(value\);/);
});
