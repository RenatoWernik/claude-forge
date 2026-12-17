#!/usr/bin/env node
// CLI do Forge v2 (P03b: init e doctor mínimos; P21: o instalador completo). Só a biblioteca padrão do Node.
//
//   node bin/forge.mjs init <pasta> [--nome <nome>] [--perfil <nome>[@<pasta>]]... [--sim] [--modelo <papel>=<modelo>]... [--catalogo <pasta>] [--forcar-hooks]
//   node bin/forge.mjs doctor <pasta> [--catalogo <pasta>]
//   node bin/forge.mjs sync-hooks [<pasta>]   (P21: os hooks do .claude/settings.json e a cópia em uso do portão; ver nucleo/hooks-claude.mjs)
//   node bin/forge.mjs memoria --plano|--aplicar [--raiz <pasta>]   (P17: o ai-memory do projeto; ver nucleo/memoria/memoria.mjs)
//   node bin/forge.mjs aterrar <pasta> [--aplicar] [...]   (P22: o Forge num repositório existente; ver bin/aterrar.mjs)
//
// init: passos com «Pular se» (retoma a meio; a 2.ª corrida não muda nenhum ficheiro). Só escreve dentro de <pasta> (salvo a pasta de dados do
//   ai-memory que o perfil do responsável nomeia); nunca instala nada global. O núcleo vai para <pasta>/forge/ com forge/VERSAO e forge/MANIFESTO.json.
//   Um forge/ de outra versão nunca é sobrescrito (a v2.0 não tem comando de atualização: apaga-se forge/ e corre-se o init desta versão).
//   Sem forge.config.json, mostra antes a PROPOSTA (perfil de stack pelo detetor, ADR-0020; um modelo por papel, ADR-0017) e só escreve com --sim,
//   --perfil (substitui a proposta do detetor) ou um «s» no terminal; sem terminal e sem os dois, sai 2 com a proposta. O perfil de stack vem do
//   catálogo (--catalogo primeiro, depois perfis/stack/ do Forge) e fica em forge/perfis/<nome>/.
// doctor: confere o que o init instalou; uma linha `ok <item>` ou `FAIL <item>: <problema>. Correção: <…>` por item; `AVISO <item>: …` (o runner
//   da CI num repositório privado, P13b; os campos por preencher do perfil de stack, P21) não muda a saída.
// Saída: 0 tudo bem (avisos incluídos); 1 algo em falta ou inválido; 2 uso errado (ou a proposta por confirmar).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ErroConfig, lerConfig, validarConfig } from '../nucleo/config.mjs';
import { ErroGeracao, gerarManifesto } from '../nucleo/manifesto-gerado.mjs';
import { entradasDe, nomesDe } from '../nucleo/perfis-stack.mjs';
import { SettingsInvalido, doForge as ehDoForge, main as syncHooks, porSincronizar, sincronizar } from '../nucleo/hooks-claude.mjs';
import { HooksAgyInvalido, doForge as ehDoForgeAgy, main as syncHooksAgy, porSincronizar as porSincronizarAgy, sincronizar as sincronizarAgy } from '../nucleo/hooks-agy.mjs';
import { problemasDeForma } from '../nucleo/motor/falhas-conhecidas.mjs';
import { main as memoria } from '../nucleo/memoria/memoria.mjs';
import { lerPerfil } from '../nucleo/perfil.mjs';
import { ErroEntrega, escolherAdaptador, lerAdaptador, perfilDaEntrega, renderizarWorkflow, variavelDeAtivacao } from '../nucleo/entrega/entrega.mjs';
import { estadoDoItem, instalarCamadas } from '../nucleo/camadas.mjs';
import { skillsDoProjeto } from '../nucleo/skills.mjs';
import { compila as compilaFasquias, fasquiasDoProjeto } from '../nucleo/portao/fasquias.mjs';

import { lerManifesto, shaDe } from '../nucleo/motor/executor.mjs';
import { validar as validarRisco } from '../nucleo/motor/risco.mjs';
import { atualizar, prontidao } from './atualizar.mjs';
import { ehPrincipal } from '../nucleo/principal.mjs';
export const VERSAO_FORGE = '2.3.3';
const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NUCLEO = join(RAIZ_FORGE, 'nucleo');
const MODELOS = join(RAIZ_FORGE, 'modelos');
const FORA_DO_NUCLEO = new Set(['testes']); // os testes do Forge não vão para os projetos

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const posix = (p) => p.split('\\').join('/');

function ficheirosDoNucleo(dir = NUCLEO, base = NUCLEO) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => !(dir === base && FORA_DO_NUCLEO.has(e.name)))
    .flatMap((e) => (e.isDirectory() ? ficheirosDoNucleo(join(dir, e.name), base) : [posix(relative(base, join(dir, e.name)))]))
    .sort();
}

export function manifestoDoNucleo() {
  const ficheiros = Object.fromEntries(ficheirosDoNucleo().map((f) => [f, sha256(readFileSync(join(NUCLEO, f)))]));
  const versao = `${VERSAO_FORGE}+${sha256(JSON.stringify(ficheiros)).slice(0, 12)}`;
  return { versao, ficheiros };
}

export const modeloDoPreCommit = () => readFileSync(join(MODELOS, '.githooks', 'pre-commit'), 'utf8').replace(/\r\n/g, '\n');
export const linhasDoModelo = (nome) => readFileSync(join(MODELOS, nome), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));

// v2.0.1: o bloco do Forge dentro de um ficheiro do projeto (AGENTS.md, CLAUDE.md, um pre-commit), entre duas linhas-marca. O Forge só escreve entre
// as marcas; fora delas o texto fica byte a byte. → { inicio, fim } (fim inclui a quebra de linha da marca final) | null; marcas partidas lançam.
export const MARCAS_MD = { ini: '<!-- forge:inicio -->', fim: '<!-- forge:fim -->' };
export const MARCAS_SH = { ini: '# forge:inicio', fim: '# forge:fim' };
const linhasCom = (t, m) => [...t.matchAll(new RegExp(`^${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[ \\t][^\\n]*)?\\r?$`, 'gm'))];
export function acharBloco(t, { ini, fim }) {
  const a = linhasCom(t, ini), b = linhasCom(t, fim);
  if (!a.length && !b.length) return null;
  if (a.length !== 1 || b.length !== 1 || b[0].index < a[0].index) throw new ErroInit(`as marcas «${ini}» e «${fim}» estão partidas (têm de aparecer uma vez cada, por esta ordem)`);
  const f = b[0].index + b[0][0].length;
  return { inicio: a[0].index, fim: t[f] === '\n' ? f + 1 : f };
}
// o texto com o bloco posto (substitui o que lá está; sem bloco, inserir(t, bloco) decide onde; null = não se pode inserir)
export function porBloco(t, bloco, marcas, inserir) {
  const b = acharBloco(t, marcas);
  return b ? t.slice(0, b.inicio) + bloco + t.slice(b.fim) : inserir(t, bloco);
}
const noFim = (t, bloco) => `${t}${t && !t.endsWith('\n') ? '\n' : ''}${bloco}`;
// num hook do projeto, o bloco vai logo a seguir ao shebang: um hook que acaba em `exit 0` (ou em `exec`) nunca correria um bloco posto no fim
const SHEBANG_SH = /^#![ \t]*(?:\/usr\/bin\/env[ \t]+)?(?:\S*\/)?(?:sh|bash|dash|zsh|ksh)(?:[ \t][^\n]*)?\r?$/m;
const aSeguirAoShebang = (t, bloco) => {
  const m = t.match(SHEBANG_SH);
  if (!m || m.index !== 0) return null;
  const f = m[0].length;
  return t[f] === '\n' ? t.slice(0, f + 1) + bloco + t.slice(f + 1) : `${t}\n${bloco}`;
};
export const blocoDoPreCommit = () => { const t = modeloDoPreCommit(); const b = acharBloco(t, MARCAS_SH); return t.slice(b.inicio, b.fim); };
export const juntarAoHook = (t) => porBloco(t, blocoDoPreCommit(), MARCAS_SH, aSeguirAoShebang);
// os pre-commit que versões anteriores do Forge instalaram inteiros (sha256 do texto com LF): são do Forge, nunca do projeto
const PRE_COMMIT_ANTERIORES = new Set([
  'dce32b06e041d4a38461bd22a36c91eb7f44f8db58573ab263e5526a33414dff', // 2.0.0 original
  'e7d86b2758cd5e55202b7ee201891eeca48a2924304068d541cb76ed3e2b0f9c', // 2.0.0 fixture higienizada (T23)
]);
// → 'modelo' | 'antigo' (de uma versão anterior) | 'bloco' (o do projeto com o bloco atual) | 'bloco-antigo' | 'partido' (marcas partidas) | 'alheio'
export function estadoDoPreCommit(texto) {
  const t = texto.replace(/\r\n/g, '\n');
  if (t === modeloDoPreCommit()) return 'modelo';
  if (PRE_COMMIT_ANTERIORES.has(sha256(t))) return 'antigo';
  let b;
  try { b = acharBloco(t, MARCAS_SH); } catch { return 'partido'; }
  if (!b) return 'alheio';
  return t.slice(b.inicio, b.fim) === blocoDoPreCommit() ? 'bloco' : 'bloco-antigo';
}

// v2.0.1 (#4): as linhas do modelo do .gitignore que faltam, sem as que ignorariam ficheiros que o projeto já versiona (um projeto real versiona os
// .checkpoints/*.md: com a linha, os novos deixavam de entrar). → { faltam, saltadas: [{ linha, n }] }. As negações (!x) nunca se saltam.
export function linhasDoIgnore(pasta) {
  const modelo = linhasDoModelo('gitignore');
  const negacoes = modelo.filter((l) => l.startsWith('!'));
  const faltam = [];
  const saltadas = [];
  for (const l of linhasEmFalta(join(pasta, '.gitignore'), modelo)) {
    const r = l.startsWith('!') ? null : spawnSync('git', ['-C', pasta, 'ls-files', '-z', '--cached', '--ignored', `--exclude=${l}`, ...negacoes.map((n) => `--exclude=${n}`)], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
    const n = r?.status === 0 ? r.stdout.split('\0').filter(Boolean).length : 0;
    if (n) saltadas.push({ linha: l, n });
    else faltam.push(l);
  }
  return { faltam, saltadas };
}
export const textoDasSaltadas = (saltadas) => saltadas.map((s) => `«${s.linha}» (o projeto versiona ${s.n} ficheiro(s) que ela ignoraria)`).join(', ');
const NOME_VALIDO = /^[a-z0-9][a-z0-9-]{0,39}$/;
const nomeDaPasta = (pasta) => basename(resolve(pasta)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'projeto';

// P18: os modelos de texto [origem em modelos/, destino no projeto]. Os princípios do método vão para docs/agents/ (a constituição
// do projeto, em .specify/memory/, escreve-a o projeto com a speckit-constitution); marcadores.json não vai; as licenças vão pelo passo de terceiros.
const modelosDeTexto = () => [
  ['AGENTS.md', 'AGENTS.md'],
  ['CLAUDE.md', 'CLAUDE.md'],
  ['GEMINI.md', 'GEMINI.md'],
  ['constituicao.md', 'docs/agents/principios-do-metodo.md'],
  ...['docs/agents', '.claude/agents', '.codex/agents'].flatMap((d) =>
    readdirSync(join(MODELOS, d)).filter((n) => /\.(?:md|toml)$/.test(n)).sort().map((n) => [`${d}/${n}`, `${d}/${n}`]),
  ),
];
const MARCADOR = /\{\{([^{}]*)\}\}/g;

// #3: o material de terceiros vai com a licença (a MIT pede o aviso em todas as cópias). Caminhos relativos a modelos/, iguais no projeto: as skills
// copiadas tal e qual que estiverem em modelos/.claude/skills/ (nunca renderizadas) e cada LICENSE de modelos/ ao lado do texto que adapta
// (docs/agents/LICENSE). As skills de terceiros/skills/ (o humanizer) vão pelo passo «skills e plugins» (P21b), com a licença.
// O que veio do Forge v1 vai dentro do núcleo, com a licença em forge/terceiros/forge-v1/LICENSE.
const LICENCA = /^(?:LICEN[CS]E|COPYING)(?:\.[A-Za-z0-9]+)?$/;
const todosEm = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? todosEm(join(d, e.name)) : [join(d, e.name)]));
export const copiasDeTerceiros = () =>
  todosEm(MODELOS).map((f) => posix(relative(MODELOS, f))).filter((f) => f.startsWith('.claude/skills/') || LICENCA.test(basename(f))).sort();

