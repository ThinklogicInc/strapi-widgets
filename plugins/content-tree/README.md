# @thinklogicinc/strapi-plugin-content-tree

Organize Strapi content entries of any collection type into user-created folders. Adds a
**Content Tree** item to the admin sidebar where editors create folders and subfolders, place
entries of the enabled content types into them, and search, filter, open, create, move and
reorder entries without leaving the folder.

Strapi's Content Manager lists every entry of a type in one flat list, and its "content type
folders" feature organizes content *types* in the sidebar, not the entries inside them. This
plugin organizes the entries.

- Requires **Strapi 5.47.1 or later** (Strapi 5) and **Node.js 22 or 24**.
- Independent of any project: no assumptions about content types, all behaviour is configuration.
- Nothing the plugin stores is exposed on the Content API; every endpoint is admin-only and
  permission-checked.
- **No telemetry.** The plugin collects nothing about you or your app, and sends nothing anywhere.
- Listed on the [Strapi Marketplace](https://community.strapi.io/marketplace/content-tree).

### Tested versions

Every release is installed from its packed tarball into a fresh Strapi app and checked on:

| Strapi | Node.js | Database |
|---|---|---|
| 5.47.1 | 22, 24 | SQLite |
| 5.60.0 | 22, 24 | SQLite |
| 5.60.0 | 24 | PostgreSQL |
| 5.64.0 | 22 | SQLite |
| 5.64.0 | 24 | PostgreSQL |

Other Strapi 5 versions from 5.47.1 on are expected to work; please report an issue if one doesn't.

## What editors get

- A folder tree with a root and nesting up to a configurable depth (default 3), with create,
  rename, move to another folder, reorder and delete.
- A folder view showing subfolders first, then one list of the folder's entries whatever their
  content type, with the same columns for every entry: Name, Type, Status, Last edited by and
  Last edited. Name comes from each type's Content Manager main field ("Configure the view"),
  overridable per type with `nameFields` in the configuration. Picking one type switches to that
  type's own columns, search box and filter operators.
- Open any entry in its normal edit screen. Create a new entry of any enabled type from inside
  a folder; it lands in that folder after the first save.
- Move entries with a **Move to folder** dialog: one from its row menu, several at once by ticking
  rows in the folder view, or through the **Move to folder** bulk action on Content Manager list
  views.
- Reorder entries within a folder (**Move up** / **Move down**) when no search, filter or column
  sort is active.
- Drag and drop: rows onto folders in the tree or subfolder cards (the whole selection when the
  row is ticked), rows within a folder to reorder, and folders onto other folders.
- A **Folder** panel on every entry's edit screen showing where it lives, with a change button.
- Unplaced entries live in the root automatically: enabling a content type shows all its
  existing entries there immediately, nothing has to be migrated.
- A locale switch (when the i18n plugin is installed). Placement is per document, so an entry
  has one folder across all its locales.

### Screenshots

Demo content only, on Strapi 5.60.0.

![The Content Tree page: a folder tree in the sidebar, and the Documentation folder with its subfolders and one list of pages and articles, showing each entry's type, status and last editor.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/content-tree/docs/images/folder-view.png)

![The Product updates folder with the Article type picked: the type's own columns, search and filters.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/content-tree/docs/images/type-view.png)

![The Move to folder dialog for two selected entries, with the Landing pages folder chosen.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/content-tree/docs/images/move-to-folder.png)

![An article's edit screen with the Folder panel showing Blog / Product updates and a Change button.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/content-tree/docs/images/folder-panel.png)

![Settings, Content Tree: the enabled content types with how many entries are in folders, the maximum folder depth and the clean-up tool.](https://raw.githubusercontent.com/ThinklogicInc/strapi-widgets/main/plugins/content-tree/docs/images/settings.png)

## Installation

```bash
npm install @thinklogicinc/strapi-plugin-content-tree
```

Then enable the plugin and choose the participating content types in `config/plugins.ts`:

```ts
export default () => ({
  'content-tree': {
    enabled: true,
    config: {
      // Collection types whose entries appear in the tree. Empty by default.
      contentTypes: ['api::page.page', 'api::form-definition.form-definition'],
      // Maximum folder depth (root-level folders are depth 1). 1 to 20, default 3.
      maxDepth: 3,
      // Optional: attribute shown in the "Name" column per type (defaults to the main field).
      nameFields: { 'api::redirect.redirect': 'from' },
    },
  },
});
```

Rebuild the admin (`npm run build` or `npm run develop`). On first start the plugin creates two
tables, `content_tree_folders` and `content_tree_folder_items`, and copies the configuration
into the plugin store. The store, not the file, is the source of truth from then on: change
participating types and the folder depth in **Settings → Content Tree → Configuration**.

> **Warning: disabling the plugin deletes its data.** Strapi removes the tables of a plugin that
> is no longer loaded. If the app starts even once with `enabled: false`, or with the package
> uninstalled, all folders and placements are deleted, and enabling the plugin again starts
> with an empty tree. The entries themselves are not affected. Back up the database before you
> disable or remove the plugin.

### Permissions

Four permissions appear under **Settings → Roles → Plugins → Content Tree**:

| Permission | Grants |
|---|---|
| Browse the content tree | See the menu item and browse folders |
| Create, rename, move and delete folders | Folder management |
| Move and reorder entries between folders | Placing, moving and reordering entries, the edit-screen change button and the bulk action |
| Change plugin settings | The settings page: participating types, depth, clean up |

Reading, creating and editing the entries themselves stays under the existing Content Manager
permissions for each type. A user who cannot read a type never sees its group; a user who
cannot create a type does not get it in the **Create entry** menu.

## How it works

The plugin owns two hidden collection types:

- **Folder**: `name`, `path` (materialized path of ids, e.g. `/3/7`), `parent`, `children`,
  `order`.
- **Folder item**: `folder`, `contentType` (uid), `entryDocumentId`, `order`. One row per placed
  entry, unique per (`contentType`, `entryDocumentId`).

Placing an entry creates one folder item; nothing on the entry changes, so publishing status and
localizations are untouched. An entry without a folder item is in the root. When an entry is
deleted through the document service, its placement is removed by a document-service
middleware; placements that slip through are ignored at read time and can be purged.

Changes to the tree (folders, placements, the depth limit) run one at a time, also across several
Strapi instances that share a database: each change runs in a transaction that first locks the
plugin's settings row, so a change made at the same moment on another instance waits and then
sees the result. When two changes conflict (for example, two editors create a folder with the
same name at once), one succeeds and the other gets a validation error.

Folder listings delegate to the Content Manager's own `find` controller with a document-id
constraint added, so field-level permissions, sanitization, draft/publish status and locale
handling are exactly those of the Content Manager list view.

### Admin API (all under `/content-tree`, admin authentication required)

| Method | Path | Permission |
|---|---|---|
| GET | `/folders` | read |
| POST | `/folders` `{ name, parentId }` | folders.manage |
| PUT | `/folders/:id` `{ name?, parentId?, order? }` | folders.manage |
| DELETE | `/folders/:id` (contents move to the parent) | folders.manage |
| GET | `/folders/:folderId/summary?locale=` (`root` allowed) | read |
| GET | `/folders/:folderId/entries?page&pageSize&_q&locale` (mixed list) | read |
| GET | `/folders/:folderId/items?type=uid&page&pageSize&sort&_q&filters&locale` | read + Content Manager read on the type |
| GET | `/items/lookup?contentType&documentId` | read |
| PUT | `/items/move` `{ entries: [{ contentType, documentId }], targetFolderId }` | items.move |
| PUT | `/items/reorder` `{ folderId, entries }` | items.move |
| GET | `/settings` | read |
| PUT | `/settings` `{ contentTypes, maxDepth }` | settings |
| GET | `/settings/orphans` | settings |
| POST | `/settings/purge-orphans` | settings |

Limits: page size capped at 100, folder names at 120 characters, folder listings at 5000
folders, bulk moves at 200 entries.

## Troubleshooting

- **The Content Tree page stays on "Loading content." and the browser console shows
  `Cannot read properties of undefined (reading 'merge')`.** The app has a newer `@strapi/admin`
  than `@strapi/strapi`; the Content Manager fails in the same way, with or without this plugin.
  Run `npm ls @strapi/admin @strapi/strapi` to compare the two. If they differ, install the
  matching version, for example `npm install --save-exact @strapi/admin@5.63.0` for Strapi
  5.63.0, then rebuild the admin.

## Issues, security and contributing

- **Bugs, questions and feature requests:** open an issue at
  https://github.com/ThinklogicInc/strapi-widgets/issues and start the title with
  `[content-tree]`.
- **Security problems:** please **don't** open a public issue. Report them privately through
  GitHub's private vulnerability reporting, as described in the
  [security policy](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/content-tree/SECURITY.md).
- **Pull requests:** we don't accept them. The public repository is a read-only mirror of our
  internal repository, updated with each release; please describe changes in an issue instead.
  The [contributing guide](https://github.com/ThinklogicInc/strapi-widgets/blob/main/plugins/content-tree/CONTRIBUTING.md) explains why, and how to build the plugin yourself.

## Compatibility notes

- The list layout hook and the schema hook of the Content Manager are exported with an
  `unstable_` prefix. They are imported in one file, `admin/src/adapters/contentManager.ts`, so a
  rename in a future release touches one place.
- The `Page.Protect` and menu link permissions spell out `subject: null`; the admin matches
  permissions with strict equality on `subject`.
- Root listings use a `documentId $notIn [...]` filter over the placed ids of a type. On SQLite
  with many thousands of placed entries of one type this can hit the bound-parameter limit;
  PostgreSQL and MySQL are not affected.

## Roadmap

- 1.0.0 is on public npm and listed on the [Strapi Marketplace](https://community.strapi.io/marketplace/content-tree).

## License

[MIT](LICENSE)
