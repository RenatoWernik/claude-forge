// P15 (porta do check-ticket-migracoes do projeto anterior, #205, R2): a classe «migração repetida» do passo 5 do check-ticket, incluindo a ponta de `--base`: outro ticket
// integrou o mesmo número depois de o ramo nascer. Cada caso monta um projeto descartável (apoio/check-ticket-projeto.mjs: o perfil web-python-ts, com as
// migrações em api/migrations; a base já traz a 0010 repetida) e lê só a linha `migrações`, pela linha de comando, como no projeto anterior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { projeto, SCRIPT } from './apoio/check-ticket-projeto.mjs';

const MIG = 'api/migrations';
function repo(montar) {
  const p = projeto();
  p.git('checkout', '-q', 'main'); p.git('branch', '-D', 'ramo');
  montar({ git: p.git, escreve: p.escreve, commita: p.commita });
  return p;
}
const migracoes = (p, base = 'main') => {
  const r = spawnSync(process.execPath, [SCRIPT, '--ambito', '**', '--base', base, '--raiz', p.d], { cwd: p.d, encoding: 'utf8', windowsHide: true });
  return { rc: r.status, linha: (r.stdout.split('\n').find((l) => /migra/.test(l)) ?? '') };
};

test('número que a ponta da base já tem noutro ficheiro: FAIL a nomear os dois', () => {
  const p = repo(({ git, escreve, commita }) => {
    escreve(`${MIG}/0001_inicio.sql`); commita('base');
    git('checkout', '-q', '-b', 'ramo'); escreve(`${MIG}/0002_ramo.sql`); commita('o ramo acrescenta a 0002');
    git('checkout', '-q', 'main'); escreve(`${MIG}/0002_outro.sql`); commita('outro ticket integra a 0002');
    git('checkout', '-q', 'ramo');
  });
  try {
    const { rc, linha } = migracoes(p);
    assert.equal(rc, 1);
    assert.match(linha, /^FAIL migrações/);
    assert.match(linha, /0002_ramo\.sql/);
    assert.match(linha, /0002_outro\.sql/);
  } finally { p.limpa(); }
});

test('número novo e livre na base: ok', () => {
  const p = repo(({ git, escreve, commita }) => {
    escreve(`${MIG}/0001_inicio.sql`); commita('base');
    git('checkout', '-q', '-b', 'ramo'); escreve(`${MIG}/0003_ramo.sql`); commita('o ramo acrescenta a 0003');
    git('checkout', '-q', 'main'); escreve(`${MIG}/0002_outro.sql`); commita('outro ticket integra a 0002');
    git('checkout', '-q', 'ramo');
  });
  try { assert.match(migracoes(p).linha, /^ok migrações/); } finally { p.limpa(); }
});

test('números repetidos que já vinham da base não são culpa do ramo', () => {
  const p = repo(({ git, escreve, commita }) => {
    escreve(`${MIG}/0010_a.sql`); escreve(`${MIG}/0010_b.sql`); escreve(`${MIG}/0009_x.sql`); commita('base com 0010 repetida'); // a 0010 repetida já vem do projeto de apoio
    git('checkout', '-q', '-b', 'ramo'); escreve(`${MIG}/0011_ramo.sql`); commita('o ramo acrescenta a 0011');
    git('checkout', '-q', 'main'); escreve(`${MIG}/0012_outro.sql`); commita('outro ticket integra a 0012');
    git('checkout', '-q', 'ramo');
  });
  try { assert.match(migracoes(p).linha, /^ok migrações/); } finally { p.limpa(); }
});
