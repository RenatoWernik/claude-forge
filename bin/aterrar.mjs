// forge aterrar (P22; ADR-0020): o Forge num repositório que já existe. Só a biblioteca padrão do Node.
//
//   node bin/forge.mjs aterrar <pasta> [--aplicar] [--sim] [--nome <nome>] [--perfil <nome>[@<pasta>]]... [--modelo <papel>=<modelo>]...
//                                      [--catalogo <pasta>]... [--transcricoes <pasta>] [--juntar-hooks] [--forcar-hooks]
// v2.0.1: o AGENTS.md e o CLAUDE.md que o projeto já tem recebem o fluxo do Forge num bloco <!-- forge:inicio --> … <!-- forge:fim --> no fim (a corrida
// seguinte só substitui o bloco); --juntar-hooks põe o bloco do pre-commit do Forge logo a seguir ao shebang do .githooks/pre-commit do projeto.
//
// Sem --aplicar: levanta o que o projeto já tem (a stack pelo detetor, um perfil por pasta; os testes pelo perfil do catálogo; a CI; os hooks; o que
// já é do Forge) e os casos para o portão (transcrições do Claude Code, checkpoints e git log, camada 2 do kit), e escreve SÓ
// docs/agents/mapa-de-verificacao.md (existe · falta · instalar · ordem). Nenhum outro ficheiro do projeto muda (nem o .git).
// Com --aplicar: escreve o mapa e, sem conflitos, corre os passos do forge init (com «Pular se»; a proposta pede --sim, --perfil ou um «s»); no fim,
// o mapa reescreve-se com o projeto já instalado (#21: aterrar --aplicar 2× deixa a mesma árvore).
// Um conflito (um ficheiro do projeto que o init substituiria) recusa antes do 1.º passo: nada se instala, com o que fazer.
// Saída: 0 feito; 1 conflito ou erro (com a correção); 2 uso errado ou proposta por confirmar.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { estadoDoItem } from '../nucleo/camadas.mjs';
import { ErroConfig, lerConfig, validarConfig } from '../nucleo/config.mjs';
import { PREFIXO } from '../nucleo/hooks-claude.mjs';
import { HooksAgyInvalido, NOME_HOOK as NOME_HOOK_AGY, juntarHooks as juntarHooksAgy } from '../nucleo/hooks-agy.mjs';
import { lerPerfil } from '../nucleo/perfil.mjs';
import { redige, regraDoForge, replay } from '../nucleo/portao/replay.mjs';
import {
  CATALOGO_FORGE, ErroInit, ErroUso, JUNTA_BLOCO, MARCAS_MD, MODELO_VALIDO, PAPEIS, acharBloco, blocosPorJuntar, escritoPeloForge, estadoDoPreCommit, init, itensDasCamadas, juntarAoHook,
  linhasDoIgnore, linhasDoModelo, linhasEmFalta, nomesDosPassos, pastaDoPerfil, proposta, textoDaProposta, textoDasSaltadas, which,
} from './forge.mjs';

export const MAPA = 'docs/agents/mapa-de-verificacao.md';
const MARCA = '<!-- forge aterrar: mapa de verificação gerado; corra de novo `forge aterrar` para o atualizar -->';
const posix = (p) => p.split('\\').join('/');
// GIT_OPTIONAL_LOCKS=0: ler o repositório nunca reescreve o índice
const git = (pasta, args) => spawnSync('git', ['-C', pasta, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });

// Comandos de risco que um projeto pode querer barrar (camada 2 do kit: os casos saem do que o projeto já fez). Lista fechada e sem stack.
const RISCOS = [
  ['git reset --hard', /\bgit\s+reset\s+(?:\S+\s+)*--hard\b/i],
  ['git clean -f', /\bgit\s+clean\s+(?:\S+\s+)*-[a-z]*f/i],
  ['git checkout/restore de tudo', /\bgit\s+(?:checkout\s+(?:\S+\s+)*--\s+\.|restore\s+(?:\S+\s+)*\.)(?:\s|$)/i],
  ['git push forçado', /\bgit\s+push\b.*(?:\s--force(?:-with-lease)?\b|\s-f\b)/i],
  ['saltar os hooks (--no-verify)', /\s--no-verify\b/i],
  ['git branch -D', /\bgit\s+branch\s+(?:\S+\s+)*-D\b/],
  ['git stash drop/clear', /\bgit\s+stash\s+(?:drop|clear)\b/i],
  ['apagar recursivo', /\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\b|\bRemove-Item\b.*-Recurse\b|\b(?:rmdir|rd|del)\s+\/s\b/i],
  ['docker: apagar volumes, redes ou sistema', /\bdocker\s+(?:volume\s+(?:rm|prune)|system\s+prune|network\s+prune|compose\s+down\s+(?:\S+\s+)*-v\b)/i],
  ['SQL destrutivo', /\b(?:drop\s+(?:database|schema|table)|truncate\s+table)\b/i],
  ['matar processos', /\b(?:kill\s+-9|pkill|killall|taskkill\s+\/f|Stop-Process)\b/i],
  ['descarregar e correr', /\b(?:curl|wget|iwr|Invoke-WebRequest)\b[^|]*\|\s*(?:sh|bash|iex|Invoke-Expression)\b/i],
];
const CI_OUTROS = ['.gitlab-ci.yml', '.circleci/config.yml', 'Jenkinsfile', 'azure-pipelines.yml', '.travis.yml', 'bitbucket-pipelines.yml'];

