/**
 * Smoke test for a running Strapi application that has the Content Tree plugin enabled for
 * api::article.article and api::page.page (apps/compat-app with the compat/app overlay; the
 * compat runner starts it: `pnpm compat plugins/content-tree --strapi <version>`). It drives the admin API the way the
 * admin panel does and exits non-zero when any check fails. Everything it creates is removed at
 * the end, also after a failed check.
 *
 * Environment:
 *   BASE_URL                  default http://127.0.0.1:1337
 *   SEED_ADMIN_EMAIL          admin created by the overlay's seed (compat/app/src/index.ts)
 *   SEED_ADMIN_PASSWORD
 *   EXPECT_STRAPI_VERSION     optional, fails when the running version differs
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:1337').replace(/\/$/, '');
const EMAIL = process.env.SEED_ADMIN_EMAIL;
const PASSWORD = process.env.SEED_ADMIN_PASSWORD;
const EXPECTED = process.env.EXPECT_STRAPI_VERSION;
const ARTICLE = 'api::article.article';
const PAGE = 'api::page.page';
const REQUEST_TIMEOUT_MS = 30000;
/** More than qs's arrayLimit of 100, which once broke id lists sent through the query string. */
const BULK_ENTRIES = 105;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  -> ${detail}`}`);
  return Boolean(ok);
};

class StopSmoke extends Error {}
/** A check the rest of the run depends on: stop (and clean up) when it fails. */
const require_ = (name, ok, detail) => {
  if (!check(name, ok, detail)) throw new StopSmoke(name);
};

