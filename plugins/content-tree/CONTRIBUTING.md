# Contributing to Content Tree

Bug reports, questions and ideas are welcome, as **issues**. We don't accept pull requests. This page explains why, and how to build the plugin yourself.

## Where the code lives

The public repository [ThinklogicInc/strapi-widgets](https://github.com/ThinklogicInc/strapi-widgets) is a **read-only mirror** of our internal repository, updated with each release. It holds several Strapi plugins; this one is in `plugins/content-tree/`.

## Issues

- **Bugs, questions and feature requests:** open an issue at https://github.com/ThinklogicInc/strapi-widgets/issues and start the title with `[content-tree]`. For a bug, include the plugin, Strapi, Node.js and database versions, and the steps to reproduce it. If you've found a fix, describe it in the issue: we'll make the change ourselves.
- **Security problems:** never in a public issue. Follow [SECURITY.md](SECURITY.md).

## Pull requests

We don't accept pull requests, and close them with a pointer to this page. The plugin is developed in our internal repository, and the mirror only receives release snapshots, so there's no branch a pull request could be merged into. Please open an issue instead.

The code is MIT-licensed, so you're free to fork it and change it for your own use.

## Building it yourself

<!-- plugin-specific -->
The repository is a pnpm workspace. You need Node.js 24 with Corepack, which provides the pinned pnpm version. From the repository root:

```bash
corepack enable                  # once per machine
pnpm install                     # strictly from the lockfile
pnpm check                       # Biome (lint and format), type checks and the workspace rules
pnpm test                        # unit tests (Vitest)
pnpm --filter @thinklogicinc/strapi-plugin-content-tree run build
cd plugins/content-tree && pnpm pack   # the same tarball we publish
```

To try your build, install the packed tarball into a Strapi 5 app (`npm install ./path/to/the.tgz`) and enable the plugin as the README describes. `compat.json` lists the Strapi, Node.js and database versions every release is tested on, and `compat/smoke.mjs` is the check we run against each of them.

Unstable Strapi APIs (`unstable_*` exports and internal paths) are imported only in `admin/src/adapters/` or `server/src/adapters/`, so a rename in a future Strapi release touches one place.
<!-- /plugin-specific -->
