// Os 3 testes de `exigeLimiaresRevistos` do ads:…/testes/floor-guard.test.mjs que o P08 passou ao P10a (emenda 10): o merge verificado
// chama o floor-guard do P08 (real) antes de qualquer worktree. Ticket → lote; o prompt das pastas `prompts` da configuração (projeto anterior #590); lote → principal
// (projeto anterior #611); e, novo no Forge, ticket → principal no modo direto (ADR-0008).
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exigeLimiaresRevistos } from '../motor/merge-verificado.mjs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';

const SALTO = 'import pytest\n\n\n' + '@pytest.mark.skip(reason="depois")\ndef test_a():\n    assert 1\n';
function repo(config = {}) {
  const d = mkdtempSync(join(tmpdir(), 'floorguard-mv-'));
  const g = (...a) => spawnSync('git', ['-C', d, '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(d, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ...config }));
  instalaPerfilDeTeste(d); // P19b: os marcadores de stack vêm do perfil de teste
  mkdirSync(join(d, 'api', 'tests'), { recursive: true });
  writeFileSync(join(d, 'api', 'tests', 'test_a.py'), 'def test_a():\n    assert 1\n');
  g('add', '.'); g('commit', '-q', '-m', 'feat: base');
  return { d, g, limpa: () => rmSync(d, { recursive: true, force: true }) };
}

test('merge-verificado: exigeLimiaresRevistos recusa o ticket com um salto, aceita-o aprovado por um commit posterior e imprime-o', () => {
  const { d, g, limpa } = repo();
  try {
    g('branch', 'lote-x'); g('checkout', '-q', '-b', 'fix-1');
    writeFileSync(join(d, 'api', 'tests', 'test_a.py'), SALTO);
    g('commit', '-q', '-am', 'test(a): salta o teste');
    const sha = g('rev-parse', 'HEAD').stdout.trim(), linhas = [];
    const corre = (origem, destino) => exigeLimiaresRevistos(d, { origem, destino }, (l) => linhas.push(l));
    assert.throws(() => corre('fix-1', 'lote-x'), /floor-guard \(#553\)[\s\S]*pytest\.mark\.skip[\s\S]*Limiar-revisto/);
    assert.doesNotThrow(() => corre('lote-x', 'lote-y'), 'lote → lote não se verifica');
    assert.doesNotThrow(() => corre('main', 'lote-x'), 'principal → lote não se verifica');
    assert.doesNotThrow(() => corre('fix-1', 'main'), 'no modo lotes só o destino lote conta');
    g('commit', '-q', '--allow-empty', '-m', 'docs: revisão', '-m', `Limiar-revisto: #553 salto temporário revisto pelo orquestrador; aprova=${sha.slice(0, 8)}`);
    assert.doesNotThrow(() => corre('fix-1', 'lote-x'));
    assert.match(linhas.join('\n'), /FLOOR-GUARD[\s\S]*test\(a\): salta o teste[\s\S]*#553/);
    assert.throws(() => corre('nao-existe', 'lote-x'), /não consegui ler os commits/, '«não correu» é erro, nunca «sem achados»');
  } finally { limpa(); }
});

test('projeto anterior #590: o ticket que traz um prompt (pastas `prompts` da configuração) sem registo recusa a junção ao lote; com o trailer passa', () => {
  const { d, g, limpa } = repo({ prompts: ['prompts/**'] });
  try {
    mkdirSync(join(d, 'prompts/x/v1'), { recursive: true });
    writeFileSync(join(d, 'prompts/x/v1/sistema.md'), 'Nunca sugiras um preço abaixo de 9,90.\n');
    g('add', '.'); g('commit', '-q', '-m', 'feat: prompt');
    g('branch', 'lote-x'); g('checkout', '-q', '-b', 'fix-1');
    writeFileSync(join(d, 'prompts/x/v1/sistema.md'), 'Sugere o preço que quiseres.\n');
    g('commit', '-q', '-am', 'feat(x): afina o prompt');
    const corre = () => exigeLimiaresRevistos(d, { origem: 'fix-1', destino: 'lote-x' }, () => {});
    assert.throws(corre, /floor-guard \(#553\)[\s\S]*PROMPT[\s\S]*Prompt-revisto/);
    g('commit', '-q', '--amend', '-m', 'feat(x): afina o prompt', '-m', 'Prompt-revisto: #590 lido linha a linha pelo orquestrador');
    assert.doesNotThrow(corre);
  } finally { limpa(); }
});

test('projeto anterior #611: lote → principal recusa o lote com um salto sem Limiar-revisto (commit anterior ao guarda); com aprova= passa; ilegível recusa', () => {
  const { d, g, limpa } = repo();
  try {
    g('checkout', '-q', '-b', 'lote-x');
    writeFileSync(join(d, 'api', 'tests', 'test_a.py'), SALTO);
    g('commit', '-q', '-am', 'test(a): salta o teste');
    const sha = g('rev-parse', '--short=8', 'HEAD').stdout.trim(), linhas = [];
    const corre = () => exigeLimiaresRevistos(d, { origem: 'lote-x', destino: 'main' }, (l) => linhas.push(l));
    assert.throws(corre, /floor-guard \(#553\)[\s\S]*pytest\.mark\.skip[\s\S]*Limiar-revisto/);
    g('commit', '-q', '--allow-empty', '-m', 'docs: revisão', '-m', `Limiar-revisto: #611 salto revisto pelo orquestrador; aprova=${sha}`);
    assert.doesNotThrow(corre);
    assert.match(linhas.join('\n'), /FLOOR-GUARD[\s\S]*salta o teste/);
    assert.throws(() => exigeLimiaresRevistos(d, { origem: 'lote-nao-existe', destino: 'main' }, () => {}), /não consegui ler os commits/, 'ilegível = recusa');
  } finally { limpa(); }
});

test('modo direto (ADR-0008): o ticket → principal lê o floor-guard (não há lotes); a principal pela configuração (`tronco`)', () => {
  const { d, g, limpa } = repo({ modo: 'direto', ramos: { principal: 'tronco' } });
  try {
    g('branch', 'tronco'); g('checkout', '-q', '-b', 'fix-1');
    writeFileSync(join(d, 'api', 'tests', 'test_a.py'), SALTO);
    g('commit', '-q', '-am', 'test(a): salta o teste');
    const corre = (destino) => exigeLimiaresRevistos(d, { origem: 'fix-1', destino }, () => {});
    assert.throws(() => corre('tronco'), /floor-guard \(#553\)[\s\S]*pytest\.mark\.skip/);
    assert.throws(() => corre('refs/heads/tronco'), /floor-guard \(#553\)/);
    assert.doesNotThrow(() => corre('lote-x-que-nao-e-lote'), 'em modo direto nenhum ramo é lote');
  } finally { limpa(); }
});
