/**
 * Pure helpers for the compat runner (generalised from content-tree's compat-check.js).
 * Unit-tested in test/unit/compat-lib.test.mjs.
 */
import { randomBytes } from 'node:crypto';

export const LATEST = 'latest-5';
export const RELEASE_AGE_DAYS = 7;

const STABLE = /^\d+\.\d+\.\d+$/;

export const compareVersions = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) {
      return pa[i] - pb[i];
    }
  }
  return 0;
};

/** The newest stable 5.x.y in a list of published versions, or null. */
export const newestStable5 = (versions) =>
  versions
    .filter((v) => STABLE.test(v) && v.startsWith('5.'))
    .sort(compareVersions)
    .pop() ?? null;

/** A requested version: an exact x.y.z or `latest-5`. Anything else is rejected. */
export const isValidRequest = (requested) => requested === LATEST || STABLE.test(requested ?? '');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The `--before` cutoff for npm: midnight UTC at the start of the day 7 days before `now` (so
 * always at least 7 days ago), as an ISO timestamp. `extraDays` moves it further back.
 *
 * Not "exactly 7 days ago": a cutoff that lands in the middle of a multi-package release sees some
 * of its packages and not others, and npm fails with ETARGET for those minutes (Babel 7.29.17 on
 * 2026-12-02: `@babel/core` at 17:14 UTC needs `@babel/code-frame`, published at 17:26). Midnight
 * gives every run of the day the same packages, and releases seldom span it; when one does, the
 * runner retries with the day before (`installRetryable`). An earlier cutoff is always stricter
 * than the 7-day rule (ADR-0008).
 */
export const releaseAgeCutoff = (now = new Date(), extraDays = 0) => {
  const cutoff = new Date(now.getTime() - (RELEASE_AGE_DAYS + extraDays) * DAY_MS);
  cutoff.setUTCHours(0, 0, 0, 0);
  return cutoff.toISOString();
};

/**
 * Whether a failed `npm install` is worth one retry with an earlier cutoff: npm found no version
 * of something before the cutoff (ETARGET), which a release spanning the cutoff causes.
 */
export const installRetryable = (stderr) => /\bETARGET\b|\bnotarget\b/.test(stderr ?? '');

/**
 * Why a supported leg can't use this version, or null when it can. npm's `--before` would hide a
 * too-new version and fail with a confusing ERESOLVE ("@strapi/strapi@undefined"), so the runner
 * checks first and says why.
 */
export const releaseAgeProblem = ({ version, publishedAt, now = new Date() }) => {
  if (!publishedAt) {
    return `Strapi ${version} isn't published on npm`;
  }
  const cutoff = releaseAgeCutoff(now);
  if (new Date(publishedAt) > new Date(cutoff)) {
    return (
      `Strapi ${version} was published ${publishedAt.slice(0, 16).replace('T', ' ')} UTC, too recently. ` +
      `Supported legs only use versions published before ${cutoff.slice(0, 10)} 00:00 UTC ` +
      `(${RELEASE_AGE_DAYS} days back, from midnight; ADR-0008); ` +
      `the informational leg is --strapi ${LATEST}.`
    );
  }
  return null;
};

/**
 * npm install arguments for a leg. Supported legs keep the 7-day release-age rule through
 * `--before`; the informational `latest-5` leg installs the newest release on purpose
 * (ADR-0012: it runs in a pipeline with no secrets).
 */
export const installArgs = ({
  requested,
  now = new Date(),
  legacyPeerDeps = false,
  extraDays = 0,
}) => [
  'install',
  '--no-audit',
  '--no-fund',
  ...(requested === LATEST ? [] : [`--before=${releaseAgeCutoff(now, extraDays)}`]),
  ...(legacyPeerDeps ? ['--legacy-peer-deps'] : []),
];

/** The app's package.json with every @strapi/* dependency pinned and the plugin tarball added. */
/**
 * Strapi's own packages released with it (`@strapi/strapi`'s `@strapi/*` dependencies at exactly
 * that version). Several Strapi packages also declare some of them as `^5.0.0` peers, which npm
 * resolves to the newest 5.x, so an older leg would otherwise mix two admin versions (two copies
 * of the admin's API store; found 2026-12-02 when the admin UI of a 5.60.0 leg never loaded).
 */
export const lockstepPackages = (strapiDependencies, strapiVersion) =>
  Object.entries(strapiDependencies ?? {})
    .filter(([name, range]) => name.startsWith('@strapi/') && range === strapiVersion)
    .map(([name]) => name)
    .sort();

export const pinAppPackage = (
  pkg,
  { strapiVersion, pluginName, tarballPath, strapiDependencies = {}, extraTarballs = {} }
) => {
  const dependencies = { ...pkg.dependencies };
  for (const name of Object.keys(dependencies)) {
    if (name.startsWith('@strapi/')) {
      dependencies[name] = strapiVersion;
    }
  }
  dependencies[pluginName] = `file:${tarballPath.replace(/\\/g, '/')}`;
  // Workspace packages installed beside the plugin (--with-package), e.g. a provider.
  for (const [name, path] of Object.entries(extraTarballs)) {
    dependencies[name] = `file:${path.replace(/\\/g, '/')}`;
  }
  const overrides = { ...pkg.overrides };
  for (const name of lockstepPackages(strapiDependencies, strapiVersion)) {
    overrides[name] = strapiVersion;
  }
  return Object.keys(overrides).length > 0
    ? { ...pkg, dependencies, overrides }
    : { ...pkg, dependencies };
};

