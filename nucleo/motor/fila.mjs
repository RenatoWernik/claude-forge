#!/usr/bin/env node
// Fila de merges (v2.1.0, L1; porta do projeto anterior #742): um só corredor em código, no lugar das filas de scripts feitas à mão pelo orquestrador.
// Caso de origem (projeto anterior, 09/12): o implementador corrigia uma recusa em ~16 min (mediana), mas da recusa ao verde iam 3 h 05 (mediana de 8 tickets) e a
// máquina de merge esteve até 419 min parada entre corridas: ninguém voltava a pôr o ticket na fila, a junção da principal nos lotes era à mão, e duas
// filas nunca arrancaram porque o script lia um log em UTF-16. Alvo: recusa → verde ≲ 1 h 30.
//   forge fila poe <ramo> <lote> [--lote-pronto] [--raiz <repo>]     põe (ou volta a pôr) o ticket na fila
//   forge fila corre [--uma] [--intervalo <s>] [--raiz <repo>]        o corredor: uma volta (--uma) ou até ser parado
//   forge fila estado [--raiz <repo>]                                 o que está na fila, com o motivo de cada recusa
// Cada volta do corredor, por esta ordem:
//   1. `git fetch origin`; um item «a correr» de um processo morto volta à espera (robusto a um reinício: o merge verificado retoma a corrida dele);
//   2. um item recusado cuja ponta do ramo mudou (o implementador empurrou um commit novo) volta à espera, sozinho;
//   3. a principal: cada lote aberto (local) que não tem a ponta da origin/<principal> recebe-a pelo merge verificado (`origin/<principal> → lote`,
//      --aplicar) e é empurrado; uma junção recusada fica no log e o lote espera (os tickets dele recusariam à entrada);
//   4. os itens em espera, pela ordem de chegada: as checagens baratas do pre-entrega (sem a ponta do lote) em segundos; com problemas, o item é recusado
//      com eles e passa-se ao seguinte; senão, o merge verificado `<ramo> <lote> --aplicar`, UM de cada vez, e, verde, o lote é empurrado.
// Códigos do merge verificado: 0 feito; 1 e 2 recusado (volta sozinho com um commit novo); 3 incompleto (fica na espera); 4 ambiente (o corredor pára,
// saída 4); 5 ocupado (fica na espera). Nunca empurra a principal; em modo direto não há lotes e a fila não se usa.
// Estado em <raiz>/.forge/fila/estado.json (escrita atómica), log em <raiz>/.forge/fila/fila.log (UTF-8). Saída: 0; 2 uso; 4 ambiente; 5 outro corredor vivo.
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDe, codigoDoErro, mergeVerificado, regrasDe } from './merge-verificado.mjs';
import { carregaSeams } from './mv-seams.mjs';
import { problemasDaEntrega } from './pre-entrega.mjs';
import { ehPrincipal } from '../principal.mjs';

const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
const curto = (s) => (s ?? '').slice(0, 7);
const pasta = (raiz) => join(raiz, '.forge', 'fila');
const vivo = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export const USO = 'uso: forge fila poe <ramo> <lote> [--lote-pronto] [--raiz <repo>] | forge fila corre [--uma] [--intervalo <s>] [--raiz <repo>] | forge fila estado [--raiz <repo>]';