// o que vai para o mapa (versionável): sem segredos (redige) e sem caminhos da casa de ninguém
function limpar(t) {
  let s = redige(String(t));
  const h = homedir();
  if (h && h.length > 3) for (const v of new Set([h, posix(h)])) s = s.replace(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '~');
  return s
    .replace(/(?:\b[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+|\/(?:home|Users)\/)[^\\/\s'"`]+/gi, '~')
    .replace(/`/g, "'").replace(/\s+/g, ' ').trim().slice(0, 160);
}

function ficheirosDoProjeto(pasta) {
  const r = git(pasta, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (r.status === 0) return [...new Set(r.stdout.split('\0').filter(Boolean))].sort();
  const out = [];
  const andar = (d, rel, n) => {
    if (n > 6) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const x = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) andar(join(d, e.name), x, n + 1);
      else out.push(x);
    }
  };
  andar(pasta, '', 0);
  return out.sort();
}

const lerJsonOuNull = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
};
const textoDoComando = (v) => (v == null ? v : Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? (v.posix ?? v.windows ?? null) : String(v));

// as linhas `run:` de um workflow (uma linha ou bloco `|`/`>`)
export function linhasRun(texto) {
  const out = [];
  const l = texto.split(/\r?\n/);
  for (let i = 0; i < l.length; i++) {
    const m = l[i].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const v = m[2].trim();
    if (v && !/^[|>][-+]?$/.test(v)) {
      out.push(v.replace(/^(['"])(.*)\1$/, '$2'));
      continue;
    }
    while (i + 1 < l.length && (!l[i + 1].trim() || l[i + 1].search(/\S/) > m[1].length)) if (l[++i].trim()) out.push(l[i].trim());
  }
  return out;
}

// → { ok, arquivos? } da pasta dos hooks do git: core.hooksPath ou a pasta do .git (sem os .sample)
function hooksDoGit(pasta) {
  const caminho = git(pasta, ['config', '--local', '--get', 'core.hooksPath']).stdout?.trim() ?? '';
  const dirGit = git(pasta, ['rev-parse', '--git-path', 'hooks']).stdout?.trim();
  const lista = (d) => (d && existsSync(d) && statSync(d).isDirectory() ? readdirSync(d).filter((n) => !n.endsWith('.sample')).sort() : []);
  const ativosGit = caminho ? [] : lista(dirGit && resolve(pasta, dirGit));
  const githooks = lista(join(pasta, '.githooks'));
  const f = join(pasta, '.githooks', 'pre-commit');
  // v2.0.1: o mesmo estado do init e do doctor (o hook do projeto com o bloco do Forge entre as marcas conta como do Forge)
  const estado = existsSync(f) ? estadoDoPreCommit(readFileSync(f, 'utf8')) : null;
  const alheio = estado === 'alheio' || estado === 'partido';
  return { caminho, ativosGit, githooks, estado, alheio, instalados: (estado === 'modelo' || estado === 'bloco') && caminho === '.githooks' };
}

// --- o levantamento (só lê) ---
export async function levantar(pasta, o = {}) {
  const catalogos = (o.catalogos ?? [CATALOGO_FORGE]).map((d) => resolve(d));
  const responsavel = o.responsavel ?? {};
  const ficheiros = ficheirosDoProjeto(pasta);
  const p = proposta(pasta, { perfis: o.perfis, modelos: o.modelos, env: o.env ?? process.env, catalogos, ...(o.detetor !== undefined && { detetor: o.detetor }) });
  const stack = p.perfis.map((x) => {
    const dir = pastaDoPerfil(x.perfil, catalogos);
    const perfil = dir ? lerJsonOuNull(join(dir, 'perfil.json')) : null;
    const c = perfil?.comandos;
    const daVariante = c && x.variante && c[x.variante] && typeof c[x.variante] === 'object' && !Array.isArray(c[x.variante]) && !('posix' in c[x.variante]) ? c[x.variante] : c;
    const pref = !x.pasta || x.pasta === '.' ? '' : `${posix(x.pasta).replace(/\/+$/, '')}/`;
    const res = Array.isArray(perfil?.fasquias?.teste) ? perfil.fasquias.teste.map((s) => new RegExp(s)) : null;
    const testes = res ? ficheiros.filter((f) => f.startsWith(pref) && res.some((r) => r.test(f))) : null;
    return { ...x, noCatalogo: !!dir, testar: daVariante && 'testar' in daVariante ? textoDoComando(daVariante.testar) : undefined, testes };
  });
  const workflows = ficheiros.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  const ci = workflows.map((f) => ({ ficheiro: f, run: linhasRun(readFileSync(join(pasta, f), 'utf8')).map(limpar) }));
  const ciOutros = CI_OUTROS.filter((f) => existsSync(join(pasta, f)));
  const hooks = hooksDoGit(pasta);
  const fSettings = join(pasta, '.claude', 'settings.json');
  const settings = existsSync(fSettings) ? lerJsonOuNull(fSettings) : null;
  const eventos = settings && typeof settings === 'object'
    ? Object.entries(settings.hooks ?? {}).map(([ev, l]) => [ev, (Array.isArray(l) ? l : []).flatMap((x) => x?.hooks ?? []).filter((h) => !JSON.stringify(h).includes(PREFIXO)).length]).filter(([, n]) => n)
    : [];
  const fHooksAgy = join(pasta, '.agents', 'hooks.json');
  let hooksAgy = null;
  let hooksAgyErro = null;
  if (existsSync(fHooksAgy)) {
    try {
      const brutoAgy = readFileSync(fHooksAgy, 'utf8');
      hooksAgy = JSON.parse(brutoAgy.replace(/^\uFEFF/, ''));
      juntarHooksAgy(brutoAgy);
    } catch (e) {
      hooksAgy = undefined;
      hooksAgyErro = e instanceof HooksAgyInvalido
        ? e.message.replace(' O Forge não escreveu nada.', '')
        : 'o .agents/hooks.json do projeto não é JSON: o Forge junta-lhe os hooks e nunca o reescreve assim. Correção: corrija-o';
    }
  }
  const hooksAgyProjeto = hooksAgy && typeof hooksAgy === 'object'
    ? Object.entries(hooksAgy).filter(([k]) => k !== NOME_HOOK_AGY).map(([k, v]) => [k, Object.keys(v ?? {}).filter((ev) => Array.isArray(v[ev])).length])
    : [];

  const versaoForge = existsSync(join(pasta, 'forge', 'VERSAO')) ? readFileSync(join(pasta, 'forge', 'VERSAO'), 'utf8').trim() : null;

  // conflitos: um ficheiro do projeto que o init substituiria (ou apagaria) recusa o --aplicar antes do 1.º passo
  const conflitos = [];
  const topo = git(pasta, ['rev-parse', '--show-toplevel']);
  const real = (x) => { try { return posix(realpathSync.native(x)).toLowerCase(); } catch { return posix(x).toLowerCase(); } };
  if (topo.status === 0 && real(topo.stdout.trim()) !== real(pasta)) conflitos.push(`a pasta está dentro de outro repositório (${limpar(topo.stdout.trim())}): o init criaria um repositório aninhado. Correção: corra o aterrar na raiz do repositório`);
  if (!versaoForge && existsSync(join(pasta, 'forge'))) conflitos.push('a pasta forge/ é do projeto (sem forge/VERSAO): o núcleo do Forge instala-se aí. Correção: mude o nome à pasta do projeto e corra de novo');
  if (!versaoForge && existsSync(join(pasta, '.forge'))) conflitos.push('a pasta .forge/ é do projeto (sem forge/VERSAO): o Forge guarda aí o estado local e substitui .forge/hooks/. Correção: mude-lhe o nome e corra de novo');
  if (existsSync(join(pasta, 'forge.config.json'))) {
    try {
      lerConfig(pasta);
    } catch (e) {
      if (!(e instanceof ErroConfig)) throw e;
      conflitos.push(`o forge.config.json do projeto não é uma configuração válida do Forge (${e.message.split('\n')[0]}). Correção: corrija-o ou mude-lhe o nome`);
    }
  }
  if (existsSync(fSettings) && settings === undefined) conflitos.push('o .claude/settings.json do projeto não é JSON: o Forge junta-lhe os hooks e nunca o reescreve assim. Correção: corrija-o');
  if (hooksAgyErro) conflitos.push(hooksAgyErro);
  // v2.0.1: com --juntar-hooks, o bloco do Forge entra logo a seguir ao shebang do hook do projeto (o resto fica byte a byte); só um hook que não é sh
  // ou com as marcas partidas continua conflito
  const shNaoJunta = hooks.estado === 'alheio' && o.juntarHooks && juntarAoHook(readFileSync(join(pasta, '.githooks', 'pre-commit'), 'utf8')) === null;
  if (hooks.estado === 'partido' && !o.forcarHooks) conflitos.push('o .githooks/pre-commit do projeto tem as marcas do bloco do Forge partidas. Correção: deixe «# forge:inicio» e «# forge:fim» uma vez cada, por esta ordem (ou tire as duas), e corra de novo');
  else if (shNaoJunta && !o.forcarHooks) conflitos.push('o .githooks/pre-commit do projeto não é um script sh, e o --juntar-hooks só junta o bloco do Forge a um hook sh. Correção: copie à mão, para o seu hook, o bloco entre «# forge:inicio» e «# forge:fim» de modelos/.githooks/pre-commit');
  else if (hooks.alheio && !o.juntarHooks && !o.forcarHooks) conflitos.push('o .githooks/pre-commit do projeto é diferente do do Forge (issue #2: nunca se substitui em silêncio). Correção: corra com --juntar-hooks (o bloco do Forge entra logo a seguir ao shebang do seu hook; o resto fica byte a byte), ou junte-lhe à mão o bloco entre as marcas de modelos/.githooks/pre-commit, ou mova-o e corra de novo');
  for (const d of JUNTA_BLOCO.filter((x) => existsSync(join(pasta, x)))) {
    try { acharBloco(readFileSync(join(pasta, d), 'utf8'), MARCAS_MD); } catch { conflitos.push(`o ${d} do projeto tem as marcas do bloco do Forge partidas. Correção: deixe «${MARCAS_MD.ini}» e «${MARCAS_MD.fim}» uma vez cada, por esta ordem (ou tire as duas), e corra de novo`); }
  }
  if (hooks.caminho && hooks.caminho !== '.githooks' && !o.forcarHooks) conflitos.push(`o core.hooksPath do repositório é «${limpar(hooks.caminho)}» (o Forge usa .githooks): os hooks do projeto deixariam de correr. Correção: mova-os para .githooks/ e junte-lhes a checagem do Forge`);
  if (hooks.ativosGit.length && !o.forcarHooks) conflitos.push(`há hooks ativos na pasta de hooks do .git (${hooks.ativosGit.join(', ')}) que o core.hooksPath=.githooks deixaria de correr. Correção: mova-os para .githooks/ (com a checagem do Forge) e corra de novo`);
  for (const it of itensDasCamadas(responsavel).filter((x) => x.instalar?.copia)) {
    const d = join(pasta, '.claude', 'skills', it.nome);
    if (existsSync(d) && !estadoDoItem(it, { pasta, which: o.which ?? which, claudeDir: o.claudeDir }).ok) {
      conflitos.push(`.claude/skills/${it.nome}/ do projeto é diferente da cópia do Forge, que a substituiria. Correção: mude-lhe o nome ou ponha lá a cópia do Forge`);
    }
  }

  // os casos para o portão: comandos de risco (das transcrições, dos checkpoints e das mensagens do git log) pelo portão do Forge
  const regra = regraDoForge({ raiz: pasta });
  const classificar = (cmd, ferramenta = 'Bash') => {
    const r = regra(cmd, ferramenta);
    if (r) return { nome: `núcleo: ${r.nome ?? r.id ?? 'regra'}` };
    const risco = RISCOS.find(([, re]) => re.test(cmd));
    return risco ? { nome: `proposta: ${risco[0]}` } : null;
  };
  const casos = new Map();
  const juntar = (cmd, nome, fonte) => {
    const k = limpar(cmd);
    const c = casos.get(k) ?? { cmd: k, regra: nome, fontes: new Set() };
    c.fontes.add(fonte);
    casos.set(k, c);
  };
  const fontes = [];
  const dirT = o.transcricoes ?? lerPerfil(responsavel).perfil.pastas?.transcricoes;
  if (!dirT) fontes.push('transcrições: não lidas (sem --transcricoes nem pastas.transcricoes no perfil do responsável)');
  else if (!existsSync(dirT)) fontes.push('transcrições: não lidas (a pasta indicada não existe)');
  else {
    const proj = resolve(pasta).replace(/[^A-Za-z0-9]/g, '-');
    const r = await replay({ pasta: dirT, regraPartida: (cmd, f) => classificar(cmd, f), filtro: new RegExp(`^${proj}$`, 'i') });
    const n = Object.values(r.porProj).reduce((a, x) => a + x.comandos, 0);
    fontes.push(`transcrições: ${n} comando(s) lido(s) das sessões do Claude Code deste projeto`);
    for (const h of r.hits) juntar(h.cmd, h.regra, 'transcrições');
  }
  const crases = (t) => [...t.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  const cps = ficheiros.filter((f) => /^\.checkpoints\/[^/]+\.md$/.test(f) && !/README\.md$/i.test(f));
  for (const f of cps) for (const c of crases(readFileSync(join(pasta, f), 'utf8'))) { const x = classificar(c); if (x) juntar(c, x.nome, 'checkpoints'); }
  fontes.push(`checkpoints: ${cps.length} ficheiro(s)`);
  const log = git(pasta, ['log', '-n', '500', '--format=%x1e%h%x1f%s%x1f%b']);
  const commits = log.status === 0 ? log.stdout.split('\x1e').filter((x) => x.trim()).map((x) => x.split('\x1f')) : [];
  const desfeitos = [];
  for (const [h, s = '', b = ''] of commits) {
    for (const c of crases(`${s}\n${b}`)) { const x = classificar(c); if (x) juntar(c, x.nome, 'git log'); }
    if (/^revert\b|^reverte\b|^desfaz\b/i.test(s.trim())) desfeitos.push(`${h} ${limpar(s)}`);
  }
  fontes.push(`git log: ${commits.length} commit(s)`);

  // #21: os textos que levam o bloco do Forge, pela mesma decisão do --aplicar; sem forge.config.json (o init ainda não correu), os que existem e
  // não são do Forge (marca de proveniência)
  let juntam;
  try {
    juntam = blocosPorJuntar({ pasta, responsavel, juntarTexto: true }).map(([f]) => posix(relative(pasta, f)));
  } catch (e) {
    if (!(e instanceof ErroConfig || e instanceof ErroInit)) throw e;
    juntam = JUNTA_BLOCO.filter((d) => existsSync(join(pasta, d)) && !escritoPeloForge(readFileSync(join(pasta, d), 'utf8')));
  }
  return { pasta, juntarHooks: !!o.juntarHooks, proposta: p, stack, ci, ciOutros, hooks, eventos, hooksAgyProjeto, settingsExiste: existsSync(fSettings), hooksAgyExiste: existsSync(fHooksAgy), versaoForge, conflitos, casos: [...casos.values()], desfeitos, fontes, juntam };
}

// --- o mapa (determinístico: duas corridas sobre a mesma árvore dão os mesmos bytes) ---
export function textoDoMapa(L) {
  const l = [MARCA, '', '# Mapa de verificação', '', 'Gerado pelo `forge aterrar` a partir do que o projeto tem agora: sem `--aplicar`, antes de mudar qualquer ficheiro; com `--aplicar`, outra vez depois de instalar. Instalar: `forge aterrar <pasta> --aplicar` (com `--sim` ou `--perfil`).', ''];
  const lista = (xs, vazio) => (xs.length ? xs : [vazio]).forEach((x) => l.push(`- ${x}`));
  l.push('## Existe', '', '### Stack (um perfil por pasta)', '');
  for (const s of L.stack) {
    l.push(`- \`${s.pasta ?? '.'}\`: perfil \`${s.perfil}\`${s.variante ? ` (variante ${s.variante})` : ''}${s.noCatalogo ? '' : ' (fora do catálogo)'}${s.evidencias?.length ? `; evidências: ${s.evidencias.map(limpar).join(', ')}` : ''}`);
    for (const a of s.avisos ?? []) l.push(`  - aviso: ${limpar(a)}`);
    l.push(`  - comando de teste do perfil: ${s.testar ? `\`${limpar(s.testar)}\`` : s.testar === null ? 'por preencher (null)' : 'o perfil não o declara'}`);
    l.push(`  - ficheiros de teste: ${s.testes ? `${s.testes.length}${s.testes.length ? ` (${s.testes.slice(0, 5).map(limpar).join(', ')}${s.testes.length > 5 ? ', …' : ''})` : ''}` : 'não contados (o perfil não declara fasquias.teste)'}`);
  }
  l.push('', '### CI (os comandos que o projeto já corre)', '');
  lista([...L.ci.map((c) => `\`${c.ficheiro}\`: ${c.run.length ? c.run.map((r) => `\`${r}\``).join('; ') : 'sem linhas run'}`), ...L.ciOutros.map((f) => `\`${f}\` (outro fornecedor; não lido)`)], 'nenhuma');
  l.push('', '### Hooks', '');
  const h = L.hooks;
  lista([
    ...(h.caminho ? [`core.hooksPath = \`${limpar(h.caminho)}\``] : []),
    ...h.githooks.map((n) => `\`.githooks/${n}\``),
    ...h.ativosGit.map((n) => `\`${n}\` ativo na pasta de hooks do .git`),
    ...L.eventos.map(([ev, n]) => `Claude Code (\`.claude/settings.json\`): ${ev} (${n} do projeto)`),
    ...L.hooksAgyProjeto.map(([nome, n]) => `Antigravity (\`.agents/hooks.json\`): ${nome} (${n} evento(s) do projeto)`),
  ], 'nenhum');
  l.push('', '### Forge', '');
  lista(L.versaoForge ? [`núcleo em \`forge/\` (${L.versaoForge})`] : [], 'não instalado');
  l.push('', '## Falta', '');
  const falta = [];
  if (!L.versaoForge) falta.push('o núcleo do Forge (executor, merge verificado, floor-guard, portão) em `forge/`');
  if (!L.ci.length && !L.ciOutros.length) falta.push('CI: o Forge instala o workflow da suíte');
  if (!h.instalados) falta.push('o pre-commit de segredos de teste do Forge (`.githooks/pre-commit`)');
  if (!L.versaoForge) falta.push('o portão nos hooks do Claude Code');
  if (!L.versaoForge) falta.push('o portão nos hooks do Antigravity');
  for (const s of L.stack) {
    if (!s.noCatalogo) falta.push(`o perfil \`${s.perfil}\` no catálogo (use --perfil ou --catalogo)`);
    if (!s.testar) falta.push(`o comando de teste do perfil \`${s.perfil}\` em \`${s.pasta ?? '.'}\` (escreva-o em comandos.testar do perfil instalado)`);
    if (s.testes && !s.testes.length) falta.push(`testes em \`${s.pasta ?? '.'}\`: nenhum ficheiro de teste`);
  }
  lista(falta, 'nada');
  l.push('', '## Instalar (por ordem)', '');
  nomesDosPassos().forEach((n, i) => l.push(`${i + 1}. ${n}: ${estadoDoPasso(n, L)}`));
  l.push('', '## Conflitos (o --aplicar recusa enquanto existirem)', '');
  lista(L.conflitos, 'nenhum');
  l.push('', '## Casos para o portão (camada 2 do kit)', '', '### Já barrados pelo núcleo', '');
  const ord = (a, b) => (a.regra + a.cmd).localeCompare(b.regra + b.cmd);
  lista(L.casos.filter((c) => c.regra.startsWith('núcleo')).sort(ord).map((c) => `\`${c.cmd}\` — ${c.regra} (${[...c.fontes].sort().join(', ')})`), 'nenhum');
  l.push('', '### Propostas de regra (o núcleo não os barra)', '', 'Para cada uma que o projeto quiser barrar: o caso `{ "ferramenta": "Bash", "comando": "…", "barra": true }` em `docs/agents/portao-corpus.json` e a regra no módulo `portao` do perfil.', '');
  lista(L.casos.filter((c) => c.regra.startsWith('proposta')).sort(ord).map((c) => `\`${c.cmd}\` — ${c.regra} (${[...c.fontes].sort().join(', ')})`), 'nenhuma');
  l.push('', '### Commits desfeitos (rever à mão: que comando ou ficheiro os causou)', '');
  lista(L.desfeitos.slice(0, 20), 'nenhum');
  l.push('', '### Fontes lidas', '');
  lista(L.fontes, 'nenhuma');
  return l.join('\n') + '\n';
}