// Troca cada {{fonte:caminho}} pelo escalar da configuração (com os padrões) ou do perfil do responsável; null ou em falta →
// o sem_valor da lista. Um marcador fora da lista, sem valor nem sem_valor, ou que não é escalar, é erro (nunca fica no texto).
// As expressões do GitHub Actions (`${{ … }}`, no workflow da suíte, P13) não são marcadores: ficam como estão (também com os `{0}` do `format`, P13b).
export const ACOES = /\$\{\{(?:[^{}]|\{\d+\})*\}\}/g;
export function renderizar(texto, { config, perfil, lista }) {
  const conhecidos = new Map(lista.map((m) => [m.marcador, m]));
  const acoes = [];
  const saida = texto.replace(/\r\n/g, '\n').replace(ACOES, (a) => `\u0000${acoes.push(a) - 1}\u0000`).replace(MARCADOR, (_, nome) => {
    const m = conhecidos.get(nome);
    if (!m) throw new ErroInit(`marcador {{${nome}}} desconhecido (não está em modelos/marcadores.json)`);
    const [fonte, caminho] = nome.split(':');
    const v = caminho.split('.').reduce((o, k) => (o == null ? undefined : o[k]), fonte === 'config' ? config : perfil);
    if (v == null) {
      if (m.sem_valor === undefined) throw new ErroInit(`marcador {{${nome}}} sem valor nem sem_valor`);
      return m.sem_valor;
    }
    if (typeof v === 'object') throw new ErroInit(`marcador {{${nome}}} não é um escalar`);
    return String(v);
  });
  if (/\{\{|\}\}/.test(saida)) throw new ErroInit('chavetas de marcador por resolver num modelo de texto');
  return saida.replace(/\u0000(\d+)\u0000/g, (_, i) => acoes[+i]);
}

export function linhasEmFalta(ficheiro, linhas) {
  const atuais = existsSync(ficheiro) ? new Set(readFileSync(ficheiro, 'utf8').split(/\r?\n/).map((l) => l.trim())) : new Set();
  return linhas.filter((l) => !atuais.has(l));
}