let token = '';
const call = async (method, path, body) => {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
const tree = (method, path, body) => call(method, `/content-tree${path}`, body);
const cm = (method, uid, suffix = '', body) =>
  call(method, `/content-manager/collection-types/${uid}${suffix}`, body);
const ok = (response) => response.status >= 200 && response.status < 300;
const idsOf = (response) => (response.json?.results ?? []).map((row) => row.documentId);

const waitForServer = async (timeoutMs = 180000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE_URL}/_health`, { signal: AbortSignal.timeout(5000) });
      if (response.status === 204 || response.status === 200) return true;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return false;
};

// Cleanup registry: folders (deepest first) and entries created by this run.
const createdFolders = [];
const createdPages = [];
/** Admin users and roles created by the permission checks; removed by cleanUp. */
const createdUsers = [];
const createdRoles = [];
/** Settings as found before settingsFlows changed them; restored by cleanUp. */
let originalSettings = null;

const cleanUp = async () => {
  if (originalSettings) {
    await tree('PUT', '/settings', originalSettings).catch(() => undefined);
  }
  for (const id of [...createdFolders].reverse()) {
    await tree('DELETE', `/folders/${id}`).catch(() => undefined);
  }
  for (const documentId of createdPages) {
    await cm('DELETE', PAGE, `/${documentId}`).catch(() => undefined);
  }
  for (const id of createdUsers) {
    await call('DELETE', `/admin/users/${id}`).catch(() => undefined);
  }
  for (const id of createdRoles) {
    await call('DELETE', `/admin/roles/${id}`).catch(() => undefined);
  }
};

const basics = async () => {
  const info = await call('GET', '/admin/information');
  const version = info.json?.data?.strapiVersion;
  console.log(`Strapi version under test: ${version}`);
  if (EXPECTED) check(`running Strapi is ${EXPECTED}`, version === EXPECTED, `got ${version}`);

  const adminHtml = await fetch(`${BASE_URL}/admin`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  check('admin panel is served', adminHtml.status === 200);

  const settings = await tree('GET', '/settings');
  const enabled = settings.json?.data?.contentTypes ?? [];
  require_(
    'settings list both enabled types',
    ok(settings) && enabled.includes(ARTICLE) && enabled.includes(PAGE)
  );

  const summary = await tree('GET', '/folders/root/summary');
  const counts = Object.fromEntries((summary.json?.data?.types ?? []).map((t) => [t.uid, t.count]));
  require_(
    'root summary counts seeded entries',
    ok(summary) && counts[ARTICLE] > 0 && counts[PAGE] > 0,
    JSON.stringify(counts)
  );
};

/** Moving a folder (with its subfolders) under another parent, and the moves the server refuses. */
const folderMoves = async (suffix) => {
  const settings = await tree('GET', '/settings');
  const maxDepth = settings.json?.data?.maxDepth;
  require_(
    'settings report the maximum depth',
    Number.isInteger(maxDepth),
    settings.text.slice(0, 160)
  );

  const create = async (name, parentId) => {
    const response = await tree('POST', '/folders', { name, parentId });
    const id = response.json?.data?.id;
    require_(
      `create folder "${name}"`,
      ok(response) && Number.isInteger(id),
      response.text.slice(0, 160)
    );
    createdFolders.push(id);
    return id;
  };
  const pathOf = async (id) => {
    const find = (nodes) => {
      for (const node of nodes ?? []) {
        if (node.id === id) return node;
        const found = find(node.children);
        if (found) return found;
      }
      return undefined;
    };
    return find((await tree('GET', '/folders')).json?.data)?.path;
  };
  const move = (id, parentId) => tree('PUT', `/folders/${id}`, { parentId });

  const a = await create(`Move A ${suffix}`, null);
  const b = await create(`Move B ${suffix}`, null);
  const a1 = await create(`Move A1 ${suffix}`, a);
  const a11 = await create(`Move A11 ${suffix}`, a1);

  const moved = await move(a1, b);
  check(
    'move a folder under another folder',
    ok(moved) && moved.json?.data?.path === `/${b}/${a1}`,
    moved.text.slice(0, 160)
  );
  check('its subfolders move with it', (await pathOf(a11)) === `/${b}/${a1}/${a11}`);

  const intoItself = await move(a1, a1);
  check(
    'moving a folder into itself is rejected with 400',
    intoItself.status === 400,
    `status ${intoItself.status}`
  );
  const intoChild = await move(a1, a11);
  check(
    'moving a folder into its subfolder is rejected with 400',
    intoChild.status === 400,
    `status ${intoChild.status}`
  );

  // B now holds A1 > A11: three levels, which do not fit under a top-level folder at depth 3.
  const deep = await move(b, a);
  check(
    'a move past the maximum depth is rejected',
    (deep.status === 400) === 1 + 3 > maxDepth,
    `status ${deep.status}, maxDepth ${maxDepth}`
  );

  await create(`move a11 ${suffix}`, null);
  const clash = await move(a11, null);
  check(
    'a move onto a same-named folder is rejected with 400',
    clash.status === 400,
    `status ${clash.status}`
  );

  const toRoot = await move(a1, null);
  check(
    'move a folder back to the root',
    ok(toRoot) && toRoot.json?.data?.path === `/${a1}`,
    toRoot.text.slice(0, 160)
  );
};

/** The settings page's API: depth guard, turning a type off and on, leftover placements. */
const settingsFlows = async (suffix) => {
  const before = await tree('GET', '/settings');
  const data = before.json?.data;
  require_(
    'settings report the deepest folder and placements per type',
    ok(before) &&
      Number.isInteger(data?.deepestFolderLevel) &&
      (data?.availableContentTypes ?? []).every((t) => Number.isInteger(t.placedCount)),
    before.text.slice(0, 160)
  );
  originalSettings = { contentTypes: data.contentTypes, maxDepth: data.maxDepth };

  const top = await tree('POST', '/folders', { name: `Settings ${suffix}`, parentId: null });
  const topId = top.json?.data?.id;
  createdFolders.push(topId);
  const sub = await tree('POST', '/folders', { name: `Settings sub ${suffix}`, parentId: topId });
  createdFolders.push(sub.json?.data?.id);
  require_('create a two-level folder for the settings checks', ok(top) && ok(sub));

  const tooLow = await tree('PUT', '/settings', { ...originalSettings, maxDepth: 1 });
  check(
    'a depth limit below the deepest folder is rejected with 400',
    tooLow.status === 400,
    `status ${tooLow.status}`
  );
  const same = await tree('PUT', '/settings', originalSettings);
  check('saving unchanged settings works', ok(same), same.text.slice(0, 160));

  // Place a page, turn pages off, check it is hidden but kept, then turn pages back on.
  const rootPages = await tree(
    'GET',
    `/folders/root/items?type=${encodeURIComponent(PAGE)}&pageSize=1`
  );
  const page = (rootPages.json?.results ?? [])[0];
  require_('root has a page to place', Boolean(page?.documentId));
  const placed = await tree('PUT', '/items/move', {
    entries: [{ contentType: PAGE, documentId: page.documentId }],
    targetFolderId: topId,
  });
  require_('place a page for the settings checks', ok(placed), placed.text.slice(0, 160));

  const off = await tree('PUT', '/settings', {
    ...originalSettings,
    contentTypes: originalSettings.contentTypes.filter((uid) => uid !== PAGE),
  });
  check('turn a content type off', ok(off), off.text.slice(0, 160));
  const summaryOff = await tree('GET', '/folders/root/summary');
  check(
    'a disabled type leaves the tree',
    ok(summaryOff) && !(summaryOff.json?.data?.types ?? []).some((t) => t.uid === PAGE)
  );
  const settingsOff = await tree('GET', '/settings');
  const pageType = (settingsOff.json?.data?.availableContentTypes ?? []).find(
    (t) => t.uid === PAGE
  );
  check(
    'placements of a disabled type are kept',
    (pageType?.placedCount ?? 0) >= 1,
    JSON.stringify(pageType)
  );

  const on = await tree('PUT', '/settings', originalSettings);
  check('turn the content type back on', ok(on), on.text.slice(0, 160));
  const lookup = await tree(
    'GET',
    `/items/lookup?contentType=${encodeURIComponent(PAGE)}&documentId=${page.documentId}`
  );
  check(
    'a re-enabled entry is back in its folder',
    lookup.json?.data?.placement?.folder?.id === topId,
    lookup.text.slice(0, 160)
  );

  const orphans = await tree('GET', '/settings/orphans');
  check(
    'leftover placements can be listed',
    ok(orphans) &&
      Array.isArray(orphans.json?.data?.missingEntry) &&
      Array.isArray(orphans.json?.data?.missingContentType),
    orphans.text.slice(0, 160)
  );
};

const folderFlows = async (suffix) => {
  const parent = await tree('POST', '/folders', { name: `Smoke ${suffix}`, parentId: null });
  const parentId = parent.json?.data?.id;
  require_('create folder', ok(parent) && Number.isInteger(parentId), parent.text.slice(0, 160));
  createdFolders.push(parentId);

  const child = await tree('POST', '/folders', { name: `Child ${suffix}`, parentId });
  const childId = child.json?.data?.id;
  require_(
    'create subfolder',
    ok(child) && child.json?.data?.path === `/${parentId}/${childId}`,
    child.text.slice(0, 160)
  );
  createdFolders.push(childId);

  const invalid = await tree('POST', '/folders', { name: '', parentId: null });
  check(
    'empty folder name is rejected with 400',
    invalid.status === 400,
    `status ${invalid.status}`
  );
  const duplicate = await tree('POST', '/folders', { name: `smoke ${suffix}`, parentId: null });
  check(
    'duplicate sibling name is rejected with 400',
    duplicate.status === 400,
    `status ${duplicate.status}`
  );

  const rootEntries = await tree('GET', '/folders/root/entries?pageSize=100');
  const rows = rootEntries.json?.results ?? [];
  check(
    'root mixed list returns entries of both types',
    ok(rootEntries) &&
      rows.some((r) => r.contentType === ARTICLE) &&
      rows.some((r) => r.contentType === PAGE)
  );
  check(
    'mixed rows carry a name and a type name',
    rows.length > 0 && rows.every((r) => r.name && r.typeName)
  );

  const articles = rows.filter((r) => r.contentType === ARTICLE).slice(0, 2);
  const pages = rows.filter((r) => r.contentType === PAGE).slice(0, 1);
  require_('root has two articles and a page to move', articles.length === 2 && pages.length === 1);
  const picked = [...pages, ...articles].map((r) => ({
    contentType: r.contentType,
    documentId: r.documentId,
  }));
  const pickedIds = picked.map((p) => p.documentId);

  const moved = await tree('PUT', '/items/move', { entries: picked, targetFolderId: parentId });
  require_(
    'move entries into the folder',
    ok(moved) && moved.json?.data?.moved === picked.length,
    moved.text.slice(0, 160)
  );

  const inFolder = await tree('GET', `/folders/${parentId}/entries`);
  check(
    'folder lists the moved entries in placement order',
    JSON.stringify(idsOf(inFolder)) === JSON.stringify(pickedIds),
    idsOf(inFolder).join(',')
  );

  const lookup = await tree(
    'GET',
    `/items/lookup?contentType=${encodeURIComponent(ARTICLE)}&documentId=${articles[0].documentId}`
  );
  check(
    'lookup returns the folder of a placed entry',
    lookup.json?.data?.placement?.folder?.id === parentId,
    lookup.text.slice(0, 160)
  );

  const reversed = [...picked].reverse();
  const reorder = await tree('PUT', '/items/reorder', { folderId: parentId, entries: reversed });
  check('reorder entries', ok(reorder), reorder.text.slice(0, 160));
  const afterReorder = await tree('GET', `/folders/${parentId}/entries`);
  check(
    'manual order is applied across types',
    JSON.stringify(idsOf(afterReorder)) === JSON.stringify(reversed.map((p) => p.documentId))
  );

  const afterMoveRoot = await tree('GET', '/folders/root/entries?pageSize=100');
  check(
    'moved entries left the root list',
    ok(afterMoveRoot) && idsOf(afterMoveRoot).every((id) => !pickedIds.includes(id))
  );

  const search = await tree(
    'GET',
    `/folders/${parentId}/entries?_q=${encodeURIComponent(pages[0].name)}`
  );
  check(
    'search narrows the mixed list',
    ok(search) &&
      idsOf(search).includes(pages[0].documentId) &&
      idsOf(search).length < picked.length
  );

  const items = await tree('GET', `/folders/${parentId}/items?type=${encodeURIComponent(ARTICLE)}`);
  check(
    'single-type list returns the two articles',
    ok(items) && idsOf(items).length === 2,
    `status ${items.status}`
  );
  const filtered = await tree(
    'GET',
    `/folders/${parentId}/items?type=${encodeURIComponent(ARTICLE)}&filters[$and][0][title][$eq]=${encodeURIComponent(articles[0].name)}`
  );
  check(
    'Content Manager filter syntax works on the single-type list',
    ok(filtered) && idsOf(filtered).length === 1,
    filtered.text.slice(0, 160)
  );

  const removed = await tree('DELETE', `/folders/${parentId}`);
  check('delete folder', ok(removed), removed.text.slice(0, 160));
  if (ok(removed)) createdFolders.splice(createdFolders.indexOf(parentId), 1);
  const afterDelete = await tree('GET', '/folders/root/entries?pageSize=100');
  const back = idsOf(afterDelete).filter((id) => pickedIds.includes(id)).length;
  check(
    'entries return to the root when their folder is deleted',
    back === picked.length,
    `${back}/${picked.length}`
  );
  const childAfter = await tree('GET', `/folders/${childId}/summary`);
  check(
    'subfolder moves up to the root',
    ok(childAfter) && !childAfter.json?.data?.folder?.parent,
    childAfter.text.slice(0, 160)
  );
};

const largeFolder = async (suffix) => {
  for (let index = 0; index < BULK_ENTRIES; index += 1) {
    const created = await cm('POST', PAGE, '', {
      title: `Bulk ${suffix} ${index}`,
      path: `/bulk-${suffix}-${index}`,
      body: 'x',
    });
    const documentId = created.json?.data?.documentId;
    if (!documentId) {
      require_('create pages through the Content Manager', false, created.text.slice(0, 200));
    }
    createdPages.push(documentId);
  }
  check(
    `create ${BULK_ENTRIES} pages through the Content Manager`,
    createdPages.length === BULK_ENTRIES
  );

  const folder = await tree('POST', '/folders', { name: `Bulk ${suffix}`, parentId: null });
  const folderId = folder.json?.data?.id;
  require_('create bulk folder', ok(folder) && Number.isInteger(folderId));
  createdFolders.push(folderId);

  const moved = await tree('PUT', '/items/move', {
    entries: createdPages.map((documentId) => ({ contentType: PAGE, documentId })),
    targetFolderId: folderId,
  });
  require_(`move ${BULK_ENTRIES} pages into one folder`, ok(moved), moved.text.slice(0, 160));

  const root = await tree('GET', '/folders/root/entries?pageSize=100');
  check(
    'root mixed list works with more than 100 placed entries of a type',
    ok(root) && idsOf(root).every((id) => !createdPages.includes(id)),
    root.text.slice(0, 160)
  );
  const rootPages = await tree(
    'GET',
    `/folders/root/items?type=${encodeURIComponent(PAGE)}&pageSize=100`
  );
  check(
    'root single-type list excludes all placed entries',
    ok(rootPages) && idsOf(rootPages).every((id) => !createdPages.includes(id)),
    rootPages.text.slice(0, 160)
  );
  const searched = await tree(
    'GET',
    `/folders/${folderId}/items?type=${encodeURIComponent(PAGE)}&_q=${encodeURIComponent(`Bulk ${suffix}`)}&pageSize=10`
  );
  check(
    'search inside a folder with more than 100 entries',
    ok(searched) && searched.json?.pagination?.total === BULK_ENTRIES,
    searched.text.slice(0, 160)
  );
  const mixed = await tree('GET', `/folders/${folderId}/entries?page=11&pageSize=10`);
  check(
    'mixed folder list pages past the first 100 entries',
    ok(mixed) && mixed.json?.pagination?.total === BULK_ENTRIES && idsOf(mixed).length === 5,
    mixed.text.slice(0, 160)
  );

  // Deleting an entry drops its placement (document service middleware).
  const victim = createdPages.pop();
  const deleted = await cm('DELETE', PAGE, `/${victim}`);
  check(
    'delete a placed page through the Content Manager',
    ok(deleted),
    deleted.text.slice(0, 160)
  );
  const summary = await tree('GET', `/folders/${folderId}/summary`);
  const pageCount = (summary.json?.data?.types ?? []).find((t) => t.uid === PAGE)?.count;
  check(
    'the deleted entry is no longer counted in its folder',
    pageCount === BULK_ENTRIES - 1,
    `count ${pageCount}`
  );
};

const authorization = async () => {
  const saved = token;
  token = '';
  const anonymous = await tree('GET', '/folders');
  check(
    'requests without a token are rejected',
    anonymous.status === 401 || anonymous.status === 403,
    `status ${anonymous.status}`
  );
  token = saved;
};

/**
 * The plugin's admin routes and the permission each one needs: an independent copy of
 * server/src/routes/admin.ts, checked against that file below so a new route can't go untested.
 */
const PERMISSIONS = {
  read: 'plugin::content-tree.read',
  manageFolders: 'plugin::content-tree.folders.manage',
  moveItems: 'plugin::content-tree.items.move',
  settings: 'plugin::content-tree.settings',
};
const ROUTE_MATRIX = [
  ['GET', '/folders', 'read'],
  ['POST', '/folders', 'manageFolders'],
  ['PUT', '/folders/:id', 'manageFolders'],
  ['DELETE', '/folders/:id', 'manageFolders'],
  ['GET', '/folders/:folderId/summary', 'read'],
  ['GET', '/folders/:folderId/entries', 'read'],
  ['GET', '/folders/:folderId/items', 'read'],
  ['GET', '/items/lookup', 'read'],
  ['PUT', '/items/move', 'moveItems'],
  ['PUT', '/items/reorder', 'moveItems'],
  ['GET', '/settings', 'read'],
  ['PUT', '/settings', 'settings'],
  ['GET', '/settings/orphans', 'settings'],
  ['POST', '/settings/purge-orphans', 'settings'],
];
/** A concrete request per route. Harmless if it were wrongly allowed: ids that don't exist. */
const requestFor = (method, path) => {
  const url = path
    .replace(':id', '0')
    .replace(':folderId', 'root')
    .concat(
      path.endsWith('/items')
        ? `?type=${encodeURIComponent(ARTICLE)}`
        : path === '/items/lookup'
          ? `?contentType=${encodeURIComponent(ARTICLE)}&documentId=missing`
          : ''
    );
  const bodies = {
    'POST /folders': { name: 'never-created', parentId: null },
    'PUT /folders/:id': { name: 'never-renamed' },
    'PUT /items/move': {
      entries: [{ contentType: ARTICLE, documentId: 'missing' }],
      targetFolderId: null,
    },
    'PUT /items/reorder': { folderId: 0, entries: [] },
    'PUT /settings': { contentTypes: [], maxDepth: 1 },
  };
  return [method, url, bodies[`${method} ${path}`]];
};

/** Creates a role with these permissions and a user in it; returns the user's admin token. */
const userWith = async (label, permissions, suffix) => {
  const role = await call('POST', '/admin/roles', {
    name: `Content Tree check ${label} ${suffix}`,
    description: 'Created by the compat smoke test; removed at the end',
  });
  const roleId = role.json?.data?.id;
  require_(`create role "${label}"`, ok(role) && roleId, role.text.slice(0, 160));
  createdRoles.push(roleId);
  const granted = await call('PUT', `/admin/roles/${roleId}/permissions`, {
    permissions: permissions.map((p) =>
      typeof p === 'string'
        ? { action: p, subject: null, properties: {}, conditions: [] }
        : { conditions: [], properties: {}, ...p }
    ),
  });
  require_(`grant role "${label}" its permissions`, ok(granted), granted.text.slice(0, 160));
  const user = await call('POST', '/admin/users', {
    firstname: 'Check',
    lastname: label,
    email: `content-tree-${label}-${suffix}@compat.local`,
    roles: [roleId],
  });
  const userId = user.json?.data?.id;
  const registrationToken = user.json?.data?.registrationToken;
  require_(
    `create user "${label}"`,
    ok(user) && userId && registrationToken,
    user.text.slice(0, 160)
  );
  createdUsers.push(userId);
  // A throwaway password that meets Strapi's rules; never printed.
  const password = `Chk-${randomBytes(12).toString('base64url')}-a1A`;
  const registered = await call('POST', '/admin/register', {
    registrationToken,
    userInfo: { firstname: 'Check', lastname: label, password },
  });
  const userToken = registered.json?.data?.token;
  require_(
    `user "${label}" can sign in`,
    ok(registered) && userToken,
    `status ${registered.status}`
  );
  return userToken;
};

/** Runs `fn` with another admin's token, then restores the super admin's. */
const as = async (userToken, fn) => {
  const saved = token;
  token = userToken;
  try {
    return await fn();
  } finally {
    token = saved;
  }
};

/** OWASP A01 (security.md): every route checks its own permission, and per-type reads apply. */
const permissions = async (suffix) => {
  // The matrix must match the routes the plugin declares.
  const source = readFileSync(new URL('../server/src/routes/admin.ts', import.meta.url), 'utf8');
  const keyOf = {
    read: 'read',
    manageFolders: 'manageFolders',
    moveItems: 'moveItems',
    settings: 'settings',
  };
  const declared = [
    ...source.matchAll(
      /method: '(\w+)',\s*path: '([^']+)',[\s\S]*?withPermissions\(ACTIONS\.(\w+)\)/g
    ),
  ].map(([, method, path, action]) => `${method} ${path} ${keyOf[action] ?? action}`);
  const listed = ROUTE_MATRIX.map(([method, path, action]) => `${method} ${path} ${action}`);
  check(
    'the permission matrix lists every admin route and its permission',
    declared.length === 14 &&
      JSON.stringify([...declared].sort()) === JSON.stringify([...listed].sort()),
    `declared: ${declared.join('; ')}`
  );

  const all = Object.values(PERMISSIONS);
  const articleRead = { action: 'plugin::content-manager.explorer.read', subject: ARTICLE };

  const nothing = await userWith('none', [], suffix);
  await as(nothing, async () => {
    const me = await call('GET', '/admin/users/me');
    require_(
      'a user without Content Tree permissions can still sign in',
      ok(me),
      `status ${me.status}`
    );
    const allowed = [];
    for (const [method, path] of ROUTE_MATRIX) {
      const [m, url, body] = requestFor(method, path);
      const response = await tree(m, url, body);
      if (response.status !== 403) allowed.push(`${method} ${path} -> ${response.status}`);
    }
    check(
      'without Content Tree permissions, every route answers 403',
      allowed.length === 0,
      allowed.join('; ')
    );
  });

  for (const [missing, action] of Object.entries(PERMISSIONS)) {
    const others = all.filter((a) => a !== action);
    const userToken = await userWith(`without-${missing}`, [...others, articleRead], suffix);
    await as(userToken, async () => {
      const allowed = [];
      for (const [method, path] of ROUTE_MATRIX.filter(([, , needs]) => needs === missing)) {
        const [m, url, body] = requestFor(method, path);
        const response = await tree(m, url, body);
        if (response.status !== 403) allowed.push(`${method} ${path} -> ${response.status}`);
      }
      check(`without ${action}, its routes answer 403`, allowed.length === 0, allowed.join('; '));
      // Control: a route needing a permission the role has works, so the 403s mean something.
      const control =
        missing === 'settings'
          ? await tree('GET', '/folders')
          : await tree('GET', '/settings/orphans');
      check(
        `without ${action}, routes it doesn't need still work`,
        ok(control),
        `status ${control.status}`
      );
    });
  }

  // Per-type reads: every plugin permission, but Content Manager read on articles only.
  const page = await cm('GET', PAGE, '?page=1&pageSize=1');
  const pageId = page.json?.results?.[0]?.documentId;
  require_(
    'a seeded page exists for the per-type checks',
    Boolean(pageId),
    page.text.slice(0, 160)
  );
  const articlesOnly = await userWith('articles-only', [...all, articleRead], suffix);
  await as(articlesOnly, async () => {
    const listed = await tree('GET', `/folders/root/items?type=${encodeURIComponent(PAGE)}`);
    check(
      "listing a type the user can't read answers 403",
      listed.status === 403,
      `status ${listed.status}`
    );
    const moved = await tree('PUT', '/items/move', {
      entries: [{ contentType: PAGE, documentId: pageId }],
      targetFolderId: null,
    });
    check(
      "moving an entry of a type the user can't read answers 403",
      moved.status === 403,
      `status ${moved.status}`
    );
  });
};

const main = async () => {
  if (!EMAIL || !PASSWORD) {
    console.error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required');
    process.exit(2);
  }
  require_('server becomes healthy', await waitForServer());
  const login = await call('POST', '/admin/login', { email: EMAIL, password: PASSWORD });
  token = login.json?.data?.token ?? '';
  require_('admin login', ok(login) && token, `status ${login.status} ${login.text.slice(0, 160)}`);

  const suffix = Date.now();
  await basics();
  await folderFlows(suffix);
  await folderMoves(suffix);
  await largeFolder(suffix);
  await settingsFlows(suffix);
  await authorization();
  await permissions(suffix);
};

try {
  await main();
} catch (error) {
  if (!(error instanceof StopSmoke)) {
    check(
      'smoke test ran without an unexpected error',
      false,
      error instanceof Error ? error.stack : String(error)
    );
  }
} finally {
  if (token) await cleanUp();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
