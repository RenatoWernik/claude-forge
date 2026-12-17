// P20b (4): o runner real dos adaptadores (correrBash: bash -c na raiz do projeto), com um adaptador FALSO do projeto (entrega/adaptadores/falso/)
// cujos comandos só escrevem ficheiros: nenhuma nuvem, nenhuma rede. Oráculo: o que os comandos escreveram (a ordem das fases, o ambiente que
// receberam, a pasta onde correram), o stdout do «atual» lido como a imagem anterior, e o registo da entrega.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bashDe, entregar } from '../entrega/entrega.mjs';

const PERFIL = { nome: 'x', entrega: { imagem: { dockerfile: 'Dockerfile', contexto: '.' }, saude: '/saude' } };
const anota = (fase) => `printf '%s|%s|%s|%s|%s\\n' ${fase} "$FORGE_ENTREGA_IMAGEM" "$FORGE_ENTREGA_DOCKERFILE" "$FORGE_ENTREGA_ANTERIOR" "$(basename "$(pwd)")" >> fases.log`;
function projeto(comandos) {
  const raiz = mkdtempSync(join(tmpdir(), 'p20b-bash-'));
  const d = join(raiz, 'entrega', 'adaptadores', 'falso');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'adaptador.json'), JSON.stringify({ versao: 1, nome: 'falso', descricao: 'teste', verificado: false, ativacao: 'ATIVA', oidc: false,
    precisa: { variaveis: ['APP'], segredos: [] }, imagem: 'registo.local/${APP}', comandos }));
  writeFileSync(join(d, 'passos.yml'), '');
  return { raiz, limpa: () => rmSync(raiz, { recursive: true, force: true }) };
}
const env = { ...process.env, ATIVA: '1', APP: 'App', GITHUB_SHA: 'c0ffee' };
const fases = (raiz) => readFileSync(join(raiz, 'fases.log'), 'utf8').trim().split('\n').map((l) => l.split('|'));

test('o bash real corre as fases na raiz do projeto, com o ambiente da entrega, e o stdout do atual é a imagem anterior', () => {
  const { raiz, limpa } = projeto({ atual: `${anota('atual')} && echo registo.local/app:velha`, construir: anota('construir'), publicar: anota('publicar'), verificar: anota('verificar'), reverter: anota('reverter') });
  try {
    const r = entregar({ raiz, perfil: PERFIL, pastaDoPerfil: 'api', adaptador: 'falso', env });
    assert.equal(r.codigo, 0, r.mensagem);
    const nome = raiz.split(/[\\/]/).pop();
    assert.deepEqual(fases(raiz), [
      ['atual', 'registo.local/app:c0ffee', 'api/Dockerfile', '', nome],
      ['construir', 'registo.local/app:c0ffee', 'api/Dockerfile', 'registo.local/app:velha', nome],
      ['publicar', 'registo.local/app:c0ffee', 'api/Dockerfile', 'registo.local/app:velha', nome],
      ['verificar', 'registo.local/app:c0ffee', 'api/Dockerfile', 'registo.local/app:velha', nome],
    ]);
    assert.equal(JSON.parse(readFileSync(r.registo, 'utf8')).anterior, 'registo.local/app:velha');
  } finally { limpa(); }
});

test('um código de saída ≠ 0 do bash real na verificação leva ao reverter e ao registo «revertido»', () => {
  const { raiz, limpa } = projeto({ atual: 'echo registo.local/app:velha', construir: anota('construir'), publicar: anota('publicar'), verificar: `${anota('verificar')} && [ "$FORGE_ENTREGA_IMAGEM" = "$FORGE_ENTREGA_ANTERIOR" ]`, reverter: anota('reverter') });
  try {
    const r = entregar({ raiz, perfil: PERFIL, adaptador: 'falso', env });
    assert.equal(r.codigo, 1);
    assert.deepEqual(fases(raiz).map((f) => f[0]), ['construir', 'publicar', 'verificar', 'reverter', 'verificar']);
    assert.equal(JSON.parse(readFileSync(r.registo, 'utf8')).resultado, 'revertido');
  } finally { limpa(); }
});

test('o bash escolhido: FORGE_ENTREGA_BASH manda; no Windows, o do Git ao lado do git do PATH (nunca o do WSL); fora dele, o do PATH', () => {
  assert.equal(bashDe({ FORGE_ENTREGA_BASH: '/opt/bash' }, 'win32'), '/opt/bash');
  assert.equal(bashDe({ PATH: '/usr/bin' }, 'linux'), 'bash');
  const d = mkdtempSync(join(tmpdir(), 'p20b-git-'));
  try {
    mkdirSync(join(d, 'cmd')); mkdirSync(join(d, 'bin'));
    writeFileSync(join(d, 'cmd', 'git.exe'), ''); writeFileSync(join(d, 'bin', 'bash.exe'), '');
    assert.equal(bashDe({ PATH: `C:\\Windows\\System32;${join(d, 'cmd')}` }, 'win32'), join(d, 'cmd', '..', 'bin', 'bash.exe'));
    assert.equal(bashDe({ PATH: 'C:\\Windows\\System32' }, 'win32'), 'bash');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
