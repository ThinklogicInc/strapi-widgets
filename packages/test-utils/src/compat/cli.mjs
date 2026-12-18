/**
 * Compat runner: one leg of a plugin's Strapi compatibility matrix (ADR-0012, ADR-0015
 * decision 4). Generalised from content-tree's compat-check.js. Works the same locally and in CI.
 *
 *   pnpm compat <plugin-dir> --strapi <x.y.z | latest-5> [--db sqlite|postgres]
 *                [--tarball <file.tgz>] [--smoke <file>] [--work-dir <dir>] [--log-dir <dir>]
 *                [--legacy-peer-deps] [--keep] [--e2e] [--screenshots <dir>] [--second-instance]
 *                [--with-package packages/<name>]... [--with-tarball <file.tgz>]... [--mongodb]
 *
 * Steps: pack the built plugin with pnpm (resolves workspace:/catalog: versions) → copy
 * apps/compat-app (+ the plugin's compat/app/ overlay) to a work folder → pin @strapi/* and add
 * the tarball → npm install (supported legs: --before=<midnight UTC 7 days back>, one retry a day earlier on ETARGET) → check the installed
 * version → with compat/types.ts, a type check of the app (tsc --noEmit, its own tsconfig) → strapi build → strapi start (production, throwaway secrets, random free port;
 * Postgres through Testcontainers with --db postgres) → the plugin's compat/smoke.mjs → with
 * --e2e, the plugin's Playwright tests (<plugin>/e2e/playwright.config.mjs) against the same app.
 * With --screenshots <dir>, the plugin's screenshot script (<plugin>/screenshots/playwright.config.mjs)
 * against the same app, writing its images to <dir>. Browsers aren't installed here: run
 * `pnpm --filter <plugin> exec playwright install chromium` once first.
 *
 * --second-instance (Postgres only): once the first Strapi is healthy, start a second `strapi start`
 * from the same build, with the same secrets, on the same database and another port (without the
 * seed), and pass its URL to the smoke script as BASE_URL_B: for checks that need two instances,
 * such as races between them (content-tree's compat/race.mjs).
 *
 * --with-package packages/<name> (repeatable): build and pack that workspace package from this
 * checkout and install it beside the plugin, e.g. job-runs' MongoDB log store provider.
 * --with-tarball <file.tgz> (repeatable): install an already packed package beside the plugin
 * instead, as CI does with the provider tarball its Pack job built (the one a release publishes).
 * --mongodb: start MongoDB 9 (Testcontainers, `strapi-plugins-test-mongo-<random>`) and pass its
 * connection string to the app as COMPAT_MONGODB_URI (never printed); the plugin's compat/app
 * overlay decides what to do with it.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withSwcCache } from '../swc.mjs';
import {
  COPY_EXCLUDES,
  installArgs,
  installRetryable,
  LATEST,
  legEnv,
  lockstepPackages,
  mixedStrapiVersions,
  newestStable5,
  parseArgs,
  pinAppPackage,
  releaseAgeProblem,
} from './lib.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const template = join(repoRoot, 'apps', 'compat-app');
const isWindows = process.platform === 'win32';
const STARTUP_TIMEOUT_MS = 240_000;

const log = (message) => console.log(`\n=== ${message}`);
const cleanups = [];
const fail = async (message) => {
  console.error(`\nFAILED: ${message}`);
  for (const cleanup of cleanups.reverse()) {
    await cleanup().catch(() => {});
  }
  process.exit(1);
};

const run = (command, args, options = {}) =>
  spawnSync(command, args, {
    stdio: 'inherit',
    // npm and pnpm are .cmd files on Windows, which Node only runs through a shell.
    shell: isWindows && (command === 'npm' || command === 'pnpm'),
    ...options,
  }).status === 0;

const capture = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    shell: isWindows && (command === 'npm' || command === 'pnpm'),
    ...options,
  });
  return result.status === 0 ? result.stdout : null;
};

const freePort = () =>
  new Promise((done, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

const resolveVersion = (requested) => {
  if (requested !== LATEST) {
    return requested;
  }
  const out = capture('npm', ['view', '@strapi/strapi', 'versions', '--json']);
  return out ? newestStable5(JSON.parse(out)) : null;
};

const strapiBin = (appDir) => join(appDir, 'node_modules', '@strapi', 'strapi', 'bin', 'strapi.js');

const copyTree = (from, to) =>
  cpSync(from, to, {
    recursive: true,
    filter: (source) => !COPY_EXCLUDES.has(basename(source)) && !source.endsWith('.log'),
  });

const waitForHealth = async (base, server) => {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      return false;
    }
    try {
      if ((await fetch(`${base}/_health`)).status === 204) {
        return true;
      }
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
};

/** Every file under `dir`, recursively. */
const filesUnder = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
    : [];

