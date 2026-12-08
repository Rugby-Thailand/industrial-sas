# Dependency advisory exceptions

The runtime dependency audit (`pnpm audit:prod`, high/critical) accepts **no**
exceptions. An exception covers exactly one advisory, one package, exact
versions and named dependency chains. It needs an owner and an expiry. When an
exception expires, or a new high/critical advisory appears outside it, the
dependency gate must fail. Never use `--ignore-unfixable`, a severity
downgrade or a blanket ignore.

## Current exceptions

None. On 2026-11-09, fresh application and release-tool audits reported zero
high or critical findings; the runtime audit also passed.

The former `braces@3.0.3` exception for
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)
was removed after verifying that GitHub withdrew the advisory on 2026-10-23
because it was not practically exploitable. Its dependency-review allow-list
entry was removed too. No exception was renewed.

Reproduce the current evidence:

- `pnpm audit:prod`
- `pnpm audit --audit-level high` (all dependencies)

The HR manual generator and its Python dependency scope were removed from the
repository; recover them from Git history before regenerating the manual. The [archived baseline](https://github.com/Rugby-Thailand/industrial-sas/blob/c62834f568d244288f51e650105f4298094641bc/docs/reviews/architecture-current-2026-11-09/tooling-baseline.md)
records the audit and generator compatibility evidence.

### Bundled CLI code

When assessing a future CLI advisory, inspect the published bundle as well as
the lockfile. Dependency overrides do not necessarily replace bundled code.

## Machine-readable gating

PR CI runs `pnpm audit:prod` (high and critical, runtime dependencies, no
exceptions). The scheduled `Security audit` workflow repeats it and reports
every severity for all dependencies. Fix a high or critical finding with a
pnpm override in `pnpm-workspace.yaml`; there is no exception list.
With pinned pnpm 10, the npm quick-audit response counts **findings**, not
advisory keys, in each severity total. One advisory can contain several
installed-location findings, including repeated versions on different chains.
The gate reconciles high and critical separately against those finding counts;
it still checks every finding's version and paths before allowing an exception.
See the [current baseline and registry reproduction](https://github.com/Rugby-Thailand/industrial-sas/blob/c62834f568d244288f51e650105f4298094641bc/docs/reviews/architecture-current-2026-11-09/tooling-baseline.md).
The PR dependency review is a separate check.
