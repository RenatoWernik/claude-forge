// Retoma do merge verificado (pacote P10b; porta do mv-retoma.mjs do projeto anterior, #484, generalizada pelo forge.config.json e pelo perfil de stack).
// Retomar uma corrida do merge verificado que morreu (reinício da máquina, disco cheio, Docker) pelas unidades que já acabaram, em vez de recomeçar do zero.
// O executor indexa os resultados pelo SHA do commit; o merge verificado recria a junção (SHA novo) a cada chamada, por isso nada se reaproveitava. Aqui os resultados
// ficam indexados pela ÁRVORE da junção (+ o manifesto, os locks e o Node) e guardados FORA da worktree descartável: <raiz>/.forge/merge-verificado/retoma/<chave>/.
//   chaveDeRetoma(w, suites)         a chave: tree hash do HEAD da junção, sha256 do manifesto das suítes (config `manifesto.suites`), dos locks das
//                                    dependências do perfil de stack (`dependencias[].lock`) e do Node, e a seleção de suítes
//   semeia(dir, w, V, chave)         antes da corrida: devolve as unidades já acabadas que passam para a worktree nova (o executor retoma-as com --continuar)
//   espelha(dir, w, V, meta)         durante e depois da corrida: copia os resultados e os logs para fora da worktree
//   limpaAntigas(pasta, dias)        apaga o que não é tocado há dias
// Só biblioteca padrão. Nunca segue ligações (a worktree pode ter junctions de dependências: só se copia o que o executor escreveu em .forge/resultados).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { lerConfig } from '../config.mjs';
import { alvosDoPerfil } from './cache-deps.mjs';
import { globParaRegex } from '../detetor.mjs';
import { varianteDe } from '../manifesto-gerado.mjs';
import { perfisDoProjeto } from '../perfis-stack.mjs';

const FINAIS = ['pass', 'fail', 'limite', 'erro']; // os estados finais do executor
const REUTILIZAVEIS = ['pass', 'fail'];
const sha = (b) => createHash('sha256').update(b).digest('hex');
const lerJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
// os locks que o ambiente de testes lê (as dependências do perfil de stack): se mudarem, a árvore já mudou, mas ficam na chave de propósito (uma chave legível
// diz porque nada foi reutilizado); sem perfil ou sem dependências, nenhum
function locksDe(w) {
  let das = [];
  try { das = alvosDoPerfil(w).alvos.map((a) => relative(w, a.lock).split('\\').join('/')); } catch { /* sem configuração ou perfil */ }
  return [...new Set([...das, ...locksDaVariante(w)])].sort();
}
// P19c-2 (E6): os lockfiles da variante de cada entrada (os marcadores da variante no perfil instalado que existem na pasta dela): um lock que muda
// muda a chave, também num perfil só de dados sem `dependencias`
export function locksDaVariante(w) {
  const r = [];
  let perfis = [];
  try { perfis = perfisDoProjeto(w, { validar: false }); } catch { return r; }
  for (const p of perfis) {
    for (const e of p.entradas) {
      const v = (p.perfil.detecao?.variantes ?? []).find((x) => x.nome === varianteDe(p.perfil, e.variante));
      const dir = join(w, e.pasta), rel = (n) => (e.pasta === '.' ? n : `${e.pasta}/${n}`).split('\\').join('/');
      let nomes = null;
      for (const m of v?.marcadores ?? []) {
        if (/[*?[{]/.test(m)) {
          nomes ??= (() => { try { return readdirSync(dir); } catch { return []; } })();
          const re = globParaRegex(m);
          r.push(...nomes.filter((n) => re.test(n)).map(rel));
        } else if (existsSync(join(dir, m))) r.push(rel(m));
      }
    }
  }
  return r;
}

export function chaveDeRetoma(w, suites) {
  const g = spawnSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: w, encoding: 'utf8', windowsHide: true });
  if (g.status !== 0) throw new Error(`git rev-parse HEAD^{tree}: ${(g.stderr || g.stdout).trim()}`);
  const ler = (rel) => { try { return readFileSync(join(w, rel)); } catch { return ''; } };
  const partes = [g.stdout.trim(), sha(ler(lerConfig(w).manifesto.suites)), sha(locksDe(w).map((l) => `${l}\0${sha(ler(l))}`).join('\0')), process.version, [...suites].sort().join(',')];
  return `${partes[0].slice(0, 12)}-${sha(partes.join('\0')).slice(0, 16)}`;
}