// Cada passo: { nome, pularSe(ctx) → motivo | null, fazer(ctx) }.
const PASSOS = [
  {
    nome: 'repositório git',
    pularSe: (c) => (existsSync(join(c.pasta, '.git')) ? 'já é um repositório git' : null),
    fazer: (c) => {
      mkdirSync(c.pasta, { recursive: true });
      execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: c.pasta, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    },
  },
  {
    nome: 'núcleo em forge/',
    pularSe: (c) => {
      const f = join(c.pasta, 'forge', 'VERSAO');
      if (!existsSync(f)) return null;
      const instalada = readFileSync(f, 'utf8').trim();
      if (instalada === c.manifesto.versao) return `forge/VERSAO já é ${instalada}`;
      throw new ErroInit(`forge/ tem outra versão (${instalada}; este Forge é ${c.manifesto.versao}). Correção: execute forge update <pasta> para comparar sem escrever; se VERSAO divergir do manifesto, restaure a versão registrada antes de atualizar`);
    },
    fazer: (c) => {
      const destino = join(c.pasta, 'forge');
      for (const f of Object.keys(c.manifesto.ficheiros)) {
        mkdirSync(dirname(join(destino, f)), { recursive: true });
        cpSync(join(NUCLEO, f), join(destino, f));
      }
      writeFileSync(join(destino, 'MANIFESTO.json'), JSON.stringify(c.manifesto, null, 2) + '\n');
      writeFileSync(join(destino, 'VERSAO'), c.manifesto.versao + '\n'); // por último: é a marca de «acabou»
    },
  },
  {
    nome: 'forge.config.json',
    pularSe: (c) => {
      if (!existsSync(join(c.pasta, 'forge.config.json'))) return null;
      lerConfig(c.pasta); // inválida → ErroConfig com o campo e a correção
      return 'já existe e é válida';
    },
    fazer: (c) => {
      const config = { versao: 1, projeto: { nome: c.nome }, perfil_stack: perfilStackDe(c.escolha.perfis), modo: 'lotes', modelos: c.escolha.modelos };
      validarConfig(structuredClone(config));
      writeFileSync(join(c.pasta, 'forge.config.json'), JSON.stringify(config, null, 2) + '\n');
    },
  },
  {
    // P21 (ADR-0020): a pasta de cada perfil do catálogo em forge/perfis/<perfil>/ (sem os testes dele; P19c-2: uma vez por perfil, mesmo que sirva
    // várias pastas); nunca sobrescreve um perfil instalado. P25b: as saidas/ (as provas da matriz do catálogo) também ficam no catálogo
    nome: 'perfil de stack',
    pularSe: (c) => (perfisPorInstalar(c.pasta).length ? null : 'já instalado'),
    fazer: (c) => {
      for (const nome of perfisPorInstalar(c.pasta)) {
        const origem = pastaDoPerfil(nome, c.catalogos);
        if (!origem) throw new ErroInit(`o perfil de stack «${nome}» não está no catálogo (${c.catalogos.join(', ')}). Correção: --perfil <nome> de um destes: ${perfisDoCatalogo(c.catalogos).join(', ') || '(nenhum)'}, ou --catalogo <pasta> com <pasta>/${nome}/perfil.json`);
        const destino = join(c.pasta, 'forge', 'perfis', nome);
        // o perfil.json por último: é a marca de «acabou» do «Pular se» (uma cópia interrompida a meio volta a fazer-se toda)
        cpSync(origem, destino, { recursive: true, filter: (f) => !['testes', 'saidas', 'perfil.json'].includes(relative(origem, f).split(/[\\/]/)[0]) || relative(origem, f) === '' });
        cpSync(join(origem, 'perfil.json'), join(destino, 'perfil.json'));
      }
    },
  },
  {
    // P19c-2 (E2–E4): o manifesto das suítes e o mapa gerados dos modelos dos perfis instalados, com os {comandos.<x>} resolvidos pela variante de cada
    // entrada; cada um só se escreve se faltar (nunca sobrescreve o do projeto)
    nome: 'manifesto das suítes e mapa',
    pularSe: (c) => (manifestosPorEscrever(c.pasta).length ? null : 'já existem, ou os perfis não têm modelos'),
    fazer: (c) => {
      for (const [f, obj] of manifestosPorEscrever(c.pasta)) {
        mkdirSync(dirname(join(c.pasta, f)), { recursive: true });
        writeFileSync(join(c.pasta, f), JSON.stringify(obj, null, 2) + '\n');
      }
    },
  },
  {
    nome: 'lista das falhas conhecidas',
    pularSe: (c) => (existsSync(join(c.pasta, lerConfig(c.pasta).manifesto.falhas)) ? 'já existe' : null),
    fazer: (c) => {
      const f = join(c.pasta, lerConfig(c.pasta).manifesto.falhas);
      mkdirSync(dirname(f), { recursive: true });
      cpSync(join(MODELOS, 'falhas-conhecidas.json'), f);
    },
  },
  ...[
    ['.gitignore', 'gitignore'],
    ['.gitattributes', 'gitattributes'],
  ].map(([ficheiro, modelo]) => {
    // #4: no .gitignore, nunca uma linha que ignoraria ficheiros que o projeto já versiona (fica no mapa e no aviso)
    const emFalta = (c) => (ficheiro === '.gitignore' ? linhasDoIgnore(c.pasta) : { faltam: linhasEmFalta(join(c.pasta, ficheiro), linhasDoModelo(modelo)), saltadas: [] });
    return {
      nome: ficheiro,
      pularSe: (c) => {
        const e = emFalta(c);
        return e.faltam.length ? null : `já tem as linhas do Forge${e.saltadas.length ? `; não acrescenta ${textoDasSaltadas(e.saltadas)}` : ''}`;
      },
      fazer: (c) => {
        const f = join(c.pasta, ficheiro);
        const { faltam, saltadas } = emFalta(c);
        const texto = existsSync(f) ? readFileSync(f, 'utf8') : '';
        appendFileSync(f, `${texto && !texto.endsWith('\n') ? '\n' : ''}# Forge\n${faltam.join('\n')}\n`);
        if (saltadas.length) c.escrever(`aviso ${ficheiro}: não acrescentei ${textoDasSaltadas(saltadas)}\n`);
      },
    };
  }),
  {
    nome: '.checkpoints/README.md',
    pularSe: (c) => (existsSync(join(c.pasta, '.checkpoints', 'README.md')) ? 'já existe' : null),
    fazer: (c) => {
      mkdirSync(join(c.pasta, '.checkpoints'), { recursive: true });
      cpSync(join(MODELOS, '.checkpoints', 'README.md'), join(c.pasta, '.checkpoints', 'README.md'));
    },
  },
  {
    // P09: o pre-commit de segredos de teste em .githooks/ (LF e executável: o git no Linux salta um hook sem +x) e core.hooksPath=.githooks
    // na configuração do repositório (o instalador nunca escreve na global). O passo 1 garante que a pasta tem o seu próprio .git.
    // #2: num projeto existente, nunca apaga um hook do utilizador em silêncio: um .githooks/pre-commit diferente, um core.hooksPath diferente ou hooks
    // ativos em .git/hooks/ (que o core.hooksPath desligaria) recusam com o que fazer; --forcar-hooks guarda o pre-commit do projeto ao lado e instala.
    nome: 'hooks do git',
    pularSe: (c) => (hooksDoGit(c.pasta).instalados ? 'já instalados' : null),
    fazer: (c) => {
      const h = hooksDoGit(c.pasta);
      const f = join(c.pasta, '.githooks', 'pre-commit');
      // v2.0.1: um bloco do Forge desatualizado substitui-se sempre (só entre as marcas); com --juntar-hooks (forge aterrar), o bloco entra logo a
      // seguir ao shebang do hook do projeto, e o resto do hook fica byte a byte
      const juntado = h.estado === 'bloco-antigo' || (h.estado === 'alheio' && c.juntarHooks) ? juntarAoHook(readFileSync(f, 'utf8')) : undefined;
      if (juntado === null) throw new ErroInit('hooks do git: o .githooks/pre-commit do projeto não é um script sh (o shebang não é sh, bash, dash, zsh nem ksh), por isso o Forge não lhe junta o bloco; os hooks ficaram como estavam. Correção: copie à mão, para o seu hook, o bloco entre «# forge:inicio» e «# forge:fim» de modelos/.githooks/pre-commit (ou o equivalente na linguagem do hook)');
      const conflitos = juntado ? h.conflitos.filter((x) => !x.startsWith('o .githooks/pre-commit')) : h.conflitos;
      if (conflitos.length && !c.forcarHooks) {
        throw new ErroInit(`hooks do git: ${conflitos.join('; ')}; os hooks ficaram como estavam (os passos anteriores do init correram). Correção: `
          + `${h.estado === 'alheio' ? 'corra forge aterrar <pasta> --aplicar --juntar-hooks (o bloco do Forge entra logo a seguir ao shebang do seu hook; o resto fica byte a byte), ou ' : ''}junte a checagem do Forge (o bloco entre as marcas de modelos/.githooks/pre-commit) ao seu hook, `
          + `ou corra o init com --forcar-hooks (guarda o seu .githooks/pre-commit em .githooks/pre-commit${COPIA_DO_HOOK} e passa o core.hooksPath a .githooks)`);
      }
      if (juntado) {
        writeFileSync(f, juntado);
        // #20: diz o que fez neste caminho (nada se guarda ao lado: o hook do projeto fica, com o bloco)
        c.escrever(`hooks do git: o bloco do Forge (# forge:inicio … # forge:fim) ${h.estado === 'bloco-antigo' ? 'foi substituído no' : 'entrou no'} .githooks/pre-commit do projeto, logo a seguir ao shebang; o resto do hook ficou byte a byte\n`);
      } else if (h.estado !== 'bloco') {
        // a cópia nunca se reescreve: um 2.º hook alheio, com a cópia de outro já lá, recusa também com --forcar-hooks (senão perdia-se sem aviso)
        if (h.preCommitAlheio && existsSync(f + COPIA_DO_HOOK) && !readFileSync(f).equals(readFileSync(f + COPIA_DO_HOOK))) {
          throw new ErroInit(`hooks do git: o .githooks/pre-commit do projeto é diferente do do Forge e já existe outra cópia em .githooks/pre-commit${COPIA_DO_HOOK}; os hooks ficaram como estavam. Correção: mova essa cópia e corra de novo`);
        }
        if (h.preCommitAlheio && !existsSync(f + COPIA_DO_HOOK)) cpSync(f, f + COPIA_DO_HOOK);
        mkdirSync(dirname(f), { recursive: true });
        writeFileSync(f, modeloDoPreCommit());
      }
      chmodSync(f, 0o755);
      execFileSync(process.execPath, [join(c.pasta, 'forge', 'hooks-git', 'instalar-hooks.mjs'), '--raiz', c.pasta, ...(c.forcarHooks ? ['--forcar'] : [])], { cwd: c.pasta, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      // #20: só os conflitos que o --forcar-hooks passou por cima; a cópia só se cita quando existe
      for (const x of conflitos) c.escrever(`aviso hooks do git (--forcar-hooks): ${x}${x.startsWith('o .githooks') && existsSync(f + COPIA_DO_HOOK) ? ` (guardado em .githooks/pre-commit${COPIA_DO_HOOK})` : ''}\n`);
    },
  },
  {
    // P21 (ADR-0013, ADR-0014, ADR-0021): o forge sync-hooks; os hooks do settings.json só com ${CLAUDE_PROJECT_DIR} e os do Antigravity em .agents/hooks.json
    nome: 'hooks do Claude Code',
    pularSe: (c) => (porSincronizar(c.pasta).length || porSincronizarAgy(c.pasta).length ? null : 'já sincronizados'),
    fazer: (c) => {
      try {
        sincronizar(c.pasta);
        sincronizarAgy(c.pasta);
      } catch (e) {
        if (e instanceof SettingsInvalido || e instanceof HooksAgyInvalido) throw new ErroInit(e.message);
        throw e;
      }
    },
  },
  {
    nome: 'checkpoint do orquestrador',
    pularSe: (c) => (existsSync(ficheiroDoOrquestrador(c.pasta)) ? 'já existe' : null),
    fazer: (c) => cpSync(join(NUCLEO, 'continuidade', 'modelo-checkpoint.md'), ficheiroDoOrquestrador(c.pasta)),
  },
  {
    // P18: cada ficheiro que já existe no projeto fica como está; todos os que faltam renderizam-se antes de escrever o primeiro
    // v2.0.1 (#1): com c.juntarTexto (o forge aterrar), o AGENTS.md e o CLAUDE.md que o projeto já tinha recebem o fluxo do Forge num bloco
    // <!-- forge:inicio --> … <!-- forge:fim --> no fim; a corrida seguinte só substitui o bloco; fora dele, o texto fica byte a byte
    nome: 'modelos de texto',
    pularSe: (c) => (modelosDeTexto().every(([, d]) => existsSync(join(c.pasta, d))) && !blocosPorJuntar(c).length ? 'já existem' : null),
    fazer: (c) => {
      const juntar = blocosPorJuntar(c);
      escreverModelos(c, MODELOS, modelosDeTexto());
      for (const [f, t] of juntar) writeFileSync(f, t);
    },
  },
  {
    // #3: cópia tal e qual (bytes) do que falta; nunca sobrescreve um ficheiro do projeto
    nome: 'material de terceiros com as licenças',
    pularSe: (c) => (copiasDeTerceiros().every((f) => existsSync(join(c.pasta, f))) ? 'já existe' : null),
    fazer: (c) => {
      for (const f of copiasDeTerceiros().filter((x) => !existsSync(join(c.pasta, x)))) {
        mkdirSync(dirname(join(c.pasta, f)), { recursive: true });
        cpSync(join(MODELOS, f), join(c.pasta, f));
      }
    },
  },
  {
    // P21b (ADR-0011): as duas camadas de skills e plugins (núcleo e responsável); o que não se instala aqui avisa-se no doctor
    nome: 'skills e plugins',
    pularSe: (c) => {
      const p = itensDasCamadas(c.responsavel).filter((it) => estadoDoItem(it, { pasta: c.pasta, which: c.which, claudeDir: c.claudeDir }).instalavel);
      return p.length ? null : 'já instalados (o que falta e não se instala aqui, o forge doctor avisa)';
    },
    fazer: (c) => {
      try {
        instalarCamadas(c.pasta, itensDasCamadas(c.responsavel), { which: c.which, correr: c.correr, claudeDir: c.claudeDir });
      } catch (e) {
        throw new ErroInit(e.message);
      }
    },
  },
  {
    // P13 + T5b: o workflow da suíte (CI) no caminho da configuração (ci.workflow) e o workflow de verificação de risco (.github/workflows/risco.yml);
    // os ramos dos disparos vêm da configuração; nunca sobrescreve ficheiros já existentes no projeto
    nome: 'workflow da suíte (CI)',
    pularSe: (c) => (existsSync(join(c.pasta, lerConfig(c.pasta).ci.workflow)) && existsSync(join(c.pasta, '.github/workflows/risco.yml')) ? 'já existe' : null),
    fazer: (c) => escreverModelos(c, MODELOS, [
      ['.github/workflows/suite.yml', lerConfig(c.pasta).ci.workflow],
      ['.github/workflows/risco.yml', '.github/workflows/risco.yml'],
    ]),
  },
  {
    // P20 (ADR-0009): o workflow da entrega do perfil de stack (o modelo entrega/entrega.yml da pasta do perfil instalado) com o adaptador escolhido;
    // nunca sobrescreve (mudar de adaptador = apagar o workflow e correr o init; o doctor avisa a diferença)
    nome: 'workflow da entrega',
    pularSe: (c) => {
      const w = workflowDaEntrega(c.pasta);
      return !w ? 'o perfil de stack não declara entrega com o modelo entrega/entrega.yml' : existsSync(join(c.pasta, w.destino)) ? 'já existe' : null;
    },
    fazer: (c) => {
      const w = workflowDaEntrega(c.pasta);
      try {
        const { nome } = escolherAdaptador({ raiz: c.pasta, config: lerConfig(c.pasta), responsavel: lerPerfil(c.responsavel).perfil, env: {} });
        const a = lerAdaptador(c.pasta, nome);
        mkdirSync(dirname(join(c.pasta, w.destino)), { recursive: true });
        writeFileSync(join(c.pasta, w.destino), renderizarWorkflow(readFileSync(w.modelo, 'utf8'), { adaptador: a, ativacao: variavelDeAtivacao(w.perfil, a), principal: lerConfig(c.pasta).ramos.principal, suite: lerConfig(c.pasta).ci.workflow }));
      } catch (e) {
        if (e instanceof ErroEntrega) throw new ErroInit(e.message);
        throw e;
      }
    },
  },
  {
    // P24 (ADR-0010): o observador só se instala com observatorio.ligado = true; ligar depois = mudar a configuração e correr o init outra vez
    nome: 'observatório (opcional)',
    pularSe: (c) => {
      if (!lerConfig(c.pasta).observatorio.ligado) return 'desligado: observatorio.ligado no forge.config.json';
      return DO_OBSERVATORIO.every(([, d]) => existsSync(join(c.pasta, d))) ? 'já instalado' : null;
    },
    fazer: (c) => escreverModelos(c, OBSERVATORIO, DO_OBSERVATORIO),
  },
  {
    // P17 + P21 (ADR-0006): o `forge memoria --aplicar` (a pasta de dados do perfil do responsável é a única escrita fora do projeto)
    nome: 'ai-memory',
    pularSe: (c) => {
      if (!lerPerfil(c.responsavel).perfil.pastas.ai_memory_binario) return 'sem pastas.ai_memory_binario no perfil do responsável; depois de o pôr: forge memoria --aplicar';
      return memoriaInstalada(c.pasta) ? 'já instalado' : null;
    },
    fazer: (c) => {
      const r = c.memoria(c.pasta);
      if (r.status !== 0) {
        const detalhe = `${r.stderr ?? ''}${r.stdout ?? ''}`.trim().split('\n').slice(-1)[0]
          || (r.error?.code === 'ETIMEDOUT' ? 'tempo limite excedido (ETIMEDOUT)' : r.error?.message || '');
        throw new ErroInit(`forge memoria --aplicar saiu com ${r.status ?? r.error?.code ?? 'erro'}: ${detalhe}. Correção: veja forge memoria --plano --raiz ${c.pasta}`);
      }
    },
  },
  {
    // P21: os rótulos das issues (o dos achados, flaky e a triagem) pelo gh; só com o origin no GitHub
    nome: 'rótulos do GitHub',
    pularSe: (c) => {
      const r = rotulosEmFalta(c.pasta, lerConfig(c.pasta), c.gh);
      if (r.motivo) return r.motivo;
      return r.faltam.length ? null : 'já existem';
    },
    fazer: (c) => {
      for (const [nome, cor, descricao] of rotulosEmFalta(c.pasta, lerConfig(c.pasta), c.gh).faltam) {
        const x = c.gh(['label', 'create', nome, '--color', cor, '--description', descricao], c.pasta);
        if (x.status !== 0) throw new ErroInit(`gh label create ${nome} falhou: ${`${x.stderr ?? ''}`.trim().split('\n')[0]}. Correção: crie o rótulo à mão ou corra forge init outra vez`);
      }
    },
  },
];

// P22: os nomes dos passos, pela ordem (o mapa de verificação do forge aterrar lista-os todos)
export const nomesDosPassos = () => PASSOS.map((p) => p.nome);
export const itensDasCamadas = (responsavel) => skillsDoProjeto(lerPerfil(responsavel).perfil);

// P19c-2 (E1): o perfil_stack que o init grava: texto quando é um perfil na raiz com a variante = o nome do perfil (ou sem variante); senão a lista
export function perfilStackDe(perfis) {
  const [x] = perfis;
  if (perfis.length === 1 && (x.pasta ?? '.') === '.' && (!x.variante || x.variante === x.perfil)) return x.perfil;
  return perfis.map((p) => ({ perfil: p.perfil, pasta: p.pasta ?? '.', ...(p.variante && { variante: p.variante }) }));
}
const perfisPorInstalar = (pasta) => nomesDe(lerConfig(pasta).perfil_stack).filter((n) => !existsSync(join(pasta, 'forge', 'perfis', n, 'perfil.json')));
// [[ficheiro, objeto]] do manifesto e do mapa gerados que faltam no projeto (um vazio, de perfis sem modelos, não se escreve)
function manifestosPorEscrever(pasta) {
  const config = lerConfig(pasta), m = config.manifesto;
  const faltam = [['suites', m.suites], ['mapa', m.mapa]].filter(([, f]) => !existsSync(join(pasta, f)));
  if (!faltam.length) return [];
  let g;
  try {
    g = gerarManifesto(entradasDe(config.perfil_stack), (nome) => {
      const dir = join(pasta, 'forge', 'perfis', nome);
      return { dir, perfil: JSON.parse(readFileSync(join(dir, 'perfil.json'), 'utf8').replace(/^﻿/, '')) };
    }, { raiz: pasta });
  } catch (e) {
    if (e instanceof ErroGeracao || e instanceof SyntaxError) throw new ErroInit(`manifesto das suítes: ${e.message}`);
    throw e;
  }
  const cheio = { suites: g.suites.suites.length > 0, mapa: Object.keys(g.mapa.grupos).length > 0 };
  return faltam.filter(([campo]) => cheio[campo]).map(([campo, f]) => [f, g[campo]]);
}

// P20: o perfil instalado que declara entrega e o modelo do workflow dele → { destino, modelo, perfil } | null
function workflowDaEntrega(pasta) {
  const p = perfilDaEntrega(pasta, lerConfig(pasta));
  const modelo = p && join(pasta, 'forge', 'perfis', p.perfil.nome, 'entrega', 'entrega.yml');
  return p?.perfil.entrega.workflow && existsSync(modelo) ? { destino: p.perfil.entrega.workflow, modelo, perfil: p.perfil } : null;
}

// P20 (doctor): o adaptador escolhido existe e cumpre o contrato; o workflow instalado é o desse adaptador; um adaptador por verificar dá AVISO.
function doctorEntrega(pasta, config, { responsavel, ok, falha, aviso }) {
  let nome, a;
  try {
    nome = escolherAdaptador({ raiz: pasta, config, responsavel: lerPerfil(responsavel).perfil, env: {} }).nome;
    a = lerAdaptador(pasta, nome);
  } catch (e) {
    if (e instanceof ErroEntrega) return falha('entrega', e.message, 'entrega.adaptador no forge.config.json com um adaptador válido (ADR-0009)');
    throw e;
  }
  const w = workflowDaEntrega(pasta);
  const gerado = w && existsSync(join(pasta, w.destino)) ? /^\s*FORGE_ENTREGA_ADAPTADOR: (\S+)$/m.exec(readFileSync(join(pasta, w.destino), 'utf8'))?.[1] : null;
  // o aviso só com o workflow instalado: é aí que os comandos do adaptador vão correr
  if (gerado && a.verificado === false) aviso('entrega', `adaptador ${nome} por verificar (verificado: false: os comandos nunca correram contra a cloud real)`, 'a primeira entrega real confirma-o (só com a conta e a decisão do responsável)');
  if (gerado && gerado !== nome) return falha('entrega', `${w.destino} foi gerado para o adaptador ${gerado}, mas a configuração escolhe ${nome}`, `apague ${w.destino} e corra forge init (gera-o de novo com ${nome})`);
  ok(`entrega (adaptador ${nome})`);
}

// --- P21: catálogo dos perfis de stack, proposta, modelos, ai-memory e rótulos ---
export const CATALOGO_FORGE = join(RAIZ_FORGE, 'perfis', 'stack');
export const pastaDoPerfil = (nome, catalogos) => catalogos.map((d) => join(d, nome)).find((d) => existsSync(join(d, 'perfil.json'))) ?? null;
const perfisDoCatalogo = (catalogos) =>
  [...new Set(catalogos.flatMap((d) => (existsSync(d) ? readdirSync(d).filter((n) => existsSync(join(d, n, 'perfil.json'))) : [])))].sort();

// Seam do detetor (P19c entrega nucleo/detetor.mjs com detetar(raiz) → [{ perfil, variante, pasta, evidencias, avisos }]); até lá, nenhum
// (sem proposta → o perfil generico do catálogo). Carregado a pedido, como os seams do merge verificado.
export function detetorPadrao() {
  const f = join(NUCLEO, 'detetor.mjs');
  return existsSync(f) ? createRequire(import.meta.url)(f).detetar : null;
}

export const PAPEIS = ['orquestrador', 'implementador', 'merge', 'revisores'];
export const MODELO_VALIDO =/^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/;
// ADR-0017: os modelos que o Claude Code oferece em qualquer conta são os seus nomes curtos (o frontmatter `model:` dos agentes aceita-os); as variáveis
// ANTHROPIC_DEFAULT_<NOME>_MODEL desta máquina fixam a versão de cada um (mostradas na proposta). A proposta segue o método (orquestrador no mais capaz).
export function modelosDetetados(env = process.env) {
  const disponiveis = ['opus', 'sonnet', 'haiku'];
  const fixados = Object.fromEntries(disponiveis.map((m) => [m, env[`ANTHROPIC_DEFAULT_${m.toUpperCase()}_MODEL`]]).filter(([, v]) => v));
  return { disponiveis, fixados, proposta: { orquestrador: 'opus', implementador: 'sonnet', merge: 'sonnet', revisores: 'sonnet' } };
}

export class ErroUso extends Error {}

// → { perfis: [{ perfil, pasta, variante?, evidencias?, avisos? }], modelos, detetados }. perfis = os de --perfil (substituem o detetor).
export function proposta(pasta, { perfis, modelos = {}, detetor = detetorPadrao(), env = process.env, catalogos } = {}) {
  let escolhidos = perfis;
  if (!escolhidos) {
    const d = detetor && existsSync(pasta) ? detetor(pasta, catalogos ? { catalogos } : {}) : [];
    escolhidos = d.length ? d : [{ perfil: 'generico', pasta: '.', avisos: [detetor ? 'o detetor não reconheceu nenhuma stack: perfil generico (comandos por preencher)' : 'sem detetor neste Forge: perfil generico (comandos por preencher)'] }];
  }
  const m = modelosDetetados(env);
  return { perfis: escolhidos, modelos: { ...m.proposta, ...modelos }, detetados: m };
}

export function textoDaProposta(p) {
  const l = ['proposta do forge init:'];
  for (const x of p.perfis) {
    l.push(`  perfil de stack: ${x.perfil}${x.variante ? ` (variante ${x.variante})` : ''} em ${x.pasta}${x.evidencias?.length ? ` — ${x.evidencias.join(', ')}` : ''}`);
    for (const a of x.avisos ?? []) l.push(`    aviso: ${a}`);
  }
  const fix = Object.entries(p.detetados.fixados).map(([k, v]) => `${k}=${v}`).join(', ');
  l.push(`  modelos por papel (ADR-0017; disponíveis: ${p.detetados.disponiveis.join(', ')}${fix ? `; nesta máquina ${fix}` : ''}): ${PAPEIS.map((r) => `${r}=${p.modelos[r]}`).join(', ')}`);
  return l.join('\n') + '\n';
}

const confirmarNoTerminal = (escrever) => {
  escrever('Escrever? [s/N] ');
  const b = Buffer.alloc(256);
  try {
    return /^\s*s/i.test(b.subarray(0, readSync(0, b, 0, b.length, null)).toString());
  } catch {
    return false;
  }
};

export const MEMORIA_TIMEOUT_MS = 60000;
export const memoriaPadrao = (pasta, { timeout = MEMORIA_TIMEOUT_MS } = {}) =>
  spawnSync(process.execPath, [join(pasta, 'forge', 'memoria', 'memoria.mjs'), '--aplicar', '--raiz', pasta], { cwd: pasta, encoding: 'utf8', timeout, windowsHide: true });
function memoriaInstalada(pasta) {
  try {
    return !!JSON.parse(readFileSync(join(pasta, '.mcp.json'), 'utf8')).mcpServers?.['ai-memory'] && existsSync(join(pasta, '.claude', 'settings.local.json'));
  } catch {
    return false;
  }
}

// [nome, cor, descrição]: o rótulo dos achados (achados.rotulo), o do flaky e os da triagem (modelos/docs/agents/triage-labels.md)
const rotulos = (config) => [
  [config.achados.rotulo, 'd93f0b', 'achado que nenhuma checagem apanhou: vira checagem'],
  ['flaky', 'fbca04', 'teste intermitente'],
  ['needs-triage', 'ededed', 'por triar'],
  ['needs-info', 'd876e3', 'espera informação de quem abriu'],
  ['ready-for-agent', '0e8a16', 'especificado: um agente pode pegar'],
  ['ready-for-human', '1d76db', 'precisa de uma pessoa'],
  ['wontfix', 'ffffff', 'não se fará'],
];
const origemNoGithub = (pasta) => /github\.com[:/]/.test(spawnSync('git', ['-C', pasta, 'remote', 'get-url', 'origin'], { encoding: 'utf8', windowsHide: true }).stdout ?? '');
// → { motivo } (não se verifica) ou { faltam: [[nome, cor, descrição]] }
function rotulosEmFalta(pasta, config, gh) {
  if (!origemNoGithub(pasta)) return { motivo: 'sem origin no GitHub' };
  const r = gh(['label', 'list', '--limit', '500', '--json', 'name', '--jq', '.[].name'], pasta);
  if (r.status !== 0) return { motivo: `não verificado (o gh não respondeu: ${`${r.stderr || r.error?.message || ''}`.trim().split('\n')[0]})` };
  const ha = new Set(r.stdout.split(/\r?\n/).map((l) => l.trim().toLowerCase()));
  return { faltam: rotulos(config).filter(([n]) => !ha.has(n.toLowerCase())) };
}

// [origem em observatorio/, destino no projeto]; sem espelho no Codex (a guarda é um hook do agente, que o Codex não tem)
const OBSERVATORIO = join(RAIZ_FORGE, 'observatorio');
const DO_OBSERVATORIO = [
  ['observador.md', '.claude/agents/observador.md'],
  ['LEIAME.md', 'observatorio/LEIAME.md'],
];

const dadosDosModelos = (c) => ({
  config: lerConfig(c.pasta),
  perfil: lerPerfil(c.responsavel).perfil,
  lista: JSON.parse(readFileSync(join(MODELOS, 'marcadores.json'), 'utf8')).marcadores,
});

// v2.0.1 (#1): os textos com o bloco do Forge que o forge aterrar junta ao AGENTS.md e ao CLAUDE.md do projeto → [[ficheiro, texto novo]] (só os que
// mudam). Um ficheiro igual ao modelo renderizado é o que o init escreveu inteiro: fica como está.
export const JUNTA_BLOCO = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];
export const blocoDeTexto = (texto) => `${MARCAS_MD.ini}\n${texto}${texto.endsWith('\n') ? '' : '\n'}${MARCAS_MD.fim}\n`;
// #21: a marca de proveniência na última linha do AGENTS.md e do CLAUDE.md que o Forge escreve inteiros. Com ela (e sem bloco), o ficheiro é do Forge
// mesmo depois de o projeto o editar: o aterrar deixa-o como está (nunca lhe junta o bloco, nunca apaga a edição). Sem ela (2.0.0–2.0.2), conta a
// igualdade com o modelo renderizado.
export const MARCA_INTEIRO = '<!-- forge: ficheiro escrito inteiro pelo Forge; o forge aterrar não lhe junta o bloco do fluxo -->';
// (marcas do bloco partidas → não é do Forge: o conflito das marcas é que fala)
export const escritoPeloForge = (t) => { try { return linhasCom(t, MARCA_INTEIRO).length > 0 && acharBloco(t, MARCAS_MD) === null; } catch { return false; } };
export function blocosPorJuntar(c) {
  if (!c.juntarTexto) return [];
  const existem = JUNTA_BLOCO.filter((d) => existsSync(join(c.pasta, d)) && !escritoPeloForge(readFileSync(join(c.pasta, d), 'utf8')));
  if (!existem.length) return [];
  const dados = dadosDosModelos(c);
  const r = [];
  for (const d of existem) {
    const f = join(c.pasta, d);
    const atual = readFileSync(f, 'utf8');
    const modelo = renderizar(readFileSync(join(MODELOS, d), 'utf8'), dados);
    if (atual.replace(/\r\n/g, '\n') === modelo) continue;
    let novo;
    try {
      novo = porBloco(atual, blocoDeTexto(modelo), MARCAS_MD, noFim);
    } catch (e) {
      throw new ErroInit(`${d}: ${e.message}. Correção: deixe as duas marcas uma vez cada (ou tire as duas) e corra de novo`);
    }
    if (novo !== atual) r.push([f, novo]);
  }
  return r;
}

// cada ficheiro que já existe no projeto fica como está; todos os que faltam renderizam-se antes de escrever o primeiro
function escreverModelos(c, origem, pares) {
  const dados = dadosDosModelos(c);
  const textos = pares
    .filter(([, d]) => !existsSync(join(c.pasta, d)))
    .map(([o, d]) => [join(c.pasta, d), renderizar(readFileSync(join(origem, o), 'utf8'), dados)])
    .map(([f, t]) => [f, origem === MODELOS && JUNTA_BLOCO.some((d) => join(c.pasta, d) === f) ? `${t}${t.endsWith('\n') ? '' : '\n'}${MARCA_INTEIRO}\n` : t]);
  for (const [f, t] of textos) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, t);
  }
}

