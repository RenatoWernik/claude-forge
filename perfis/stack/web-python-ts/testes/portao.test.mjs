// Corpus das regras do portão do perfil web-python-ts (portao.mjs; porta dos casos «docker run de Postgres» e «#483» do portao-original.test.mjs do
// projeto anterior, e da regra 2 das fronteiras). Os comandos passam pelo avaliador do núcleo (nucleo/portao/portao.mjs, ranhura «perfil»), como no uso real.
// Mudança de caso face ao projeto anterior: um nome de contentor com «-teste-» que lá passava (o padrão do projeto anterior era só o seu prefixo) barra aqui, porque
// no Forge os contentores de teste chamam-se <prefixo>-teste-<slug>: um nome *-teste-* está na lista dos barrados; o que passa não tem «-teste-».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { avalia } from '../../../../nucleo/portao/portao.mjs';
import { REGRAS, fronteiras } from '../portao.mjs';

const CONFIG = { perfil: 'web-python-ts', prefixoLote: 'lote-', principal: 'main', orquestrador: 'orquestrador' };
const barra = (command, nome) => avalia({ tool_name: 'Bash', tool_input: { command } }, { raiz: tmpdir(), config: CONFIG, perfil: REGRAS }).some((x) => x.nome === nome);

test('regra 1: docker run/create de uma imagem do banco é barrado (também embrulhado); o compose e outros docker passam; texto que só fala disso passa', () => {
  for (const c of [
    'docker run -d --name p13c6-pg -e POSTGRES_PASSWORD=x -p 54400:5432 pgvector/pgvector:pg17',
    'docker run --rm --tmpfs /var/lib/postgresql/data postgres:17 -c max_connections=300',
    'docker.exe container run -d pgvector/pgvector:pg17',
    'cd api; docker run -d postgres',
    'docker create postgres:17',
    'cmd /c "docker run -d pgvector/pgvector:pg17"',
    "bash -c 'docker run --rm postgres:17 --version'",
    'Write-Output "a criar"; docker run -d postgres:17',
  ]) assert.ok(barra(c, 'contentor-de-testes-a-mao'), c);
  for (const c of [
    'docker compose -p proj-teste-x --profile teste up -d --wait banco-teste',
    'docker exec proj-teste-x psql -U app -tAc "show max_connections"',
    'docker ps', 'docker rm -f p13c6-pg', 'docker run --rm hello-world',
    'Add-Content .checkpoints/x.md "- teste: docker run --rm postgres:17 --version foi barrado"',
    'echo "docker run postgres"',
    'git commit -m "fix: o docker run de postgres e o git push barrados"',
  ]) assert.ok(!barra(c, 'contentor-de-testes-a-mao'), c);
});

test('#483: docker rm de um contentor de teste sem -v é barrado (flags juntas, embrulhado); com -v/--volumes, outros nomes, o compose e texto passam', () => {
  for (const c of [
    'docker rm -f proj-teste-p13-2-08', 'docker container rm -f proj-teste-x', 'docker.exe rm --force p13-c3-pg', 'docker rm merge-c2-pg',
    'docker rm -f proj-teste-a proj-teste-b', 'powershell -NoProfile -Command "docker rm -f crit-x-pg"', "bash -c 'docker rm -f proj-teste-x'",
    'docker stop proj-teste-x && docker rm proj-teste-x', '& docker rm -f crit-f207r3-pg', 'docker rm -f app-postgres-teste-x',
  ]) {
    assert.ok(barra(c, 'rm-de-contentor-de-teste-sem-volumes'), c);
    assert.match(avalia({ tool_name: 'PowerShell', tool_input: { command: c } }, { raiz: tmpdir(), config: CONFIG, perfil: REGRAS }).map((x) => x.msg).join('\n'), /docker rm -f -v/, c);
  }
  for (const c of [
    'docker rm -f -v proj-teste-p13-2-08', 'docker rm -fv crit-x-pg', 'docker rm -vf crit-x-pg', 'docker rm --force --volumes crit-f108r7-pg', 'docker container rm -f -v proj-teste-x',
    '& docker rm -f -v crit-f218-pg', 'docker rm -v proj-teste-a proj-teste-b',
    'docker rm -f app-postgres', 'docker rm -f design-db', 'docker rm $nome',
    'docker compose -p proj-teste-x -f compose.yml --profile teste rm -s -f banco-teste',
    'docker compose -p proj-teste-x --profile teste down', 'docker ps -a --filter name=proj-teste-', 'docker logs proj-teste-x', 'docker network rm proj-teste-x_default',
    'Add-Content x.md "- docker rm -f proj-teste-x sem -v"', 'echo "docker rm -f crit-x-pg"',
  ]) assert.ok(!barra(c, 'rm-de-contentor-de-teste-sem-volumes'), c);
});

test('regra 2: a fronteira só corre no git push e barra com as violações do fronteiras.py (saída 5); ferramenta ausente ou saída 0 não barram', () => {
  const regra = REGRAS.find((r) => r.nome === 'fronteira-de-importacao');
  assert.equal(regra.push, true);
  const d = mkdtempSync(join(tmpdir(), 'portao-fronteiras-'));
  try {
    mkdirSync(join(d, 'backend', 'app', 'negocios'), { recursive: true });
    writeFileSync(join(d, 'backend', 'app', 'negocios', 'perfil.py'), 'from app.clientes.escrita import Cliente\n');
    writeFileSync(join(d, 'fronteiras.json'), JSON.stringify({ versao: 1, regras: [{ alvo: 'app.clientes.escrita', permitidos: [], porque: 'p', como_corrigir: 'c' }] }));
    // o script real do perfil, com as regras do teste (o modelo vem vazio)
    const real = fronteiras(d, { correr: (py, a, o) => spawnSync(py, [...a, '--regras', join(d, 'fronteiras.json')], { ...o, windowsHide: true }) });
    assert.match(real ?? '', /app\/negocios\/perfil\.py:1 importa app\.clientes\.escrita/);
    assert.equal(fronteiras(d, { python: 'python-que-nao-existe-forge' }), null);
    assert.equal(fronteiras(d), null); // o modelo do perfil, sem regras: limpo
    const ctx = { raiz: d };
    assert.equal(regra.testaTudo('git push', ctx), null);
    assert.match(regra.msg('FRONTEIRA: x'), /fronteira de importação quebrada[\s\S]*FRONTEIRA: x/);
    // pelo avaliador do núcleo: um comando que não é push nem chega a correr a regra
    assert.ok(!avalia({ tool_name: 'Bash', tool_input: { command: 'git status' } }, { raiz: d, config: CONFIG, perfil: [{ ...regra, testaTudo: () => 'X' }] }).length);
    assert.ok(avalia({ tool_name: 'Bash', tool_input: { command: 'git push origin p19' } }, { raiz: d, config: CONFIG, perfil: [{ ...regra, testaTudo: () => 'X' }] }).some((x) => x.nome === 'fronteira-de-importacao'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});
