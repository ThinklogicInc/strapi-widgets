/**
 * Race test for two Strapi instances sharing one database (OWASP A06/A08 in security.md). Tree
 * changes are serialized across instances by a database row lock (server/src/utils/tree-change.ts);
 * this sends conflicting changes to both instances at the same moment, many times, and checks that
 * the folder tree stays consistent. Exactly one of each conflicting pair should succeed.
 *
 *   pnpm compat plugins/content-tree --strapi <x.y.z> --db postgres --second-instance \
 *     --smoke plugins/content-tree/compat/race.mjs
 *
 * Environment (set by the compat runner): BASE_URL, BASE_URL_B, SEED_ADMIN_EMAIL,
 * SEED_ADMIN_PASSWORD; optional RACE_ROUNDS (default 25).
 *
 * Invariants checked after every round:
 *   - no cycles: following parents from any folder reaches the root
 *   - every folder's stored path equals the path of its real parent chain
 *   - no folder is deeper than the configured maximum depth
 *   - sibling folder names are unique
 */
import { fileURLToPath } from 'node:url';

const A = (process.env.BASE_URL || '').replace(/\/$/, '');
const B = (process.env.BASE_URL_B || '').replace(/\/$/, '');
const EMAIL = process.env.SEED_ADMIN_EMAIL;
const PASSWORD = process.env.SEED_ADMIN_PASSWORD;
const ROUNDS = Number(process.env.RACE_ROUNDS || 25);
const TIMEOUT_MS = 30000;

let token = '';
const call = async (base, method, path, body) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  return { status: response.status, json, text };
};
const tree = (base, method, path, body) => call(base, method, `/content-tree${path}`, body);
const ok = (r) => r.status >= 200 && r.status < 300;

/** Problems in a folder list ({ id, name, path, parent }) as the API returns it. */
export const treeProblems = (folders, maxDepth) => {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parentOf = (f) => f.parentId ?? null;
  const problems = [];
  for (const folder of folders) {
    const chain = [];
    const seen = new Set();
    let current = folder;
    let cycle = false;
    while (current) {
      if (seen.has(current.id)) {
        cycle = true;
        break;
      }
      seen.add(current.id);
      chain.unshift(current.id);
      const parentId = parentOf(current);
      current = parentId === null ? null : byId.get(parentId);
    }
    if (cycle) {
      problems.push(`cycle through folder ${folder.id}`);
      continue;
    }
    const expectedPath = `/${chain.join('/')}`;
    if (folder.path !== expectedPath) {
      problems.push(
        `folder ${folder.id}: path ${folder.path}, but its parents give ${expectedPath}`
      );
    }
    if (chain.length > maxDepth) {
      problems.push(`folder ${folder.id} is at depth ${chain.length} (maximum ${maxDepth})`);
    }
  }
  const siblings = new Map();
  for (const folder of folders) {
    const key = `${parentOf(folder)}|${String(folder.name).toLowerCase()}`;
    siblings.set(key, (siblings.get(key) ?? 0) + 1);
  }
  for (const [key, count] of siblings) {
    if (count > 1) problems.push(`${count} sibling folders share the name "${key.split('|')[1]}"`);
  }
  return problems;
};

/**
 * Flattens the GET /folders tree into { id, name, path, parentId }. Each node carries its real
 * parentId; the tree's nesting may differ, because the API re-attaches the folders of a parent
 * cycle at the top level so they stay visible (utils/tree.ts).
 */
export const flatten = (roots) => {
  const out = [];
  const seen = new Set();
  const visit = (node) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    out.push({ id: node.id, name: node.name, path: node.path, parentId: node.parentId ?? null });
    for (const child of node.children ?? []) visit(child);
  };
  for (const root of roots ?? []) visit(root);
  return out;
};

const created = [];
const create = async (base, name, parentId = null) => {
  const r = await tree(base, 'POST', '/folders', { name, parentId });
  const id = r.json?.data?.id;
  if (ok(r) && id) created.push(id);
  return { r, id };
};

