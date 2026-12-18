/**
 * MongoDB-compatible servers for tests through Testcontainers (job-runs v0.9.0, the MongoDB log
 * store). Containers are named `strapi-plugins-test-mongo-<random>` and
 * `strapi-plugins-test-documentdb-<random>` (our naming rule), and are removed with their volumes
 * when stopped. Testcontainers' own cleanup container, `testcontainers-ryuk-<session>`, removes
 * them even if the run crashes (CLAUDE.md).
 *
 * Images are pinned by digest: a tag can be moved, a digest can't. Each was at least 7 days old
 * when pinned (ADR-0008). To update one, take a newer tag that's 7 days old and its digest:
 *
 *   docker buildx imagetools inspect mongo:8.0.34 --format '{{json .Manifest.Digest}}'
 */
import { randomBytes } from 'node:crypto';
import { GenericContainer, Wait } from 'testcontainers';

/**
 * The servers the MongoDB log store is tested on. `documentdb` is DocumentDB Local, the open-source
 * engine behind Azure Cosmos DB for MongoDB (vCore); Cosmos DB's RU-based API isn't supported.
 */
export const MONGODB_SERVERS = {
  // MongoDB 7.0: end of life 2027-08-31.
  'mongo-7': {
    kind: 'mongo',
    image: 'mongo:7.0.48@sha256:41e8195b2791692695e1dc9bd21cd51d0a3af05fff8ace9304a5c1acf94f1ae1',
  },
  // MongoDB 8.0: end of life 2029-10-31. The one the AppHost runs. It refuses to start on Linux
  // kernels 6.19 to 7.0.13 (MongoDB's own check, SERVER-121912; fixed by kernel 7.0.14), which
  // includes Azure's hosted agents in December 2026: CI leaves it out (azure-pipelines/).
  'mongo-8': {
    kind: 'mongo',
    image: 'mongo:8.0.34@sha256:b9924c330a8bbc5800fe9c69f04a84e221eca7b28fd049a0354147d9908fa142',
  },
  'mongo-9': {
    kind: 'mongo',
    image: 'mongo:9.0.4@sha256:452bdaf2127b8ff851e31410a267809b9829eded219979f2210e7c7efb85a058',
  },
  // DocumentDB Local (MIT), released 2026-11-12. Reports itself as MongoDB 7.0.
  documentdb: {
    kind: 'documentdb',
    image:
      'ghcr.io/documentdb/documentdb/documentdb-local:pg17-1.2.0@sha256:1d40546ccf53a0229f98a0848b7c3d6d74dc35a9fa535a1d1c8f70e3bed10d23',
  },
};

export const MONGO_CONTAINER_PREFIX = 'strapi-plugins-test-mongo-';
export const DOCUMENTDB_CONTAINER_PREFIX = 'strapi-plugins-test-documentdb-';

const USERNAME = 'jobruns';

/**
 * The server's fatal log lines (`"s":"F"`), so a server that refuses to start says why instead of
 * only "Log stream ended". They hold no credentials.
 */
const fatalLines = () => {
  const messages = [];
  const consume = (stream) =>
    stream.on('data', (chunk) => {
      for (const line of String(chunk).split('\n')) {
        if (!line.includes('"s":"F"')) continue;
        try {
          messages.push(JSON.parse(line).msg);
        } catch {
          messages.push(line.trim());
        }
      }
    });
  return { messages, consume };
};

const startMongo = (image, password, consume) =>
  new GenericContainer(image)
    .withName(`${MONGO_CONTAINER_PREFIX}${randomBytes(4).toString('hex')}`)
    .withLogConsumer(consume)
    .withEnvironment({
      MONGO_INITDB_ROOT_USERNAME: USERNAME,
      MONGO_INITDB_ROOT_PASSWORD: password,
    })
    .withExposedPorts(27017)
    // With a root user, the entrypoint starts a temporary server to create it, then the real one:
    // the second "Waiting for connections" is the real server.
    .withWaitStrategy(Wait.forLogMessage(/Waiting for connections/, 2))
    .withStartupTimeout(120_000)
    .start();

const startDocumentDb = (image, password) =>
  new GenericContainer(image)
    .withName(`${DOCUMENTDB_CONTAINER_PREFIX}${randomBytes(4).toString('hex')}`)
    // DocumentDB Local sends usage telemetry unless this is set (no telemetry, CLAUDE.md).
    .withEnvironment({ DOCUMENTDB_USAGE_TELEMETRY: 'false' })
    .withCommand(['--username', USERNAME, '--password', password])
    .withExposedPorts(10260)
    .withWaitStrategy(Wait.forLogMessage(/DocumentDB is ready/))
    .withStartupTimeout(180_000)
    .start();

/**
 * Starts one of `MONGODB_SERVERS`. Returns its connection string (with a random password; never
 * print it), its name, the server key and a stop function that removes the container and its
 * volumes.
 */
export const startMongoServer = async (key) => {
  const server = MONGODB_SERVERS[key];
  if (!server) {
    throw new Error(
      `unknown MongoDB server "${key}" (one of ${Object.keys(MONGODB_SERVERS).join(', ')})`
    );
  }
  const password = randomBytes(16).toString('hex');
  const fatal = fatalLines();
  let container;
  try {
    container =
      server.kind === 'mongo'
        ? await startMongo(server.image, password, fatal.consume)
        : await startDocumentDb(server.image, password);
  } catch (error) {
    if (fatal.messages.length === 0) throw error;
    throw new Error(`${key} did not start: ${fatal.messages.join(' ')}`, { cause: error });
  }
  const port = container.getMappedPort(server.kind === 'mongo' ? 27017 : 10260);
  // DocumentDB Local accepts plain connections as well as TLS; tests use plain ones.
  const uri = `mongodb://${USERNAME}:${password}@${container.getHost()}:${port}/?authSource=admin`;
  return {
    key,
    uri,
    name: container.getName().replace(/^\//, ''),
    stop: () => container.stop({ removeVolumes: true }),
  };
};

/**
 * The server keys a test run uses: all of them, or the comma-separated list in
 * `JOB_RUNS_MONGODB_SERVERS` (for example `mongo-8,documentdb`) to save time locally, or to leave
 * out a server the Docker host's kernel can't run (CI leaves out `mongo-8`).
 */
export const selectedMongoServers = (value = process.env.JOB_RUNS_MONGODB_SERVERS) => {
  if (!value) return Object.keys(MONGODB_SERVERS);
  const keys = value
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
  const unknown = keys.filter((key) => !MONGODB_SERVERS[key]);
  if (unknown.length > 0) {
    throw new Error(`JOB_RUNS_MONGODB_SERVERS: unknown server(s) ${unknown.join(', ')}`);
  }
  return keys;
};
