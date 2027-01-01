import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

function statements(name, file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const variable = source.statements.filter(ts.isVariableStatement)
    .flatMap(node => node.declarationList.declarations)
    .find(node => ts.isIdentifier(node.name) && node.name.text === name);
  if (!variable || !ts.isArrayLiteralExpression(variable.initializer)) throw Error('Expected SQL array in ' + file);
  return variable.initializer.elements.map(node => {
    if (!ts.isStringLiteralLike(node)) throw Error('Use static SQL literals for ' + name);
    return node.text.trim();
  });
}

function verify(filename, title, sql) {
  const migration = '-- ' + title + '\n' + sql.join(';\n\n') + ';\n';
  if (process.argv.includes('--write') && !existsSync(filename)) writeFileSync(filename, migration, { flag: 'wx' });
  if (readFileSync(filename, 'utf8').replaceAll('\r\n','\n') !== migration) throw Error('Schema drift in ' + filename);
  console.log('Verified ' + filename + ' (' + sql.length + ' statements)');
}

verify('migrations/0005_portal.sql', 'Portal v1 initial schema. Add new migrations for subsequent changes.', [
  ...statements('AUTH_SCHEMA', 'app/lib/portal/auth.ts'),
  ...statements('PORTAL_SCHEMA', 'app/lib/portal/schema.ts'),
]);
verify('migrations/0006_shared_login.sql', 'Portal login names and shared access codes. No credentials are seeded.',
  statements('LOGIN_SCHEMA', 'app/lib/portal/auth.ts'));
verify('migrations/0007_indefinite_jobs.sql', 'Requeue expired claims and preserve active assignments without deadlines.',
  statements('INDEFINITE_JOBS', 'app/lib/portal/schema.ts'));
verify('migrations/0008_org_logins.sql', 'Scope login names to a bureau and division, retaining existing user IDs.',
  statements('ORG_LOGIN_SCHEMA', 'app/lib/portal/auth.ts'));
verify('migrations/0009_request_quotas.sql', 'Count non-cancelled requests per bureau and examiner.',
  statements('REQUEST_QUOTAS', 'app/lib/portal/schema.ts'));
verify('migrations/0010_bureau_notices.sql', 'Keep one versioned portal notice per bureau.',
  statements('BUREAU_NOTICES', 'app/lib/portal/schema.ts'));
verify('migrations/0011_utilization.sql', 'Keep automated assessments separate from manual ratings.',
  statements('UTILIZATION_SCHEMA', 'app/lib/portal/schema.ts'));
verify('migrations/0012_notice_checks.sql', 'Coordinate notice assessments and pace KIPRIS Plus requests.',
  statements('NOTICE_CHECKS', 'app/lib/portal/schema.ts'));
verify('migrations/0013_pc_assignments.sql', 'Assign pending model jobs by request and PC automation key.',
  statements('PC_ASSIGNMENTS', 'app/lib/portal/schema.ts'));
verify('migrations/0014_evaluation_work.sql', 'Keep private citation memos and evaluation drafts per delivery version.',
  statements('EVALUATION_WORK', 'app/lib/portal/schema.ts'));
verify('migrations/0015_request_memos.sql', 'Keep a private overall memo for each completed request.',
  statements('REQUEST_MEMOS', 'app/lib/portal/schema.ts'));
verify('migrations/0016_manual_utilization.sql', 'Store request-level utilization decisions separately from automatic assessments.',
  statements('MANUAL_UTILIZATION', 'app/lib/portal/schema.ts'));
verify('migrations/0017_delivery_drafts.sql', 'Keep private delivery drafts separate from published result versions.',
  statements('DELIVERY_DRAFTS', 'app/lib/portal/schema.ts'));
verify('migrations/0018_family_cache.sql', 'Cache public patent identifiers and publication dates only.',
  statements('FAMILY_CACHE', 'app/lib/portal/schema.ts'));
verify('migrations/0019_account_passwords.sql', 'Manager-provisioned passwords and unique new login names. Retain existing users and flag old collisions.',
  statements('PASSWORD_SCHEMA', 'app/lib/portal/auth.ts'));
verify('migrations/0020_account_logins.sql', 'Reserve login names for password accounts and keep historical report ownership separate.',
  statements('ACCOUNT_LOGIN_SCHEMA', 'app/lib/portal/auth.ts'));
verify('migrations/0021_activity_index.sql', 'Bound authentication history reads to one workspace and day.',
  statements('ACTIVITY_INDEX', 'app/lib/portal/auth.ts'));
verify('migrations/0022_result_stats.sql', 'Maintain per-result document and submitted rating aggregates.',
  statements('RESULT_STATS', 'app/lib/portal/schema.ts'));
