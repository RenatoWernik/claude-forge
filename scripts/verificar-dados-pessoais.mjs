#!/usr/bin/env node
// Verificador de dados pessoais e segredos do Forge v2 (marco 1; corre antes de cada push pelo .githooks/pre-push).
// O Forge v2 copia o MECANISMO do método, nunca os dados de quem o usa: nada de e-mails, ids de contas de publicidade da Meta,
// tokens ou chaves, nem caminhos da máquina de alguém. A única exceção são os caminhos dentro de perfis/exemplo-responsavel/,
// que é onde o perfil de exemplo do responsável os mostra.
//
//   node scripts/verificar-dados-pessoais.mjs [--raiz <dir>]              os ficheiros do repositório (versionados + novos não ignorados)
//   node scripts/verificar-dados-pessoais.mjs --rev <commit> [--raiz <dir>] os ficheiros da árvore desse commit
//   node scripts/verificar-dados-pessoais.mjs --mensagens <rev...>        só as mensagens dos commits (argumentos do git log)
//   node scripts/verificar-dados-pessoais.mjs --pre-push                  modo hook: lê as linhas do pre-push no stdin; de cada ref, a árvore da ponta, cada commit novo (ficheiros, e-mail noreply do autor e do committer: M4) e as mensagens
//
// Saída: 0 limpo; 1 com achados (uma linha `ficheiro:linha: <regra>` por achado; o valor encontrado NUNCA é impresso, porque
// pode ser um segredo); 2 uso errado ou fora de um repositório git.
// Não há comentário de supressão nem lista de exceções por ficheiro: um falso positivo corrige-se na regra, com o caso no teste.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PASTA_EXEMPLO = 'perfis/exemplo-responsavel/';

// Domínios e endereços que não são de ninguém (documentação e trailers de commit).
// Os domínios de topo reservados (RFC 2606 e RFC 6761: .invalid, .test, .example, .localhost) nunca são de ninguém.
const EMAILS_PERMITIDOS = [/@example\.(com|org|net)$/i, /\.(invalid|test|example|localhost)$/i, /^noreply@anthropic\.com$/i, /@users\.noreply\.github\.com$/i];
// As pastas do sistema operativo não são da máquina de ninguém (o fallback do SystemRoot, os programas).
const CAMINHOS_DO_SISTEMA = /^[A-Za-z]:[\\/]+(?:Windows|Program Files(?: \(x86\))?|ProgramData)(?![\w-])/i;

