/**
 * Replaces apps/compat-app's src/index.ts for Content Tree's compatibility legs. When the compat
 * runner sets COMPAT_SEED=true (the app runs in production mode), it creates the first super
 * admin from SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD, then sample articles, pages and notes so
 * the tree has data. Runs only on an empty database, and never logs the password.
 * Loosely typed on purpose: this app is built on every Strapi version in compat.json.
 */
const ARTICLE = 'api::article.article';
const PAGE = 'api::page.page';
const NOTE = 'api::note.note';

// biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
const seedAdmin = async (strapi: any, email: string, password: string) => {
  const users = strapi.service('admin::user');
  if (await users.exists()) {
    return;
  }
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  await users.create({
    email,
    firstname: 'Compat',
    lastname: 'Admin',
    password,
    isActive: true,
    roles: [superAdmin.id],
  });
  strapi.log.info(`[compat-app] created seed admin ${email}`);
};

// biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
const seedContent = async (strapi: any) => {
  if ((await strapi.documents(ARTICLE).count({})) > 0) {
    return;
  }
  const categories = ['news', 'guide', 'release'];
  for (let index = 1; index <= 14; index += 1) {
    const article = await strapi.documents(ARTICLE).create({
      data: {
        title: `Article ${String(index).padStart(2, '0')}`,
        slug: `article-${index}`,
        summary: `Summary of article number ${index}.`,
        category: categories[index % categories.length],
        featured: index % 4 === 0,
        rating: (index % 5) + 1,
        publishedOn: `2026-0${(index % 9) + 1}-1${index % 10}`,
      },
    });
    if (index % 2 === 0) {
      await strapi.documents(ARTICLE).publish({ documentId: article.documentId });
    }
  }
  for (let index = 1; index <= 6; index += 1) {
    await strapi.documents(PAGE).create({
      data: { title: `Page ${index}`, path: `/page-${index}`, body: `Body of page ${index}.` },
    });
  }
  for (let index = 1; index <= 3; index += 1) {
    await strapi.documents(NOTE).create({ data: { text: `Note ${index}` } });
  }
  strapi.log.info('[compat-app] seeded sample articles, pages and notes');
};

export default {
  register() {},
  // biome-ignore lint/suspicious/noExplicitAny: version-agnostic (see above)
  async bootstrap({ strapi }: { strapi: any }) {
    const email = process.env.SEED_ADMIN_EMAIL;
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (process.env.COMPAT_SEED !== 'true' || !email || !password) {
      return;
    }
    await seedAdmin(strapi, email, password);
    await seedContent(strapi);
  },
};
