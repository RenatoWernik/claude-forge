// O núcleo das afetadas sem o seletor de uma linguagem (P05, critério 2): só grupos, sempre, catálogos, documentos, neutros e a
// regra conservadora; um seletor falso prova o ponto de ligação do perfil. Mais a validação do mapa, a CLI e as referências a documentos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afetadas, main, preparar, referenciasDeDocs } from '../motor/afetadas.mjs';
import { CATALOGOS, criarProjeto, mapa } from './apoio/projeto-sintetico.mjs';

const BACKEND = ['backend-a', 'backend-b', 'backend-c', 'backend-d'];
const FRONTEND = ['eslint', 'tsc', 'test-unit', 'e2e-1', 'e2e-2', 'e2e-3'];

async function com(opcoes, fn) {
  const p = criarProjeto(opcoes);
  try {
    return await fn(await preparar(p.d), p.d);
  } finally {
    p.limpa();
  }
}

test('sem seletor: um teste do backend dá o grupo inteiro (o núcleo não sabe de blocos nem de imports)', () =>
  com({ mapa: mapa({ seletor: null, catalogos: [] }) }, (ctx) => {
    assert.deepEqual(afetadas(['backend/tests/test_c1.py'], ctx).suites, [...BACKEND, 'scripts']);
    assert.deepEqual(afetadas(['frontend/app/page.tsx'], ctx).suites, [...FRONTEND, 'scripts']);
    assert.deepEqual(afetadas(['forge/x.mjs', 'docs/capturas/a.png'], ctx).suites, ['scripts']);
    assert.deepEqual(afetadas(['README.md'], ctx).suites.length, 11);
    assert.deepEqual(afetadas([], ctx).suites, ['scripts']);
  }));

test('sem seletor: o leitor de um catálogo ou de um documento dá o grupo dele; um leitor fora dos grupos dá tudo', () =>
  com({ mapa: mapa({ seletor: null, catalogos: [{ ficheiros: ['config/x.yml'], leitores: ['backend/tests/test_d1.py'] }, { ficheiros: ['config/y.yml'], leitores: ['scripts/le.mjs'] }] }) }, (ctx) => {
    assert.deepEqual(afetadas(['config/x.yml'], ctx).suites.slice(0, 4), BACKEND);
    assert.deepEqual(afetadas(['GLOSSARY.md'], ctx).suites, [...BACKEND, 'scripts'], 'o leitor do GLOSSARY é um teste do backend');
    assert.equal(afetadas(['config/y.yml'], ctx).suites.length, 11);
  }));

test('um seletor falso: quando conhece o ficheiro, manda; quando devolve null, vale a regra do grupo', async () => {
  const p = criarProjeto({ mapa: mapa({ seletor: 'forge/seletor-falso.mjs', catalogos: [] }) });
  try {
    writeFileSync(
      join(p.d, 'forge', 'seletor-falso.mjs'),
      `export function criarSeletor({ suites }) {
        const s = (n) => suites.find((x) => x.nome === n);
        return {
          suitesDoFicheiro: (f) => (f === 'backend/tests/test_a1.py' ? [{ suite: s('backend-d'), regra: 'falso', ficheiro: f }] : null),
          suitesDoLeitor: () => null,
        };
      }\n`,
    );
    const ctx = await preparar(p.d);
    const r = afetadas(['backend/tests/test_a1.py'], ctx);
    assert.deepEqual(r.suites, ['backend-d', 'scripts']);
    assert.deepEqual(r.porque['backend-d'], [{ regra: 'falso', ficheiro: 'backend/tests/test_a1.py' }]);
    assert.deepEqual(afetadas(['backend/tests/test_a2.py'], ctx).suites, [...BACKEND, 'scripts']);
  } finally {
    p.limpa();
  }
});

test('o mapa e o manifesto inválidos dão um erro que diz o que corrigir', async () => {
  for (const [m, erro] of [
    [{ ...mapa(), versao: 1 }, /versao 2/],
    [{ ...mapa(), grupos: { backend: {} } }, /grupos é/],
    [{ ...mapa(), sempre: ['x'] }, /sempre é/],
    [{ ...mapa(), sempre: { inexistente: 'm' } }, /sempre com suítes que não estão no manifesto: inexistente/],
    [{ ...mapa(), grupos: { backend: { raiz: 'backend' } } }, /grupos do manifesto sem raiz no mapa: frontend/],
    [{ ...mapa(), catalogos: [{ ficheiros: ['x'] }] }, /catalogos é/],
    [{ ...mapa(), catalogos: [{ ficheiros: ['x'], leitores: ['README.md'] }] }, /o leitor README\.md não é um teste/],
  ]) {
    const p = criarProjeto({ mapa: m });
    try {
      await assert.rejects(preparar(p.d), erro);
    } finally {
      p.limpa();
    }
  }
});

test('CLI: --ficheiros e --base, com a regra e o ficheiro de cada suíte; uso errado sai 2', () =>
  com({ mapa: mapa({ catalogos: CATALOGOS }) }, async (_ctx, d) => {
    let out = '';
    assert.equal(await main(['--raiz', d, '--ficheiros', 'backend/tests/test_c1.py'], { escrever: (t) => (out += t), erro: () => {} }), 0);
    assert.match(out, /^backend-c {2}bloco do teste {2}backend\/tests\/test_c1\.py$/m);
    assert.match(out, /afetadas: 2 suítes, 1 ficheiros/);
    const git = (...a) => execFileSync('git', a, { cwd: d, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '.');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'base');
    writeFileSync(join(d, 'frontend', 'app', 'page.tsx'), 'export default 2\n');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-am', 'muda');
    out = '';
    assert.equal(await main(['--raiz', d, '--base', 'HEAD~1'], { escrever: (t) => (out += t), erro: () => {} }), 0);
    assert.match(out, /^tsc {2}grupo frontend {2}frontend\/app\/page\.tsx$/m);
    for (const a of [[], ['--base'], ['--base', 'x', '--ficheiros', 'y'], ['--outra']]) assert.equal(await main(a, { escrever: () => {}, erro: () => {} }), 2, a.join(' '));
    assert.equal(await main(['--raiz', d, '--base', 'nao-existe'], { escrever: () => {}, erro: () => {} }), 2);
  }));

test('referências a documentos: a pasta inteira com opções a seguir conta; um join com pedaços a seguir não (projeto anterior #478)', () => {
  assert.ok(referenciasDeDocs('subprocess.run(["git", "ls-files", "specs", "-z"])').has('specs'));
  assert.ok(!referenciasDeDocs("join(RAIZ, 'specs', '031-z', 'tasks.md')").has('specs'));
  assert.ok(referenciasDeDocs("join(RAIZ, 'specs', '031-z', 'tasks.md')").has('specs/031-z/tasks.md'));
  assert.ok(referenciasDeDocs('RAIZ / "docs" / "a.md"').has('docs/a.md'));
  assert.deepEqual([...referenciasDeDocs('os outros specs e docs')], []);
  assert.ok(referenciasDeDocs('ler("manuais/x.md")', { pastas: ['manuais'], ficheiros: [] }).has('manuais/x.md'), 'as pastas vêm do mapa');
});
