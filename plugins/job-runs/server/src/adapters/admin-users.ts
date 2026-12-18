import type { Core } from '@strapi/strapi';

/**
 * Display names of admin users, for "Triggered by" (v0.4.1 Q8). Reads Strapi's own `admin::user`
 * model, which isn't a public API for plugins, so it lives in this adapter (ADR-0015 decision 5).
 * Only the name is returned: never emails or anything else about the user.
 */
export const adminDisplayNames = async (
  strapi: Core.Strapi,
  ids: number[]
): Promise<Map<number, string>> => {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const users = (await strapi.db.query('admin::user').findMany({
    where: { id: { $in: unique } },
    select: ['id', 'firstname', 'lastname', 'username'],
  })) as Array<{
    id: number;
    firstname?: string | null;
    lastname?: string | null;
    username?: string | null;
  }>;
  return new Map(
    users.map((user) => {
      const full = [user.firstname, user.lastname].filter(Boolean).join(' ').trim();
      return [user.id, user.username || full || `Admin ${user.id}`];
    })
  );
};