export function lerEstado(raiz) {
  const f = join(pasta(raiz), 'estado.json');
  if (!existsSync(f)) return { versao: 1, itens: [] };
  const e = JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
  if (e?.versao !== 1 || !Array.isArray(e.itens)) throw new Error(`${f}: estado da fila ilegível (versao 1 e itens esperados); apague-o para recomeçar a fila`);
  return e;
}
export function gravaEstado(raiz, e) { // atómica: um corredor morto a meio nunca deixa o estado cortado
  mkdirSync(pasta(raiz), { recursive: true });
  const f = join(pasta(raiz), 'estado.json'), tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(e, null, 1), 'utf8');
  renameSync(tmp, f);
}
export function regista(raiz, linha) {
  mkdirSync(pasta(raiz), { recursive: true });
  appendFileSync(join(pasta(raiz), 'fila.log'), `${new Date().toISOString()} ${linha}\n`, 'utf8');
}
// a ponta do ramo de um ticket: a da origem (o implementador empurra), senão a local
export function pontaDe(raiz, ramo) {
  for (const ref of [`refs/remotes/origin/${ramo}`, `refs/heads/${ramo}`]) {
    const s = git(raiz, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).stdout.trim();
    if (s) return { ref: ref.replace(/^refs\/(?:heads|remotes)\//, ''), sha: s };
  }
  return null;
}
const regras = (raiz, ref) => regrasDe(configDe(raiz, git(raiz, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).stdout.trim() || ref));

export function poe(raiz, ramo, destino, { lotePronto = false } = {}) {
  const R = regras(raiz, destino);
  if (R.direto) throw new Error('modo direto: não há lotes, e a fila só junta tickets em lotes (o principal é do orquestrador)');
  if (!R.eLote(destino) || R.ePrincipal(destino)) throw new Error(`${destino} não é um lote (${R.config.ramos.prefixo_lote}*): a fila só junta tickets em lotes`);
  if (R.eLote(ramo) || R.ePrincipal(ramo)) throw new Error(`${ramo} é um lote ou o principal: a fila recebe ramos de tickets (a principal entra nos lotes sozinha)`);
  const p = pontaDe(raiz, ramo);
  if (!p) throw new Error(`o ramo ${ramo} não existe (nem na origem nem local)`);
  const e = lerEstado(raiz), agora = new Date().toISOString();
  let item = e.itens.find((x) => x.ramo === ramo && x.destino === destino && x.estado !== 'feito');
  if (item?.estado === 'a_correr' && vivo(item.pid)) throw new Error(`${ramo} → ${destino} está a correr agora (pid ${item.pid})`);
  if (!item) e.itens.push((item = { ramo, destino, posto: agora }));
  Object.assign(item, { estado: 'espera', sha: p.sha, lotePronto, atualizado: agora, motivo: null, pid: null });
  gravaEstado(raiz, e); regista(raiz, `POE ${ramo} (${curto(p.sha)}) → ${destino}`);
  return item;
}

export function estado(raiz) {
  const e = lerEstado(raiz);
  if (!e.itens.length) return ['fila: vazia'];
  return e.itens.map((x) => `${x.estado.padEnd(9)} ${x.ramo} (${curto(x.sha)}) → ${x.destino}${x.codigo !== undefined && x.codigo !== null ? ` [saída ${x.codigo}]` : ''}${x.motivo ? `: ${x.motivo.split('\n')[0]}` : ''}`);
}

// o corredor é um só por repositório (um merge de cada vez na máquina)
export function tomaCorredor(raiz) {
  mkdirSync(pasta(raiz), { recursive: true });
  const f = join(pasta(raiz), 'corredor.lock');
  for (let i = 0; i < 2; i++) {
    try { const fd = openSync(f, 'wx'); writeSync(fd, JSON.stringify({ pid: process.pid, inicio: new Date().toISOString() })); closeSync(fd); return () => { try { if (JSON.parse(readFileSync(f, 'utf8')).pid === process.pid) unlinkSync(f); } catch { /* já saiu */ } }; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let dono = null; try { dono = JSON.parse(readFileSync(f, 'utf8')); } catch { /* estragado: recupera-se */ }
    if (dono && vivo(dono.pid)) return null;
    try { unlinkSync(f); } catch { /* outro recuperou-o */ }
  }
  return null;
}

// as dependências reais: o merge verificado no próprio processo (o código de saída, como no CLI), o pre-entrega e o push do lote
export async function dependenciasReais({ saida, raiz }) {
  const s = await carregaSeams();
  return {
    merge: async (argv) => { try { return await mergeVerificado([...argv, '--raiz', raiz], { saida }); } catch (e) { saida(`merge-verificado: ${e.message}`); return codigoDoErro(e); } },
    preEntrega: (raiz, o) => problemasDaEntrega(raiz, o, { entrega: s.entrega, saida, pontaDoLote: false }),
    empurra: (raiz, lote) => { const r = git(raiz, 'push', '-q', 'origin', `refs/heads/${lote}:refs/heads/${lote}`); return r.status === 0 ? null : (r.stderr || r.stdout).trim().split('\n')[0]; },
  };
}

// uma volta do corredor → { trabalhou, parar: null | 4 }
export async function umaVolta(raiz, d, { saida = () => {} } = {}) {
  const diz = (l) => { regista(raiz, l); saida(`fila: ${l}`); };
  const f = git(raiz, 'fetch', '-q', 'origin');
  if (f.status !== 0) diz(`AVISO sem fetch da origem (${(f.stderr || '').trim().split('\n')[0]}): a volta usa os refs que já tem`);
  let e = lerEstado(raiz), trabalhou = false;
  const grava = () => gravaEstado(raiz, e);
  let R = null;
  try { R = regras(raiz, 'HEAD'); R = regras(raiz, R.MAIN); } catch { /* sem a principal na origem: as regras do checkout, ou nenhuma */ }
  const shaDe = (ref) => git(raiz, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).stdout.trim();
  const main = R ? shaDe(R.MAIN) : '';
  // o que uma recusa à entrada depende fora do ramo: a ponta do lote e a da principal (uma junção que faltava, a rede, uma colisão com outro lote)
  const base = (destino) => ({ lote: shaDe(`refs/heads/${destino}`), main });
  for (const x of e.itens) {
    if (x.estado === 'a_correr' && !vivo(x.pid)) { Object.assign(x, { estado: 'espera', pid: null }); diz(`RETOMA ${x.ramo} → ${x.destino}: o corredor anterior morreu a meio`); }
    if (x.estado === 'recusado') {
      const p = pontaDe(raiz, x.ramo), b = base(x.destino);
      const mudouBase = x.entrada && x.base && (x.base.lote !== b.lote || x.base.main !== b.main);
      const novo = p && p.sha !== x.sha;
      if (p && (novo || mudouBase)) { Object.assign(x, { estado: 'espera', sha: p.sha, motivo: null, codigo: null }); diz(`VOLTA ${x.ramo} (${curto(p.sha)}) → ${x.destino}: ${novo ? 'commit novo depois da recusa' : 'o lote ou a principal mudaram depois da recusa à entrada'}`); }
    }
  }
  grava();
  // 3. a principal em cada lote aberto: os lotes locais que não estão já na principal (fechados), e os destinos de quem espera; uma junção recusada
  // fica no estado (lote e principal) e só se repete quando um dos dois muda
  const recusadas = new Set();
  if (R && !R.direto && main) {
    const esperam = new Set(e.itens.filter((x) => x.estado === 'espera').map((x) => x.destino));
    const lotes = git(raiz, 'for-each-ref', '--format=%(refname:short)', `refs/heads/${R.config.ramos.prefixo_lote}*`).stdout.split(/\r?\n/).filter(Boolean)
      .filter((l) => esperam.has(l) || git(raiz, 'merge-base', '--is-ancestor', `refs/heads/${l}`, main).status !== 0);
    e.juncoes ??= {};
    for (const lote of lotes) {
      if (git(raiz, 'merge-base', '--is-ancestor', main, `refs/heads/${lote}`).status === 0) { delete e.juncoes[lote]; continue; }
      const b = base(lote), antes = e.juncoes[lote];
      if (antes && antes.lote === b.lote && antes.main === b.main) { recusadas.add(lote); continue; }
      diz(`PRINCIPAL → ${lote}: o lote não tem ${R.MAIN} (${curto(main)}); merge verificado`);
      const c = await d.merge([R.MAIN, lote, '--aplicar']);
      { const j = e.juncoes; e = lerEstado(raiz); e.juncoes = j; } // um `poe` durante a junção fica
      if (c === 4) { grava(); diz(`AMBIENTE na junção da principal em ${lote}: o corredor pára (saída 4)`); return { trabalhou: true, parar: 4 }; }
      if (c !== 0) { e.juncoes[lote] = { ...b, codigo: c }; recusadas.add(lote); grava(); diz(`RECUSADA a junção da principal em ${lote} (saída ${c}): o lote e os tickets dele esperam até o lote ou a principal mudarem; veja a prova em .forge/merge-verificado/`); continue; }
      trabalhou = true; delete e.juncoes[lote]; grava();
      const m = d.empurra(raiz, lote); diz(m ? `AVISO ${lote} avançou mas o push falhou (${m}): empurre-o à mão` : `EMPURRADO ${lote} com a principal`);
    }
    grava();
  }
  e = lerEstado(raiz); // de novo: um `poe` feito durante as junções
  // 4. os tickets, um de cada vez, pela ordem de chegada; o que não passa nas checagens baratas é recusado já e passa-se ao seguinte
  // um ticket cujo lote não recebeu a principal fica à espera (recusá-lo agora estacioná-lo-ia por uma causa que um commit dele não corrige)
  for (const x of e.itens.filter((i) => i.estado === 'espera' && !recusadas.has(i.destino)).sort((a, b) => a.posto.localeCompare(b.posto))) {
    const p = pontaDe(raiz, x.ramo);
    if (!p) { Object.assign(x, { estado: 'recusado', motivo: `o ramo ${x.ramo} já não existe`, codigo: 2 }); grava(); diz(`RECUSADO ${x.ramo}: o ramo já não existe`); continue; }
    x.sha = p.sha;
    const problemas = d.preEntrega(raiz, { origem: p.ref, destino: x.destino, aplicar: true });
    if (problemas.length) { Object.assign(x, { estado: 'recusado', entrada: true, base: base(x.destino), motivo: problemas.join('\n'), codigo: 2, atualizado: new Date().toISOString() }); grava(); diz(`RECUSADO À ENTRADA ${x.ramo} (${curto(p.sha)}) → ${x.destino}:\n  ${problemas.join('\n  ')}`); continue; }
    x.entrada = false;
    Object.assign(x, { estado: 'a_correr', pid: process.pid, atualizado: new Date().toISOString() }); grava();
    diz(`CORRE ${x.ramo} (${curto(p.sha)}) → ${x.destino}`);
    const c = await d.merge([p.ref, x.destino, '--aplicar', ...(x.lotePronto ? ['--lote-pronto'] : [])]);
    e = lerEstado(raiz); const y = e.itens.find((i) => i.ramo === x.ramo && i.destino === x.destino && i.estado === 'a_correr') ?? x; // um `poe` durante a corrida
    Object.assign(y, { pid: null, codigo: c, atualizado: new Date().toISOString() });
    if (c === 0) {
      y.estado = 'feito'; y.motivo = null; grava();
      const m = d.empurra(raiz, x.destino); diz(`FEITO ${x.ramo} → ${x.destino}${m ? `; AVISO o push do lote falhou (${m}): empurre-o à mão` : '; lote empurrado'}`);
      return { trabalhou: true, parar: null }; // a próxima volta volta a ver a principal e os recusados antes do ticket seguinte
    }
    // saída 2 = uma recusa antes das suítes (como à entrada: volta também quando o lote ou a principal mudam); 1 = NOVA FALHA ou conflito (só um commit novo)
    if (c === 1 || c === 2) { Object.assign(y, { estado: 'recusado', sha: p.sha, entrada: c === 2, base: base(x.destino), motivo: `merge verificado saiu ${c}: veja a prova em .forge/merge-verificado/ e o log` }); grava(); diz(`RECUSADO ${x.ramo} (${curto(p.sha)}) → ${x.destino} (saída ${c}); volta sozinho com um commit novo no ramo`); return { trabalhou: true, parar: null }; }
    y.estado = 'espera'; grava();
    if (c === 4) { diz(`AMBIENTE em ${x.ramo} → ${x.destino}: o corredor pára (saída 4); corrija o ambiente e corra de novo`); return { trabalhou: true, parar: 4 }; }
    diz(`${c === 3 ? 'INCOMPLETO' : 'OCUPADO'} ${x.ramo} → ${x.destino} (saída ${c}): fica na fila`);
    return { trabalhou: c === 3, parar: null }; // ocupado (5): o corredor espera o intervalo antes de tentar de novo
  }
  return { trabalhou, parar: null };
}

export async function corre(raiz, { uma = false, intervaloS = 60, deps = null, saida = () => {}, dorme = (ms) => new Promise((r) => setTimeout(r, ms)), voltasMax = Infinity } = {}) {
  const solta = tomaCorredor(raiz);
  if (!solta) { saida(`fila: outro corredor já corre neste repositório (${join(pasta(raiz), 'corredor.lock')}); um merge de cada vez`); return 5; }
  try {
    const d = deps ?? await dependenciasReais({ saida, raiz });
    for (let v = 0; v < voltasMax; v++) {
      const r = await umaVolta(raiz, d, { saida });
      if (r.parar) return r.parar;
      if (uma) return 0;
      if (!r.trabalhou) await dorme(intervaloS * 1000);
    }
    return 0;
  } finally { solta(); }
}

// os argumentos de `forge fila` → { cmd, pos, raiz, intervalo, uma, lotePronto }, ou null (uso errado); cada subcomando só aceita as opções do seu uso
export function lerArgs(argv) {
  const a = [...argv], opc = (n) => { const i = a.indexOf(n); if (i < 0) return undefined; const v = a[i + 1]; if (!v || v.startsWith('--')) return null; a.splice(i, 2); return v; };
  const flag = (n) => { const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; };
  const raiz = opc('--raiz'), intervalo = opc('--intervalo'), uma = flag('--uma'), lotePronto = flag('--lote-pronto');
  const [cmd, ...pos] = a;
  if (raiz === null || intervalo === null || pos.some((x) => x.startsWith('--')) || (intervalo !== undefined && !(Number(intervalo) > 0))) return null;
  const ok = (cmd === 'poe' && pos.length === 2 && !uma && intervalo === undefined) || (cmd === 'estado' && !pos.length && !uma && !lotePronto && intervalo === undefined)
    || (cmd === 'corre' && !pos.length && !lotePronto);
  return ok ? { cmd, pos, raiz, intervalo, uma, lotePronto } : null;
}

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), deps = null, dorme } = {}) {
  const o = lerArgs(argv);
  if (!o) { erro(`${USO}\n`); return 2; }
  const raiz = o.raiz ? resolve(o.raiz) : git(process.cwd(), 'rev-parse', '--show-toplevel').stdout.trim();
  try {
    if (o.cmd === 'poe') { const x = poe(raiz, o.pos[0], o.pos[1], { lotePronto: o.lotePronto }); escrever(`fila: ${x.ramo} (${curto(x.sha)}) → ${x.destino} na fila\n`); return 0; }
    if (o.cmd === 'estado') { escrever(`${estado(raiz).join('\n')}\n`); return 0; }
    return await corre(raiz, { uma: o.uma, intervaloS: Number(o.intervalo ?? 60), deps, saida: (l) => escrever(`${l}\n`), ...(dorme ? { dorme } : {}) });
  } catch (e) { erro(`fila: ${e.message}\n`); return 2; }
}

if (ehPrincipal(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
