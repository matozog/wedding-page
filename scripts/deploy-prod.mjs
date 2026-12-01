#!/usr/bin/env node
// Wdrożenie na produkcję (em.ozogowie.pl) krok po kroku. Każdy krok jest
// sprawdzany - pierwszy błąd zatrzymuje skrypt, kolejne kroki się nie wykonują.
//
//   npm run deploy:prod              pełne wdrożenie
//   npm run deploy:prod -- --dry-run tylko kontrole i próba migracji, bez zmian
//
// Kolejność: git -> projekt Supabase -> lint/build/testy lokalnie -> stan bazy
// produkcyjnej -> potwierdzenie -> kopia zapasowa -> migracje -> git push.
// Frontend wdraża potem Workers Builds - wynik sprawdzasz sam.
//
// Hasło do bazy produkcyjnej: CLI zapyta w terminalu albo weźmie je ze
// zmiennej SUPABASE_DB_PASSWORD. Kopie zapasowe trafiają do backups/
// (ignorowane przez git).

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const PROJECT_REF = 'emcmwngdsyfwzonrblnj'
const BRANCH = 'em'
const SITE_URL = 'https://em.ozogowie.pl/'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dryRun = process.argv.includes('--dry-run')

const color = (code, text) => `\x1b[${code}m${text}\x1b[0m`
let stepNumber = 0
const step = (title) => console.log(`\n${color(36, `[deploy] ${++stepNumber}. ${title}`)}`)
const ok = (msg) => console.log(`${color(32, '  ✓')} ${msg}`)
const info = (msg) => console.log(`    ${msg}`)
const fail = (msg) => {
  console.error(`\n${color(31, '[deploy] STOP:')} ${msg}`)
  console.error(color(31, '[deploy] Kolejne kroki nie zostały wykonane.'))
  process.exit(1)
}

// Komendy idą przez shell (na Windows binarki z node_modules/.bin to pliki
// .cmd). Argumenty to stałe z tego pliku albo wartości z gita.
//   capture - stdout do zmiennej (stdin i stderr w terminalu: CLI może
//             zapytać o hasło)
//   quiet   - stdout i stderr do zmiennych (komendy bez interakcji)
//   combined - stdout i stderr do jednej zmiennej i na ekran (CLI Supabase
//             część komunikatów, np. listę migracji, pisze na stderr)
const run = (command, { capture = false, quiet = false, combined = false } = {}) => {
  const result = spawnSync(command, {
    cwd: root,
    shell: true,
    encoding: 'utf8',
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : capture || combined ? ['inherit', 'pipe', combined ? 'pipe' : 'inherit'] : 'inherit',
  })
  const stdout = result.stdout ?? ''
  const stderr = result.stderr ?? ''
  if (combined) {
    process.stdout.write(stdout)
    process.stderr.write(stderr)
    return { status: result.status, stdout: `${stdout}
${stderr}`, stderr: '' }
  }
  return { status: result.status, stdout, stderr }
}

const must = (command, message, opts) => {
  const result = run(command, opts)
  if (result.status !== 0) fail(`${message}${result.stderr ? `\n${result.stderr.trim()}` : ''}`)
  return result.stdout.trim()
}

const supabase = (args) => `npx --no-install supabase ${args}`

const ask = async (question) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await rl.question(`${color(33, '  ?')} ${question} `)).trim()
  } finally {
    rl.close()
  }
}

// Wersje migracji z `migration list --output-format json` (stan lokalny i
// zdalny). Format CLI: { migrations: [{ local, remote, time }], target }.
const readMigrationList = (args) => {
  const raw = must(supabase(`migration list ${args} --output-format json`), 'Nie udało się odczytać listy migracji.', {
    capture: true,
  })
  const start = raw.indexOf('{')
  try {
    return JSON.parse(raw.slice(start))
  } catch {
    fail(`Nieoczekiwany wynik "supabase migration list":\n${raw}`)
  }
}

const localMigrationFiles = () =>
  must('git ls-files supabase/migrations', 'Nie udało się odczytać listy migracji z gita.', { quiet: true })
    .split(/\r?\n/)
    .filter((file) => file.endsWith('.sql'))
    .map((file) => file.split('/').pop())
    .sort()

const versionOf = (file) => file.split('_')[0]

// =============================================================================
console.log(color(36, `[deploy] Wdrożenie na ${SITE_URL}${dryRun ? ' - TRYB PRÓBNY (bez zmian)' : ''}`))

// 1. Git -----------------------------------------------------------------------
step('Git: gałąź, zmiany, zgodność z origin')
const branch = must('git rev-parse --abbrev-ref HEAD', 'Nie udało się odczytać gałęzi.', { quiet: true })
if (branch !== BRANCH) fail(`Bieżąca gałąź to "${branch}", a wdrażamy "${BRANCH}". Przełącz się: git checkout ${BRANCH}`)
ok(`gałąź ${BRANCH}`)

