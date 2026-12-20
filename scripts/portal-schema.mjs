import { readFileSync, writeFileSync } from 'node:fs';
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

const sql = [
  ...statements('AUTH_SCHEMA', 'app/lib/portal/auth.ts'),
  ...statements('PORTAL_SCHEMA', 'app/lib/portal/schema.ts'),
];
const filename = 'migrations/0005_portal.sql';
const migration = '-- Portal v1 initial schema. Add new migrations for subsequent changes.\n' + sql.join(';\n\n') + ';\n';
if (process.argv.includes('--write')) writeFileSync(filename, migration, { flag: 'wx' });
if (readFileSync(filename, 'utf8').replaceAll('\r\n','\n') !== migration) throw Error('Portal migration and runtime schema differ');
console.log('Verified portal schema (' + sql.length + ' statements)');
