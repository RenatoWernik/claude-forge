// As camadas de skills e plugins no projeto (P21b; ADR-0011): o que o forge init instala e o forge doctor confere, para cada item das duas
// camadas de nucleo/skills.mjs (o núcleo e a do responsável; os domínios de fora nunca chegam aqui).
//   instalar-no-projeto, conforme o campo `instalar` do item:
//     { plugin, marketplace }  → enabledPlugins e extraKnownMarketplaces no .claude/settings.json do projeto (só se acrescenta; o resto fica);
//     { comando, marca }       → o comando corre na raiz do projeto ({script} = sh ou ps conforme o sistema) quando o executável está no PATH;
//                                a pasta `marca` diz que já correu; sem o executável, o init pula-o e o doctor avisa;
//     { copia }                → a pasta do Forge (terceiros/skills/<nome>, com a licença) copiada para .claude/skills/<nome>/;
//     sem `instalar` (o ai-memory, que tem o seu passo) → nada aqui.
//   conferir → só se procura (cli no PATH; skill numa pasta de skills do projeto ou do utilizador, ou pelo plugin que a traz; plugin ativo nos
//   settings do projeto ou do utilizador; MCP «não verificado») e o doctor avisa quando falta. Nunca escreve na pasta do utilizador.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SettingsInvalido } from './hooks-claude.mjs';

const RAIZ_FORGE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lerJson = (f) => {
  try {
    return JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
  } catch {
    return null;
  }
};

// O texto novo do .claude/settings.json com os plugins dos itens, ou null quando já os tem todos. previo: o texto (undefined = sem ficheiro).
export function juntarPlugins(previo, itens) {
  let s = {};
  if (previo !== undefined) {
    try {
      s = JSON.parse(previo.replace(/^﻿/, ''));
    } catch (e) {
      throw new SettingsInvalido(`.claude/settings.json não é JSON válido (${String(e.message).split('\n')[0]}). O Forge não escreveu nada. Correção: corrija o ficheiro e corra forge init`);
    }
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new SettingsInvalido('.claude/settings.json não é um objeto. O Forge não escreveu nada. Correção: corrija o ficheiro e corra forge init');
  }
  let mudou = false;
  for (const { instalar: i } of itens.filter((x) => x.instalar?.plugin)) {
    const mercado = i.plugin.split('@')[1];
    if (s.enabledPlugins?.[i.plugin] !== true) {
      s.enabledPlugins = { ...s.enabledPlugins, [i.plugin]: true };
      mudou = true;
    }
    if (i.marketplace && s.extraKnownMarketplaces?.[mercado]?.source?.repo !== i.marketplace) {
      s.extraKnownMarketplaces = { ...s.extraKnownMarketplaces, [mercado]: { source: { source: 'github', repo: i.marketplace } } };
      mudou = true;
    }
  }
  return mudou ? `${JSON.stringify(s, null, 2)}\n` : null;
}

const ficheiros = (d, base = d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? ficheiros(join(d, e.name), base) : [relative(base, join(d, e.name))]));
const copiaIgual = (origem, destino) =>
  existsSync(destino) && ficheiros(origem).every((f) => existsSync(join(destino, f)) && readFileSync(join(destino, f)).equals(readFileSync(join(origem, f))));
const comScript = (args, plataforma) => args.map((a) => a.replaceAll('{script}', plataforma === 'win32' ? 'ps' : 'sh'));

