#!/usr/bin/env node
// Guarda de recursos (porta do tools/guarda-recursos.ps1 do projeto anterior, MU-009 de 13/11; P14b; ADR-0003: PowerShell → Node). Espera até a máquina ter
// folga antes de um trabalho pesado (build, E2E, testes em paralelo, docker run, instalar dependências).
// Caso de origem (projeto anterior): na noite de 12→13/11 a máquina esgotou a memória («Não existem recursos de sistema suficientes», 04:46) com 5 trabalhos
// pesados ao mesmo tempo; a guarda antiga só olhava para a CPU.
//
//   node forge/motor/guarda-recursos.mjs [--min-livre-gb N] [--max-commit-pct N] [--max-cpu-pct N] [--max-espera-min N] [--so-ver]
// Opções, as do .ps1 (por omissão, as `recursos` do perfil do responsável; sem elas, os valores do .ps1):
//   --min-livre-gb 10     RAM física livre mínima
//   --max-commit-pct 80   memória comprometida máxima (RAM + ficheiro de paginação ou swap)
//   --max-cpu-pct 85      CPU média máxima numa amostra de 5 s
//   --max-espera-min 30   quanto tempo espera por folga (uma medida a cada 30 s)
//   --so-ver              só mostra o estado e sai
// Saídas: 0 há folga; 1 sem folga (só com --so-ver); 2 esperou o máximo sem folga (não arrancar o trabalho; avisar o orquestrador) ou uso errado;
//         4 não medido: uma medida com limite que esta máquina não sabe medir. Sem a medida nunca se diz «há folga»; um limite a null no perfil do
//         responsável (`recursos.<chave>: null`) desliga essa medida, e a linha diz «não verificado».
// Medidas: RAM livre = os.freemem(); commit = no Windows, Win32_OperatingSystem (FreeVirtualMemory / TotalVirtualMemorySize, como o .ps1); no
// Linux, /proc/meminfo ((MemTotal + SwapTotal − MemAvailable − SwapFree) / (MemTotal + SwapTotal)); noutros sistemas, não medido; CPU = os.cpus()
// no início e no fim da amostra. FORGE_TESTE_RECURSOS='{"livre_gb":…,"commit_pct":…,"cpu_pct":…}' injeta as medidas (null = não medido) com um
// relógio virtual: o seam dos testes.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus, freemem, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ErroConfig } from '../config.mjs';
import { lerPerfil } from '../perfil.mjs';
import { ehPrincipal } from '../principal.mjs';

export const PADROES = Object.freeze({ min_livre_gb: 10, max_commit_pct: 80, max_cpu_pct: 85, max_espera_min: 30 });
export const OPCOES = Object.freeze({ '--min-livre-gb': 'min_livre_gb', '--max-commit-pct': 'max_commit_pct', '--max-cpu-pct': 'max_cpu_pct', '--max-espera-min': 'max_espera_min' });
const AMOSTRA_MS = 5000, INTERVALO_MS = 25000; // o .ps1: amostra de 5 s e 25 s de espera (uma medida a cada 30 s)

// --- medidas ---
export function commitDoMeminfo(txt) {
  const v = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(txt)?.[1] ?? NaN);
  const [total, swap, disponivel, swapLivre] = ['MemTotal', 'SwapTotal', 'MemAvailable', 'SwapFree'].map(v);
  if ([total, swap, disponivel, swapLivre].some(Number.isNaN) || total + swap <= 0) return null;
  return (100 * (total + swap - disponivel - swapLivre)) / (total + swap);
}
export function commitDoWindows(txt) {
  const m = /^\s*(\d+)\s+(\d+)\s*$/m.exec(txt ?? '');
  return m && +m[2] > 0 ? 100 * (1 - +m[1] / +m[2]) : null;
}
function medirCommit() {
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '$o = Get-CimInstance Win32_OperatingSystem; "$($o.FreeVirtualMemory) $($o.TotalVirtualMemorySize)"'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    return r.status === 0 ? commitDoWindows(r.stdout) : null;
  }
  if (process.platform === 'linux') { try { return commitDoMeminfo(readFileSync('/proc/meminfo', 'utf8')); } catch { return null; } }
  return null;
}
export function cpuEntre(a, b) {
  if (!a?.length || a.length !== b?.length) return null;
  let ocupado = 0, total = 0;
  a.forEach((x, i) => {
    const d = (k) => b[i][k] - x[k];
    const t = d('user') + d('nice') + d('sys') + d('idle') + d('irq');
    total += t; ocupado += t - d('idle');
  });
  return total > 0 ? (100 * ocupado) / total : null;
}
export async function medir({ amostraMs = AMOSTRA_MS } = {}) {
  const tempos = () => cpus().map((c) => c.times);
  const antes = tempos();
  const commit_pct = medirCommit();
  await new Promise((r) => setTimeout(r, amostraMs));
  return { livre_gb: freemem() / 2 ** 30, commit_pct, cpu_pct: cpuEntre(antes, tempos()) };
}

