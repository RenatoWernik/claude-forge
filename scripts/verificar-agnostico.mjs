#!/usr/bin/env node
// Verificador agnóstico (P19b, ADR-0020 decisão 1): o núcleo do Forge nunca nomeia uma linguagem, um executor de testes, um gestor de pacotes,
// um lockfile, um framework nem um serviço de um perfil de stack. O que é da stack vive nos perfis (perfis/stack/<nome>/perfil.json).
//
//   node scripts/verificar-agnostico.mjs [--raiz <dir>] [--base <ref>]
//   node scripts/verificar-agnostico.mjs [--raiz <dir>] --forma        (escreve em stdout a forma canónica da lista de pendentes)
//
// Âmbito: os ficheiros versionados e os novos não ignorados em nucleo/ (sem nucleo/testes/), bin/, modelos/ e skills/. Uma linha com um termo
// da lista fechada abaixo é um achado, salvo se a lista de pendentes (scripts/agnostico-pendentes.json) o admite.
// Exceções fechadas (ADR-0020): o Node, o runtime do Forge (ADR-0003), e com ele o JavaScript e os ficheiros .js/.mjs/.cjs; `node --test` e o TAP
// (as suítes do próprio Forge); git/gh; Docker/compose (o mecanismo dos serviços). Nenhuma delas está na lista; nenhum outro termo sai dela por exceção.
// Material de terceiros (decisão do orquestrador, 09/12, issues-48h): o texto de terceiros copiado tal e qual não é o núcleo a nomear uma stack.
// Fica fora do âmbito só a pasta que leva a sua licença (LICENSE, LICENCE ou COPYING; a mesma regra do verificar-notice) E está na primeira coluna
// da tabela da secção «## Material de terceiros incluído» do NOTICE.md. Um caminho citado noutro sítio do NOTICE (o texto que lista as partes
// adaptadas no núcleo) não sai; uma pasta com licença que o NOTICE não lista também não.
//
// A lista de pendentes só encolhe: uma entrada { ficheiro, termo, n, pacote } admite exatamente n linhas desse ficheiro com esse termo, até o pacote
// (P19a, P19b, P19c, P21) as tirar. Mais linhas do que n = achado; menos = a entrada tem de baixar (a lista nunca fica folgada). Uma entrada nova ou
// que cresce é uma lista de exceções que cresce: com --base <ref>, cada commit de <ref>..HEAD que a faz crescer precisa da linha
// `Limiar-revisto: #<issue> <motivo>` (o floor-guard do portão conhece este ficheiro). Sem o ficheiro na base, a lista da cabeça é a linha de base.
//
// Saída: 0 limpo; 1 achados, entrada folgada ou lista que cresceu sem o trailer; 2 uso errado, repositório ilegível ou lista mal formada.
// Um falso positivo corrige-se no termo, com o caso no corpus do teste; nunca com uma exceção por ficheiro.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { avaliaFloorGuard, lerCommits, relatorioFloorGuard, trailerRevisto } from '../nucleo/portao/floor-guard.mjs';
import { pastasDeTerceiros } from './verificar-notice.mjs';

export const PENDENTES = 'scripts/agnostico-pendentes.json';
export const PACOTES = ['P19a', 'P19b', 'P19c', 'P21'];
export const AMBITO = /^(?:nucleo\/(?!testes\/)|bin\/|modelos\/|skills\/)/;