/**
 * Installed `@strapi/*` packages (name → versions found anywhere under node_modules) that differ
 * from the leg's version, among the lockstep ones. Returns problem messages.
 */
export const mixedStrapiVersions = (installed, lockstep, strapiVersion) =>
  lockstep.flatMap((name) =>
    (installed[name] ?? [])
      .filter((version) => version !== strapiVersion)
      .map((version) => `${name}@${version} is installed beside Strapi ${strapiVersion}`)
  );

/** Folders and files never copied from the template or an overlay. */
export const COPY_EXCLUDES = new Set([
  'node_modules',
  '.tmp',
  'dist',
  'build',
  '.strapi',
  '.cache',
  'package-lock.json',
  '.env',
]);

const secret = () => randomBytes(32).toString('base64');

/** Strapi's admin password rules: 8+ characters with upper case, lower case and a digit. */
export const seedPassword = () => `Cmp-${randomBytes(12).toString('base64url')}-a1A`;

/** Throwaway secrets and seed credentials for one leg. Never written to disk. */
export const legEnv = ({ port, database, mongodbUri }) => ({
  NODE_ENV: 'production',
  HOST: '127.0.0.1',
  PORT: String(port),
  APP_KEYS: [secret(), secret(), secret(), secret()].join(','),
  API_TOKEN_SALT: secret(),
  ADMIN_JWT_SECRET: secret(),
  TRANSFER_TOKEN_SALT: secret(),
  JWT_SECRET: secret(),
  ENCRYPTION_KEY: secret(),
  COMPAT_SEED: 'true',
  SEED_ADMIN_EMAIL: 'compat-admin@compat.local',
  SEED_ADMIN_PASSWORD: seedPassword(),
  STRAPI_TELEMETRY_DISABLED: 'true',
  ...(database.client === 'postgres'
    ? { DATABASE_CLIENT: 'postgres', DATABASE_URL: database.url }
    : { DATABASE_CLIENT: 'sqlite', DATABASE_FILENAME: '.tmp/data.db' }),
  // --mongodb: the plugin's compat/app overlay decides what to do with it. Never printed.
  ...(mongodbUri ? { COMPAT_MONGODB_URI: mongodbUri } : {}),
});

/** A workspace package folder for --with-package: `packages/<name>`. */
export const WORKSPACE_PACKAGE = /^packages\/[a-z0-9][a-z0-9-]*$/;

/** Parses `<plugin-dir> --strapi <v> [--db sqlite|postgres] [--tarball f] [--work-dir d] ...`. */
export const parseArgs = (argv) => {
  const options = {
    db: 'sqlite',
    legacyPeerDeps: false,
    keep: false,
    e2e: false,
    secondInstance: false,
    mongodb: false,
    withPackages: [],
    withTarballs: [],
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`${arg} needs a value`);
      }
      i += 1;
      return next;
    };
    switch (arg) {
      case '--strapi':
        options.strapi = value();
        break;
      case '--db':
        options.db = value();
        break;
      case '--tarball':
        options.tarball = value();
        break;
      case '--smoke':
        options.smoke = value();
        break;
      case '--work-dir':
        options.workDir = value();
        break;
      case '--log-dir':
        options.logDir = value();
        break;
      case '--legacy-peer-deps':
        options.legacyPeerDeps = true;
        break;
      case '--keep':
        options.keep = true;
        break;
      case '--e2e':
        options.e2e = true;
        break;
      case '--screenshots':
        options.screenshots = value();
        break;
      case '--second-instance':
        options.secondInstance = true;
        break;
      case '--mongodb':
        options.mongodb = true;
        break;
      case '--with-package':
        options.withPackages.push(value());
        break;
      case '--with-tarball':
        options.withTarballs.push(value());
        break;
      default:
        if (arg.startsWith('--')) {
          throw new Error(`unknown option ${arg}`);
        }
        positional.push(arg);
    }
  }
  if (positional.length !== 1) {
    throw new Error('pass exactly one plugin folder, e.g. `pnpm compat plugins/content-tree`');
  }
  if (!isValidRequest(options.strapi)) {
    throw new Error('--strapi must be an exact version (e.g. 5.60.0) or latest-5');
  }
  if (!['sqlite', 'postgres'].includes(options.db)) {
    throw new Error('--db must be sqlite or postgres');
  }
  if (options.screenshots !== undefined && options.strapi === LATEST) {
    throw new Error(
      '--screenshots needs an exact Strapi version from the tested table, not latest-5'
    );
  }
  if (options.secondInstance && options.db !== 'postgres') {
    throw new Error(
      '--second-instance needs --db postgres (two Strapi processes share one database)'
    );
  }
  for (const dir of options.withPackages) {
    if (!WORKSPACE_PACKAGE.test(dir)) {
      throw new Error(
        `--with-package must be a workspace package folder, e.g. packages/<name> (got ${dir})`
      );
    }
  }
  for (const file of options.withTarballs) {
    if (!file.endsWith('.tgz')) {
      throw new Error(`--with-tarball must be a packed .tgz file (got ${file})`);
    }
  }
  return { pluginDir: positional[0], ...options };
};