const dirty = must('git status --porcelain --untracked-files=no', 'Nie udało się odczytać stanu gita.', { quiet: true })
if (dirty) fail(`Są niezacommitowane zmiany w śledzonych plikach:\n${dirty}`)
// Nieśledzona migracja trafiłaby do bazy, a nie do repozytorium.
const untrackedMigrations = must('git status --porcelain -- supabase/migrations', 'Nie udało się odczytać stanu migracji.', {
  quiet: true,
})
if (untrackedMigrations) fail(`W supabase/migrations są pliki spoza commita:\n${untrackedMigrations}`)
ok('brak niezacommitowanych zmian')

// Bez przechwytywania - ssh może zapytać w terminalu o hasło do klucza.
must(`git fetch origin ${BRANCH}`, 'Nie udało się pobrać origin (dostęp SSH do GitHuba?).')
const [behind, ahead] = must(`git rev-list --left-right --count origin/${BRANCH}...${BRANCH}`, 'Nie udało się porównać z origin.', {
  quiet: true,
})
  .split(/\s+/)
  .map(Number)
if (behind > 0) fail(`${BRANCH} jest ${behind} commit(ów) za origin/${BRANCH}. Najpierw: git pull --ff-only`)
const headSha = must(`git rev-parse ${BRANCH}`, 'Nie udało się odczytać commita.', { quiet: true })
const commitsToPush = ahead > 0 ? must(`git log --oneline origin/${BRANCH}..${BRANCH}`, 'Nie udało się odczytać commitów.', { quiet: true }) : ''
ok(ahead > 0 ? `${ahead} commit(ów) do wypchnięcia` : `${BRANCH} = origin/${BRANCH} (nic do wypchnięcia)`)
if (commitsToPush) commitsToPush.split(/\r?\n/).forEach((line) => info(line))

// 2. Projekt Supabase ------------------------------------------------------------
step('Supabase: powiązany projekt')
const refFile = join(root, 'supabase', '.temp', 'project-ref')
const linkedRef = existsSync(refFile) ? readFileSync(refFile, 'utf8').trim() : ''
if (linkedRef !== PROJECT_REF) {
  fail(
    `CLI jest powiązane z "${linkedRef || '(brak)'}", a produkcja to ${PROJECT_REF}.\n` +
      `Powiąż projekt: npx supabase link --project-ref ${PROJECT_REF}`
  )
}
ok(`projekt ${PROJECT_REF}`)

// 3. Kontrole lokalne ----------------------------------------------------------------
step('Lint')
must('npm run lint', 'Lint zgłosił błędy.')
ok('lint bez błędów')

step('Typy i build')
must('npm run build', 'Build (tsc + Vite) nie przeszedł.')
ok('build przeszedł')

step('Lokalna baza: reset (migracje + seed) i testy')
if (run('docker info', { quiet: true }).status !== 0) fail('Docker nie działa. Uruchom Docker Desktop.')
if (run(supabase('status'), { quiet: true }).status !== 0) fail('Lokalny Supabase nie działa. Uruchom: npm run db:start')
const resetAnswer = await ask('Reset lokalnej bazy usunie lokalne dane. Kontynuować? [t/N]')
if (!/^t(ak)?$/i.test(resetAnswer)) fail('Przerwano przed resetem lokalnej bazy.')
must(supabase('db reset'), 'Reset lokalnej bazy nie powiódł się (błąd w migracji albo seedzie).')
ok('migracje wgrane lokalnie od zera')
must(supabase('test db'), 'Testy bazy nie przeszły.')
ok('testy bazy przeszły')

// 4. Stan bazy produkcyjnej ---------------------------------------------------------
step('Produkcja: stan migracji (tylko odczyt)')
const remoteList = readMigrationList('--remote')
const targetText = JSON.stringify(remoteList.target ?? {})
if (remoteList.target?.kind === 'local' || /127\.0\.0\.1|localhost/.test(targetText)) {
  fail(`Lista migracji wskazuje lokalną bazę zamiast produkcji: ${targetText}`)
}
const remoteVersions = (remoteList.migrations ?? []).map((item) => item.remote).filter(Boolean).sort()
const files = localMigrationFiles()
const localVersions = files.map(versionOf)
const unknownRemote = remoteVersions.filter((version) => !localVersions.includes(version))
if (unknownRemote.length > 0) {
  fail(`Na produkcji są migracje, których nie ma w repozytorium: ${unknownRemote.join(', ')}`)
}
const pending = files.filter((file) => !remoteVersions.includes(versionOf(file)))
const lastRemote = remoteVersions.at(-1) ?? ''
const outOfOrder = pending.filter((file) => versionOf(file) <= lastRemote)
if (outOfOrder.length > 0) {
  fail(`Nowe migracje są starsze niż ostatnia wdrożona (${lastRemote}): ${outOfOrder.join(', ')}`)
}
ok(`wdrożone: ${remoteVersions.length}, ostatnia ${lastRemote || '(brak)'}`)
if (pending.length > 0) {
  ok(`do wdrożenia: ${pending.length}`)
  pending.forEach((file) => info(file))
} else {
  ok('brak nowych migracji')
}