// #2: o estado dos hooks do git do projeto → { instalados, preCommitAlheio, conflitos: [texto] }. O pre-commit compara-se sem os CRLF (um checkout
// do Windows não o torna alheio). Hooks ativos em .git/hooks/ = ficheiros sem .sample, que o core.hooksPath=.githooks deixaria de correr.
const COPIA_DO_HOOK = '.antes-do-forge';
// v2.0.1: estado = o de estadoDoPreCommit (null sem ficheiro); o hook do projeto com o bloco atual do Forge entre as marcas conta como instalado.
function hooksDoGit(pasta) {
  const f = join(pasta, '.githooks', 'pre-commit');
  const estado = existsSync(f) ? estadoDoPreCommit(readFileSync(f, 'utf8')) : null;
  const nosso = estado === 'modelo' || estado === 'bloco';
  const caminho = spawnSync('git', ['-C', pasta, 'config', '--local', '--get', 'core.hooksPath'], { encoding: 'utf8', windowsHide: true }).stdout?.trim() ?? '';
  const pastaGit = join(pasta, '.git', 'hooks');
  const ativos = !caminho && existsSync(pastaGit) ? readdirSync(pastaGit).filter((n) => !n.endsWith('.sample')).sort() : [];
  const preCommitAlheio = estado === 'alheio' || estado === 'partido';
  const conflitos = [
    ...(estado === 'alheio' ? ['o .githooks/pre-commit do projeto é diferente do do Forge e não tem o bloco do Forge (# forge:inicio … # forge:fim)'] : []),
    ...(estado === 'partido' ? ['o .githooks/pre-commit do projeto tem as marcas do bloco do Forge partidas (# forge:inicio e # forge:fim, uma vez cada, por esta ordem)'] : []),
    ...(caminho && caminho !== '.githooks' ? [`o core.hooksPath do repositório é «${caminho}» (o Forge usa .githooks)`] : []),
    ...(ativos.length ? [`há hooks ativos em .git/hooks/ (${ativos.join(', ')}) que o core.hooksPath=.githooks deixaria de correr`] : []),
  ];
  return { instalados: nosso && caminho === '.githooks', estado, caminho, preCommitAlheio, conflitos };
}