// tipo: 'email' | 'conta' | 'segredo' | 'caminho'. Só os 'caminho' são permitidos em PASTA_EXEMPLO.
export const REGRAS = [
  // a parte local começa por uma letra ou um dígito: `+@pytest.mark.skip` numa linha de um diff (fixtures do floor-guard, P08) é um decorador, não um e-mail
  { id: 'email', tipo: 'email', re: /[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { id: 'conta-meta-act', tipo: 'conta', re: /\bact_\d{5,}\b/g },
  { id: 'chave-anthropic', tipo: 'segredo', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { id: 'chave-openai', tipo: 'segredo', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { id: 'token-github', tipo: 'segredo', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/g },
  { id: 'token-slack', tipo: 'segredo', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { id: 'chave-aws', tipo: 'segredo', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'chave-google', tipo: 'segredo', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { id: 'chave-stripe', tipo: 'segredo', re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { id: 'token-meta', tipo: 'segredo', re: /\bEAA[A-Za-z0-9]{30,}/g },
  { id: 'jwt', tipo: 'segredo', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { id: 'chave-privada', tipo: 'segredo', re: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g },
  {
    id: 'segredo-atribuido',
    tipo: 'segredo',
    re: /\b[A-Za-z0-9_]*(?:api[_-]?key|secret|token|password|passwd|senha|master[_-]?key)[A-Za-z0-9_]*\b["']?\s*[:=]\s*["'](?!FAKETOKEN_|sintetic)[^"'\s]{12,}["']/gi,
  },
  // O mesmo sem aspas (linhas de .env, YAML, comandos): NOME=valor ou nome: valor, com um valor opaco longo.
  // Um valor que começa por $, <, {, % ou … é uma referência (variável, segredo da CI, marcador), não um segredo.
  {
    id: 'segredo-atribuido-sem-aspas',
    tipo: 'segredo',
    re: /\b[A-Za-z0-9_]*(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|SENHA|MASTER[_-]?KEY)[A-Za-z0-9_]*\s*[:=]\s*(?![$<{%…"'])[A-Za-z0-9+/_\-.~]{20,}/gi,
  },
  // Caminho absoluto do Windows: letra de unidade, dois pontos e barra (qualquer das duas), seguida de um nome. A letra não pode
  // vir colada a outra letra de qualquer alfabeto («Correção:/x» numa regex não é um caminho) nem a uma barra invertida (`\d:\d`
  // numa regex é «dígito, dois pontos, dígito»).
  { id: 'caminho-windows', tipo: 'caminho', re: /(?<![\p{L}\p{N}_\\])[A-Za-z]:[\\/]+(?=[A-Za-z0-9_.~$-])/gu },
  // A mesma unidade vista pelo Git Bash, MSYS ou WSL.
  { id: 'caminho-unidade-posix', tipo: 'caminho', re: /(?<![\w.:/-])\/(?:mnt\/)?[a-zA-Z]\/[A-Za-z0-9_.-]+/g },
  // Pastas pessoais de macOS e Linux (o runner do GitHub Actions não é de ninguém).
  { id: 'caminho-pessoal', tipo: 'caminho', re: /(?<![\w.-])\/(?:Users|home)\/(?!runner\b)[A-Za-z0-9._-]+/g },
];

const emailPermitido = (v) => EMAILS_PERMITIDOS.some((r) => r.test(v));

// Devolve [{ linha, regra }] de um texto. `onde` é o caminho relativo (decide a exceção dos caminhos).
export function verificarTexto(texto, onde = '') {
  const achados = [];
  const noExemplo = onde.replaceAll('\\', '/').startsWith(PASTA_EXEMPLO);
  const linhas = texto.split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    for (const regra of REGRAS) {
      if (noExemplo && regra.tipo === 'caminho') continue;
      regra.re.lastIndex = 0;
      for (const m of linhas[i].matchAll(regra.re)) {
        if (regra.id === 'email' && emailPermitido(m[0])) continue;
        if (regra.id === 'caminho-windows' && CAMINHOS_DO_SISTEMA.test(linhas[i].slice(m.index))) continue;
        achados.push({ linha: i + 1, regra: regra.id });
        break; // uma regra conta uma vez por linha
      }
    }
  }
  return achados;
}

const binario = (buf) => buf.subarray(0, 8000).includes(0);

function git(raiz, args, opcoes = {}) {
  return execFileSync('git', args, { cwd: raiz, encoding: 'buffer', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'], ...opcoes, windowsHide: true });
}

// Os ficheiros da cópia de trabalho: versionados + novos não ignorados (um ficheiro novo também conta antes do `git add`).
export function verificarArvoreDeTrabalho(raiz) {
  const nomes = git(raiz, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).toString('utf8').split('\0').filter(Boolean);
  const achados = [];
  for (const nome of [...new Set(nomes)]) {
    let buf;
    try {
      buf = readFileSync(join(raiz, nome));
    } catch {
      continue; // apagado na cópia de trabalho
    }
    if (binario(buf)) continue;
    for (const a of verificarTexto(buf.toString('utf8'), nome)) achados.push({ onde: nome, ...a });
  }
  return achados;
}

// Os ficheiros da árvore de um commit (o que o push leva de facto).
export function verificarCommit(raiz, rev) {
  const nomes = git(raiz, ['ls-tree', '-r', '-z', '--name-only', rev]).toString('utf8').split('\0').filter(Boolean);
  const achados = [];
  for (const nome of nomes) {
    const buf = git(raiz, ['show', `${rev}:${nome}`]);
    if (binario(buf)) continue;
    for (const a of verificarTexto(buf.toString('utf8'), nome)) achados.push({ onde: nome, ...a });
  }
  return achados;
}

// As mensagens dos commits de um intervalo (argumentos do git log, ex.: ['origin/main..HEAD']).
export function verificarMensagens(raiz, revs) {
  const saida = git(raiz, ['log', '--format=%H%x00%B%x1e', ...revs]).toString('utf8');
  const achados = [];
  for (const bloco of saida.split('\x1e')) {
    const [sha, corpo] = bloco.replace(/^\s+/, '').split('\0');
    if (!sha || corpo === undefined) continue;
    for (const a of verificarTexto(corpo)) achados.push({ onde: `commit ${sha.slice(0, 8)} (mensagem)`, ...a });
  }
  return achados;
}

const ZERO = /^0+$/;

// M4 (auditoria): cada commit novo, não só a ponta. Um «commit 1» com o dado seguido de outro que o apaga deixava a ponta limpa e o dado no
// histórico público. Lê os ficheiros que cada commit acrescenta ou muda (no merge, os que traz face ao 1.º pai) e o e-mail do autor e do committer.
export const EMAIL_NOREPLY = /^(?:[^@\s]+@users\.noreply\.github\.com|noreply@[^@\s]+)$/i;
export function verificarCommitsNovos(raiz, revs) {
  const achados = [];
  const saida = git(raiz, ['log', '--format=%H%x00%ae%x00%ce', ...revs]).toString('utf8');
  for (const l of saida.split('\n').filter(Boolean)) {
    const [sha, autor, committer] = l.split('\0');
    for (const [papel, e] of [['autor', autor], ['committer', committer]]) {
      if (!EMAIL_NOREPLY.test(e)) achados.push({ onde: `commit ${sha.slice(0, 8)} (${papel})`, linha: 0, regra: 'email-nao-noreply' });
    }
    const nomes = git(raiz, ['diff-tree', '-r', '-z', '--root', '-m', '--first-parent', '--no-commit-id', '--name-only', '--diff-filter=AMRC', sha]).toString('utf8').split('\0').filter(Boolean);
    for (const nome of new Set(nomes)) {
      const buf = git(raiz, ['show', `${sha}:${nome}`]);
      if (binario(buf)) continue;
      for (const a of verificarTexto(buf.toString('utf8'), nome)) achados.push({ onde: `commit ${sha.slice(0, 8)} ${nome}`, ...a });
    }
  }
  return achados;
}

// stdin do pre-push: «<ref local> <sha local> <ref remota> <sha remota>» por linha. A ponta, cada commit novo (ficheiros, autor e committer) e as mensagens.
export function verificarPrePush(raiz, stdin) {
  const achados = [];
  for (const linha of stdin.split(/\r?\n/)) {
    const [, local, , remoto] = linha.trim().split(/\s+/);
    if (!local || ZERO.test(local)) continue; // apagar uma ref remota não leva conteúdo
    achados.push(...verificarCommit(raiz, local));
    // só o que o push publica de novo: um commit que já está numa ref remota (p. ex. a origin/main junta no ramo) já é público e não se volta a julgar
    const revs = remoto && !ZERO.test(remoto) ? [`${remoto}..${local}`, '--not', '--remotes'] : [local, '--not', '--remotes'];
    achados.push(...verificarCommitsNovos(raiz, revs));
    achados.push(...verificarMensagens(raiz, revs));
  }
  return achados;
}

function lerStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export function main(argv, { stdin = lerStdin, escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd();
  let modo = 'arvore';
  let rev = null;
  let revs = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--raiz') raiz = argv[++i];
    else if (a === '--rev') (modo = 'rev'), (rev = argv[++i]);
    else if (a === '--mensagens') (modo = 'mensagens'), (revs = argv.slice(i + 1)), (i = argv.length);
    else if (a === '--pre-push') modo = 'pre-push';
    else {
      erro(`uso: verificar-dados-pessoais.mjs [--raiz <dir>] [--rev <commit> | --mensagens <rev...> | --pre-push]\nargumento desconhecido: ${a}\n`);
      return 2;
    }
  }
  if (!raiz || (modo === 'rev' && !rev) || (modo === 'mensagens' && revs.length === 0)) {
    erro('uso: falta um valor (--raiz, --rev ou --mensagens)\n');
    return 2;
  }
  let achados;
  try {
    raiz = git(raiz, ['rev-parse', '--show-toplevel']).toString('utf8').trim();
    if (modo === 'arvore') achados = verificarArvoreDeTrabalho(raiz);
    else if (modo === 'rev') achados = verificarCommit(raiz, rev);
    else if (modo === 'mensagens') achados = verificarMensagens(raiz, revs);
    else achados = verificarPrePush(raiz, stdin());
  } catch (e) {
    erro(`verificar-dados-pessoais: não consegui ler o repositório (${String(e.message).split('\n')[0]})\n`);
    return 2;
  }
  if (achados.length === 0) {
    escrever('verificar-dados-pessoais: limpo\n');
    return 0;
  }
  for (const a of achados) escrever(`${a.onde}:${a.linha}: ${a.regra}\n`);
  erro(
    `verificar-dados-pessoais: ${achados.length} achado(s). Tire o dado do ficheiro (ou da mensagem do commit). ` +
      `Caminhos da máquina só em ${PASTA_EXEMPLO}; e-mails, ids de contas e segredos em lado nenhum; num commit intermédio também conta (reescreva-o antes do push). ` +
      `O autor e o committer levam o e-mail noreply do GitHub (git config user.email <id>+<conta>@users.noreply.github.com; git commit --amend --reset-author).\n`,
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