// Fronteiras Unicode: `web-python-ts` conta (o hífen é fronteira), `expressão` não é `express`. Uma extensão (`ext`) só conta colada a um nome
// (`x.py`, `*.py`, `\.py` numa expressão regular), nunca depois de `...` (`...cs` é um spread). `cru`: sem fronteiras (padrões de expressões regulares).
const B = String.raw`[\p{L}\p{N}_]`;
const p = (palavras, ext, cru) => new RegExp([
  palavras && `(?<!${B})(?:${palavras})(?!${B})`,
  ext && String.raw`(?<=[\p{L}\p{N}_*\])\\-])\.(?:${ext})(?!${B})`,
  cru,
].filter(Boolean).join('|'), 'iu');
// Lista fechada: cada termo com o sítio para onde vai o que ele nomeia.
const PERFIL = 'declare-o no perfil de stack (perfis/stack/<nome>/perfil.json, ADR-0020)';
export const TERMOS = [
  // linguagens
  { id: 'python', re: p(String.raw`python[0-9.]*|__pycache__|pythonpath`, 'pyi?'), em_vez: PERFIL },
  { id: 'typescript', re: p(String.raw`typescript|tsconfig|tsc|ts-node|@ts-(?:ignore|nocheck|expect-error)`, 'tsx?', String.raw`\[jt\]s`), em_vez: PERFIL },
  { id: 'jvm', re: p(String.raw`java|kotlin|jvm`, 'java|kts?'), em_vez: PERFIL },
  { id: 'go', re: p(String.raw`golang|go\.(?:mod|sum|work)|go (?:test|build|mod|get|vet|run)`, 'go'), em_vez: PERFIL },
  { id: 'rust', re: p('rust|cargo', 'rs'), em_vez: PERFIL },
  { id: 'dotnet', re: p(String.raw`dotnet|csharp|c#|nuget|xunit|nunit|mstest`, 'cs|csproj|fsproj|sln|slnx'), em_vez: PERFIL },
  { id: 'ruby', re: p(String.raw`ruby|gemfile|rspec|minitest|bundler|bundle exec|rake|rails`, 'rb'), em_vez: PERFIL },
  { id: 'php', re: p(String.raw`php|phpunit|composer|laravel|symfony`), em_vez: PERFIL },
  { id: 'dart', re: p(String.raw`dart|flutter|pubspec`), em_vez: PERFIL },
  { id: 'elixir', re: p(String.raw`elixir|erlang|mix\.(?:exs|lock)|mix (?:test|deps)`), em_vez: PERFIL },
  // executores de testes
  { id: 'pytest', re: p(String.raw`pytest|pytestmark|conftest`), em_vez: PERFIL },
  { id: 'unittest', re: p('unittest'), em_vez: PERFIL },
  { id: 'playwright', re: p('playwright'), em_vez: PERFIL },
  { id: 'vitest', re: p('vitest'), em_vez: PERFIL },
  { id: 'jest', re: p('jest'), em_vez: PERFIL },
  { id: 'mocha', re: p('mocha'), em_vez: PERFIL },
  { id: 'cypress', re: p('cypress'), em_vez: PERFIL },
  { id: 'junit', re: p('junit'), em_vez: PERFIL },
  // gestores de pacotes, manifestos, lockfiles e pastas de dependências
  { id: 'npm', re: p(String.raw`npm|npx|package-lock\.json|npm-shrinkwrap\.json`), em_vez: PERFIL },
  { id: 'pnpm', re: p(String.raw`pnpm|pnpm-lock\.yaml|pnpm-workspace\.yaml`), em_vez: PERFIL },
  { id: 'yarn', re: p(String.raw`yarn|yarn\.lock`), em_vez: PERFIL },
  { id: 'bun', re: p(String.raw`bunx?|bun\.lockb?`), em_vez: PERFIL },
  { id: 'pip', re: p(String.raw`pip[x3]?|pipenv|pipfile|requirements[\w.*-]*`), em_vez: PERFIL },
  { id: 'uv', re: p(String.raw`uv|uv\.lock`), em_vez: PERFIL },
  { id: 'poetry', re: p(String.raw`poetry|poetry\.lock`), em_vez: PERFIL },
  { id: 'conda', re: p('conda'), em_vez: PERFIL },
  { id: 'maven', re: p(String.raw`maven|mvnw?|pom\.xml`), em_vez: PERFIL },
  { id: 'gradle', re: p(String.raw`gradlew?|build\.gradle|settings\.gradle|gradle\.lockfile`), em_vez: PERFIL },
  { id: 'package.json', re: p(String.raw`package\.json`), em_vez: PERFIL },
  { id: 'pyproject', re: p(String.raw`pyproject|setup\.py|setup\.cfg`), em_vez: PERFIL },
  { id: 'node_modules', re: p('node_modules'), em_vez: PERFIL },
  { id: 'venv', re: p(String.raw`\.venv|venv|virtualenv|site-packages`), em_vez: PERFIL },
  // frameworks e bibliotecas
  { id: 'django', re: p('django'), em_vez: PERFIL },
  { id: 'flask', re: p('flask'), em_vez: PERFIL },
  { id: 'fastapi', re: p(String.raw`fastapi|uvicorn|gunicorn`), em_vez: PERFIL },
  { id: 'nextjs', re: p(String.raw`next\.js|nextjs|next (?:build|dev|start)`), em_vez: PERFIL },
  { id: 'react', re: p('react', 'jsx'), em_vez: PERFIL },
  { id: 'vue', re: p(String.raw`vue|svelte|@angular`), em_vez: PERFIL },
  { id: 'prisma', re: p('prisma'), em_vez: PERFIL },
  { id: 'sqlalchemy', re: p(String.raw`sqlalchemy|alembic`), em_vez: PERFIL },
  { id: 'spring', re: p(String.raw`spring[- ]boot|springframework`), em_vez: PERFIL },
  // linters, verificadores de tipos e marcadores de supressão
  { id: 'eslint', re: p(String.raw`eslint|prettier|biome`), em_vez: PERFIL },
  { id: 'linters-python', re: p(String.raw`ruff|mypy|pyright|pylint|flake8|isort|noqa|nosec|coveragerc`), em_vez: PERFIL },
  { id: 'cobertura-js', re: p(String.raw`istanbul|c8|nyc`), em_vez: PERFIL },
  // serviços dos perfis
  { id: 'postgres', re: p(String.raw`postgres(?:ql)?|pgvector|psql|pg_dump|pg_restore`), em_vez: PERFIL },
  { id: 'mysql', re: p(String.raw`mysql|mariadb`), em_vez: PERFIL },
  { id: 'sqlite', re: p('sqlite3?'), em_vez: PERFIL },
  { id: 'redis', re: p('redis'), em_vez: PERFIL },
  { id: 'mongodb', re: p(String.raw`mongo(?:db)?`), em_vez: PERFIL },
  { id: 'vercel', re: p(String.raw`vercel(?:_[a-z0-9_]+)?`), em_vez: PERFIL },
];

