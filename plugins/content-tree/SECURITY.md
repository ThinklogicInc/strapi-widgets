# Security policy: Content Tree

This policy covers the npm package `@thinklogicinc/strapi-plugin-content-tree`. It's the same for every ThinkLogic Strapi plugin; only the supported versions differ.

## Supported versions

<!-- plugin-specific -->
| Version | Supported |
|---|---|
| 1.0.0 release candidates (`next`) | ✅ until 1.0.0 is released |
| 0.2.x (from a private feed) | ✅ until 1.0.0 is released |
| Earlier versions | ❌ Upgrade to the latest release |
<!-- /plugin-specific -->

Before 1.0.0, only the latest 0.x minor release gets fixes. From 1.0.0, fixes go into the latest minor release of the current major version, and the previous major version gets security fixes for 6 months after a new major version is released.

## Reporting a vulnerability

Please **don't** report security problems in a public issue, a pull request or a discussion. Report them privately through GitHub's private vulnerability reporting:

- Open https://github.com/ThinklogicInc/strapi-widgets/security/advisories/new (or the repository's **Security** tab → **Report a vulnerability**). You need a GitHub account. Only you and the maintainers can see the report.
- If the form isn't available, open a public issue titled "Security contact request" with **no details** about the problem, and we'll arrange a private channel with you.

Please include:

- the package name and version, and your Strapi, Node.js and database versions
- what an attacker can do, and what access they need first (none, a Content API user, an admin user with which permissions)
- the steps or a minimal proof of concept to reproduce it

## What happens next

1. We confirm we've received your report within **3 business days**.
2. We tell you whether we can reproduce it, and how serious we think it is, within **10 business days**.
3. We fix it on a private branch and release a patch. Affected versions are deprecated on npm, and we publish a GitHub security advisory that credits you, unless you'd rather not be named.
4. We keep you updated until the fix is released. Please don't disclose the problem publicly until then, or for 90 days from your report, whichever comes first.

## Scope

In scope: the code of this plugin as published on npm.

Out of scope: vulnerabilities in Strapi itself (report them to Strapi), in other plugins, or in an app's own configuration; and findings from automated scanners without a demonstrated impact.

This plugin collects no telemetry and sends nothing to ThinkLogic.
