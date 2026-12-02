import { describe, expect, it } from 'vitest';
import { createFakeStrapi } from '../../../tests/helpers/fake-strapi';

// OWASP A09 (security.md): folder and placement changes are logged with ids, counts and the admin
// user's id, never with entry content or folder names.
const PAGE = 'api::page.page';
const ENTRY_TITLE = 'Quarterly results draft (do not log)';
const FOLDER_NAME = 'Board papers (do not log)';
const RENAMED = 'Renamed board papers (do not log)';

describe('change logs', () => {
  it('name ids and the acting user, never entry content or folder names', async () => {
    const fake = createFakeStrapi({ config: { contentTypes: [PAGE], maxDepth: 3 } });
    await fake.services.settings.seedFromConfig();
    fake.addEntry(PAGE, 'p1', { title: ENTRY_TITLE, body: 'confidential body text' });
    fake.addEntry(PAGE, 'p2', { title: 'Second entry' });
    const actor = { userId: 42 };

    const parent = await fake.services.folders.create({ name: FOLDER_NAME, parentId: null }, actor);
    const child = await fake.services.folders.create({ name: 'Child', parentId: parent.id }, actor);
    await fake.services.items.move(
      [
        { contentType: PAGE, documentId: 'p1' },
        { contentType: PAGE, documentId: 'p2' },
      ],
      child.id,
      actor
    );
    await fake.services.items.reorder(
      child.id,
      [
        { contentType: PAGE, documentId: 'p2' },
        { contentType: PAGE, documentId: 'p1' },
      ],
      actor
    );
    await fake.services.folders.update(parent.id, { name: RENAMED }, actor);
    await fake.services.folders.update(child.id, { parentId: null }, actor);
    await fake.services.folders.delete(child.id, actor);

    const lines = [
      ...fake.log.info.mock.calls,
      ...fake.log.warn.mock.calls,
      ...fake.log.error.mock.calls,
      ...fake.log.debug.mock.calls,
    ].map((args) => args.map(String).join(' '));

    const changeLines = lines.filter((line) => / by user 42\b/.test(line));
    expect(changeLines.length).toBeGreaterThanOrEqual(6);
    for (const line of lines) {
      for (const secret of [ENTRY_TITLE, 'confidential body text', FOLDER_NAME, RENAMED, 'Child']) {
        expect(line).not.toContain(secret);
      }
    }
  });
});
