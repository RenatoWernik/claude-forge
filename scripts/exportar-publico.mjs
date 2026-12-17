// Exporta a árvore pública de uma versão do Forge: os ficheiros de <ref> (uma tag, normalmente), menos os internos da lista EXCLUIR, num
// repositório git novo com UM commit. Corre-se a cada versão; nunca se muda a árvore pública à mão.
//
//   node scripts/exportar-publico.mjs <ref> <destino> [--autor "Nome <email>"] [--mensagem <texto>] [--repositorio <dono/nome>]
//   (dentro do checkout de origem; o --repositorio, por omissão REPOSITORIO_PUBLICO, só entra no comando de push sugerido; nada se empurra)
//
// O autor por omissão é o do último commit de <ref> (o e-mail noreply do GitHub nos commits deste repositório); a mensagem, «Forge <versão>»
// com a versão do .claude-plugin/plugin.json de <ref>. Antes de escrever, recusa se um ficheiro que fica:
//   - tem uma ligação Markdown para um ficheiro excluído (ficaria partida em público);
//   - é código (.mjs/.cjs/.js) que nomeia um ficheiro excluído (um teste que o lesse falharia em público), salvo os de PODEM_NOMEAR;
//   - tem conteúdo de negócio (scripts/termos-de-negocio.json), em qualquer ficheiro de texto, sem exceções.
// Depois do commit, confere que a árvore exportada é a de <ref> sem os excluídos (mesmo blob e mesmo modo em cada caminho).
// Saída: 0 exportado; 1 recusado ou a conferência falhou (o motivo no stderr); 2 uso errado (ref inexistente, destino não vazio).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMAIL_NOREPLY, verificarTexto } from './verificar-dados-pessoais.mjs';

// Ficam no repositório privado de desenvolvimento e nunca saem na árvore pública: o plano, as perguntas ao responsável, o mapa do que se
// portou, a arquitetura detalhada e as listas privadas de bloqueio/verificação de negócio (para não expor termos internos no próprio código público).
export const EXCLUIR = [
  'PLANO.md',
  'perguntas-ao-responsavel.md',
  'docs/tabela-de-ambito.md',
  'docs/arquitetura-detalhada.md',
  'scripts/termos-de-negocio.json',
  'scripts/verificar-especificos.mjs',
  'scripts/testes/verificar-especificos.test.mjs',
];
// Conteúdo de negócio (regras de autorização de gasto, contas de publicidade e os ids delas, valores em euros, orçamentos, produtos do projeto de
// origem, clientes, pessoas): a lista fechada vive só em scripts/termos-de-negocio.json no repositório privado.
const CAM_TERMOS = new URL('./termos-de-negocio.json', import.meta.url);
export const TERMOS_DE_NEGOCIO = existsSync(CAM_TERMOS)
  ? JSON.parse(readFileSync(CAM_TERMOS, 'utf8')).termos.map((t) => ({ ...t, regex: new RegExp(t.re, t.flags) }))
  : [];
// O repositório público por omissão (o nome só entra na sugestão do push; o exportador nunca empurra).
export const REPOSITORIO_PUBLICO = 'RenatoWernik/claude-forge';
// Código que pode nomear os excluídos: o verificador que os deixa de fora, este exportador, os testes deles e o oráculo condicional.
export const PODEM_NOMEAR = [
  'scripts/verificar-especificos.mjs',
  'scripts/testes/verificar-especificos.test.mjs',
  'scripts/exportar-publico.mjs',
  'scripts/testes/exportar-publico.test.mjs',
  'nucleo/testes/apoio/oraculos-de-texto.mjs',
];

class Uso extends Error {}
class Recusa extends Error {}

const excluido = (f) => EXCLUIR.some((e) => (e.endsWith('/') ? f.startsWith(e) : f === e));