const main = async () => {
  if (!A || !B || !EMAIL || !PASSWORD) {
    console.error('BASE_URL, BASE_URL_B, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required');
    process.exit(2);
  }
  const login = await call(A, 'POST', '/admin/login', { email: EMAIL, password: PASSWORD });
  token = login.json?.data?.token ?? '';
  if (!token) {
    console.error(`login failed: status ${login.status}`);
    process.exit(1);
  }
  const meB = await call(B, 'GET', '/admin/users/me');
  if (!ok(meB)) {
    console.error(`the second instance doesn't accept the token: status ${meB.status}`);
    process.exit(1);
  }
  const settings = await tree(A, 'GET', '/settings');
  const maxDepth = settings.json?.data?.maxDepth ?? 3;
  console.log(`Two instances: ${A} and ${B}; maxDepth ${maxDepth}; ${ROUNDS} rounds per scenario`);

  const tally = {};
  const violations = [];
  const record = (scenario, a, b) => {
    const key = `${scenario}: A ${a.status}, B ${b.status}`;
    tally[key] = (tally[key] ?? 0) + 1;
  };
  const verify = async (scenario, round) => {
    const list = await tree(A, 'GET', '/folders');
    const problems = treeProblems(flatten(list.json?.data), maxDepth);
    for (const p of problems) violations.push(`${scenario}, round ${round}: ${p}`);
    return problems.length === 0;
  };

  const tag = Date.now();
  for (let round = 1; round <= ROUNDS; round += 1) {
    // 1. Cross moves: X into Y on A, Y into X on B.
    const { id: x } = await create(A, `race-${tag}-${round}-x`);
    const { id: y } = await create(A, `race-${tag}-${round}-y`);
    const [a1, b1] = await Promise.all([
      tree(A, 'PUT', `/folders/${x}`, { parentId: y }),
      tree(B, 'PUT', `/folders/${y}`, { parentId: x }),
    ]);
    record('cross moves', a1, b1);
    if (!(await verify('cross moves', round))) break;

    // 2. Move plus nest: Y under X1 on A (Y lands at depth 3) while Z goes under Y on B.
    if (maxDepth >= 3) {
      const { id: p } = await create(A, `race-${tag}-${round}-p`);
      const { id: p1 } = await create(A, `race-${tag}-${round}-p1`, p);
      const { id: q } = await create(A, `race-${tag}-${round}-q`);
      const { id: z } = await create(A, `race-${tag}-${round}-z`);
      const [a2, b2] = await Promise.all([
        tree(A, 'PUT', `/folders/${q}`, { parentId: p1 }),
        tree(B, 'PUT', `/folders/${z}`, { parentId: q }),
      ]);
      record('move plus nest', a2, b2);
      if (!(await verify('move plus nest', round))) break;
    }

    // 3. Same name, same parent, created on both instances at once.
    const name = `race-${tag}-${round}-same`;
    const [a3, b3] = await Promise.all([
      tree(A, 'POST', '/folders', { name, parentId: null }),
      tree(B, 'POST', '/folders', { name, parentId: null }),
    ]);
    for (const r of [a3, b3]) if (ok(r) && r.json?.data?.id) created.push(r.json.data.id);
    record('same name', a3, b3);
    if (!(await verify('same name', round))) break;
  }

  console.log('\nOutcomes (status codes from instance A and instance B):');
  for (const [key, count] of Object.entries(tally).sort()) console.log(`  ${count} x ${key}`);
  if (violations.length > 0) {
    console.log(`\nFAIL  the folder tree became inconsistent (${violations.length} problem(s)):`);
    for (const v of violations.slice(0, 20)) console.log(`  - ${v}`);
  } else {
    console.log('\nPASS  the folder tree stayed consistent in every round');
  }
  return violations.length === 0;
};

// fileURLToPath, not URL.pathname: a path with spaces or other escaped characters must still match.
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  let passed = false;
  try {
    passed = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error));
  } finally {
    // Best effort: the runner's Postgres container is thrown away after the leg anyway.
    for (const id of created.reverse()) {
      await tree(A, 'DELETE', `/folders/${id}`).catch(() => undefined);
    }
  }
  process.exit(passed ? 0 : 1);
}
