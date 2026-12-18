# admin/src/adapters

The only place this plugin may import an unstable Strapi API: `unstable_*` exports, non-public paths, or internal registries such as `strapi.get('models')` (ADR-0009, spike S2). `pnpm check` fails if `unstable_` appears anywhere else (ADR-0015, decision 5). Empty in v0.1.0.