function git(cwd, args, { input, binario = false } = {}) {
  const r = spawnSync('git', args, { cwd, input, encoding: binario ? undefined : 'utf8', maxBuffer: 1 << 30, windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.error?.message ?? String(r.stderr).trim()}`);
  return r.stdout;
}

// [{ modo, sha, caminho }] da árvore de <ref>
function arvore(cwd, ref) {
  return git(cwd, ['ls-tree', '-r', '-z', ref]).split('\0').filter(Boolean).map((l) => {
    const [cab, caminho] = l.split('\t');
    const [modo, tipo, sha] = cab.split(' ');
    if (tipo !== 'blob') throw new Recusa(`${caminho}: ${tipo} (submódulo) não se exporta`);
    if (modo === '120000') throw new Recusa(`${caminho}: ligação simbólica não se exporta`);
    return { modo, sha, caminho };
  });
}

// os conteúdos dos blobs, por sha, num só processo (git cat-file --batch)
function blobs(cwd, shas) {
  const saida = git(cwd, ['cat-file', '--batch'], { input: shas.join('\n') + '\n', binario: true });
  const m = new Map();
  let i = 0;
  while (i < saida.length) {
    const fim = saida.indexOf(0x0a, i);
    const [sha, , tam] = saida.subarray(i, fim).toString('utf8').split(' ');
    const n = Number(tam);
    m.set(sha, saida.subarray(fim + 1, fim + 1 + n));
    i = fim + 1 + n + 1;
  }
  return m;
}

// os motivos de recusa de um ficheiro que fica, pelo conteúdo
export function problemasDoFicheiro(caminho, texto) {
  const p = [];
  if (caminho.endsWith('.md')) {
    for (const m of texto.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(m[1])) continue;
      const alvo = posix.normalize(posix.join(posix.dirname(caminho), m[1]));
      if (excluido(alvo)) p.push(`${caminho}: ligação para ${alvo}, que não sai na árvore pública`);
    }
  }
  if (/\.(?:mjs|cjs|js)$/.test(caminho) && !PODEM_NOMEAR.includes(caminho)) {
    for (const e of EXCLUIR) if (texto.includes(e)) p.push(`${caminho}: nomeia ${e}, que não sai na árvore pública`);
  }
  if (!texto.includes('\0')) {
    texto.split(/\r?\n/).forEach((linha, i) => {
      const deobf = linha.replace(/\[([^\[\]]{1,2})\]/g, '$1').replace(/['"]\s*,\s*['"]/g, '');
      for (const t of TERMOS_DE_NEGOCIO) {
        t.regex.lastIndex = 0;
        if (t.regex.test(linha) || t.regex.test(deobf)) {
          p.push(`${caminho}:${i + 1}: conteúdo de negócio (${t.id}); em vez disso: ${t.em_vez}`);
        }
      }
    });
    for (const a of verificarTexto(texto, caminho)) {
      p.push(`${caminho}:${a.linha}: dados pessoais ou segredo (${a.regra})`);
    }
  }
  return p;
}

export function exportar({ origem, ref, destino, autor, mensagem }) {
  if (spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: origem, windowsHide: true }).status !== 0) throw new Uso(`ref inexistente: ${ref}`);
  if (existsSync(destino) && readdirSync(destino).length) throw new Uso(`o destino não está vazio: ${destino}`);
  const todos = arvore(origem, ref);
  const ficam = todos.filter((f) => !excluido(f.caminho));
  const conteudos = blobs(origem, [...new Set(ficam.map((f) => f.sha))]);
  const problemas = ficam.flatMap((f) => problemasDoFicheiro(f.caminho, conteudos.get(f.sha).toString('utf8')));
  if (problemas.length) throw new Recusa(problemas.join('\n'));
  autor ??= git(origem, ['log', '-1', '--format=%an <%ae>', ref]).trim();
  const [, nome, email] = autor.match(/^(.+?) <([^>]+)>$/) ?? [];
  if (!nome) throw new Uso(`autor inválido: ${autor} (formato: "Nome <email>")`);
  if (!EMAIL_NOREPLY.test(email)) throw new Recusa(`autor com e-mail não-noreply não sai em público: ${email}`);
  mensagem ??= `Forge ${JSON.parse(git(origem, ['show', `${ref}:.claude-plugin/plugin.json`])).version}`;
  const probMsg = problemasDoFicheiro('(mensagem)', mensagem);
  if (probMsg.length) throw new Recusa(probMsg.join('\n'));

  mkdirSync(destino, { recursive: true });
  for (const f of ficam) {
    const abs = join(destino, ...f.caminho.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, conteudos.get(f.sha));
  }
  const cfg = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', `user.name=${nome}`, '-c', `user.email=${email}`, '-c', 'commit.gpgsign=false'];
  git(destino, ['init', '-q', '-b', 'main']);
  git(destino, [...cfg, 'add', '-A']);
  const exec = ficam.filter((f) => f.modo === '100755').map((f) => f.caminho);
  if (exec.length) git(destino, ['update-index', '--chmod=+x', '--', ...exec]);
  git(destino, [...cfg, 'commit', '-q', '-m', mensagem]);

  // conferência: cada caminho com o mesmo blob e o mesmo modo de <ref>; nenhum excluído; um só commit
  const esperado = new Map(ficam.map((f) => [f.caminho, `${f.modo} ${f.sha}`]));
  const obtido = new Map(arvore(destino, 'HEAD').map((f) => [f.caminho, `${f.modo} ${f.sha}`]));
  const dif = [...new Set([...esperado.keys(), ...obtido.keys()])].filter((c) => esperado.get(c) !== obtido.get(c));
  if (dif.length) throw new Recusa(`a árvore exportada difere de ${ref} em ${dif.length} caminho(s): ${dif.slice(0, 10).join(', ')}`);
  if (git(destino, ['rev-list', '--count', 'HEAD']).trim() !== '1') throw new Recusa('o destino tem mais de um commit');
  return { ficheiros: ficam.length, excluidos: todos.length - ficam.length, commit: git(destino, ['rev-parse', 'HEAD']).trim(), mensagem, autor };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const opcao = (n) => { const i = a.indexOf(n); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  try {
    const autor = opcao('--autor');
    const mensagem = opcao('--mensagem');
    const repositorio = opcao('--repositorio') ?? REPOSITORIO_PUBLICO;
    if (a.length !== 2) throw new Uso('uso: node scripts/exportar-publico.mjs <ref> <destino> [--autor "Nome <email>"] [--mensagem <texto>] [--repositorio <dono/nome>]');
    // a origem é o repositório da pasta atual (normalmente o checkout do Forge)
    const origem = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    if (!origem) throw new Uso('corra dentro de um repositório git');
    const r = exportar({ origem, ref: a[0], destino: resolve(a[1]), autor, mensagem });
    console.log(`exportar-publico: ${r.ficheiros} ficheiros, ${r.excluidos} excluídos, commit ${r.commit.slice(0, 7)} «${r.mensagem}» de ${r.autor}`);
    console.log(`para publicar (à mão, depois da revisão): git -C ${a[1]} remote add origin https://github.com/${repositorio}.git && git -C ${a[1]} push -u origin main`);
  } catch (e) {
    console.error(`exportar-publico: ${e.message}`);
    process.exit(e instanceof Uso ? 2 : 1);
  }
}