const ficheiroDoOrquestrador = (pasta) => join(pasta, '.checkpoints', `${lerConfig(pasta).orquestrador.nome}.md`);

export class ErroInit extends Error {}

// responsavel: as opções do lerPerfil ({ env, home }); por omissão, o perfil de quem corre o init.
// perfis: os de --perfil ([{ perfil, pasta }]); sim: --sim; modelos: os de --modelo; catalogos: as pastas dos perfis de stack (--catalogo primeiro).
// Injetáveis nos testes: detetor (o seam do P19c), confirmar/terminal (a pergunta no terminal), memoria (o forge memoria --aplicar), gh, env, aoFazer
// (chamado antes do fazer de cada passo: os testes interrompem aí).
export function init(pasta, {
  nome = nomeDaPasta(pasta), perfis, sim = false, modelos, catalogos = [CATALOGO_FORGE], detetor, confirmar, terminal = !!process.stdin.isTTY,
  escrever = () => {}, responsavel = {}, memoria = memoriaPadrao, gh = ghPadrao, env = process.env, aoFazer = () => {}, forcarHooks = false,
  which: onde = which, correr, claudeDir, juntarHooks = false, juntarTexto = false,
} = {}) {
  if (!NOME_VALIDO.test(nome)) throw new ErroInit(`nome «${nome}» inválido. Correção: --nome com minúsculas, dígitos e hífen`);
  const c = { pasta: resolve(pasta), nome, responsavel, catalogos: catalogos.map((d) => resolve(d)), memoria, gh, forcarHooks, juntarHooks, juntarTexto, escrever, which: onde, correr, claudeDir, manifesto: manifestoDoNucleo() };
  if (!existsSync(join(c.pasta, 'forge.config.json'))) {
    const p = proposta(c.pasta, { perfis, modelos, env, catalogos: c.catalogos, ...(detetor !== undefined && { detetor }) });
    escrever(textoDaProposta(p));
    for (const x of p.perfis) {
      if (!pastaDoPerfil(x.perfil, c.catalogos)) throw new ErroUso(`o perfil de stack «${x.perfil}» não está no catálogo. Correção: --perfil <nome> de um destes: ${perfisDoCatalogo(c.catalogos).join(', ') || '(nenhum)'}, ou --catalogo <pasta>`);
    }
    const ok = perfis || sim || (terminal && (confirmar ?? (() => confirmarNoTerminal(escrever)))());
    if (!ok) throw new ErroUso('a proposta não foi confirmada. Correção: corra de novo com --sim para a aceitar, ou mude-a com --perfil <nome>[@<pasta>] e --modelo <papel>=<modelo>');
    c.escolha = p;
  }
  for (const p of PASSOS) {
    const motivo = p.pularSe(c);
    if (motivo) escrever(`pulado ${p.nome} (${motivo})\n`);
    else {
      aoFazer(p.nome);
      p.fazer(c);
      escrever(`ok ${p.nome}\n`);
    }
  }
}

