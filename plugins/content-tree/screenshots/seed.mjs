/**
 * Playwright global setup for the screenshots: turns the compat app into the demo site of
 * demo-content.mjs, through the admin API only (as the admin panel does). It runs on the compat
 * runner's throwaway app, after the smoke test (which removes what it creates):
 *   1. signs in as the seed admin and renames it to the demo admin
 *   2. deletes the compat seed's sample articles and pages ("Article 01", …)
 *   3. creates the demo editors (super admins with random passwords, never printed or stored)
 *   4. creates the folders, then each entry as its editor (so "Last edited by" shows them),
 *      publishes or edits it as asked, and places it in its folder
 * Refuses to run when folders already exist: it's meant for a fresh app only.
 */
import { randomBytes } from 'node:crypto';

import { EDITORS, ENTRIES, editorEmail, entryData, FOLDERS, SIGNED_IN } from './demo-content.mjs';

const UID = { article: 'api::article.article', page: 'api::page.page' };
const TIMEOUT_MS = 30_000;

const client = (base, token) => {
  const call = async (method, path, body) => {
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
    if (!response.ok) {
      // The status and the path only: a body could echo what was sent.
      throw new Error(`${method} ${path} failed with ${response.status}`);
    }
    return text ? JSON.parse(text) : null;
  };
  return call;
};

const signIn = async (base, email, password) => {
  const result = await client(base)('POST', '/admin/login', { email, password });
  const token = result?.data?.token;
  if (!token) throw new Error('admin login returned no token');
  return token;
};

const removeSampleEntries = async (call) => {
  for (const uid of Object.values(UID)) {
    for (;;) {
      const list = await call(
        'GET',
        `/content-manager/collection-types/${uid}?page=1&pageSize=100`
      );
      const ids = (list?.results ?? []).map((row) => row.documentId);
      if (ids.length === 0) break;
      for (const documentId of ids) {
        await call('DELETE', `/content-manager/collection-types/${uid}/${documentId}`);
      }
    }
  }
};

const createEditors = async (base, call) => {
  const roles = await call('GET', '/admin/roles');
  const superAdmin = (roles?.data ?? []).find((role) => role.code === 'strapi-super-admin');
  if (!superAdmin) throw new Error('no super admin role');
  const tokens = {};
  for (const editor of EDITORS) {
    const created = await call('POST', '/admin/users', {
      firstname: editor.firstname,
      lastname: editor.lastname,
      email: editorEmail(editor),
      roles: [superAdmin.id],
    });
    const registrationToken = created?.data?.registrationToken;
    if (!registrationToken) throw new Error(`no registration token for ${editor.key}`);
    // Meets Strapi's password rules; only ever held in memory.
    const password = `Demo-${randomBytes(12).toString('base64url')}-a1A`;
    const registered = await client(base)('POST', '/admin/register', {
      registrationToken,
      userInfo: { firstname: editor.firstname, lastname: editor.lastname, password },
    });
    tokens[editor.key] = registered?.data?.token;
    if (!tokens[editor.key]) throw new Error(`no token for ${editor.key}`);
  }
  return tokens;
};

const createFolders = async (call) => {
  const existing = await call('GET', '/content-tree/folders');
  if ((existing?.data ?? []).length > 0) {
    throw new Error('folders already exist: the screenshot seed needs a fresh app');
  }
  const ids = new Map();
  for (const folder of FOLDERS) {
    const created = await call('POST', '/content-tree/folders', {
      name: folder.name,
      parentId: folder.parent ? ids.get(folder.parent) : null,
    });
    ids.set(folder.name, created.data.id);
  }
  return ids;
};

const createEntry = async (call, entry) => {
  const uid = UID[entry.type];
  const base = `/content-manager/collection-types/${uid}`;
  const created = await call('POST', base, entryData(entry));
  const documentId = created?.data?.documentId;
  if (!documentId) throw new Error(`no documentId for "${entry.title}"`);
  if (entry.state === 'published' || entry.state === 'modified') {
    await call('POST', `${base}/${documentId}/actions/publish`, entryData(entry));
  }
  if (entry.state === 'modified') {
    await call('PUT', `${base}/${documentId}`, {
      ...entryData(entry),
      summary: 'An edited placeholder summary, not published yet.',
    });
  }
  return { contentType: uid, documentId };
};

export default async function seed() {
  const base = (process.env.BASE_URL ?? 'http://127.0.0.1:1337').replace(/\/$/, '');
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error(
      'SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are needed (the compat runner sets them)'
    );
  }
  const adminToken = await signIn(base, email, password);
  const admin = client(base, adminToken);

  await admin('PUT', '/admin/users/me', { ...SIGNED_IN, email });
  await removeSampleEntries(admin);
  const editorTokens = await createEditors(base, admin);
  const folderIds = await createFolders(admin);

  for (const entry of ENTRIES) {
    const as = entry.by ? client(base, editorTokens[entry.by]) : admin;
    const placed = await createEntry(as, entry);
    if (entry.folder) {
      await admin('PUT', '/content-tree/items/move', {
        entries: [placed],
        targetFolderId: folderIds.get(entry.folder),
      });
    }
  }
  console.log(
    `[screenshots] demo site: ${FOLDERS.length} folders, ${ENTRIES.length} entries, ${EDITORS.length + 1} editors`
  );
}
