#!/usr/bin/env node
// Entrega em produção por adaptador (P20; ADR-0009, local dos adaptadores emendado pela ADR-0020, decisão 7). Instalado em forge/entrega/.
//   node forge/entrega/entrega.mjs [--adaptador <nome>] [--raiz <pasta>]
// Um adaptador é uma pasta adaptadores/<nome>/ com o adaptador.json (o contrato abaixo) e o passos.yml (os passos do workflow: a CLI da cloud e a
// autenticação, OIDC quando a cloud o permite). Os do Forge vivem em forge/entrega/adaptadores/; os do projeto em entrega/adaptadores/ (fora de
// forge/, que o doctor confere por hash) e ganham aos do Forge: é aí que o `outro` se preenche.
// Escolha: --adaptador > FORGE_ENTREGA_ADAPTADOR (o workflow gerado fixa-a: na CI não há perfil do responsável) > entrega.adaptador do
// forge.config.json > entrega.adaptador do perfil do responsável > cloud-run. Um nome desconhecido é erro com a lista dos válidos.
// Ativação: a variável entrega.variavel_ativacao do perfil de stack, senão a «ativacao» do adaptador; ligada SÓ com o valor «1» (o if: do workflow
// e este motor usam a mesma). Desligada: nenhum comando corre, nada se regista, saída 0.
// Fluxo: atual → construir → publicar → verificar → [interface]. Uma falha após publicar pede reversão e nova prova de saúde da imagem anterior (a que o
// «atual» escreveu). Os comandos são bash e só usam variáveis que o adaptador declara (precisa) ou FORGE_ENTREGA_*/GITHUB_*; o motor dá-lhes
// FORGE_ENTREGA_{DOCKERFILE,CONTEXTO} (o entrega.imagem do perfil, relativo à pasta do perfil no projeto), _REPOSITORIO (o modelo «imagem»
// do adaptador, em minúsculas), _VERSAO (o commit), _IMAGEM (repositório:versão), _ANTERIOR e _SAUDE (o entrega.saude do perfil, senão «/»).
// Cada entrega que chega a correr grava .forge/entregas/<início>-<versão>.json: a fonte da DORA (frequência e recuperação; nucleo/motor/dora.mjs).
// Saída: 0 entregue ou desligada; 1 falhou (o registo diz se reverteu) ou falta uma variável/segredo; 2 uso (adaptador desconhecido ou por preencher).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehPrincipal } from '../principal.mjs';

export const ADAPTADORES = join(dirname(fileURLToPath(import.meta.url)), 'adaptadores');
export const PASTA_DO_PROJETO = 'entrega/adaptadores';
export const PASTA_REGISTOS = '.forge/entregas';
export const POR_OMISSAO = 'cloud-run';
const FASES = ['construir', 'publicar', 'verificar', 'reverter'];
const NOME = /^[a-z0-9][a-z0-9-]*$/;
const VAR = /^[A-Z][A-Z0-9_]*$/;
export class ErroEntrega extends Error {}

const pastas = (raiz) => [...(raiz ? [join(raiz, PASTA_DO_PROJETO)] : []), ADAPTADORES];
export function adaptadoresDisponiveis(raiz) {
  return [...new Set(pastas(raiz).flatMap((d) => (existsSync(d) ? readdirSync(d).filter((n) => existsSync(join(d, n, 'adaptador.json'))) : [])))].sort();
}