// → [{ item, ok, problema?, correcao? }]
// `gh` (P13b): injetável nos testes (o aviso do runner da CI)
// which (P21): injetável (as ferramentas do perfil no PATH); responsavel: as opções do lerPerfil (o binário do ai-memory)
// catalogos: as pastas dos perfis de stack para o detetor (--catalogo primeiro, como no init)
export function doctor(pasta, { gh = ghPadrao, which: onde = which, responsavel = {}, claudeDir, detetor = detetorPadrao(), catalogos = [CATALOGO_FORGE] } = {}) {
  pasta = resolve(pasta);
  const r = [];
  const ok = (item) => r.push({ item, ok: true });
  const falha = (item, problema, correcao) => r.push({ item, ok: false, problema, correcao });
  const aviso = (item, textoAviso, correcao) => r.push({ item, ok: true, aviso: textoAviso, correcao });
  if (existsSync(join(pasta, '.git'))) ok('repositório git');
  else falha('repositório git', 'a pasta não é um repositório git', 'corra forge init nesta pasta');
  const fm = join(pasta, 'forge', 'MANIFESTO.json');
  if (!existsSync(join(pasta, 'forge', 'VERSAO')) || !existsSync(fm)) falha('núcleo em forge/', 'falta forge/VERSAO ou forge/MANIFESTO.json', 'corra forge init');
  else {
    const m = JSON.parse(readFileSync(fm, 'utf8'));
    const versao = readFileSync(join(pasta, 'forge', 'VERSAO'), 'utf8').trim();
    const problemas = [];
    if (versao !== m.versao) problemas.push(`forge/VERSAO (${versao}) não é a do manifesto (${m.versao})`);
    for (const [f, h] of Object.entries(m.ficheiros)) {
      const p = join(pasta, 'forge', f);
      if (!existsSync(p)) problemas.push(`forge/${f} em falta`);
      else if (sha256(readFileSync(p)) !== h) problemas.push(`forge/${f} alterado localmente`);
    }
    if (problemas.length) falha('núcleo em forge/', problemas.join('; '), 'compare com forge update <pasta> e resolva as diferenças locais antes de atualizar');
    else ok(`núcleo em forge/ (${m.versao})`);
  }
  let config = null;
  try {
    config = lerConfig(pasta);
    ok('forge.config.json');
  } catch (e) {
    if (!(e instanceof ErroConfig)) throw e;
    falha('forge.config.json', e.message.split('\n').join('; '), 'corrija os campos indicados ou corra forge init');
  }
  for (const [ficheiro, modelo] of [['.gitignore', 'gitignore'], ['.gitattributes', 'gitattributes']]) {
    const { faltam, saltadas } = ficheiro === '.gitignore' ? linhasDoIgnore(pasta) : { faltam: linhasEmFalta(join(pasta, ficheiro), linhasDoModelo(modelo)), saltadas: [] };
    if (faltam.length) falha(ficheiro, `faltam ${faltam.length} linha(s) do Forge (${faltam.join(', ')})`, 'corra forge init');
    else r.push({ item: ficheiro, ok: true, ...(saltadas.length && { nota: `sem ${textoDasSaltadas(saltadas)}` }) });
  }
  if (existsSync(join(pasta, '.checkpoints', 'README.md'))) ok('.checkpoints/README.md');
  else falha('.checkpoints/README.md', 'em falta', 'corra forge init');
  if (existsSync(join(pasta, '.git'))) { // #2: a divergência dos hooks (sem repositório, o FAIL é o do repositório git)
    // v2.0.1: o hook do projeto com o bloco do Forge entre as marcas é «instalado»; nenhuma correção sugere um comando que tire o hook do projeto
    const h = hooksDoGit(pasta);
    if (h.instalados) ok(`hooks do git${h.estado === 'bloco' ? ' (o bloco do Forge no .githooks/pre-commit do projeto)' : ''}`);
    else if (h.estado === 'antigo' && h.caminho === '.githooks') r.push({ item: 'hooks do git', ok: true, aviso: 'o .githooks/pre-commit é o de uma versão anterior do Forge (sem as marcas do bloco)', correcao: 'corra forge init para o pôr na versão atual' });
    else {
      const juntar = 'corra forge aterrar <pasta> --aplicar --juntar-hooks (o bloco do Forge entra logo a seguir ao shebang do seu hook; o resto fica byte a byte), ou copie-lhe à mão o bloco entre as marcas de modelos/.githooks/pre-commit';
      const correcoes = [
        h.estado === 'alheio' && juntar,
        h.estado === 'partido' && 'deixe as marcas # forge:inicio e # forge:fim uma vez cada, por esta ordem, e corra forge aterrar <pasta> --aplicar --juntar-hooks',
        h.estado === 'bloco-antigo' && 'corra forge init (substitui só o bloco entre as marcas)',
        (!h.estado || h.estado === 'antigo') && 'corra forge init',
        h.conflitos.some((x) => !x.startsWith('o .githooks/pre-commit')) && 'mova os seus hooks para .githooks/ (cada um com o bloco do Forge, pelo forge aterrar <pasta> --aplicar --juntar-hooks) e corra node forge/hooks-git/instalar-hooks.mjs',
        !h.conflitos.length && h.estado && h.caminho !== '.githooks' && 'corra node forge/hooks-git/instalar-hooks.mjs (põe core.hooksPath=.githooks; num clone novo do repositório esta configuração não vem com ele)',
      ].filter(Boolean);
      falha('hooks do git', h.conflitos.join('; ') || (h.estado ? 'o core.hooksPath não é .githooks' : 'o .githooks/pre-commit do Forge em falta'), correcoes.join('; '));
    }
  }
  const semTerceiros = copiasDeTerceiros().filter((f) => !existsSync(join(pasta, f)));
  if (semTerceiros.length) falha('material de terceiros com as licenças', `em falta: ${semTerceiros.join(', ')}`, 'corra forge init');
  else ok('material de terceiros com as licenças');
  if (config) {
    const lista = join(pasta, config.manifesto.falhas);
    let p = null;
    try {
      p = problemasDeForma(JSON.parse(readFileSync(lista, 'utf8')));
    } catch (e) {
      p = [existsSync(lista) ? `não é JSON (${e.message})` : 'em falta'];
    }
    if (p.length) falha('lista das falhas conhecidas', `${config.manifesto.falhas}: ${p.join('; ')}`, 'corrija a lista ou, se não existir, corra forge init');
    else ok(`lista das falhas conhecidas (${config.manifesto.falhas})`);
  }
  if (config) {
    const f = join(pasta, '.checkpoints', `${config.orquestrador.nome}.md`);
    if (existsSync(f)) ok(`checkpoint do orquestrador (.checkpoints/${config.orquestrador.nome}.md)`);
    // v2.0.1 (#6): os checkpoints são estado local (fora do git): num clone novo falta sempre; a correção não precisa do CLI do Forge
    else falha('checkpoint do orquestrador', `.checkpoints/${config.orquestrador.nome}.md em falta`, `copie forge/continuidade/modelo-checkpoint.md para .checkpoints/${config.orquestrador.nome}.md (é estado local, fora do git: um clone novo não o traz), ou corra forge init`);
  }
  if (config) {
    const emFalta = DO_OBSERVATORIO.map(([, d]) => d).filter((d) => !existsSync(join(pasta, d)));
    const agente = !emFalta.includes(DO_OBSERVATORIO[0][1]);
    if (config.observatorio.ligado && emFalta.length) falha('observatório', `ligado, mas falta ${emFalta.join(', ')}`, 'corra forge init');
    else if (!config.observatorio.ligado && agente) falha('observatório', `desligado, mas o agente está instalado (${DO_OBSERVATORIO[0][1]})`, 'apague esse ficheiro ou ponha observatorio.ligado = true');
    else ok(`observatório (${config.observatorio.ligado ? 'ligado' : 'desligado'})`);
  }
  if (config) {
    // P21b: as camadas de skills e plugins
    for (const it of itensDasCamadas(responsavel)) {
      const e = estadoDoItem(it, { pasta, which: onde, claudeDir });
      const item = `skills e plugins (${it.camada}): ${it.nome}`;
      if (e.ok) ok(`${item}${e.nota ? ` (${e.nota})` : ''}`);
      else if (e.nivel === 'FAIL') falha(item, e.problema, e.correcao);
      else r.push({ item, ok: true, aviso: e.problema, correcao: e.correcao });
    }
  }
  if (config) doctorP21(pasta, config, { gh, which: onde, responsavel, ok, falha, detetor, catalogos: catalogos.map((d) => resolve(d)), aviso });
  if (config) {
    const a = avisoDoRunner(pasta, config, { gh });
    if (a) r.push({ item: 'runner da CI', ok: true, ...a });
  }
  // P19b (ADR-0020): o floor-guard só conhece uma base neutra; os marcadores de salto e de supressão da stack vêm do campo `fasquias` dos perfis
  // instalados. Sem nenhum, um aviso (saída 0); uma expressão que não compila é um FAIL (o floor-guard barraria todos os push).
  if (config) {
    try {
      const fq = fasquiasDoProjeto(pasta, config.perfil_stack);
      compilaFasquias(fq);
      if (fq.length) ok(`floor-guard (marcadores de ${fq.map((x) => x.perfil).join(', ')})`);
      else r.push({ item: 'floor-guard', ok: true, aviso: 'floor-guard sem os marcadores da stack: nenhum perfil instalado em forge/perfis/ declara o campo fasquias, e só corre a base neutra do núcleo', correcao: 'instale o perfil de stack do projeto (forge/perfis/<perfil_stack>/perfil.json) com o campo fasquias' });
    } catch (e) {
      falha('floor-guard', e.message, 'corrija o perfil.json indicado (o campo fasquias são listas de expressões regulares em texto)');
    }
  }
  if (existsSync(join(pasta, 'forge.risco.json'))) doctorRisco(pasta, { ok, falha, aviso });
  return r;
}

function doctorRisco(pasta, { ok, falha, aviso }) {
  const item = 'política de risco (forge.risco.json)';
  let pol;
  try {
    pol = validarRisco(JSON.parse(readFileSync(join(pasta, 'forge.risco.json'), 'utf8').replace(/^\uFEFF/, '')));
  } catch (e) {
    falha(item, `política inválida (${e.message})`, 'corrija forge.risco.json com chave pública Ed25519 e cenários válidos');
    return;
  }
  const norm = (x) => String(x ?? '').trim().normalize('NFKC').toLowerCase();
  const revisor = norm(pol.revisor);
  if (!revisor) {
    aviso(
      item,
      'sem campo revisor definido: a checagem de autoria aceita qualquer nome declarado no veredito',
      'fixe "revisor" em forge.risco.json e use node forge/motor/risco.mjs identidade-agente <worktree> nas worktrees',
    );
    return;
  }
  if (existsSync(join(pasta, '.git'))) {
    const lerGit = (chave) => {
      const res = spawnSync('git', ['-C', pasta, 'config', chave], { encoding: 'utf8', windowsHide: true });
      return res.status === 0 && !res.error ? norm(res.stdout) : '';
    };
    const nomeGit = lerGit('user.name');
    const emailGit = lerGit('user.email');
    if (nomeGit === revisor || emailGit === revisor) {
      aviso(
        item,
        'a identidade Git atual coincide com o revisor da política (em máquina única, os commits de agentes nas worktrees serão recusados)',
        'configure uma identidade dedicada por worktree com node forge/motor/risco.mjs identidade-agente <worktree>',
      );
      return;
    }
  }
  ok(item);
}

