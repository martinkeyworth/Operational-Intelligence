# Data integrity rules

## 1. How a database migration reaches production

A migration is a `scripts/*.sql` file. It may only be applied to production
**after its PR is merged**, and only with the exact merged bytes.

1. Put the SQL file in the same PR as the code that uses it.
2. Code must work (or stay safely disabled) both before and after the
   migration, e.g. a schema-ready check. Merging first is therefore safe.
3. Merge the PR.
4. Apply with the one supported tool:

   ```sh
   set -a; . ./.env.development.local; set +a
   node scripts/apply-migration.mjs scripts/<file>.sql            # dry run, rolled back
   node scripts/apply-migration.mjs scripts/<file>.sql --apply    # commit
   ```

   The tool fetches `origin/main` and **refuses** if the file is not there or
   differs by a single byte. It records the file checksum in
   `schema_migrations`.
5. Record the apply time in the PR / report.

Never apply SQL from a branch, from `/tmp`, or with an ad-hoc client.
`tests/data-integrity.test.ts` fails if any `scripts/apply-*` file skips the gate.

**Why:** on 23 Dec 2026 `breach-automation.sql` was committed to production at
11:41:56Z by an ad-hoc apply script run from the feature branch; PR #70 merged
at 11:57Z. Nothing broke, but for 16 minutes production had schema whose code
was unreviewed.

## 2. No backdating of confirmations

Every confirmation table has a database trigger (`enforce_no_backdating`,
`scripts/stage-3-data-integrity.sql`). Whatever the app, API or a script sends,
the database:

- stores its own clock if the supplied time is within 10 minutes of now;
- refuses a future time;
- refuses a past time — unless that column's policy says otherwise.

The policy is **data**, one row per column in `confirmation_backdating_policy`.
Default `no-backdating`. Decision action #193 (Cosmin + Luke) can switch a
column to `allow-historical` without a rebuild:

```sql
update confirmation_backdating_policy
   set mode = 'allow-historical', decision_ref = 'Action #193 decision <date>'
 where table_name = 'pay_week_confirmations' and column_name = 'confirmed_at';
```

A decision reference is required. Every policy change is written to
`confirmation_backdating_policy_history`; every historical value accepted is
written to `confirmation_backdating_log` (both append-only).

## 3. Scripts that change HR / people / pay history

Spent one-off scripts are deleted (they remain in git history). A new script
that creates or changes such records must use `scripts/lib/script-gate.mjs`:

- dry run by default;
- `--apply` requires `--hr-approval=<reference>` and `--approved-by=<HR email>`
  (an owner or HR lead in the database);
- call `auditRecord()` for every record created or changed (`hr_audit_log`).

## 4. Retention

`/api/cron/team?step=retention`, daily 03:30 UK (cron register). **Dry run**:
records in `retention_runs` what would be purged; deletes nothing. Live purging
needs `live=1`, production, and Martin's approval stored as
`RETENTION_PURGE_APPROVAL`. NMW evidence (payslips, NMW statements, standing and
pay confirmations, wage records/payments) is never purgeable and is kept at
least 6 years.
