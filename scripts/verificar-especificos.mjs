#!/usr/bin/env node
// Verificador de específicos do SC (pacote P01). O Forge v2 copia o MECANISMO do método do ADS Claude, nunca o negócio do
// Sistema Completo: um termo da lista abaixo num ficheiro do Forge quer dizer que o porte trouxe algo que devia ter ido para a
// configuração, para um perfil ou para lado nenhum.
//
//   node scripts/verificar-especificos.mjs [--raiz <dir>]
//
// Lê os ficheiros versionados e os novos não ignorados. Saída: 0 limpo; 1 com achados (`ficheiro:linha: <termo>`); 2 uso errado
// ou fora de um repositório git.
// Ficam de fora só os documentos que descrevem o porte (citam a origem de propósito), o perfil de exemplo do responsável (é,
// por definição, o dele, com as origens citadas) e este próprio ficheiro (é a lista).
// Um falso positivo corrige-se no termo, com o caso no teste; nunca com uma exceção por ficheiro.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FORA = ['docs/', 'PLANO.md', 'perguntas-ao-responsavel.md', 'perfis/exemplo-responsavel/', 'scripts/verificar-especificos.mjs'];

// Lista fechada: cada termo com o que o substitui no Forge.
export const TERMOS = [
  { id: 'assistente-do-sc', re: /\bj[a]rvis\b/i, em_vez: 'negócio do SC: não entra no Forge' },
  { id: 'bots-do-sc', re: /\bop[e]nbots?\b/i, em_vez: 'negócio do SC: não entra no Forge' },
  { id: 'mandato', re: /\bMand[a]tos?\b/, em_vez: 'regra de negócio do SC (ADR-0018 do ADS): não entra no Forge' },
  { id: 'vigia-do-sc', re: /\bSent[i]nela\b/, em_vez: 'negócio do SC: não entra no Forge' },
  { id: 'variavel-ADS', re: /\bADS_[A-Z][A-Z0-9_]*/, em_vez: 'variável FORGE_* com o valor por omissão no perfil do responsável' },
  { id: 'compose-ads-teste', re: /\bads-teste\b/, em_vez: '<prefixo>-teste-<worktree>, prefixo da configuração' },
  { id: 'pasta-do-projeto-de-origem', re: /\bads[-_]claude\b/i, em_vez: 'pastas pelo perfil do responsável; nome do projeto pela configuração' },
  { id: 'caminho-platform', re: /\bplatform\/(?:backend|frontend|scripts|prompts|entregas)\b/, em_vez: 'caminhos pela configuração (forge.config.json) ou pelo perfil de stack' },
  { id: 'tools-ghp', re: /\btools\/ghp\b/, em_vez: 'gh com a conta do perfil do responsável' },
  { id: 'checkpoint-do-sc', re: /\borquestrador-sc-retoma\b/, em_vez: 'o ficheiro do orquestrador que a configuração nomeia' },
  { id: 'cerebro-do-sc', re: /\bbrain\/00-inbox\b/, em_vez: 'negócio do SC: não entra no Forge' },
  // A2 da auditoria pública (09/12): fixtures do floor-guard copiadas de um commit do SC, com `platform/` renomeado para `projeto/`, traziam a estratégia de
  // produto e de preço do SC. Os termos são estreitos de propósito: `projeto/backend/app/servico.py` e `projeto/prompts/estratega/` são caminhos neutros
  // das fixtures sintéticas e continuam permitidos.
  { id: 'preco-com-iva', re: /(?:€|\beuros?|\bpre[çc]os?)\s+com\s+IVA\b/i, em_vez: 'estratégia de preço do SC: nas fixtures, números neutros sem moeda' },
  { id: 'fabrica-de-produtos', re: /\bF[áa]brica de produtos\b/i, em_vez: 'negócio do SC: não entra no Forge' },
  { id: 'estratega-do-sc', re: /\bapp[./]estratega\b|\bEstratega de criativos\b/i, em_vez: 'agente do backend do SC: nas fixtures, um módulo neutro' },
  { id: 'backend-do-sc', re: /\bprojeto\/backend\/app\/(?:estratega|fabrica|agentes_api)\//, em_vez: 'módulos do backend do SC (platform renomeado para projeto): nas fixtures, caminhos neutros' },
];

export function verificarTexto(texto) {
  const achados = [];
  texto.split(/\r?\n/).forEach((linha, i) => {
    for (const t of TERMOS) if (t.re.test(linha)) achados.push({ linha: i + 1, termo: t.id });
  });
  return achados;
}

export const foraDoAmbito = (nome) => FORA.some((f) => (f.endsWith('/') ? nome.startsWith(f) : nome === f));

export function verificarRepositorio(raiz) {
  const nomes = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: raiz, encoding: 'buffer', maxBuffer: 1 << 30, windowsHide: true })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const achados = [];
  for (const nome of [...new Set(nomes)]) {
    if (foraDoAmbito(nome)) continue;
    let buf;
    try {
      buf = readFileSync(join(raiz, nome));
    } catch {
      continue; // apagado na cópia de trabalho
    }
    if (buf.subarray(0, 8000).includes(0)) continue; // binário
    for (const a of verificarTexto(buf.toString('utf8'))) achados.push({ onde: nome, ...a });
  }
  return achados;
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else {
      erro(`uso: verificar-especificos.mjs [--raiz <dir>]\nargumento desconhecido ou sem valor: ${argv[i]}\n`);
      return 2;
    }
  }
  let achados;
  try {
    raiz = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
    achados = verificarRepositorio(raiz);
  } catch (e) {
    erro(`verificar-especificos: não consegui ler o repositório (${String(e.message).split('\n')[0]})\n`);
    return 2;
  }
  if (achados.length === 0) {
    escrever('verificar-especificos: limpo\n');
    return 0;
  }
  const porTermo = Object.fromEntries(TERMOS.map((t) => [t.id, t.em_vez]));
  for (const a of achados) escrever(`${a.onde}:${a.linha}: ${a.termo} (em vez disto: ${porTermo[a.termo]})\n`);
  erro(`verificar-especificos: ${achados.length} achado(s) de específicos do SC. Copie o mecanismo, não o negócio.\n`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
