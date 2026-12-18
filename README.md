# strapi-widgets

Open-source plugins for [Strapi 5](https://strapi.io) by ThinkLogic. MIT licensed.

| Plugin | Package | Strapi | Documentation | Marketplace |
|---|---|---|---|---|
| [Content Tree](plugins/content-tree/) | [`@thinklogicinc/strapi-plugin-content-tree`](https://www.npmjs.com/package/@thinklogicinc/strapi-plugin-content-tree) | 5.47.1 or later | [README](plugins/content-tree/README.md) | [Listing](https://community.strapi.io/marketplace/content-tree) |
| [Job Runs](plugins/job-runs/) | [`@thinklogicinc/strapi-plugin-job-runs`](https://www.npmjs.com/package/@thinklogicinc/strapi-plugin-job-runs) | 5.60.0 or later | [README](plugins/job-runs/README.md) | Not listed yet |

Install a plugin from npm with the command in its README.

Job Runs also has a MongoDB log store, [`@thinklogicinc/strapi-provider-job-runs-logs-mongodb`](https://www.npmjs.com/package/@thinklogicinc/strapi-provider-job-runs-logs-mongodb) ([README](packages/job-runs-logs-mongodb/README.md)), and a kit for writing your own stores, locks and notifiers, [`@thinklogicinc/job-runs-provider-kit`](https://www.npmjs.com/package/@thinklogicinc/job-runs-provider-kit) ([README](packages/job-runs-provider-kit/README.md)).

## About this repository

This is a **read-only mirror**: the plugins are developed in our internal repository, and each release is copied here as one commit, with its release tags. Packages on npm are published from this repository by GitHub Actions, with [provenance](https://docs.npmjs.com/generating-provenance-statements).

- **Bugs, questions and ideas:** [open an issue](https://github.com/ThinklogicInc/strapi-widgets/issues), and start the title with the plugin's name, for example `[content-tree]` or `[job-runs]`.
- **Security problems:** please don't open a public issue. See [SECURITY.md](.github/SECURITY.md).
- **Pull requests** aren't accepted. Each plugin's `CONTRIBUTING.md` explains why, and how to build it yourself.

No plugin collects telemetry.

## License

[MIT](LICENSE)