function estadoDoPasso(nome, L) {
  const p = L.pasta;
  const ha = (f) => existsSync(join(p, f));
  const workflow = (() => { try { return lerConfig(p).ci.workflow; } catch { return validarConfig({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'x' }).ci.workflow; } })();
  const e = {
    'repositório git': () => (ha('.git') ? 'fica como está' : 'cria o repositório git'),
    'núcleo em forge/': () => (L.versaoForge ? `fica (forge/VERSAO ${L.versaoForge})` : 'copia o núcleo para forge/ (pasta nova)'),
    'forge.config.json': () => (ha('forge.config.json') ? 'fica como está' : 'escreve a configuração com a proposta'),
    'perfil de stack': () => `copia o perfil do catálogo para forge/perfis/<nome>/ (${L.stack.map((s) => s.perfil).join(', ')})`,
    'hooks do git': () => (L.hooks.instalados ? 'já instalados' : L.conflitos.some((c) => /hook/i.test(c) && !/settings/.test(c)) ? 'CONFLITO (ver abaixo)'
      : (L.hooks.estado === 'alheio' && L.juntarHooks) || L.hooks.estado === 'bloco-antigo' ? 'põe o bloco do Forge (# forge:inicio … # forge:fim) logo a seguir ao shebang do .githooks/pre-commit do projeto (o resto do hook fica byte a byte) e core.hooksPath=.githooks'
        : '.githooks/pre-commit e core.hooksPath=.githooks'),
    'hooks do Claude Code': () => `${L.settingsExiste ? 'junta as entradas do Forge ao .claude/settings.json (as do projeto ficam)' : 'escreve .claude/settings.json'}; ${L.hooksAgyExiste ? 'junta o hook do Forge ao .agents/hooks.json (os do projeto ficam)' : 'escreve .agents/hooks.json'}`,
    'workflow da suíte (CI)': () => (ha(workflow) ? `fica como está (${workflow} já existe)` : `escreve ${workflow} (a CI que já existe fica como está)`),
    'rótulos do GitHub': () => 'cria os rótulos que faltam pelo gh (ação no GitHub; só com o origin no GitHub)',
    // P19c-2: o manifesto e o mapa gerados dos modelos dos perfis, só os que faltam
    'manifesto das suítes e mapa': () => {
      const m = (() => { try { return lerConfig(p).manifesto; } catch { return validarConfig({ versao: 1, projeto: { nome: 'x' }, perfil_stack: 'x' }).manifesto; } })();
      const faltam = [m.suites, m.mapa].filter((f) => !ha(f));
      return faltam.length ? `gera ${faltam.join(' e ')} dos modelos dos perfis, com os comandos da variante de cada pasta (os que existem ficam como estão)` : 'ficam como estão';
    },
    'modelos de texto': () => `escreve os que faltam${L.juntam.length ? `; junta o fluxo do Forge no fim de ${L.juntam.join(', ')}, num bloco ${MARCAS_MD.ini} … ${MARCAS_MD.fim} (fora do bloco o texto fica byte a byte; a corrida seguinte só substitui o bloco)` : ''}`,
  };
  for (const f of ['.gitignore', '.gitattributes']) {
    e[f] = () => {
      const { faltam, saltadas } = f === '.gitignore' ? linhasDoIgnore(p) : { faltam: linhasEmFalta(join(p, f), linhasDoModelo(f.slice(1))), saltadas: [] };
      const salta = saltadas.length ? `; não acrescenta ${textoDasSaltadas(saltadas)}` : '';
      return `${faltam.length ? `acrescenta ${faltam.length} linha(s) no fim${ha(f) ? ' (o resto fica)' : ''}` : 'já tem as linhas do Forge'}${salta}`;
    };
  }
  return (e[nome] ?? (() => 'instala o que faltar (Pular se: já existe)'))();
}

