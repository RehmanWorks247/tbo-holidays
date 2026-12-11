# Dependency security decisions

Reviewed on 20 November 2026 against the npm advisory service. CI runs
`pnpm audit --prod --audit-level high` and a digest-pinned Gitleaks scan of Git
history with redacted output. Dependency advisories describe affected packages;
actual application reachability is evaluated separately. Re-run audits regularly
and before releases. A passing audit does not establish application security.

Runtime updates include Next 16.4.5, Zod 4.6.6, Nest 11.2.11 and compatible
body-parser/multer/qs/fast-uri updates. Nest remains on major 11. The lockfile's
Sharp 0.35.5 already satisfied the upstream SVG-image advisory's workaround.

## Narrow exception: Prisma 6 configuration tooling

`GHSA-ggr8-5vv4-36mx` affects deepmerge-ts before 8.0.0. The latest Prisma 6
release available during this review, 6.19.3, pins deepmerge-ts 7.1.5 through
`prisma -> @prisma/config`. The audit marks this optional peer path production
because Prisma Client references the CLI as an optional peer. Neither application
imports deepmerge-ts or the Prisma configuration loader. It processes trusted
local Prisma configuration in generation/migration tooling, not request bodies.
Do not load untrusted Prisma configuration or permit customers to run CLI commands.

The exact GHSA is listed in `pnpm-workspace.yaml` under `auditConfig.ignoreGhsas`.
This is a documented accepted tooling risk, not a claim that the dependency is
patched. A major deepmerge override was deliberately avoided because Prisma pins
the older API. Remove the exception when Prisma's supported release resolves the
advisory; re-evaluate it before any Prisma upgrade, configuration-loader use, or
deployment packaging change. If the package becomes reachable from untrusted
input, the exception no longer applies and release must stop until patched.

The same configuration package also pins Effect 3.21.0. A scoped same-major
override upgrades affected Effect 3 versions to 3.22.1, addressing
`GHSA-7589-6fvf-x4pw` without a Prisma major upgrade. Prisma generation and the
application's database integration tests exercise compatibility.

The moderate minimatch advisory (`GHSA-g3hv-75wg-m249`) was resolved by updating
the compatible typescript-eslint parent to 8.73.0, which declares the patched
minimatch 11 range itself. No incompatible minimatch override is used.

## Scanner operation

The official Gitleaks 8.30.1 container is pinned by its multi-platform image digest.
It scans full checked-out Git history with networking disabled and a read-only
repository mount. Unlike the hosted Gitleaks action, this CLI path does not need
an organization action license or permission to post comments. Findings must be
reviewed and real exposed credentials rotated; removing a line alone does not
remove it from Git history. Never broaden exclusions to silence unexplained hits.

The local full-history scan found one false positive: a fixed synthetic UUID
named `idempotencyKey` in a historical API boundary test. `.gitleaksignore` records
only that exact commit/file/rule/line fingerprint after inspecting the fixture.
It does not exempt test directories or UUIDs generally.
