#!/usr/bin/env node
// Os testes de um implementador na CI (pacote P13b; porta do testes-ci.mjs do projeto anterior, #632/#636). Corre os ficheiros de teste (ou nós `<ficheiro>::<id>`) e as
// unidades do manifesto que o implementador escolhe, no workflow da suíte (input `alvos`, ci-matriz.mjs), sobre o HEAD da branch dele (que tem de estar
// empurrado), e devolve o resultado como uma corrida local: o que passou, o que falhou, os NOMES dos que falharam e o link do run.
// Despacho, espera, saída 3 + --continuar e leitura dos logs são os do merge verificado e da suíte da CI (mv-ci.mjs e suite-ci.mjs); este ficheiro só
// classifica os alvos e formata o resumo.
//   node forge/motor/testes-ci.mjs [--continuar] [--orcamento <s>] [--raiz <dir>] <alvo>...
//   alvo: <caminho de um teste a partir da raiz>[::<id>]  |  <unidade do manifesto>
// Cada ficheiro pertence a uma unidade dona: as `node-test` pelos seus `ficheiros`; as outras pelo `ci_alvos` do manifesto (ci-matriz.mjs).
// A chamada não espera mais de `orcamento` s (420 por omissão); com a CI ainda a correr a saída é 3: chame de novo com --continuar (sem aviso a esperar).
// Saída: 0 verde; 1 falha (ou a CI não arrancou); 2 erro de uso (alvo desconhecido, branch por empurrar, árvore suja); 3 incompleto; 4 a CI não correu o
// comando de um job (nada volta ao PC). Os logs ficam em .forge/ci/<run>/.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PREFIXO_ALVOS, donasDosAlvos, lerProjeto } from './ci-matriz.mjs';
import { suiteCi } from './suite-ci.mjs';
import { lerFormatos, nomesDeFalha } from './formatos.mjs';
import { ehPrincipal } from '../principal.mjs';