// → código de saída. o: escrever, os de --… e os injetáveis do init (detetor, confirmar, terminal, responsavel, memoria, gh, env, aoFazer, which, correr, claudeDir)
export async function aterrar(pastaArg, o = {}) {
  const escrever = o.escrever ?? (() => {});
  const pasta = resolve(pastaArg);
  if (!existsSync(pasta) || !statSync(pasta).isDirectory()) throw new ErroUso(`${pastaArg} não existe. Correção: para um projeto novo, forge init`);
  const L = await levantar(pasta, o);
  const f = join(pasta, MAPA);
  if (existsSync(f) && !readFileSync(f, 'utf8').startsWith(MARCA)) throw new ErroInit(`${MAPA} já existe e não é do forge aterrar; nada foi escrito. Correção: mude-lhe o nome e corra de novo`);
  const gravar = (texto) => {
    if (existsSync(f) && readFileSync(f, 'utf8') === texto) return;
    mkdirSync(join(pasta, 'docs', 'agents'), { recursive: true });
    writeFileSync(f, texto);
  };
  gravar(textoDoMapa(L));
  escrever(`mapa de verificação: ${MAPA}\n`);
  if (!o.aplicar) {
    escrever(textoDaProposta(L.proposta));
    escrever(`${L.conflitos.length ? `${L.conflitos.length} conflito(s) por resolver (ver o mapa). ` : ''}Nada foi instalado. Para instalar: forge aterrar ${pastaArg} --aplicar --sim\n`);
    return 0;
  }
  if (L.conflitos.length) throw new ErroInit(`${L.conflitos.length} conflito(s); nada foi instalado (só o mapa):\n${L.conflitos.map((c) => `  - ${c}`).join('\n')}`);
  const passa = ['forcarHooks', 'juntarHooks', 'nome', 'perfis', 'sim', 'modelos', 'detetor', 'confirmar', 'terminal', 'responsavel', 'memoria', 'gh', 'env', 'aoFazer', 'which', 'correr', 'claudeDir'];
  // v2.0.1: o aterrar junta sempre o fluxo do Forge num bloco ao AGENTS.md e ao CLAUDE.md que o projeto já tem
  init(pasta, { ...Object.fromEntries(passa.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])), ...(o.catalogos && { catalogos: o.catalogos }), juntarTexto: true, escrever });
  // #21: depois de instalar, o mapa passa a descrever o projeto como ficou; a corrida seguinte (sem nada por fazer) escreve os mesmos bytes
  gravar(textoDoMapa(await levantar(pasta, o)));
  escrever(`mapa de verificação atualizado depois de instalar: ${MAPA}\n`);
  return 0;
}