// --- decisão ---
// a opção da linha de comandos manda; depois o perfil do responsável (null = medida desligada); depois o .ps1
export function limiares(doPerfil = {}, daLinha = {}) {
  const l = {};
  for (const k of Object.keys(PADROES)) l[k] = k in daLinha ? daLinha[k] : doPerfil && k in doPerfil ? doPerfil[k] : PADROES[k];
  return l;
}

// [medida, limite, nome, unidade, casas, folga(valor arredondado, limite), mínimo|máximo]
const MEDIDAS = [
  ['livre_gb', 'min_livre_gb', 'RAM livre', 'GB', 1, (v, l) => v >= l, 'mín'],
  ['commit_pct', 'max_commit_pct', 'commit', '%', 0, (v, l) => v <= l, 'máx'],
  ['cpu_pct', 'max_cpu_pct', 'CPU', '%', 0, (v, l) => v <= l, 'máx'],
];
// → { linha, estado: 'folga' | 'sem-folga' | 'nao-medido', naoMedidas }
export function avaliar(m, l) {
  const partes = [], naoMedidas = [];
  let semFolga = false;
  for (const [mk, lk, nome, un, casas, folga, mm] of MEDIDAS) {
    if (l[lk] === null) { partes.push(`${nome} não verificado (limite desligado no perfil)`); continue; }
    const v = m?.[mk];
    if (typeof v !== 'number' || !Number.isFinite(v)) { partes.push(`${nome} não medido (${mm} ${l[lk]} ${un})`); naoMedidas.push(nome); continue; }
    const r = Math.round(v * 10 ** casas) / 10 ** casas; // o .ps1 compara os valores arredondados que mostra
    partes.push(`${nome} ${r} ${un} (${mm} ${l[lk]} ${un})`);
    if (!folga(r, l[lk])) semFolga = true;
  }
  return { linha: `guarda-recursos: ${partes.join(', ')}`, estado: semFolga ? 'sem-folga' : naoMedidas.length ? 'nao-medido' : 'folga', naoMedidas };
}

const NAO_MEDIDO = (a) => ` -> NÃO MEDIDO (${a.naoMedidas.join(', ')}): esta máquina não mede isto, por isso não há prova de folga. Não arrancar sem decidir; para desligar a medida, ponha o limite a null em «recursos» no perfil do responsável`;

export async function guarda({ limiares: l, medir: md = medir, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), agora = Date.now, soVer = false, escrever = (t) => console.log(t) }) {
  const inicio = agora();
  for (;;) {
    const a = avaliar(await md(), l);
    if (soVer) { escrever(a.linha + (a.estado === 'nao-medido' ? NAO_MEDIDO(a) : '')); return { folga: 0, 'sem-folga': 1, 'nao-medido': 4 }[a.estado]; }
    if (a.estado === 'folga') { escrever(`${a.linha} -> OK`); return 0; }
    if (a.estado === 'nao-medido') { escrever(a.linha + NAO_MEDIDO(a)); return 4; }
    if ((agora() - inicio) / 60000 >= l.max_espera_min) { escrever(`${a.linha} -> SEM FOLGA há ${l.max_espera_min} min: não arrancar; avisar o orquestrador`); return 2; }
    escrever(`${a.linha} -> a esperar 30 s`);
    await dormir(INTERVALO_MS);
  }
}

export async function main(argv, { env = process.env, escrever = (t) => console.log(t) } = {}) {
  const daLinha = {};
  let soVer = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--so-ver') { soVer = true; continue; }
    const k = OPCOES[argv[i]], n = Number(argv[i + 1]);
    if (!k || argv[i + 1] === undefined || !Number.isFinite(n) || n < 0) { escrever(`uso: guarda-recursos.mjs ${Object.keys(OPCOES).map((o) => `[${o} N]`).join(' ')} [--so-ver]`); return 2; }
    daLinha[k] = n; i++;
  }
  let doPerfil;
  try { doPerfil = lerPerfil({ env, home: (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir() }).perfil.recursos ?? {}; } catch (e) {
    if (!(e instanceof ErroConfig)) throw e;
    escrever(`guarda-recursos: ${e.message}`); return 2;
  }
  const opcoes = { limiares: limiares(doPerfil, daLinha), soVer, escrever };
  if (env.FORGE_TESTE_RECURSOS) { // o seam dos testes: medidas fixas e um relógio virtual (nunca dorme a sério)
    const fixas = JSON.parse(env.FORGE_TESTE_RECURSOS);
    let t = 0;
    Object.assign(opcoes, { medir: async () => fixas, agora: () => t, dormir: async (ms) => { t += ms + AMOSTRA_MS; } });
  }
  return guarda(opcoes);
}

if (ehPrincipal(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
