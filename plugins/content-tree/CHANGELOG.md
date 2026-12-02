# @thinklogicinc/strapi-plugin-content-tree

## 1.0.0

### Major Changes

- First stable release, on public npm. The public API is now stable and changes only in a new major version:

  - the plugin ID (`content-tree`) and the configuration keys (`contentTypes`, `maxDepth`, `nameFields`)
  - the four admin permissions and the admin routes under `/content-tree`
  - the stored data: the `content_tree_folders` and `content_tree_folder_items` tables and their fields

  No changes from 0.2.0 are needed to upgrade. Install with `npm install @thinklogicinc/strapi-plugin-content-tree`.

### Patch Changes

- Tree changes are now serialized across Strapi instances that share a database. Before, with two or more instances behind a load balancer, two folder moves at the same moment could leave a folder with a wrong path, deeper than `maxDepth`, or in a parent cycle. Every folder, placement and depth-limit change now runs in one transaction that first locks the plugin's settings row (PostgreSQL and MySQL), so a second instance waits for the first to finish and then sees its result. Single-instance setups behave as before.

## 1.0.0-rc.2

### Patch Changes

- Tree changes are now serialized across Strapi instances that share a database. Before, with two or more instances behind a load balancer, two folder moves at the same moment could leave a folder with a wrong path, deeper than `maxDepth`, or in a parent cycle. Every folder, placement and depth-limit change now runs in one transaction that first locks the plugin's settings row (PostgreSQL and MySQL), so a second instance waits for the first to finish and then sees its result. Single-instance setups behave as before.

## 1.0.0-rc.1

### Major Changes

- 1.0.0 release candidate. The public API is now stable, and from 1.0.0 it changes only in a new major version:

  - the plugin ID (`content-tree`) and the configuration keys (`contentTypes`, `maxDepth`, `nameFields`)
  - the four admin permissions and the admin routes under `/content-tree`
  - the stored data: the `content_tree_folders` and `content_tree_folder_items` tables and their fields

  No changes from 0.2.0 are needed to upgrade. Release candidates are published under the `next` tag: `npm install @thinklogicinc/strapi-plugin-content-tree@next`.

## 0.2.0

### Minor Changes

- The package is now `@thinklogicinc/strapi-plugin-content-tree` (previously `strapi-plugin-content-tree`), licensed MIT. Install it under the new name; the plugin ID (`content-tree`), its configuration, permissions, routes and stored data are unchanged, so existing folders and placements carry over.

  - Requires Node.js 22 or 24 (Node.js 20 reached end-of-life in April 2026). Strapi 5.47.1 or later, as before.
  - `@strapi/sdk-plugin` is no longer a peer dependency: apps don't need to install the plugin build tool.
  - Now also tested on PostgreSQL (Strapi 5.60.0), alongside SQLite on Strapi 5.47.1 and 5.60.0 with Node.js 22 and 24.
  - README: a table of tested Strapi versions, how to report issues and security problems, and the documented `maxDepth` range corrected to 1–20 (the plugin always accepted up to 20).

## 0.1.0

### Minor Changes

- First release, under the earlier name `strapi-plugin-content-tree` and for internal use only. Folders for the entries of any collection type, in a **Content Tree** admin page:
  - a folder tree with create, rename, move, reorder and delete, nested up to a configurable depth
  - a mixed list of a folder's entries across content types, with search, filters and a per-type view that uses the Content Manager's own columns
  - creating entries inside a folder, moving entries one at a time or in bulk (also from Content Manager list views), reordering them, and drag and drop
  - a **Folder** panel on every entry's edit screen, a locale switch when i18n is installed, and a settings page for the participating content types and the depth
  - four admin permissions; nothing is exposed on the Content API