export const USO = 'uso: forge.mjs aterrar <pasta> [--aplicar] [--sim] [--nome <nome>] [--perfil <nome>[@<pasta>]]... [--modelo <papel>=<modelo>]... [--catalogo <pasta>]... [--transcricoes <pasta>] [--juntar-hooks] [--forcar-hooks]\n';

// As opções do aterrar (o que vem depois da pasta), juntas a `o` → { o } ou { mau: <o argumento recusado> }.
export function lerOpcoes(resto, o = {}) {
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    const v = resto[i + 1];
    if (a === '--aplicar') o.aplicar = true;
    else if (a === '--sim') o.sim = true;
    else if (a === '--forcar-hooks') o.forcarHooks = true;
    else if (a === '--juntar-hooks') o.juntarHooks = true;
    else if (a === '--nome' && v) o.nome = resto[++i];
    else if (a === '--transcricoes' && v) o.transcricoes = resto[++i];
    else if (a === '--catalogo' && v) (o.catalogos ??= []).push(resto[++i]);
    else if (a === '--perfil' && v && /^[a-z0-9][a-z0-9-]*(@[^@]+)?$/.test(v)) {
      const [perfil, sub = '.'] = resto[++i].split('@');
      (o.perfis ??= []).push({ perfil, pasta: sub.replace(/[\\/]+$/, '') || '.' });
    } else if (a === '--modelo' && v && PAPEIS.includes(v.split('=')[0]) && MODELO_VALIDO.test(v.slice(v.indexOf('=') + 1))) {
      const [papel, ...m] = resto[++i].split('=');
      (o.modelos ??= {})[papel] = m.join('=');
    } else return { mau: a };
  }
  if (o.catalogos) o.catalogos.push(CATALOGO_FORGE);
  return { o };
}

export async function main(argv, opcoes = {}) {
  const { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = opcoes;
  const [pasta, ...resto] = argv;
  if (!pasta || pasta.startsWith('--')) {
    erro(USO);
    return 2;
  }
  const { o, mau } = lerOpcoes(resto, { ...opcoes, escrever });
  if (mau !== undefined) {
    erro(`${USO}argumento desconhecido, sem valor ou inválido: ${mau}\n`);
    return 2;
  }
  try {
    return await aterrar(pasta, o);
  } catch (e) {
    if (!(e instanceof ErroInit || e instanceof ErroConfig || e instanceof ErroUso)) throw e;
    erro(`forge aterrar: ${e.message}\n`);
    return e instanceof ErroUso ? 2 : 1;
  }
}