// P21: o perfil de stack instalado, os hooks do Claude Code, os modelos, o ai-memory e os rótulos. FAIL = o init instala-o e falta;
// AVISO = falta uma pré-condição da máquina ou do perfil (nunca muda a saída).
function doctorP21(pasta, config, { gh, which, responsavel, ok, falha, aviso, detetor, catalogos }) {
  // P19c-2 (E7): cada perfil do perfil_stack, lido cru (uma vez por perfil); a variante de cada entrada confrontada com a do detetor para a mesma pasta
  const entradas = entradasDe(config.perfil_stack);
  let deteccao = null;
  const detetado = (e) => {
    try { deteccao ??= detetor ? detetor(pasta, { catalogos }) : []; } catch { deteccao = []; }
    return deteccao.find((d) => d.perfil === e.perfil && (d.pasta ?? '.') === e.pasta) ?? null;
  };
  for (const ps of nomesDe(config.perfil_stack)) {
    const f = join(pasta, 'forge', 'perfis', ps, 'perfil.json');
    let perfil = null;
    try {
      perfil = JSON.parse(readFileSync(f, 'utf8'));
      if (perfil?.nome !== ps) throw new Error(`o nome é «${perfil?.nome}», não «${ps}»`);
      ok(`perfil de stack (forge/perfis/${ps}/)`);
    } catch (e) {
      // sem perfil instalado é AVISO (só corre a base neutra do núcleo; alinhado com o critério 5 do P19b); um perfil inválido é FAIL
      if (existsSync(f)) falha('perfil de stack', `forge/perfis/${ps}/perfil.json inválido (${e.message})`, `corrija-o ou apague-o e corra forge init (o perfil «${ps}» vem do catálogo)`);
      else aviso('perfil de stack', `forge/perfis/${ps}/perfil.json em falta: só corre a base neutra do núcleo, sem os comandos, os formatos e as regras da stack`, `corra forge init (o perfil «${ps}» vem do catálogo)`);
      perfil = null;
    }
    if (!perfil) continue;
    for (const a of avisosDoPerfil(perfil, { which })) aviso(`perfil de stack ${ps}`, a.aviso, a.correcao);
    for (const e of entradas.filter((x) => x.perfil === ps && x.variante)) {
      for (const a of avisosDoPerfil(perfil, { which: () => true, entrada: e, proposta: detetado(e) }).filter((x) => /a variante configurada/.test(x.aviso))) aviso(`perfil de stack ${ps}`, a.aviso, a.correcao);
    }
  }
  // E7: uma suíte do manifesto por preencher (comando null) é um AVISO; o executor sai 2 com ela até ter o comando
  let man = null;
  try { man = JSON.parse(readFileSync(join(pasta, config.manifesto.suites), 'utf8').replace(/^﻿/, '')); } catch { /* sem manifesto: o executor di-lo */ }

  for (const s of Array.isArray(man?.suites) ? man.suites : []) {
    if (s?.comando === null) aviso('manifesto das suítes', `${config.manifesto.suites}: a suíte «${s?.nome}» está por preencher (comando null): o executor sai 2 enquanto o tiver`, `escreva o comando da suíte em ${config.manifesto.suites} (o de testar da stack; no perfil instalado é comandos.<variante>.testar)`);
  }
  // P20: a entrega, uma vez, quando um perfil instalado a declara (P19c-2: com vários perfis, o 1.º que a declara: perfilDaEntrega)
  if (perfilDaEntrega(pasta, config)) doctorEntrega(pasta, config, { responsavel, ok, falha, aviso });
  const s = porSincronizar(pasta);
  // v2.0.1 (#6): a cópia em uso do portão (.forge/, fora do git, ADR-0013) não vem num clone novo: o comando que a repõe é o do próprio projeto,
  // `node forge/hooks-claude.mjs` (o forge sync-hooks, sem precisar do CLI do Forge); o SessionStart do Claude Code também o corre
  const sync = 'corra node forge/hooks-claude.mjs (é o forge sync-hooks; a sessão seguinte do Claude Code também o corre no SessionStart)';
  if (s.length) falha('hooks do Claude Code', s.join('; '), s.some((x) => x.startsWith('.claude/settings.json não')) ? `corrija o .claude/settings.json (o Forge nunca o reescreve assim) e ${sync}` : sync);
  else ok('hooks do Claude Code (.claude/settings.json e .forge/hooks/portao/)');
  // T11 (ADR-0021): hooks do Antigravity (.agents/hooks.json) e GEMINI.md
  const sAgy = porSincronizarAgy(pasta);
  const absAgy = caminhosAbsolutosEm(pasta, '.agents/hooks.json', ehDoForgeAgy, true);
  if (sAgy.length) {
    const syncAgy = 'corra node forge/hooks-agy.mjs (ou forge sync-hooks)';
    falha('hooks do Antigravity', sAgy.join('; '), sAgy.some((x) => x.startsWith('.agents/hooks.json não')) ? `corrija o .agents/hooks.json (o Forge nunca o reescreve assim) e ${syncAgy}` : syncAgy);
  } else if (absAgy.depois.length) {
    falha('hooks do Antigravity', `.agents/hooks.json com caminhos da máquina: ${absAgy.depois.join(', ')}`, 'use caminhos relativos a .agents/ (ex.: node ../forge/portao/portao-agy.mjs; ADR-0014)');
  } else {
    ok('hooks do Antigravity (.agents/hooks.json)');
  }
  if (absAgy.antes.length) aviso('.agents/hooks.json versionado', `caminhos da máquina anteriores ao Forge: ${absAgy.antes.join(', ')}`, 'quando puder, use caminhos relativos a .agents/ (ADR-0014)');
  const fGemini = join(pasta, 'GEMINI.md');
  if (!existsSync(fGemini)) {
    falha('GEMINI.md', 'em falta', 'corra forge init (ou forge aterrar <pasta> --aplicar --sim)');
  } else {
    const txtGemini = readFileSync(fGemini, 'utf8');
    let marcasOk = true;
    try {
      acharBloco(txtGemini, MARCAS_MD);
    } catch (e) {
      marcasOk = false;
      falha('GEMINI.md', e.message, 'deixe as marcas <!-- forge:inicio --> e <!-- forge:fim --> uma vez cada, por esta ordem (ou tire as duas), e corra forge aterrar <pasta> --aplicar --sim');
    }
    if (marcasOk) {
      if (!/AGENTS\.md/.test(txtGemini)) falha('GEMINI.md', 'não referencia AGENTS.md', 'corra forge aterrar <pasta> --aplicar --sim (ou importe @AGENTS.md)');
      else ok('GEMINI.md');
    }
  }
  // v2.0.1 (#5): os caminhos da máquina que já estavam no settings.json antes do Forge são do projeto: AVISO; os que vieram depois (ou numa entrada
  // do Forge) continuam FAIL (ADR-0014)
  const abs = caminhosAbsolutos(pasta);
  if (abs.depois.length) falha('.claude/settings.json versionado', `caminhos da máquina: ${abs.depois.join(', ')}`, 'passe-os para o .claude/settings.local.json (ADR-0014); os do Forge usam ${CLAUDE_PROJECT_DIR}');
  if (abs.antes.length) aviso('.claude/settings.json versionado', `caminhos da máquina anteriores ao Forge (já estavam no .claude/settings.json antes de o Forge entrar; não foi o Forge que os escreveu): ${abs.antes.join(', ')}`, 'quando puder, passe-os para o .claude/settings.local.json (ADR-0014); o Forge não lhes mexe');
  const semModelo = PAPEIS.filter((p) => !config.modelos[p]);
  if (semModelo.length) falha('modelos por papel', `sem modelos.${semModelo.join(', modelos.')} no forge.config.json`, `acrescente-os (ex.: "modelos": { "${semModelo[0]}": "sonnet" }; ADR-0017)`);
  else ok(`modelos por papel (${PAPEIS.map((p) => `${p}=${config.modelos[p]}`).join(', ')})`);
  if (!lerPerfil(responsavel).perfil.pastas.ai_memory_binario) aviso('ai-memory', 'sem pastas.ai_memory_binario no perfil do responsável: o projeto fica sem memória entre sessões', 'ponha o caminho do binário no perfil do responsável e corra forge memoria --aplicar');
  else if (memoriaInstalada(pasta)) ok('ai-memory (.mcp.json e .claude/settings.local.json)');
  else falha('ai-memory', 'falta a entrada ai-memory do .mcp.json ou o .claude/settings.local.json', 'corra forge memoria --aplicar');
  const rot = rotulosEmFalta(pasta, config, gh);
  if (rot.faltam?.length) falha('rótulos do GitHub', `em falta: ${rot.faltam.map(([n]) => n).join(', ')}`, 'corra forge init (cria-os pelo gh)');
  else if (rot.faltam) ok('rótulos do GitHub');
  else if (rot.motivo.startsWith('não verificado')) ok(`rótulos do GitHub (${rot.motivo})`);
}