/**
 * A Playwright config of the plugin's against the running app: its browser tests (--e2e) or its
 * screenshot script (--screenshots). The seed password is passed in the environment only; it's
 * removed from the output before printing, and the run fails if it appears in any file Playwright
 * wrote (its results folder, and `extraDirs` such as the screenshots folder). Returns a failure
 * message, or null.
 */
const runPlaywright = ({
  option,
  pluginDir,
  config,
  env,
  base,
  outputDir,
  extraEnv = {},
  extraDirs = [],
}) => {
  if (!existsSync(config)) {
    return `${option}: no Playwright config at ${config}`;
  }
  let cli;
  try {
    cli = createRequire(join(pluginDir, 'package.json')).resolve('@playwright/test/cli');
  } catch {
    return `${option}: @playwright/test isn't a dev dependency of ${pluginDir}`;
  }
  rmSync(outputDir, { recursive: true, force: true });
  const result = spawnSync(process.execPath, [cli, 'test', '--config', config], {
    cwd: pluginDir,
    env: { ...env, ...extraEnv, BASE_URL: base, E2E_OUTPUT_DIR: outputDir },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const redact = (text) => (text ?? '').split(env.SEED_ADMIN_PASSWORD).join('[redacted]');
  process.stdout.write(redact(result.stdout));
  process.stderr.write(redact(result.stderr));
  for (const dir of [outputDir, ...extraDirs]) {
    for (const file of filesUnder(dir)) {
      if (readFileSync(file).includes(env.SEED_ADMIN_PASSWORD)) {
        rmSync(file, { force: true });
        return `the seed password appeared in ${file} (removed)`;
      }
    }
  }
  return result.status === 0 ? null : `${option}: Playwright failed`;
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const pluginDir = resolve(process.cwd(), options.pluginDir);
  const pluginPkg = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8'));
  if (pluginPkg?.strapi?.kind !== 'plugin') {
    return fail(`${pluginDir} isn't a Strapi plugin (package.json has no strapi.kind "plugin")`);
  }
  const smokeScript = resolve(options.smoke ?? join(pluginDir, 'compat', 'smoke.mjs'));
  if (!existsSync(smokeScript)) {
    return fail(`no smoke test at ${smokeScript} (pass --smoke <file>)`);
  }

  const version = resolveVersion(options.strapi);
  if (!version) {
    return fail(`can't resolve Strapi version "${options.strapi}"`);
  }
  if (options.strapi !== LATEST) {
    const times = capture('npm', ['view', '@strapi/strapi', 'time', '--json']);
    const problem = releaseAgeProblem({
      version,
      publishedAt: times ? JSON.parse(times)[version] : null,
    });
    if (problem) {
      return fail(problem);
    }
  }
  log(
    `${pluginPkg.name} on Strapi ${version}${options.strapi === LATEST ? ' (latest-5)' : ''}, Node ${process.versions.node}, ${options.db}${options.mongodb ? ', MongoDB' : ''}`
  );

  // 1. Work folder
  const workDir = resolve(
    options.workDir ?? join(tmpdir(), `strapi-plugins-compat-${pluginPkg.strapi.name}-${version}`)
  );
  const logDir = resolve(options.logDir ?? workDir);
  const appDir = join(workDir, 'app');
  rmSync(appDir, { recursive: true, force: true });
  mkdirSync(logDir, { recursive: true });
  copyTree(template, appDir);
  const overlay = join(pluginDir, 'compat', 'app');
  if (existsSync(overlay)) {
    copyTree(overlay, appDir);
    log(`applied overlay ${overlay}`);
  }
  // Git doesn't keep empty folders, and Strapi won't start without the uploads folder.
  mkdirSync(join(appDir, 'public', 'uploads'), { recursive: true });
  if (!options.keep) {
    cleanups.push(async () => rmSync(appDir, { recursive: true, force: true }));
  }
  log(`work folder ${appDir}`);

  // 2. Tarball: given, or `pnpm pack` of the built plugin (pnpm resolves workspace:/catalog:).
  let tarball = options.tarball ? resolve(options.tarball) : null;
  if (!tarball) {
    if (!existsSync(join(pluginDir, 'dist', 'server'))) {
      return fail(
        `${pluginPkg.name} isn't built: run \`pnpm --filter ${pluginPkg.name} run build\` first`
      );
    }
    const packDir = join(workDir, 'pack');
    rmSync(packDir, { recursive: true, force: true });
    mkdirSync(packDir, { recursive: true });
    if (
      !run('pnpm', ['pack', '--pack-destination', packDir], { cwd: pluginDir, stdio: 'ignore' })
    ) {
      return fail('pnpm pack failed');
    }
    const packed = readdirSync(packDir).filter((f) => f.endsWith('.tgz'));
    if (packed.length !== 1) {
      return fail(`expected one tarball in ${packDir}, found ${packed.length}`);
    }
    tarball = join(packDir, packed[0]);
  }
  if (!existsSync(tarball)) {
    return fail(`tarball not found: ${tarball}`);
  }
  log(`tarball ${tarball}`);

  // 2b. Workspace packages installed beside the plugin (--with-package), such as a provider:
  // built and packed from this checkout, so they match the plugin under test.
  const extraTarballs = {};
  for (const dir of options.withPackages) {
    const packageDir = join(repoRoot, dir);
    const packagePkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
    log(`build and pack ${packagePkg.name}`);
    if (!run('pnpm', ['run', 'build'], { cwd: packageDir, stdio: 'ignore' })) {
      return fail(`building ${packagePkg.name} failed`);
    }
    const packDir = join(workDir, 'pack-extra', basename(packageDir));
    rmSync(packDir, { recursive: true, force: true });
    mkdirSync(packDir, { recursive: true });
    if (
      !run('pnpm', ['pack', '--pack-destination', packDir], { cwd: packageDir, stdio: 'ignore' })
    ) {
      return fail(`pnpm pack of ${packagePkg.name} failed`);
    }
    const packed = readdirSync(packDir).filter((f) => f.endsWith('.tgz'));
    if (packed.length !== 1) {
      return fail(`expected one tarball in ${packDir}, found ${packed.length}`);
    }
    extraTarballs[packagePkg.name] = join(packDir, packed[0]);
  }
  for (const file of options.withTarballs) {
    const tarballFile = resolve(file);
    if (!existsSync(tarballFile)) {
      return fail(`tarball not found: ${tarballFile}`);
    }
    const manifest = capture('tar', ['-xzOf', tarballFile, 'package/package.json']);
    const packedName = manifest ? JSON.parse(manifest).name : null;
    if (!packedName) {
      return fail(`can't read package/package.json in ${tarballFile}`);
    }
    log(`with ${packedName} (${basename(tarballFile)})`);
    extraTarballs[packedName] = tarballFile;
  }

  // 3. Pin Strapi and add the plugin, then install with npm as an adopter would. Strapi's own
  // packages are pinned too (overrides), or their ^5 peers would pull in a newer admin.
  const strapiDeps = capture('npm', [
    'view',
    `@strapi/strapi@${version}`,
    'dependencies',
    '--json',
  ]);
  if (!strapiDeps) {
    return fail(`can't read the dependencies of @strapi/strapi@${version}`);
  }
  const strapiDependencies = JSON.parse(strapiDeps);
  const pkgFile = join(appDir, 'package.json');
  const pinned = pinAppPackage(JSON.parse(readFileSync(pkgFile, 'utf8')), {
    strapiVersion: version,
    pluginName: pluginPkg.name,
    tarballPath: tarball,
    strapiDependencies,
    extraTarballs,
  });
  writeFileSync(pkgFile, `${JSON.stringify(pinned, null, 2)}\n`);
  // A supported leg retries once with the day before when npm finds no version before the
  // cutoff (a release spanning it; lib.mjs, releaseAgeCutoff). latest-5 has no cutoff to move.
  const attempts = options.strapi === LATEST ? [0] : [0, 1];
  for (const extraDays of attempts) {
    const args = installArgs({
      requested: options.strapi,
      legacyPeerDeps: options.legacyPeerDeps,
      extraDays,
    });
    log(`npm ${args.join(' ')}`);
    const result = spawnSync('npm', args, {
      cwd: appDir,
      stdio: ['inherit', 'inherit', 'pipe'],
      encoding: 'utf8',
      shell: isWindows,
    });
    process.stderr.write(result.stderr ?? '');
    if (result.status === 0) break;
    if (extraDays === attempts.at(-1) || !installRetryable(result.stderr)) {
      return fail('npm install failed');
    }
    log('npm found no version of a package before the cutoff (ETARGET): trying the day before');
  }
  const installed = JSON.parse(
    readFileSync(join(appDir, 'node_modules', '@strapi', 'strapi', 'package.json'), 'utf8')
  ).version;
  if (installed !== version) {
    return fail(`installed Strapi ${installed}, expected ${version}`);
  }
  const query = capture('npm', ['query', '[name^="@strapi/"]'], { cwd: appDir });
  if (!query) {
    return fail("can't list the installed @strapi packages (npm query)");
  }
  const found = {};
  for (const node of JSON.parse(query)) {
    found[node.name] = [...new Set([...(found[node.name] ?? []), node.version])];
  }
  const mixed = mixedStrapiVersions(found, lockstepPackages(strapiDependencies, version), version);
  if (mixed.length > 0) {
    return fail(`mixed Strapi versions:\n  ${mixed.join('\n  ')}`);
  }

  // 3b. Types (ADR-0004, "Checks on every published package's types and API"): a plugin's
  // compat/types.ts goes into the app, which is then type-checked with its own tsconfig (Strapi's
  // server settings: CommonJS, node10 resolution) against the installed tarball, as an adopter's
  // TypeScript app would be. The whole app is checked, the plugin's overlay included. Twice: with
  // the app's `strict: true`, and with strict off, which is what Strapi generates for a new app
  // (@strapi/typescript-utils' server tsconfig). Without strictNullChecks some narrowing doesn't
  // work (`!result.ran` doesn't narrow a union on `ran: false | true`), so an adopter's code can
  // compile in one and not the other.
  const typesFile = join(pluginDir, 'compat', 'types.ts');
  if (existsSync(typesFile)) {
    cpSync(typesFile, join(appDir, 'src', 'compat-types.ts'));
    const tsc = join(appDir, 'node_modules', 'typescript', 'bin', 'tsc');
    for (const strict of ['true', 'false']) {
      log(`type check (tsc --noEmit, the app's tsconfig, strict ${strict})`);
      const checked = run(
        process.execPath,
        [
          tsc,
          '--noEmit',
          '--incremental',
          'false',
          '--strict',
          strict,
          '-p',
          join(appDir, 'tsconfig.json'),
        ],
        { cwd: appDir }
      );
      if (!checked) {
        return fail(
          `the published types don't compile in the app with strict ${strict} (compat/types.ts)`
        );
      }
    }
  }

  // 4. Database
  let database = { client: 'sqlite' };
  if (options.db === 'postgres') {
    log('Postgres (Testcontainers)');
    const { startPostgres } = await import('../postgres.mjs');
    const pg = await startPostgres();
    cleanups.push(() => pg.stop());
    database = { client: 'postgres', url: pg.url };
    console.log(`container ${pg.name}`);
  }

  // 4b. MongoDB (--mongodb): the plugin's overlay reads COMPAT_MONGODB_URI. The URI holds a
  // random password, so only the container's name is printed.
  let mongodbUri;
  if (options.mongodb) {
    log('MongoDB 8 (Testcontainers)');
    const { startMongoServer } = await import('../mongodb.mjs');
    const mongo = await startMongoServer('mongo-9');
    cleanups.push(() => mongo.stop());
    mongodbUri = mongo.uri;
    console.log(`container ${mongo.name}`);
  }

  // 5. Build, start, smoke test
  const port = await freePort();
  const env = withSwcCache({ ...process.env, ...legEnv({ port, database, mongodbUri }) }, repoRoot);
  log('strapi build');
  if (!run(process.execPath, [strapiBin(appDir), 'build'], { cwd: appDir, env })) {
    return fail('strapi build failed');
  }

  log(`strapi start (port ${port})`);
  const suffix = `${options.db}${options.mongodb ? '-mongodb' : ''}`;
  const logFile = join(logDir, `strapi-${pluginPkg.strapi.name}-${version}-${suffix}.log`);
  const out = openSync(logFile, 'w');
  const server = spawn(process.execPath, [strapiBin(appDir), 'start'], {
    cwd: appDir,
    env,
    stdio: ['ignore', out, out],
  });
  const printLog = () => {
    console.error(`\n--- last lines of ${logFile} ---`);
    console.error(readFileSync(logFile, 'utf8').split('\n').slice(-60).join('\n'));
  };
  const stopServer = () =>
    new Promise((done) => {
      if (server.exitCode !== null || server.signalCode !== null) {
        done();
        return;
      }
      server.once('exit', done);
      if (isWindows) {
        spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        server.kill('SIGTERM');
        setTimeout(() => server.kill('SIGKILL'), 10_000).unref();
      }
    });
  cleanups.push(stopServer);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => fail(`interrupted (${signal})`));
  }

  const base = `http://127.0.0.1:${port}`;
  if (!(await waitForHealth(base, server))) {
    printLog();
    return fail(`Strapi ${version} didn't become healthy`);
  }

  const smokeEnv = { ...env, BASE_URL: base, EXPECT_STRAPI_VERSION: version };
  let secondLog = null;
  if (options.secondInstance) {
    const port2 = await freePort();
    log(`second strapi start (port ${port2}, same database)`);
    secondLog = join(logDir, `strapi-${pluginPkg.strapi.name}-${version}-${suffix}-b.log`);
    const out2 = openSync(secondLog, 'w');
    const server2 = spawn(process.execPath, [strapiBin(appDir), 'start'], {
      cwd: appDir,
      env: { ...env, PORT: String(port2), COMPAT_SEED: 'false' },
      stdio: ['ignore', out2, out2],
    });
    cleanups.push(
      () =>
        new Promise((done) => {
          if (server2.exitCode !== null || server2.signalCode !== null) {
            done();
            return;
          }
          server2.once('exit', done);
          if (isWindows) {
            spawnSync('taskkill', ['/pid', String(server2.pid), '/T', '/F'], { stdio: 'ignore' });
          } else {
            server2.kill('SIGTERM');
            setTimeout(() => server2.kill('SIGKILL'), 10_000).unref();
          }
        })
    );
    const base2 = `http://127.0.0.1:${port2}`;
    if (!(await waitForHealth(base2, server2))) {
      console.error(readFileSync(secondLog, 'utf8').split('\n').slice(-60).join('\n'));
      return fail(`the second Strapi ${version} didn't become healthy`);
    }
    smokeEnv.BASE_URL_B = base2;
  }

  log('smoke test');
  const smoke = spawnSync(process.execPath, [smokeScript], {
    stdio: 'inherit',
    env: smokeEnv,
  });
  if (smoke.status !== 0) {
    printLog();
    return fail(`smoke test failed on Strapi ${version}`);
  }
  if (options.e2e) {
    log('browser tests (Playwright)');
    const failure = runPlaywright({
      option: '--e2e',
      pluginDir,
      config: join(pluginDir, 'e2e', 'playwright.config.mjs'),
      env,
      base,
      outputDir: join(logDir, 'e2e'),
    });
    if (failure) {
      printLog();
      return fail(failure);
    }
  }
  if (options.screenshots !== undefined) {
    const screenshotsDir = resolve(process.cwd(), options.screenshots);
    log(`screenshots (Playwright) into ${screenshotsDir}`);
    mkdirSync(screenshotsDir, { recursive: true });
    const failure = runPlaywright({
      option: '--screenshots',
      pluginDir,
      config: join(pluginDir, 'screenshots', 'playwright.config.mjs'),
      env,
      base,
      outputDir: join(logDir, 'screenshots-results'),
      extraEnv: { SCREENSHOTS_DIR: screenshotsDir, EXPECT_STRAPI_VERSION: version },
      extraDirs: [screenshotsDir],
    });
    if (failure) {
      printLog();
      return fail(failure);
    }
  }
  if (
    [logFile, secondLog]
      .filter(Boolean)
      .some((file) => readFileSync(file, 'utf8').includes(env.SEED_ADMIN_PASSWORD))
  ) {
    return fail('the seed password appeared in the Strapi log');
  }

  for (const cleanup of cleanups.reverse()) {
    await cleanup();
  }
  log(`${pluginPkg.name} on Strapi ${version} (${options.db}): OK`);
  process.exit(0);
};

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
