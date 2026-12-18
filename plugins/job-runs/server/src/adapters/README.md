# server/src/adapters

The only place this plugin may import an unstable Strapi API: `unstable_*` exports, non-public paths, or internal registries such as `strapi.get('models')` (ADR-0009, spike S2). `pnpm check` fails if `unstable_` appears anywhere else (ADR-0015, decision 5). Empty in v0.1.0.

- `models.ts`: raw models through `strapi.get('models')` (v0.2.0).
- `knex-connection.ts`: Knex's connection-level internals, for `postgres-advisory` session mode (v0.3.0).