// O contrato: todos os problemas de uma vez (ErroEntrega). Comandos null só no esqueleto (o entregar diz «por preencher»).
export function validarAdaptador(a, nome) {
  const p = [];
  if (a?.versao !== 1) p.push('versao: devia ser 1');
  if (a?.nome !== nome) p.push(`nome «${a?.nome}» não é o da pasta «${nome}»`);
  if (!VAR.test(a?.ativacao ?? '')) p.push('ativacao: o nome da variável do repositório que liga a entrega, em maiúsculas (ex.: FORGE_ENTREGA_ATIVA)');
  if (typeof a?.imagem !== 'string' || !a.imagem) p.push('imagem: o repositório da imagem, com ${VARIAVEL} das variáveis (ex.: registo.exemplo/${APP})');
  const vars = a?.precisa?.variaveis, segs = a?.precisa?.segredos;
  if (![vars, segs].every((l) => Array.isArray(l) && l.every((x) => VAR.test(x)))) p.push('precisa: { variaveis: [NOMES], segredos: [NOMES] } (só os nomes, nunca os valores)');
  const conhecidas = new Set([...(vars ?? []), ...(segs ?? [])]);
  const ok = (n) => conhecidas.has(n) || /^(?:FORGE_ENTREGA_|GITHUB_)/.test(n);
  for (const n of [...String(a?.imagem ?? '').matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1])) {
    if ((segs ?? []).includes(n)) p.push(`o segredo ${n} não pode entrar na imagem (ficaria nos registos e nos logs)`);
    else if (!(vars ?? []).includes(n) && !/^GITHUB_/.test(n)) p.push(`imagem: \${${n}} não está em precisa.variaveis`);
  }
  const c = a?.comandos ?? {};
  for (const k of Object.keys(c)) if (![...FASES, 'atual'].includes(k)) p.push(`comandos.${k}: fase desconhecida (válidas: atual, ${FASES.join(', ')})`);
  for (const f of FASES) if (!(f in c)) p.push(`comandos.${f}: em falta`);
  // a imagem anterior só a escreve o «atual»: sem ele, o motor nunca corre um reverter que precisa dela
  if (/(?<!\\)\$\{?FORGE_ENTREGA_ANTERIOR\b/.test(c.reverter ?? '') && !c.atual) p.push('comandos.atual: em falta; o reverter usa $FORGE_ENTREGA_ANTERIOR, que só o atual escreve, e sem ele o reverter nunca corre');
  for (const [f, cmd] of Object.entries(c)) {
    if (cmd !== null && typeof cmd !== 'string') p.push(`comandos.${f}: um comando bash (ou null no esqueleto)`);
    for (const n of [...String(cmd ?? '').matchAll(/(?<!\\)\$\{?([A-Z][A-Z0-9_]*)/g)].map((m) => m[1])) if (!ok(n)) p.push(`comandos.${f}: $${n} não está em precisa`);
  }
  if (p.length) throw new ErroEntrega(`adaptador ${nome}: ${[...new Set(p)].join('; ')}`);
  return a;
}

export function lerAdaptador(raiz, nome) {
  const d = pastas(raiz).map((x) => join(x, nome)).find((x) => existsSync(join(x, 'adaptador.json')));
  if (!d) throw new ErroEntrega(`adaptador de entrega «${nome}» desconhecido; válidos: ${adaptadoresDisponiveis(raiz).join(', ')}`);
  let a;
  try { a = JSON.parse(readFileSync(join(d, 'adaptador.json'), 'utf8')); } catch (e) { throw new ErroEntrega(`${join(d, 'adaptador.json')}: ${e.message}`); }
  return { ...validarAdaptador(a, nome), pasta: d };
}

export function escolherAdaptador({ raiz, config = {}, responsavel = {}, env = process.env, pedido = null }) {
  const [nome, origem] = [[pedido, '--adaptador'], [env.FORGE_ENTREGA_ADAPTADOR, 'FORGE_ENTREGA_ADAPTADOR'], [config.entrega?.adaptador, 'forge.config.json'],
    [responsavel.entrega?.adaptador, 'perfil do responsável'], [POR_OMISSAO, 'por omissão']].find(([n]) => n);
  const validos = adaptadoresDisponiveis(raiz);
  if (!validos.includes(nome)) throw new ErroEntrega(`adaptador de entrega «${nome}» desconhecido (${origem}); válidos: ${validos.join(', ')}. Correção: entrega.adaptador no forge.config.json com um destes`);
  return { nome, origem };
}

export const ligada = (valor) => valor === '1';
export const variavelDeAtivacao = (perfil, adaptador) => perfil?.entrega?.variavel_ativacao ?? adaptador.ativacao;
const expandir = (modelo, env) => modelo.replace(/\$\{([^}]*)\}/g, (_, n) => env[n] ?? '');
// O bash dos comandos: FORGE_ENTREGA_BASH, senão, no Windows, o do Git ao lado do git do PATH (o bash do System32 é o do WSL, que não vê
// os caminhos nem o ambiente do Windows), senão o do PATH. Os comandos correm na raiz do projeto (os caminhos FORGE_ENTREGA_* são relativos a ela).
export function bashDe(env = process.env, plataforma = process.platform) {
  if (env.FORGE_ENTREGA_BASH) return env.FORGE_ENTREGA_BASH;
  if (plataforma === 'win32') {
    for (const d of String(env.PATH ?? env.Path ?? '').split(';').filter(Boolean)) {
      const b = join(d, '..', 'bin', 'bash.exe');
      if (existsSync(join(d, 'git.exe')) && existsSync(b)) return b;
    }
  }
  return 'bash';
}
export const correrBash = (comando, env, fase, cwd) =>
  spawnSync(bashDe(env), ['-c', comando], { cwd, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', fase === 'atual' ? 'pipe' : 'inherit', 'inherit'] });
const versaoDe = (raiz, env) => env.GITHUB_SHA || spawnSync('git', ['-C', raiz, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout?.trim() || 'sem-versao';

// → { codigo, resultado: desligada|sucesso|revertido|falhou|abortado|erro, mensagem, registo (caminho ou null) }
export function entregar({ raiz, perfil, pastaDoPerfil = '.', adaptador = POR_OMISSAO, env = process.env, correr = correrBash, agora = () => new Date(), interfaceWeb = null }) {
  const sai = (codigo, resultado, mensagem, registo = null) => ({ codigo, resultado, mensagem, registo });
  let a;
  try { a = lerAdaptador(raiz, adaptador); } catch (e) { return sai(2, 'erro', e.message); }
  const ativacao = variavelDeAtivacao(perfil, a);
  if (!ligada(env[ativacao])) return sai(0, 'desligada', `entrega desligada: ${ativacao} não é «1» (nenhum comando corre)`);
  const vazios = FASES.filter((f) => a.comandos[f] == null);
  if (vazios.length) return sai(2, 'erro', `adaptador «${adaptador}» por preencher: ${vazios.map((f) => `comandos.${f}`).join(', ')}. Correção: copie-o para ${PASTA_DO_PROJETO}/${adaptador}/adaptador.json e preencha-o`);
  const im = perfil?.entrega?.imagem;
  if (!im?.dockerfile) return sai(2, 'erro', `o perfil ${perfil?.nome} não declara entrega.imagem. Correção: { "dockerfile": "<caminho>", "contexto": "<pasta>" } no entrega do perfil (relativos à pasta do perfil no projeto)`);
  const faltam = [...a.precisa.variaveis, ...a.precisa.segredos].filter((n) => !env[n]);
  if (faltam.length) return sai(1, 'erro', `faltam no ambiente (variáveis e segredos do repositório que o adaptador ${adaptador} pede): ${faltam.join(', ')}`);
  const versao = versaoDe(raiz, env);
  const repositorio = expandir(a.imagem, env).toLowerCase();
  const base = { ...env, FORGE_ENTREGA_DOCKERFILE: posix.join(pastaDoPerfil, im.dockerfile), FORGE_ENTREGA_CONTEXTO: posix.join(pastaDoPerfil, im.contexto ?? '.'),
    FORGE_ENTREGA_REPOSITORIO: repositorio, FORGE_ENTREGA_VERSAO: versao, FORGE_ENTREGA_IMAGEM: `${repositorio}:${versao}`, FORGE_ENTREGA_SAUDE: perfil.entrega.saude ?? '/', FORGE_ENTREGA_ANTERIOR: '' };
  const inicio = agora(), fases = [], primeira = env.FORGE_ENTREGA_PRIMEIRA === '1';
  const corre = (fase) => {
    const recuperacao = fase === 'verificar_reversao';
    const r = fase === 'interface' ? interfaceWeb() :
      correr(a.comandos[recuperacao ? 'verificar' : fase],
        recuperacao ? { ...base, FORGE_ENTREGA_IMAGEM: base.FORGE_ENTREGA_ANTERIOR } : base, fase, raiz);
    let codigo = r.status ?? 1;
    if (fase === 'atual' && codigo === 0) {
      // Só um resultado explícito de ausência distingue criação autorizada de falha de consulta.
      const anterior = String(r.stdout ?? '').trim();
      const referencia = /^[a-zA-Z0-9][\w.:/-]*(?::[\w][\w.-]*|@sha256:[a-f0-9]{64})$/.test(anterior);
      if (primeira ? anterior !== '@ausente' : !referencia) codigo = 1;
      else if (!primeira) base.FORGE_ENTREGA_ANTERIOR = anterior;
    }
    fases.push({ fase, codigo, fim: agora().toISOString() });
    return codigo === 0;
  };
  let servico = 'sucesso', falhou = null, front = interfaceWeb ? 'nao_executada' : 'nao_configurada';
  if (!a.comandos.atual) return sai(2, 'erro', 'o adaptador precisa de comandos.atual para comprovar a versão ou a ausência do serviço');
  if (!corre('atual')) [servico, falhou] = ['abortado', 'atual'];
  else if (!corre('construir')) [servico, falhou] = ['abortado', 'construir'];
  else {
    if (!corre('publicar')) falhou = 'publicar';
    else if (!corre('verificar')) falhou = 'verificar';
    else if (interfaceWeb) {
      front = corre('interface') ? 'sucesso' : 'falhou';
      if (front === 'falhou') falhou = 'interface';
    }
    if (falhou) servico = base.FORGE_ENTREGA_ANTERIOR && corre('reverter') && corre('verificar_reversao') ? 'revertido' : 'falhou';
  }
  // Uma reversão da API não esclarece o estado da interface após uma publicação parcial.
  const resultado = front === 'falhou' ? 'falhou' : servico;
  const registo = { versao: 1, adaptador, primeira, servico, interface: front, versao_app: versao, imagem: base.FORGE_ENTREGA_IMAGEM, anterior: base.FORGE_ENTREGA_ANTERIOR || null,
    inicio: inicio.toISOString(), quando: fases.at(-1).fim, resultado, fase: falhou, fases: fases.map(({ fase, codigo }) => ({ fase, codigo })) };
  const dir = join(raiz, PASTA_REGISTOS), f = join(dir, `${registo.inicio.replace(/[:.]/g, '-')}-${versao.slice(0, 12)}.json`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(f, JSON.stringify(registo, null, 1) + '\n');
  return sai(resultado === 'sucesso' ? 0 : 1, resultado, resultado === 'sucesso' ? `entregue ${registo.imagem} (${adaptador})` : `entrega ${resultado} na fase ${falhou} (${adaptador})`, f);
}

// O workflow do perfil (modelo) com o adaptador: as linhas-marcador «# forge:adaptador-permissoes|env|passos» trocam-se, com a indentação delas,
// pelas permissões, pelo env (o adaptador fixado, a ativação, as variáveis e os segredos por referência ao cofre) e pelos passos do passos.yml; a
// ativação FORGE_ENTREGA_ATIVA do modelo passa à resolvida.
export function renderizarWorkflow(modelo, { adaptador: a, ativacao = a.ativacao, principal = 'main', suite = '.github/workflows/suite.yml' }) {
  if (!/^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(suite)) throw new ErroEntrega('ci.workflow precisa apontar para um workflow local em .github/workflows/');
  const passos = readFileSync(join(a.pasta, 'passos.yml'), 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
  const blocos = {
    permissoes: Object.entries(a.permissoes ?? {}).concat(a.oidc && !a.permissoes?.['id-token'] ? [['id-token', 'write']] : []).map(([k, v]) => `${k}: ${v}`),
    env: [`FORGE_ENTREGA_ADAPTADOR: ${a.nome}`, `${ativacao}: \${{ vars.${ativacao} }}`, ...a.precisa.variaveis.map((n) => `${n}: \${{ vars.${n} }}`), ...a.precisa.segredos.map((n) => `${n}: \${{ secrets.${n} }}`)],
    passos,
  };
  return modelo.replace(/\r\n/g, '\n').replace(/^( *)# forge:adaptador-(permissoes|env|passos)\n/gm, (_, ind, k) => blocos[k].map((l) => `${ind}${l}\n`).join(''))
    .replaceAll('FORGE_ENTREGA_ATIVA', ativacao)
    .replace('uses: ./.github/workflows/suite.yml', () => `uses: ./${suite}`)
    .replaceAll("github.ref == 'refs/heads/main'", () => `github.ref == 'refs/heads/${principal.replaceAll("'", "''")}'`);
}

// O perfil de stack com entrega (perfil_stack em texto → a pasta «.»; em lista → a primeira entrada cujo perfil declara entrega).
export function perfilDaEntrega(raiz, config) {
  const lista = typeof config.perfil_stack === 'string' ? [{ perfil: config.perfil_stack, pasta: '.' }] : config.perfil_stack;
  for (const e of lista) {
    const f = join(raiz, 'forge', 'perfis', e.perfil, 'perfil.json');
    const p = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
    if (p?.entrega) return { perfil: p, pasta: e.pasta ?? '.' };
  }
  return null;
}

const SCRIPT_RELATIVO = /^(?![\\/])(?![A-Za-z]:)(?!(?:.*[\\/])?\.\.(?:[\\/]|$)).+$/;

export function prepararInterface({ raiz, perfil, pastaDoPerfil = '.', env = process.env, spawn = spawnSync }) {
  if (env.FORGE_ENTREGA_INTERFACE !== '1') return null;
  const iface = perfil?.entrega?.interface;
  if (!iface?.script) throw new ErroEntrega('o perfil não declara entrega.interface');
  if (!NOME.test(perfil?.nome ?? '') || !SCRIPT_RELATIVO.test(iface.script)) {
    throw new ErroEntrega('o script de publicação da interface deve ficar dentro da pasta do perfil');
  }
  const basePerfil = resolve(raiz, 'forge', 'perfis', perfil.nome);
  const script = resolve(basePerfil, iface.script);
  const rel = relative(basePerfil, script);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || isAbsolute(rel)) {
    throw new ErroEntrega('o script de publicação da interface deve ficar dentro da pasta do perfil');
  }
  if (!existsSync(script)) throw new ErroEntrega('falta o script de publicação da interface');
  const variaveis = iface.variaveis ?? [];
  const segredos = iface.segredos ?? [];
  const faltam = [...variaveis, ...segredos].filter((k) => !env[k]);
  if (faltam.length) throw new ErroEntrega(`faltam configuração ou credenciais da interface: ${faltam.join(', ')}`);
  const ambiente = Object.fromEntries([
    ...(env.PATH !== undefined ? [['PATH', env.PATH]] : env.Path !== undefined ? [['PATH', env.Path]] : []),
    ...['HOME', 'CI', ...variaveis, ...segredos].filter((k) => env[k] !== undefined).map((k) => [k, env[k]]),
  ]);
  for (const s of segredos) delete env[s];
  return () => spawn(bashDe(env), [script], { cwd: join(raiz, pastaDoPerfil), env: ambiente, stdio: 'inherit', windowsHide: true });
}

async function principal(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--adaptador') o.adaptador = argv[++i]; else if (argv[i] === '--raiz') o.raiz = argv[++i];
    else { console.error('uso: entrega.mjs [--adaptador <nome>] [--raiz <pasta>]'); return 2; }
  }
  const raiz = resolve(o.raiz ?? '.');
  const { lerConfig } = await import('../config.mjs');
  const { lerPerfil } = await import('../perfil.mjs');
  const config = lerConfig(raiz);
  const p = perfilDaEntrega(raiz, config);
  if (!p) { console.error('entrega: nenhum perfil de stack instalado declara entrega (forge/perfis/<perfil>/perfil.json)'); return 2; }
  let nome;
  try { nome = escolherAdaptador({ raiz, config, responsavel: lerPerfil().perfil, pedido: o.adaptador }).nome; } catch (e) { console.error(`entrega: ${e.message}`); return 2; }
  const env = { ...process.env };
  let interfaceWeb = null;
  if (ligada(env[variavelDeAtivacao(p.perfil, lerAdaptador(raiz, nome))])) {
    const { verificarExecucao } = await import('./aprovacao.mjs');
    await verificarExecucao(raiz, env);
    delete env.GITHUB_TOKEN;
    interfaceWeb = prepararInterface({ raiz, perfil: p.perfil, pastaDoPerfil: p.pasta, env });
    for (const s of p.perfil.entrega?.interface?.segredos ?? []) delete env[s];
  }
  const r = entregar({ raiz, perfil: p.perfil, pastaDoPerfil: p.pasta, adaptador: nome, env, interfaceWeb });
  (r.codigo ? console.error : console.log)(`entrega: ${r.mensagem}${r.registo ? ` (registo: ${r.registo})` : ''}`);
  return r.codigo;
}

if (ehPrincipal(import.meta.url)) {
  principal(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(`entrega: ${e.message}`); process.exitCode = 2; });
}