export class Uso extends Error {}
const git = (raiz, ...a) => spawnSync('git', ['-C', raiz, ...a], { encoding: 'utf8', windowsHide: true });
const norm = (t) => t.replaceAll('\\', '/').replace(/^\.\//, '');

// os argumentos → { alvos: { ficheiros }, unidades, continuar, orcamento }
export function classifica(argv, raiz, { semAlvos = false } = {}) {
  const { manifesto } = lerProjeto(raiz), porNome = new Map(manifesto.suites.map((s) => [s.nome, s]));
  const o = { alvos: { ficheiros: [] }, unidades: [], continuar: false, orcamento: null };
  const valor = (i, n) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Uso(`${n} precisa de um valor`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--continuar') o.continuar = true;
    else if (a === '--orcamento') o.orcamento = valor(i++, a);
    else if (a.startsWith('--')) throw new Uso(`opção desconhecida: ${a}`);
    else if (porNome.has(a)) {
      if (porNome.get(a).so_local) throw new Uso(`a unidade ${a} só corre no PC (${porNome.get(a).so_local}): não há CI para ela`);
      o.unidades.push(a);
    } else if (/@windows$/.test(a)) throw new Uso(`${a} é um complemento do PC (Windows): não corre na CI`);
    else {
      const t = norm(a), f = t.split('::')[0];
      // o runner testa o commit empurrado: um ficheiro só na árvore (por commitar) não existe lá
      if (git(raiz, 'cat-file', '-e', `HEAD:${f}`).status !== 0) throw new Uso(`alvo desconhecido: ${a} (nem uma unidade do manifesto, nem um ficheiro do HEAD; um ficheiro novo tem de estar no commit)`);
      o.alvos.ficheiros.push(t);
    }
  }
  if (!semAlvos && !o.unidades.length && !o.alvos.ficheiros.length) throw new Uso('nenhum alvo: passe ficheiros de teste ou unidades do manifesto');
  if (o.alvos.ficheiros.length) {
    try { donasDosAlvos(manifesto, o.alvos, raiz); } catch (e) { throw new Uso(e.message.replace(/^ci-matriz: /, '')); }
  }
  return o;
}

// os nomes dos testes que falharam, pelo log do job: o `falha_id` de cada formato do perfil (como a ferramenta os escreve, P19a) e o TAP («not ok 3 - nome»)
export function nomesDosFalhados(log, formatos = {}) {
  const ls = String(log).split(/\r?\n/), ds = Object.values(formatos).filter((d) => d?.falha_id);
  return [...new Set(ls.map((l) => ds.map((d) => nomesDeFalha(d, l)).find(Boolean) ?? /^\s*not ok \d+ - (.+?)(?: # .*)?$/.exec(l)?.[1]).filter(Boolean))];
}
const formatosDe = (raiz) => { try { return lerFormatos(raiz).formatos; } catch { return {}; } };

const ler = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export function resumoTestes(e, saida, { raiz = process.cwd(), log = null } = {}) {
  const r = e.resultado ? ler(e.resultado) : null;
  if (!r) {
    saida(`testes-ci: saída ${e.codigo} sem resultado (${e.codigo === 4 ? 'a CI não correu o comando de um job; nada foi corrido no PC' : 'a CI não arrancou ou o motor falhou'})`);
    if (log && existsSync(log)) for (const l of readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).slice(-4)) saida(`  ${l}`);
    return;
  }
  const us = r.unidades ?? [], mau = us.filter((u) => u.estado !== 'pass'), soma = (k) => us.reduce((a, u) => a + (u[k] ?? 0), 0);
  for (const u of us) {
    if (u.estado === 'pass') { saida(`PASS ${u.suite} (${u.pass ?? 0} pass, ${u.skip ?? 0} skip)`); continue; }
    saida(`${u.estado.toUpperCase()} ${u.suite} (${u.pass ?? '?'} pass, ${u.fail ?? '?'} fail) → ${u.tap}`);
    const nomes = nomesDosFalhados(u.tap && existsSync(join(raiz, u.tap)) ? readFileSync(join(raiz, u.tap), 'utf8') : '', formatosDe(raiz));
    for (const n of nomes.slice(0, 50)) saida(`  ${n}`);
    if (nomes.length > 50) saida(`  … e mais ${nomes.length - 50} (ver ${u.tap})`);
  }
  for (const u of us) for (const f of u.flakies ?? []) saida(`FLAKY ${f.estado} (#${f.numero}) ${u.suite}: ${f.teste}`);
  const ci = r.ci;
  saida(`testes-ci: ${soma('pass')} passaram, ${soma('fail')} falharam, ${soma('skip')} saltaram em ${us.length} unidade(s)${mau.length ? `, ${mau.length} com falha, limite ou erro` : ''}${ci ? `; CI run ${ci.run} (${ci.parede_s} s de parede, ${ci.minutos_jobs} min de jobs) ${ci.url}` : ''} → ${e.resultado}`);
}

// o comando que repete um pedido (para a mensagem de um --continuar ambíguo)
const comandoDe = (alvos, suites) => ['node forge/motor/testes-ci.mjs', ...(alvos.ficheiros ?? []), ...suites.filter((n) => !n.startsWith(PREFIXO_ALVOS)), '--continuar'].join(' ');

// `--continuar` sem alvos: retoma o pedido deste HEAD que o estado guardou (.forge/ci-suite/<sha12>-<hash>.json). Vários: o que ainda corre; se ainda for
// ambíguo, diz os comandos exatos.
export function retoma(raiz) {
  const sha = git(raiz, 'rev-parse', 'HEAD').stdout.trim(), pasta = join(raiz, '.forge', 'ci-suite');
  const pedidos = (existsSync(pasta) ? readdirSync(pasta) : []).filter((n) => n.startsWith(`${sha.slice(0, 12)}-`) && n.endsWith('.json')).map((n) => ler(join(pasta, n))).filter((e) => e?.alvos);
  if (!pedidos.length) throw new Uso(`--continuar sem alvos: não há nenhum pedido de testes-ci para este HEAD (${sha.slice(0, 7)}) em ${pasta}; repita com os alvos`);
  const vivos = pedidos.filter((e) => e.estado === 'em_curso'), escolha = vivos.length ? vivos : pedidos;
  if (escolha.length > 1) throw new Uso(`--continuar sem alvos: há ${escolha.length} pedidos neste HEAD; repita um destes:\n${escolha.map((e) => `  ${comandoDe(JSON.parse(e.alvos), e.suites ?? [])}`).join('\n')}`);
  return escolha[0];
}

export async function testesCi(argv, deps = {}) {
  const i = argv.indexOf('--raiz');
  const raiz = i >= 0 ? resolve(argv[i + 1]) : spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  const resto = i >= 0 ? [...argv.slice(0, i), ...argv.slice(i + 2)] : argv;
  const o = classifica(resto, raiz, { semAlvos: true });
  const orc = o.orcamento ? ['--orcamento', o.orcamento] : [];
  if (!o.unidades.length && !o.alvos.ficheiros.length) {
    if (!o.continuar) throw new Uso('nenhum alvo: passe ficheiros de teste ou unidades do manifesto');
    const e = retoma(raiz);
    return suiteCi(['--raiz', raiz, '--alvos-json', e.alvos, ...(e.suites?.length ? ['--suites', e.suites.join(',')] : []), '--continuar', ...orc], { resumo: resumoTestes, ...deps });
  }
  // um pedido só de unidades também leva o input `alvos` (`{}`): o grupo de concorrência do workflow é único por run e dois pedidos seguidos não se cancelam
  const alvos = JSON.stringify(o.alvos.ficheiros.length ? o.alvos : {});
  return suiteCi(['--raiz', raiz, '--alvos-json', alvos, ...(o.unidades.length ? ['--suites', o.unidades.join(',')] : []), ...(o.continuar ? ['--continuar'] : []), ...orc], { resumo: resumoTestes, ...deps });
}

if (ehPrincipal(import.meta.url)) {
  // o Uso do suite-ci (branch por empurrar, árvore suja) também é erro de uso: reconhece-se pelo nome da classe
  const eUso = (e) => e instanceof Uso || e?.constructor?.name === 'Uso';
  testesCi(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`testes-ci: ${eUso(e) ? e.message : e.stack}`); process.exit(eUso(e) ? 2 : 1); });
}