const nomeJson = (V) => new RegExp(`^${V}-limpa-p\\d+\\.json$`); // o resultado de uma árvore limpa (a da worktree descartável) para o HEAD V

// copia `de` para `para` só se o destino falta ou tem outro tamanho (os logs de unidades acabadas não mudam)
function copia(de, para) {
  try {
    if (!existsSync(de)) return false;
    if (existsSync(para) && statSync(para).size === statSync(de).size) return false;
    mkdirSync(dirname(para), { recursive: true });
    copyFileSync(de, `${para}.tmp`); renameSync(`${para}.tmp`, para);
    return true;
  } catch { return false; } // melhor esforço: a corrida em si não depende do espelho
}

// guarda os resultados da junção V (os json do executor e os logs que eles citam) em `dir`; o que ficou de outro V sai (os do V novo já trazem o que se reaproveitou)
export function espelha(dir, w, V, meta) {
  const pasta = join(w, '.forge', 'resultados'), destino = join(dir, 'resultados');
  if (!existsSync(pasta)) return 0;
  mkdirSync(destino, { recursive: true });
  let unidades = 0;
  for (const n of readdirSync(pasta).filter((x) => nomeJson(V).test(x))) {
    const r = lerJson(join(pasta, n));
    if (!r?.unidades) continue;
    for (const u of r.unidades) if (u.tap) { copia(join(w, u.tap), join(dir, u.tap)); copia(join(w, `${u.tap}.err`), join(dir, `${u.tap}.err`)); }
    const tmp = join(destino, `${n}.tmp`);
    writeFileSync(tmp, JSON.stringify(r)); renameSync(tmp, join(destino, n));
    unidades += r.unidades.filter((u) => FINAIS.includes(u.estado)).length;
  }
  for (const n of readdirSync(destino)) if (n.endsWith('.json') && !nomeJson(V).test(n)) rmSync(join(destino, n), { force: true });
  writeFileSync(join(dir, 'retoma.json'), JSON.stringify({ ...meta, V, unidades, atualizado: new Date().toISOString() }, null, 1));
  return unidades;
}

// passa para a worktree nova w (HEAD V) as unidades acabadas da corrida guardada em `dir`: os resultados com o `sha` do V novo e os logs nos mesmos caminhos. Devolve quantas unidades
// já estão feitas (0 = nada a retomar). Um resultado invalidado (valido: false) ou de uma árvore que não era limpa nunca se reaproveita.
export function semeia(dir, w, V, chave) {
  const meta = lerJson(join(dir, 'retoma.json')), origem = join(dir, 'resultados');
  if (!meta || meta.chave !== chave || !meta.V || !existsSync(origem)) return 0;
  const novos = [];
  for (const n of readdirSync(origem).filter((x) => nomeJson(meta.V).test(x))) {
    const r = lerJson(join(origem, n));
    if (!r?.unidades || r.valido === false || r.arvore !== 'limpa' || r.sha !== meta.V) continue;
    // só passa e fail são resultados do teste; erro e limite dizem que a unidade não correu bem (disco, Docker, carga), por isso voltam a correr
    novos.push([n.replace(meta.V, V), { ...r, sha: V, unidades: r.unidades.filter((u) => REUTILIZAVEIS.includes(u.estado)) }]);
  }
  const feitas = novos.reduce((a, [, r]) => a + r.unidades.length, 0);
  if (!feitas) return 0;
  const pasta = join(w, '.forge', 'resultados');
  mkdirSync(pasta, { recursive: true });
  for (const [n, r] of novos) {
    for (const u of r.unidades) if (u.tap) { copia(join(dir, u.tap), join(w, u.tap)); copia(join(dir, `${u.tap}.err`), join(w, `${u.tap}.err`)); }
    writeFileSync(join(pasta, n), JSON.stringify({ ...r, completo: false }, null, 2)); // o executor decide se está completo, ao ler o que falta
  }
  return feitas;
}

// apaga as pastas de retoma que ninguém toca há `dias` dias
export function limpaAntigas(pasta, dias = 7, agora = Date.now()) {
  if (!existsSync(pasta)) return;
  for (const n of readdirSync(pasta)) {
    const d = join(pasta, n);
    try { // a data é a do retoma.json (reescrito a cada espelho); a da pasta só muda quando entra ou sai um ficheiro
      const f = join(d, 'retoma.json'), t = existsSync(f) ? statSync(f).mtimeMs : statSync(d).mtimeMs;
      if (agora - t > dias * 86400000) rmSync(d, { recursive: true, force: true });
    } catch { /* ocupada: fica para a próxima */ }
  }
}