export function verificarTexto(texto) {
  const achados = [];
  texto.split(/\r?\n/).forEach((linha, i) => {
    for (const t of TERMOS) if (t.re.test(linha)) achados.push({ linha: i + 1, termo: t.id });
  });
  return achados;
}

const git = (raiz, args, opcoes = {}) => execFileSync('git', args, { cwd: raiz, encoding: 'buffer', maxBuffer: 1 << 30, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...opcoes });

// As pastas de terceiros declaradas: com a licença própria (pastasDeTerceiros) e na 1.ª coluna da tabela de «## Material de terceiros incluído»
export function pastasDeTerceirosDeclaradas(ficheiros, notice) {
  const seccao = /^##\s+Material de terceiros incluído\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(String(notice ?? '').replace(/\r\n/g, '\n'))?.[1] ?? '';
  const listadas = new Set([...seccao.matchAll(/^\|\s*`([^`\n]+\/)`\s*\|/gm)].map((r) => r[1]));
  return pastasDeTerceiros(ficheiros).filter((p) => listadas.has(p));
}

// → [{ onde, linha, termo }] de todo o âmbito, sem o material de terceiros declarado no NOTICE.md
export function verificarRepositorio(raiz) {
  const nomes = git(raiz, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).toString('utf8').split('\0').filter(Boolean);
  let notice = '';
  try { notice = readFileSync(join(raiz, 'NOTICE.md'), 'utf8'); } catch { /* sem NOTICE.md: nenhuma pasta de terceiros sai */ }
  const terceiros = pastasDeTerceirosDeclaradas(nomes, notice);
  const achados = [];
  for (const nome of [...new Set(nomes)].filter((n) => AMBITO.test(n) && !terceiros.some((p) => n.startsWith(p))).sort()) {
    let buf;
    try { buf = readFileSync(join(raiz, nome)); } catch { continue; } // apagado na cópia de trabalho
    if (buf.subarray(0, 8000).includes(0)) continue; // binário
    for (const a of verificarTexto(buf.toString('utf8'))) achados.push({ onde: nome, ...a });
  }
  return achados;
}

export class ListaMalFormada extends Error {}
const chave = (e) => `${e.ficheiro}\0${e.termo}`;
export const formaCanonica = (pendentes) => {
  const linhas = [...pendentes].sort((a, b) => (a.ficheiro === b.ficheiro ? (a.termo < b.termo ? -1 : 1) : a.ficheiro < b.ficheiro ? -1 : 1))
    .map((e) => `    ${JSON.stringify({ ficheiro: e.ficheiro, termo: e.termo, n: e.n, pacote: e.pacote })}`);
  return `{\n  "versao": 1,\n  "pendentes": [\n${linhas.join(',\n')}${linhas.length ? '\n' : ''}  ]\n}\n`;
};

// O texto da lista → as entradas; mal formada lança ListaMalFormada (saída 2). `canonica: true` exige também a forma canónica (uma entrada por
// linha, ordenada), que é a que o floor-guard lê linha a linha.
export function lerPendentes(texto, { canonica = true } = {}) {
  let j;
  try { j = JSON.parse(String(texto).replace(/^﻿/, '')); } catch (e) { throw new ListaMalFormada(`${PENDENTES} não é JSON (${e.message})`); }
  if (j?.versao !== 1 || !Array.isArray(j.pendentes)) throw new ListaMalFormada(`${PENDENTES}: precisa de { "versao": 1, "pendentes": [...] }`);
  const ids = new Set(TERMOS.map((t) => t.id)), vistas = new Set();
  for (const e of j.pendentes) {
    const onde = JSON.stringify(e);
    if (!e || typeof e.ficheiro !== 'string' || !AMBITO.test(e.ficheiro)) throw new ListaMalFormada(`${PENDENTES}: ${onde}: «ficheiro» tem de ser um caminho do âmbito (nucleo/ sem nucleo/testes/, bin/, modelos/, skills/)`);
    if (!ids.has(e.termo)) throw new ListaMalFormada(`${PENDENTES}: ${onde}: «termo» tem de ser um id da lista fechada`);
    if (!Number.isInteger(e.n) || e.n < 1) throw new ListaMalFormada(`${PENDENTES}: ${onde}: «n» tem de ser um inteiro ≥ 1 (as linhas admitidas)`);
    if (!PACOTES.includes(e.pacote)) throw new ListaMalFormada(`${PENDENTES}: ${onde}: «pacote» tem de ser o pacote que tira a entrada (${PACOTES.join(', ')})`);
    if (Object.keys(e).some((k) => !['ficheiro', 'termo', 'n', 'pacote'].includes(k))) throw new ListaMalFormada(`${PENDENTES}: ${onde}: só os campos ficheiro, termo, n e pacote`);
    if (vistas.has(chave(e))) throw new ListaMalFormada(`${PENDENTES}: ${onde}: entrada repetida`);
    vistas.add(chave(e));
  }
  if (canonica && String(texto).replace(/^﻿/, '').replace(/\r\n/g, '\n') !== formaCanonica(j.pendentes)) {
    throw new ListaMalFormada(`${PENDENTES} não está na forma canónica (uma entrada por linha, ordenada por ficheiro e termo): node scripts/verificar-agnostico.mjs --forma > ${PENDENTES}`);
  }
  return j.pendentes;
}

// achados × pendentes → { fora: achados não admitidos, folgadas: entradas com n acima do que existe }
export function confrontar(achados, pendentes) {
  const porChave = new Map();
  for (const a of achados) { const k = `${a.onde}\0${a.termo}`; if (!porChave.has(k)) porChave.set(k, []); porChave.get(k).push(a); }
  const admitidas = new Map(pendentes.map((e) => [chave(e), e]));
  const fora = [], folgadas = [];
  for (const [k, as] of porChave) if (as.length > (admitidas.get(k)?.n ?? 0)) fora.push(...as);
  for (const e of pendentes) { const n = porChave.get(chave(e))?.length ?? 0; if (n < e.n) folgadas.push({ ...e, existem: n }); }
  return { fora, folgadas };
}

// As entradas da cabeça que são novas ou cresceram em relação à base
export const cresceram = (base, cabeca) => {
  const b = new Map(base.map((e) => [chave(e), e.n]));
  return cabeca.filter((e) => e.n > (b.get(chave(e)) ?? 0));
};

// --base: a lista da base; null se a base não a tem (a cabeça é a linha de base)
function pendentesDaBase(raiz, ref) {
  let texto;
  try { texto = git(raiz, ['show', `${ref}:${PENDENTES}`]).toString('utf8'); } catch (e) {
    const err = String(e.stderr ?? e.message);
    if (/does not exist in|exists on disk, but not in|path .* does not exist/i.test(err)) return null;
    throw new Error(`não li ${ref}:${PENDENTES} (${err.trim().split('\n')[0]})`);
  }
  return lerPendentes(texto, { canonica: false });
}

// Os commits de junção de <base>..HEAD que fazem a lista crescer eles próprios (o PLANO §6.4: o que um pacote tardio nomeia entra «nesse commit de
// junção», com o trailer): as entradas com mais linhas do que em QUALQUER dos pais. O que veio de um dos lados já foi julgado nos commits desse lado.
function juncoesQueCrescem(raiz, base) {
  const ler = (ref) => { try { return lerPendentes(git(raiz, ['show', `${ref}:${PENDENTES}`]).toString('utf8'), { canonica: false }); } catch (e) { if (e instanceof ListaMalFormada) throw e; return null; } };
  const out = git(raiz, ['log', '--merges', '--full-history', '--format=%x01%H%x02%P%x02%B', `${base}..HEAD`, '--', PENDENTES]).toString('utf8');
  const r = [];
  for (const bloco of out.split('\x01').filter(Boolean)) {
    const [sha, pais, mensagem] = bloco.split('\x02'), daJuncao = ler(sha);
    const dosPais = pais.trim().split(/\s+/).map(ler);
    if (!daJuncao || dosPais.some((p) => !p)) continue; // um pai sem a lista: a lista entra por aí (linha de base)
    const maxPais = new Map();
    for (const e of dosPais.flat()) maxPais.set(chave(e), Math.max(maxPais.get(chave(e)) ?? 0, e.n));
    const novas = daJuncao.filter((e) => e.n > (maxPais.get(chave(e)) ?? 0));
    if (novas.length) r.push({ sha, mensagem, assunto: mensagem.split(/\r?\n/)[0], achados: novas.map((e) => ({ regra: 'ALLOWLIST', ficheiro: PENDENTES, linha: JSON.stringify(e), motivo: 'a junção fez crescer a lista de pendentes' })) });
  }
  return r;
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd(), base = null, forma = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else if (argv[i] === '--base' && argv[i + 1]) base = argv[++i];
    else if (argv[i] === '--forma') forma = true;
    else {
      erro(`uso: verificar-agnostico.mjs [--raiz <dir>] [--base <ref>] | [--raiz <dir>] --forma\nargumento desconhecido ou sem valor: ${argv[i]}\n`);
      return 2;
    }
  }
  let achados, pendentes, novas = [];
  try {
    raiz = git(raiz, ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    pendentes = lerPendentes(readFileSync(join(raiz, PENDENTES), 'utf8'), { canonica: !forma });
    if (forma) { escrever(formaCanonica(pendentes)); return 0; }
    achados = verificarRepositorio(raiz);
    if (base) {
      git(raiz, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
      const daBase = pendentesDaBase(raiz, base);
      if (daBase) novas = cresceram(daBase, pendentes);
    }
  } catch (e) {
    erro(`verificar-agnostico: ${e instanceof ListaMalFormada ? e.message : `não consegui ler o repositório ou a lista (${String(e.stderr || e.message).trim().split('\n')[0]})`}\n`);
    return 2;
  }
  const { fora, folgadas } = confrontar(achados, pendentes);
  const porTermo = Object.fromEntries(TERMOS.map((t) => [t.id, t.em_vez]));
  let codigo = 0;
  for (const a of fora) escrever(`${a.onde}:${a.linha}: ${a.termo} (em vez disto: ${porTermo[a.termo]})\n`);
  if (fora.length) { erro(`verificar-agnostico: ${fora.length} linha(s) do núcleo nomeiam uma stack. O núcleo nunca nomeia uma linguagem (ADR-0020).\n`); codigo = 1; }
  for (const e of folgadas) escrever(`${PENDENTES}: ${e.ficheiro} ${e.termo} admite ${e.n}, existem ${e.existem}: a lista só encolhe, baixe a entrada para ${e.existem}${e.existem ? '' : ' (apague-a)'}\n`);
  if (folgadas.length) codigo = 1;
  if (novas.length) {
    let commits;
    try { commits = lerCommits(raiz, [`${base}..HEAD`, '--', PENDENTES]); } catch (e) { erro(`verificar-agnostico: ${e.message}\n`); return 2; }
    let juncoes;
    try { juncoes = juncoesQueCrescem(raiz, base); } catch (e) { erro(`verificar-agnostico: ${e.message}\n`); return 2; }
    const fg = avaliaFloorGuard(commits, {});
    const semTrailer = [...fg.barrados.filter((c) => c.achados.some((a) => a.ficheiro === PENDENTES)), ...juncoes.filter((j) => !trailerRevisto(j.mensagem))];
    if (semTrailer.length || ![...commits, ...juncoes].some((c) => trailerRevisto(c.mensagem))) {
      escrever(`${PENDENTES}: a lista cresceu desde ${base} (${novas.map((e) => `${e.ficheiro} ${e.termo} n=${e.n} ${e.pacote}`).join('; ')}) sem \`Limiar-revisto: #<issue> <motivo>\` no commit que a fez crescer:\n${relatorioFloorGuard({ barrados: semTrailer, revistos: [] }).barrados}\n`);
      codigo = 1;
    }
  }
  if (!codigo) escrever(`verificar-agnostico: limpo (${pendentes.length} pendente(s): ${PACOTES.map((x) => `${x} ${pendentes.filter((e) => e.pacote === x).length}`).join(', ')})\n`);
  return codigo;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
