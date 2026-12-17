#!/usr/bin/env node
// F1: node forge/motor/prova-e2e.mjs <ticket> <suite> [suite ...]
// Executar na ponta limpa do ticket e fazer commit apenas do registo gerado. A prova local
// é partilhada pelas worktrees do mesmo repositório, não entre clones. Para isso use ci_run.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerConfig, lerJson } from '../config.mjs';
import { arvoreDe, executa } from './executor.mjs';
import { ehPrincipal } from '../principal.mjs';

const git = (raiz, ...args) => execFileSync('git', ['-C', raiz, ...args], { encoding: 'utf8', windowsHide: true }).trim();
const pastaDe = (raiz) => join(git(raiz, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'forge', 'provas-e2e');
const hash = (texto) => createHash('sha256').update(texto).digest('hex');

function lstatOuNulo(caminho) {
  try {
    return lstatSync(caminho);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

export function lerProva(raiz, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return null;
  try {
    const texto = readFileSync(join(pastaDe(raiz), id + '.json'), 'utf8');
    const p = JSON.parse(texto);
    return hash(texto) === id && p.versao === 1 && Array.isArray(p.corridos) ? p : null;
  } catch { return null; }
}

// Uma contagem agregada da suíte não prova que um spec específico correu. Só emitir uma
// prova por comando dedicado a um spec, ou por unidade identificada pelo executor.
function alvo(raiz, cfg, suites, nome) {
  const s = suites.find((x) => x.nome === nome);
  const specs = new Set(cfg.cobertura?.filter((x) => x.suite === nome).map((x) => x.spec));
  if (!s || specs.size !== 1) throw new Error(nome + ': declare uma suíte dedicada a um único spec em entrega_e2e.cobertura');
  const [spec] = specs;
  if (!cfg.specs.some((g) => posix.matchesGlob(spec, g)) || posix.normalize(spec) !== spec || spec.startsWith('../') || /[\\:]/.test(spec) || posix.isAbsolute(spec)) {
    throw new Error(nome + ': caminho fora de entrega_e2e.specs');
  }
  git(raiz, 'ls-files', '--error-unmatch', '--', spec);
  if (s.tipo === 'comando' && (s.formato === 'codigo' || !Array.isArray(s.comando)
    || !s.comando.some((a) => posix.join(s.pasta ?? '.', a.replaceAll('\\', '/')) === spec))) {
    throw new Error(nome + ': o comando precisa de contagens e do caminho explícito do spec');
  }
  return { suite: nome, spec, comando: s.tipo === 'comando' };
}

export async function gerar(raiz, ticket, nomes) {
  if (!/^[\w][\w.-]*$/.test(ticket ?? '') || !nomes.length || nomes.some((n) => !n || n.includes(','))) throw new Error('uso: node forge/motor/prova-e2e.mjs <ticket> <suite> [suite ...]');
  const cfg = lerConfig(raiz).entrega_e2e;
  if (!cfg.ligado) throw new Error('entrega_e2e.ligado está desligado');
  const sha = git(raiz, 'rev-parse', 'HEAD');
  const limpa = () => {
    if (git(raiz, 'rev-parse', 'HEAD') !== sha || arvoreDe(raiz) !== 'limpa') throw new Error('a prova requer a mesma árvore limpa antes e depois dos testes');
  };
  limpa();
  const { suites } = lerJson(join(raiz, 'forge', 'suites.json'), 'suites');
  const alvos = [...new Set(nomes)].map((nome) => alvo(raiz, cfg, suites, nome));
  const args = ['--raiz', raiz, '--suites', alvos.map((x) => x.suite).join(',')];
  const anterior = process.env.FORGE_REPETIR;
  try {
    process.env.FORGE_REPETIR = '0';
    const codigo = await executa(args);
    if (codigo !== 0) throw new Error('a prova E2E não passou ou ficou incompleta (executor ' + codigo + ')');
  } finally {
    if (anterior === undefined) delete process.env.FORGE_REPETIR;
    else process.env.FORGE_REPETIR = anterior;
  }
  limpa();
  const r = lerJson(join(raiz, '.forge', 'resultados', sha + '-limpa-p1.json'), 'resultado do executor');
  if (r.sha !== sha || r.arvore !== 'limpa' || r.completo !== true || r.valido === false) throw new Error('resultado E2E inválido');
  const corridos = alvos.map(({ suite, spec, comando }) => {
    const us = r.unidades.filter(u => u.suite === suite && (comando || u.ficheiro === spec));
    if (!us.length || us.some(u => u.estado !== 'pass' || !(u.pass > 0) || u.fail || u.skip || u.todo || u.flakies?.length)) throw new Error('prova insuficiente para ' + spec);
    return { spec, suite, passou: us.reduce((n, u) => n + u.pass, 0), falhou: 0 };
  });
  const prova = JSON.stringify({ versao: 1, sha, corridos, manifesto: r.manifesto, fim: r.fim });
  const id = hash(prova), pasta = pastaDe(raiz);
  mkdirSync(pasta, { recursive: true });
  const caminhoProva = join(pasta, id + '.json');
  const estadoProva = lstatOuNulo(caminhoProva);
  if (estadoProva) {
    if (!estadoProva.isFile() || estadoProva.isSymbolicLink()) {
      throw new Error('prova local inválida: destino não é um ficheiro regular');
    }
    const existente = readFileSync(caminhoProva, 'utf8');
    if (hash(existente) !== id || existente !== prova) {
      throw new Error('prova local existente diverge ou está corrompida: ' + id);
    }
  } else {
    writeFileSync(caminhoProva, prova, { flag: 'wx' });
  }
  let dir = raiz;
  for (const parte of cfg.pasta.split(/[\\/]/).filter(Boolean)) {
    dir = join(dir, parte);
    if (!lstatOuNulo(dir)) mkdirSync(dir);
    if (!lstatSync(dir).isDirectory()) throw new Error('pasta de entrega inválida');
  }
  const ficheiro = join(dir, ticket + '.json');
  const registo = { ticket, e2e: { corridos: corridos.map(({ suite, ...x }) => ({ ...x, prova_local: id })) } };
  const conteudo = JSON.stringify(registo, null, 2) + '\n';
  const estadoFicheiro = lstatOuNulo(ficheiro);
  if (estadoFicheiro) {
    if (!estadoFicheiro.isFile() || estadoFicheiro.isSymbolicLink()) {
      throw new Error('registo de entrega inválido: destino não é um ficheiro regular');
    }
    writeFileSync(ficheiro, conteudo);
  } else {
    writeFileSync(ficheiro, conteudo, { flag: 'wx' });
  }
  return ficheiro;
}

if (ehPrincipal(import.meta.url)) {
  gerar(process.cwd(), process.argv[2], process.argv.slice(3)).then(console.log, (e) => {
    console.error('prova-e2e: ' + e.message);
    process.exitCode = 1;
  });
}
