/**
 * The made-up content the README screenshots show: a small product website with a blog,
 * documentation and landing pages. Everything here is fictional on purpose: people are invented,
 * every address is on example.com (reserved, RFC 2606), and no customer, project or real product
 * is named. demo-content.test.mjs checks the rules that can be checked.
 *
 * Types are the compat overlay's (compat/app): Article (localized, draft and publish; category
 * news | guide | release) and Page (no draft and publish).
 */

/** The admin who signs in for the screenshots (the compat seed admin, renamed). */
export const SIGNED_IN = { firstname: 'Alex', lastname: 'Morgan' };

/** Other editors, so "Last edited by" shows more than one name. */
export const EDITORS = [
  { key: 'jordan', firstname: 'Jordan', lastname: 'Lee' },
  { key: 'sam', firstname: 'Sam', lastname: 'Rivera' },
  { key: 'priya', firstname: 'Priya', lastname: 'Patel' },
];

/** Folders, depth first; `parent` names an earlier folder. Within the default depth of 3. */
export const FOLDERS = [
  { name: 'Documentation' },
  { name: 'Getting started', parent: 'Documentation' },
  { name: 'Guides', parent: 'Documentation' },
  { name: 'Integrations', parent: 'Guides' },
  { name: 'Blog' },
  { name: 'Product updates', parent: 'Blog' },
  { name: 'Tutorials', parent: 'Blog' },
  { name: 'Landing pages' },
  { name: 'Archive' },
];

/**
 * Entries, in the order they're created and placed. `folder` is a folder name (none: the root).
 * `by` is an editor key, or none for the signed-in admin. Articles: `state` is draft, published
 * or modified (published, then edited).
 */
export const ENTRIES = [
  // Documentation
  { type: 'page', title: 'Documentation home', path: '/docs', folder: 'Documentation' },
  {
    type: 'article',
    title: 'How the documentation is organized',
    category: 'guide',
    state: 'published',
    folder: 'Documentation',
    by: 'jordan',
  },
  {
    type: 'page',
    title: 'Release notes',
    path: '/docs/release-notes',
    folder: 'Documentation',
    by: 'sam',
  },
  {
    type: 'article',
    title: 'Documentation style guide',
    category: 'guide',
    state: 'draft',
    folder: 'Documentation',
    by: 'priya',
  },
  {
    type: 'article',
    title: 'Glossary of terms',
    category: 'guide',
    state: 'modified',
    folder: 'Documentation',
  },
  // Documentation / Getting started
  {
    type: 'page',
    title: 'Installation',
    path: '/docs/installation',
    folder: 'Getting started',
    by: 'jordan',
  },
  {
    type: 'page',
    title: 'Your first project',
    path: '/docs/first-project',
    folder: 'Getting started',
  },
  {
    type: 'article',
    title: 'Five-minute quick start',
    category: 'guide',
    state: 'published',
    folder: 'Getting started',
    by: 'sam',
  },
  // Documentation / Guides (and Integrations)
  {
    type: 'article',
    title: 'Organizing content with folders',
    category: 'guide',
    state: 'published',
    folder: 'Guides',
    by: 'priya',
  },
  {
    type: 'article',
    title: 'Working with locales',
    category: 'guide',
    state: 'draft',
    folder: 'Guides',
  },
  {
    type: 'page',
    title: 'Permissions and roles',
    path: '/docs/permissions',
    folder: 'Guides',
    by: 'jordan',
  },
  { type: 'page', title: 'Webhooks', path: '/docs/webhooks', folder: 'Integrations', by: 'sam' },
  { type: 'page', title: 'Search integration', path: '/docs/search', folder: 'Integrations' },
  // Blog
  {
    type: 'article',
    title: 'Welcome to the new blog',
    category: 'news',
    state: 'published',
    folder: 'Blog',
  },
  {
    type: 'article',
    title: 'Spring release: faster search',
    category: 'release',
    state: 'published',
    folder: 'Product updates',
    by: 'priya',
  },
  {
    type: 'article',
    title: 'Introducing scheduled publishing',
    category: 'release',
    state: 'modified',
    folder: 'Product updates',
    by: 'jordan',
  },
  {
    type: 'article',
    title: 'Improved media library',
    category: 'release',
    state: 'published',
    folder: 'Product updates',
    by: 'sam',
  },
  {
    type: 'article',
    title: 'Roadmap for the second half of the year',
    category: 'news',
    state: 'draft',
    folder: 'Product updates',
  },
  {
    type: 'article',
    title: 'Build a landing page in ten minutes',
    category: 'guide',
    state: 'published',
    folder: 'Tutorials',
    by: 'priya',
  },
  {
    type: 'article',
    title: 'Migrating from spreadsheets',
    category: 'guide',
    state: 'draft',
    folder: 'Tutorials',
    by: 'sam',
  },
  // Landing pages, Archive
  { type: 'page', title: 'Pricing', path: '/pricing', folder: 'Landing pages', by: 'jordan' },
  { type: 'page', title: 'Contact us', path: '/contact', folder: 'Landing pages' },
  { type: 'page', title: 'Spring campaign', path: '/spring', folder: 'Landing pages', by: 'priya' },
  {
    type: 'article',
    title: 'Winter newsletter',
    category: 'news',
    state: 'published',
    folder: 'Archive',
    by: 'sam',
  },
  // Not in a folder yet (the root): what the "Move to folder" screenshot moves.
  { type: 'page', title: 'Privacy policy', path: '/privacy', by: 'jordan' },
  { type: 'page', title: 'Terms of service', path: '/terms' },
  {
    type: 'article',
    title: 'Customer stories: getting started',
    category: 'news',
    state: 'draft',
    by: 'priya',
  },
  { type: 'page', title: 'Careers', path: '/careers', by: 'sam' },
];

const slug = (title) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The Content Manager body for an entry. */
export const entryData = (entry) =>
  entry.type === 'page'
    ? {
        title: entry.title,
        path: entry.path,
        body: `${entry.title}. Placeholder text for the demo site.`,
      }
    : {
        title: entry.title,
        slug: slug(entry.title),
        summary: 'A short placeholder summary for the demo site.',
        category: entry.category,
        featured: false,
      };

/** example.com address for a demo editor. */
export const editorEmail = (editor) =>
  `${editor.firstname}.${editor.lastname}@example.com`.toLowerCase();