// O estado de um item no projeto. → { ok: true, nota? } | { ok: false, nivel: 'FAIL' | 'AVISO', problema, correcao, instalavel? }
// opcoes: pasta (o projeto), which(exe) → caminho | null, claudeDir (a pasta de configuração do Claude Code do utilizador), forge (a raiz do Forge).
export function estadoDoItem(item, { pasta, which, claudeDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), forge = RAIZ_FORGE }) {
  const settings = lerJson(join(pasta, '.claude', 'settings.json'));
  const i = item.instalar;
  if (item.acao === 'instalar-no-projeto' && i) {
    if (i.plugin) {
      // um settings.json ilegível já é o FAIL dos hooks (uma causa, um FAIL)
      if (!settings && existsSync(join(pasta, '.claude', 'settings.json'))) return { ok: true, nota: 'não verificado: .claude/settings.json ilegível' };
      if (settings?.enabledPlugins?.[i.plugin] === true) {
        // a versão fixada no skills-nucleo.json contra a cache de plugins do Claude Code do utilizador (<claudeDir>/plugins/cache/<marketplace>/<plugin>/<versão>/)
        const [nomeP, mercado] = i.plugin.split('@');
        const cache = join(claudeDir, 'plugins', 'cache', mercado, nomeP);
        if (!item.versao || !existsSync(cache)) return { ok: true, nota: 'versão não verificada (o plugin ainda não está na cache do Claude Code)' };
        return existsSync(join(cache, item.versao)) ? { ok: true } : { ok: false, nivel: 'AVISO', problema: `${i.plugin}: a versão fixada ${item.versao} não está na cache do Claude Code (há ${readdirSync(cache).join(', ') || 'nenhuma'})`, correcao: `instale a ${item.versao} (/plugin) ou reveja a versão no nucleo/skills-nucleo.json` };
      }
      return { ok: false, nivel: 'FAIL', problema: `${i.plugin} não está em enabledPlugins do .claude/settings.json`, correcao: 'corra forge init', instalavel: true };
    }
    if (i.copia) {
      return copiaIgual(join(forge, i.copia), join(pasta, '.claude', 'skills', item.nome))
        ? { ok: true }
        : { ok: false, nivel: 'FAIL', problema: `.claude/skills/${item.nome}/ em falta ou diferente da cópia do Forge (${i.copia}, ${item.versao})`, correcao: 'corra forge init', instalavel: true };
    }
    if (i.comando) {
      if (existsSync(join(pasta, i.marca))) return { ok: true };
      if (!which(i.comando[0])) return { ok: false, nivel: 'AVISO', problema: `${i.marca}/ em falta e ${i.comando[0]} não está no PATH`, correcao: `instale ${i.comando[0]} (${item.fonte}) e corra forge init` };
      return { ok: false, nivel: 'FAIL', problema: `${i.marca}/ em falta`, correcao: 'corra forge init', instalavel: true };
    }
  }
  if (item.acao === 'instalar-no-projeto') return { ok: true, nota: 'instalado por outro passo' };
  // conferir
  const ativo = (id) => [settings, lerJson(join(claudeDir, 'settings.json'))].some((x) => x?.enabledPlugins?.[id] === true);
  const pluginDaFonte = /^plugin (\S+@\S+)/.exec(item.fonte)?.[1];
  let achou;
  if (item.tipo === 'mcp') return { ok: true, nota: 'não verificado (MCP)' };
  if (item.tipo === 'cli') achou = which(item.nome) || which(item.nome.replace(/-cli$/, ''));
  else if (pluginDaFonte) achou = ativo(pluginDaFonte);
  else if (item.tipo === 'skill') achou = [join(pasta, '.claude', 'skills', item.nome), join(claudeDir, 'skills', item.nome)].some((d) => existsSync(join(d, 'SKILL.md')));
  else achou = false;
  return achou
    ? { ok: true }
    : { ok: false, nivel: 'AVISO', problema: `${item.tipo} ${item.nome} não encontrado${pluginDaFonte ? ` (o plugin ${pluginDaFonte} não está ativo)` : ''}`, correcao: `instale-o (${item.fonte}${item.versao ? `, versão ${item.versao}` : ''})` };
}

const correrPadrao = (args, cwd) => spawnSync(args[0], args.slice(1), { cwd, encoding: 'utf8', windowsHide: true, timeout: 600000, shell: process.platform === 'win32' });

// Instala o que falta e é instalável. → [linhas do que fez]. Lança SettingsInvalido ou Error com a correção.
export function instalarCamadas(pasta, itens, { which, correr = correrPadrao, plataforma = process.platform, forge = RAIZ_FORGE, ...o }) {
  const feitos = [];
  const f = join(pasta, '.claude', 'settings.json');
  const texto = juntarPlugins(existsSync(f) ? readFileSync(f, 'utf8') : undefined, itens.filter((x) => x.acao === 'instalar-no-projeto'));
  if (texto !== null) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, texto);
    feitos.push('plugins no .claude/settings.json');
  }
  for (const it of itens) {
    const e = estadoDoItem(it, { pasta, which, forge, ...o });
    if (e.ok || !e.instalavel || it.instalar?.plugin) continue;
    if (it.instalar.copia) {
      cpSync(join(forge, it.instalar.copia), join(pasta, '.claude', 'skills', it.nome), { recursive: true });
      feitos.push(`.claude/skills/${it.nome}/`);
    } else if (it.instalar.comando) {
      const args = comScript(it.instalar.comando, plataforma);
      const r = correr(args, pasta);
      if (r.status !== 0) throw new Error(`${args.join(' ')} saiu com ${r.status}: ${`${r.stderr ?? ''}${r.stdout ?? ''}`.trim().split('\n').slice(-1)[0]}. Correção: corra-o à mão na raiz do projeto e depois forge init`);
      feitos.push(args.slice(0, 2).join(' '));
    }
  }
  return feitos;
}