if (pending.length === 0 && ahead === 0) {
  console.log(`\n${color(32, '[deploy] Nic do wdrożenia - produkcja jest aktualna.')}`)
  process.exit(0)
}

// Próba migracji - lista z CLI musi się zgadzać z wyliczoną powyżej.
const checkDryRun = () => {
  step('Produkcja: próba migracji (db push --dry-run)')
  const output = must(supabase('db push --remote --dry-run'), 'Próba migracji nie powiodła się.', { combined: true })
  const listed = [...new Set(output.match(/\b\d{14}(?=_)/g) ?? [])].sort()
  const expected = pending.map(versionOf)
  if (JSON.stringify(listed) !== JSON.stringify(expected)) {
    fail(
      `Próba migracji pokazuje inne migracje niż oczekiwane.\n` +
        `  oczekiwane: ${expected.join(', ') || '(brak)'}\n  z CLI:      ${listed.join(', ') || '(brak)'}\n${output}`
    )
  }
  ok(`próba zgodna: ${expected.join(', ')}`)
}

if (dryRun) {
  if (pending.length > 0) checkDryRun()
  console.log(`\n${color(32, '[deploy] Tryb próbny zakończony - nic nie zostało zmienione.')}`)
  process.exit(0)
}

// 5. Potwierdzenie ---------------------------------------------------------------
step('Potwierdzenie')
info(`commity do wypchnięcia: ${ahead}`)
info(`migracje do wdrożenia:  ${pending.length > 0 ? pending.join(', ') : '(brak)'}`)
const confirmation = await ask(`Wdrożyć na produkcję? Wpisz ref projektu (${PROJECT_REF}):`)
if (confirmation !== PROJECT_REF) fail('Nie potwierdzono - przerwano.')
ok('potwierdzone')

if (pending.length > 0) {
  // 6. Kopia zapasowa --------------------------------------------------------------
  step('Produkcja: kopia zapasowa')
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
  mkdirSync(join(root, 'backups'), { recursive: true })
  for (const [kind, flag] of [
    ['schema', ''],
    ['data', ' --data-only'],
  ]) {
    const file = `backups/em-${stamp}-${kind}.sql`
    must(supabase(`db dump --remote${flag} -f ${file}`), `Nie udało się zrobić kopii (${kind}).`)
    const path = join(root, file)
    if (!existsSync(path) || statSync(path).size === 0) fail(`Kopia ${file} jest pusta albo nie powstała.`)
    ok(`${file} (${Math.round(statSync(path).size / 1024)} KB)`)
  }

  // 7. Migracje ------------------------------------------------------------------
  checkDryRun()

  step('Produkcja: wdrożenie migracji (db push)')
  must(supabase('db push --remote --yes'), 'Wdrożenie migracji nie powiodło się. Sprawdź stan bazy przed ponowną próbą.')
  const afterList = readMigrationList('--remote')
  const afterVersions = (afterList.migrations ?? []).map((item) => item.remote).filter(Boolean)
  const missing = pending.filter((file) => !afterVersions.includes(versionOf(file)))
  if (missing.length > 0) fail(`Po wdrożeniu na produkcji nadal brakuje: ${missing.join(', ')}`)
  ok('wszystkie migracje wdrożone')
}

// 8. Frontend: git push -------------------------------------------------------------
step(`Git: push ${BRANCH}`)
if (ahead > 0) {
  must(`git push origin ${BRANCH}`, 'git push nie powiódł się.')
  must(`git fetch origin ${BRANCH}`, 'Nie udało się pobrać origin po pushu.')
  const remoteSha = must(`git rev-parse origin/${BRANCH}`, 'Nie udało się odczytać origin.', { quiet: true })
  if (remoteSha !== headSha) fail(`origin/${BRANCH} (${remoteSha}) różni się od lokalnego ${BRANCH} (${headSha}).`)
  ok(`origin/${BRANCH} = ${headSha.slice(0, 7)}`)
} else {
  // Frontend bez zmian (wdrożone były same migracje).
  ok('nic do wypchnięcia - frontend bez zmian')
  console.log(`\n${color(32, '[deploy] Wdrożenie zakończone (tylko migracje).')}`)
  process.exit(0)
}

console.log(`
${color(32, '[deploy] Wdrożenie zakończone.')} Workers Builds zbuduje teraz frontend z ${headSha.slice(0, 7)}.`)
info(`Sprawdź log buildu w Cloudflare (wedding-page-em) i aplikację na ${SITE_URL}.`)
