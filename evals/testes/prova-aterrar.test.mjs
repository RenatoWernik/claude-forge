// P26b: as peças do condutor da prova do `forge aterrar` (evals/prova-aterrar/prova-aterrar.mjs) que correm sem a stack do exemplo: a história do
// repositório, o oráculo da árvore e o oráculo fechado do mapa. O `go`, o --aplicar e o ticket pelo merge verificado correm no job prova-aterrar.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HISTORIA, MAPA, arvore, criaRepositorio, diferencas, oraculoDoMapa } from '../prova-aterrar/prova-aterrar.mjs';

const CLI = fileURLToPath(new URL('../../bin/forge.mjs', import.meta.url));
const pastas = [];
after(() => { for (const d of pastas) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
function tmp() { const d = mkdtempSync(join(tmpdir(), 'prova-aterrar-')); pastas.push(d); return d; }

// o mapa do exemplo, gerado pelo aterrar real (sem --aplicar), com uma casa vazia (o perfil neutro do responsável)
function mapaDoExemplo() {
  const d = tmp(), repo = join(d, 'calc'), casa = join(d, 'casa');
  mkdirSync(casa);
  assert.equal(criaRepositorio(repo), HISTORIA.length);
  const antes = arvore(repo);
  const r = spawnSync(process.execPath, [CLI, 'aterrar', repo], { cwd: d, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, HOME: casa, USERPROFILE: casa, FORGE_RESPONSAVEL: '' } });
  assert.equal(r.status, 0, r.stderr);
  return { repo, antes, depois: arvore(repo), texto: readFileSync(join(repo, MAPA), 'utf8') };
}

test('a história do exemplo: 5 commits, o último desfaz o anterior, e a árvore final não tem o rascunho', () => {
  const repo = join(tmp(), 'calc');
  criaRepositorio(repo);
  const log = spawnSync('git', ['log', '--format=%s'], { cwd: repo, encoding: 'utf8', windowsHide: true }).stdout.trim().split('\n');
  assert.equal(log.length, 5);
  assert.equal(log[0], 'Revert "calc: rascunho da Multiplica"');
  const ls = spawnSync('git', ['ls-files'], { cwd: repo, encoding: 'utf8', windowsHide: true }).stdout.trim().split('\n').sort();
  assert.deepEqual(ls, ['.github/workflows/ci.yml', '.gitignore', 'LEIAME.md', 'calc/calc.go', 'calc/calc_test.go', 'go.mod']);
});

test('critério 1: sem --aplicar, só o mapa muda na árvore e no estado do git, e o mapa do exemplo confere com o oráculo fechado', () => {
  const { antes, depois, texto } = mapaDoExemplo();
  assert.deepEqual(diferencas(antes, depois), [`+ ${MAPA}`]);
  assert.deepEqual(oraculoDoMapa(texto), []);
});

test('o oráculo do mapa reprova um conflito, outro perfil, o comando de teste em falta e o desfeito em falta', () => {
  const { texto } = mapaDoExemplo();
  const casos = [
    [texto.replace(/(## Conflitos[^\n]*\n\n)- nenhum/, '$1- o .githooks/pre-commit do projeto é diferente'), /nenhum conflito/],
    [texto.replace('perfil `go`', 'perfil `generico`'), /perfil go na raiz/],
    [texto.replace(/comando de teste do perfil: `[^`]+`/, 'comando de teste do perfil: por preencher (null)'), /comando de teste do perfil go/],
    [texto.replace(/^- [0-9a-f]+ Revert .*$/m, '- nenhum'), /commit desfeito/],
    [texto.replace('git log: 5 commit(s)', 'git log: 4 commit(s)'), /história lida/],
  ];
  for (const [t, re] of casos) {
    const p = oraculoDoMapa(t);
    assert.equal(p.length, 1, `um só problema esperado: ${p.join(' | ')}`);
    assert.match(p[0], re);
  }
});

test('diferencas: novo, mudou e saiu, ordenados', () => {
  assert.deepEqual(diferencas({ a: '1', b: '2', c: '3' }, { a: '1', b: 'x', d: '4' }), ['+ d', '- c', '~ b']);
});