// ADR-0014: os valores de texto de um ficheiro de hooks versionado que são caminhos absolutos da máquina. v2.0.1 (#5): → { antes, depois }; antes =
// os que já estavam no ficheiro antes do Forge (no pai do 1.º commit com forge/VERSAO; sem esse commit, no HEAD) e fora de uma entrada do Forge.
const git = (pasta, args) => spawnSync('git', ['-C', pasta, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
function ficheiroAntesDoForge(pasta, rel) {
  const entrou = (git(pasta, ['log', '--diff-filter=A', '--format=%H', '--', 'forge/VERSAO']).stdout ?? '').trim().split('\n').filter(Boolean).pop();
  const ref = entrou ? `${entrou}^` : 'HEAD';
  const r = git(pasta, ['show', `${ref}:${rel}`]);
  try { return r.status === 0 ? JSON.parse(r.stdout.replace(/^﻿/, '')) : null; } catch { return null; }
}
function caminhosAbsolutosEm(pasta, rel, ehDoForgeFn, emComando = false) {
  let s;
  try {
    s = JSON.parse(readFileSync(join(pasta, rel), 'utf8').replace(/^﻿/, ''));
  } catch {
    return { antes: [], depois: [] };
  }
  const daMaquina = emComando
    ? (v) => /(?:^|[\s"'=])(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|Users|root|tmp|var|opt|usr|mnt)\/)/.test(v)
    : (v) => /^(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|Users|root|tmp|var|opt|usr|mnt)\/)/.test(v);
  const textos = (v, out = new Set()) => {
    if (typeof v === 'string') out.add(v);
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => textos(x, out));
    return out;
  };
  const r = { antes: [], depois: [] };
  let previos = null;
  const andar = (v, doForge) => {
    if (typeof v === 'string') {
      if (!daMaquina(v)) return;
      previos ??= textos(ficheiroAntesDoForge(pasta, rel));
      r[!doForge && previos.has(v) ? 'antes' : 'depois'].push(v);
    } else if (v && typeof v === 'object') Object.values(v).forEach((x) => andar(x, doForge || ehDoForgeFn(x)));
  };
  andar(s, false);
  return r;
}
const caminhosAbsolutos = (pasta) => caminhosAbsolutosEm(pasta, '.claude/settings.json', ehDoForge, false);

// P21 (ADR-0020, critério 8): os avisos de um perfil de stack instalado, nunca erros. entrada: a do perfil na configuração ({ variante? });
// proposta: a do detetor para a mesma pasta ({ variante? }); which(executável) → caminho | null.
export function avisosDoPerfil(perfil, { which: onde = which, entrada = {}, proposta: det = null } = {}) {
  const f = `forge/perfis/${perfil.nome}/perfil.json`;
  const r = [];
  const nulos = (v, caminho) => {
    if (v === null) r.push({ aviso: `${f}: ${caminho} por preencher (null)`, correcao: `escreva o comando em ${caminho} (o executor sai 2 enquanto o de testar for null)` });
    else if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) nulos(x, `${caminho}.${k}`);
  };
  if (perfil.comandos !== undefined) nulos(perfil.comandos, 'comandos');
  for (const x of perfil.ferramentas ?? []) {
    if (!onde(x)) r.push({ aviso: `${f}: a ferramenta «${x}» não está no PATH`, correcao: `instale-a ou ponha-a no PATH (ou tire-a de ferramentas)` });
  }
  if (entrada.variante && det?.variante && det.variante !== entrada.variante) {
    r.push({ aviso: `${f}: a variante configurada é «${entrada.variante}», mas os lockfiles da pasta ${entrada.pasta ?? '.'} dão «${det.variante}»`, correcao: `corrija a variante no perfil_stack do forge.config.json (ou o lockfile)` });
  }
  for (const [nome, def] of Object.entries(perfil.formatos ?? {})) {
    if (def?.verificado === false) r.push({ aviso: `${f}: o formato «${nome}» está por verificar (verificado: false): as contagens podem não se ler`, correcao: 'confirme-o com a saída real de uma corrida da CI versionada no perfil' });
  }
  if (!perfil.entrega) r.push({ aviso: `${f}: sem entrega (o perfil não declara como se entrega em produção)`, correcao: 'acrescente o campo entrega ao perfil quando houver produção (ADR-0009)' });
  return r;
}

// O executável no PATH (no Windows, com as extensões do PATHEXT); → caminho ou null.
export function which(nome, env = process.env) {
  const exts = process.platform === 'win32' ? ['', ...(env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')] : [''];
  for (const d of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const e of exts) if (existsSync(join(d, nome + e))) return join(d, nome + e);
  }
  return null;
}

// (P13b) sem a variável FORGE_RUNNER, o workflow da suíte corre no runner do GitHub, que num repositório privado gasta minutos pagos. Só quando o workflow
// está instalado e o origin é o GitHub; → null (nada a dizer), { aviso, correcao } ou { nota } (não verificado: o gh não respondeu). Nunca é um FAIL.
const ghPadrao = (args, cwd) => spawnSync('gh', args, { cwd, encoding: 'utf8', timeout: 30000, windowsHide: true });
export function avisoDoRunner(pasta, config, { gh = ghPadrao } = {}) {
  if (!existsSync(join(pasta, config.ci.workflow))) return null;
  const url = spawnSync('git', ['-C', pasta, 'remote', 'get-url', 'origin'], { encoding: 'utf8', windowsHide: true }).stdout?.trim() ?? '';
  if (!/github\.com[:/]/.test(url)) return null;
  const repo = gh(['api', 'repos/{owner}/{repo}', '--jq', '.private'], pasta);
  if (repo.status !== 0) return { nota: `não verificado (o gh não respondeu: ${(repo.stderr || repo.error?.message || '').trim().split('\n')[0]})` };
  if (repo.stdout.trim() !== 'true') return null; // público: os minutos do runner do GitHub são gratuitos
  const naoLeu = (x) => ({ nota: `não verificado (o gh não leu a variável FORGE_RUNNER: ${(x.stderr || x.error?.message || '').trim().split('\n')[0]})` });
  const v = gh(['api', 'repos/{owner}/{repo}/actions/variables/FORGE_RUNNER', '--jq', '.value'], pasta);
  if (v.status === 0 && v.stdout.trim()) return null;
  if (v.status !== 0 && !/HTTP 404/.test(`${v.stderr}${v.stdout}`)) return naoLeu(v);
  // sem a do repositório, a de uma organização partilhada com ele também vale (`vars.` lê as duas); um repositório de um utilizador responde 422 (sem organização)
  const o = gh(['api', 'repos/{owner}/{repo}/actions/organization-variables', '--jq', '.variables[] | select(.name == "FORGE_RUNNER") | .value'], pasta);
  if (o.status === 0 && o.stdout.trim()) return null;
  if (o.status !== 0 && !/HTTP (404|422)/.test(`${o.stderr}${o.stdout}`)) return naoLeu(o);
  return {
    aviso: `repositório privado sem a variável FORGE_RUNNER: o ${config.ci.workflow} corre no runner do GitHub (ubuntu-latest), que gasta os minutos pagos da conta`,
    correcao: 'gh variable set FORGE_RUNNER --body <runner> (ex.: o de um fornecedor externo; ADR-0007)',
  };
}

export const USO = 'uso: forge.mjs init <pasta> [--nome <nome>] [--perfil <nome>[@<pasta>]]... [--sim] [--modelo <papel>=<modelo>]... [--catalogo <pasta>] [--forcar-hooks]\n'
  + '     forge.mjs update <pasta> [--aplicar] | forge.mjs doctor <pasta> [--pronto-para testar|implementar] [--catalogo <pasta>] | forge.mjs sync-hooks [<pasta>] | forge.mjs memoria --plano|--aplicar [--raiz <pasta>]\n'
  + '     forge.mjs aterrar <pasta> [--aplicar] [--sim] [--nome <nome>] [--perfil <nome>[@<pasta>]]... [--modelo <papel>=<modelo>]... [--catalogo <pasta>]... [--transcricoes <pasta>] [--juntar-hooks] [--forcar-hooks]\n'
  + '     forge.mjs fila poe <ramo> <lote> [--lote-pronto] [--raiz <pasta>] | forge.mjs fila corre [--uma] [--intervalo <s>] [--raiz <pasta>] | forge.mjs fila estado [--raiz <pasta>]\n'
  + '     forge.mjs pre-entrega <ramo> <lote> [--raiz <pasta>]\n';

// As opções do init e do doctor (o que vem depois da pasta) → { opcoes } ou { mau: <o argumento recusado> }.
export function lerOpcoes(comando, resto) {
  const opcoes = {};
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    const v = resto[i + 1];
    if (a === '--catalogo' && v) (opcoes.catalogos ??= []).push(resto[++i]);
    else if (comando === 'doctor' && a === '--pronto-para' && !opcoes.pronto && ['testar','implementar'].includes(v)) opcoes.pronto = resto[++i];
    else if (comando !== 'init') return { mau: a };
    else if (a === '--nome' && v) opcoes.nome = resto[++i];
    else if (a === '--sim') opcoes.sim = true;
    else if (a === '--perfil' && v && /^[a-z0-9][a-z0-9-]*(@[^@]+)?$/.test(v)) {
      const [perfil, sub = '.'] = resto[++i].split('@');
      (opcoes.perfis ??= []).push({ perfil, pasta: sub.replace(/[\\/]+$/, '') || '.' });
    } else if (a === '--modelo' && v && /^[a-z]+=/.test(v) && PAPEIS.includes(v.split('=')[0]) && MODELO_VALIDO.test(v.slice(v.indexOf('=') + 1))) {
      const [papel, ...m] = resto[++i].split('=');
      (opcoes.modelos ??= {})[papel] = m.join('=');
    } else if (a === '--forcar-hooks') opcoes.forcarHooks = true;
    else return { mau: a };
  }
  if (opcoes.catalogos) opcoes.catalogos.push(CATALOGO_FORGE);
  return { opcoes };
}

// responsavel (testes): as opções do lerPerfil para o init e o doctor (por omissão, o perfil de quem corre)
export function main(argv, opcoesDoMain = {}) {
  const { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), gh, responsavel, which: onde, detetor } = opcoesDoMain;
  // P22: forge aterrar (bin/aterrar.mjs; assíncrono, como o memoria); os injetáveis dos testes passam tal e qual
  if (argv[0] === 'aterrar') return import('./aterrar.mjs').then((m) => m.main(argv.slice(1), { ...opcoesDoMain, escrever, erro }));
  if (argv[0] === 'memoria') return memoria(argv.slice(1), { escrever: (t) => escrever(t + '\n') }); // assíncrono: devolve a promessa do código
  // v2.1.0: a fila de merges (L1) e a pré-entrega (L2), do núcleo; assíncronos, como o memoria
  if (argv[0] === 'fila') return import('../nucleo/motor/fila.mjs').then((m) => m.main(argv.slice(1), { escrever, erro }));
  if (argv[0] === 'pre-entrega') return import('../nucleo/motor/pre-entrega.mjs').then((m) => m.main(argv.slice(1), { escrever, erro, ...(gh && { gh }) }));
  if (argv[0] === 'sync-hooks' && argv.length <= 2 && !argv[1]?.startsWith('--')) {
    const raiz = resolve(argv[1] ?? '.');
    const c1 = syncHooks(['--raiz', raiz], { escrever, erro });
    const c2 = syncHooksAgy(['--raiz', raiz], { escrever, erro });
    return c1 || c2;
  }
  const [comando, pasta, ...resto] = argv;
  if (comando === 'update') {
    if (!pasta || pasta.startsWith('--') || resto.length > 1 || (resto.length && resto[0] !== '--aplicar')) { erro(USO); return 2; }
    try {
      const plano = atualizar({pasta:resolve(pasta), fonte:NUCLEO, alvo:manifestoDoNucleo(), aplicar:resto.length === 1});
      escrever(JSON.stringify(plano,null,2)+'\n');
      if (plano.backup) escrever('Só o núcleo mudou. Confira modelos, perfis, workflows e hooks do projeto antes de liberar o uso.\n');
      return plano.conflitos.length ? 1 : 0;
    } catch (e) { erro('forge update: '+e.message+'\n'); return 1; }
  }
  if (!['init', 'doctor'].includes(comando) || !pasta || pasta.startsWith('--')) {
    erro(USO);
    return 2;
  }
  const { opcoes, mau } = lerOpcoes(comando, resto);
  if (mau !== undefined) {
    erro(`${USO}argumento desconhecido, sem valor ou inválido: ${mau}\n`);
    return 2;
  }
  try {
    if (comando === 'init') {
      init(pasta, { ...opcoes, escrever, ...(responsavel && { responsavel }), ...(onde && { which: onde }) });
      return 0;
    }
    const r = doctor(pasta, { ...(gh && { gh }), ...(responsavel && { responsavel }), ...(onde && { which: onde }), ...(detetor && { detetor }), ...(opcoes.catalogos && { catalogos: opcoes.catalogos }) });
    for (const x of r) escrever(x.aviso !== undefined ? `AVISO ${x.item}: ${x.aviso}. Correção: ${x.correcao}\n` : x.ok ? `ok ${x.item}${x.nota ? ` (${x.nota})` : ''}\n` : `FAIL ${x.item}: ${x.problema}. Correção: ${x.correcao}\n`);
    if (opcoes.pronto) {
      const impedimentos = prontidao(r, opcoes.pronto);
      if (!shaDe(pasta)) impedimentos.push({item:'HEAD indisponível (confira o Git e registre o primeiro commit)'});
      try {
        lerManifesto(pasta);
      } catch (e) { impedimentos.push({item:'manifesto de testes inválido (' + e.message + ')'}); }
      escrever((impedimentos.length ? 'INDISPONÍVEL' : 'PRONTO') + ' para ' + opcoes.pronto + ': ' + impedimentos.map(x => x.item).join(', ') + '\n');
      return impedimentos.length ? 1 : 0;
    }
    return r.every((x) => x.ok) ? 0 : 1;
  } catch (e) {
    if (!(e instanceof ErroInit || e instanceof ErroConfig || e instanceof ErroUso)) throw e;
    erro(`forge ${comando}: ${e.message}\n`);
    return e instanceof ErroUso ? 2 : 1;
  }
}

// sem await no topo (P22): o bin/aterrar.mjs importa este módulo; com um await aqui, o import dele esperaria pelo fim deste e nunca acabaria
if (ehPrincipal(import.meta.url)) Promise.resolve(main(process.argv.slice(2))).then((c) => { process.exitCode = c; });
