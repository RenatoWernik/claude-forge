// Desempenho do portão (ADR-0019, emenda 9 do P07): o custo PRÓPRIO do lançador + motor numa chamada de ferramenta comum (`ls`), acima de um `node -e 0`
// corrido no mesmo teste e na mesma máquina, ≤ 25 ms. O caminho do `git push` (as regras do push leem os commits por enviar) tem orçamento à parte
// (P08-ajustes, A1): a mediana de 11 pushs (repositório pequeno, lançador inteiro) ≤ 1000 ms; antes dos ajustes (5ee6690) era 406–486 ms.
// Medida (P08, critério 8): o MÍNIMO de 21 amostras de cada lado (até 81, ver abaixo), intercaladas. A carga da máquina só SOMA tempo a uma amostra (nunca o tira), por isso o
// mínimo é a melhor estimativa do custo sem carga e uma regressão real (código a mais no caminho de cada chamada) sobe-o nos 21 casos. A mediana de 11
// falhou 2 vezes em 10 corridas com a suíte completa em paralelo (d93de60: custo próprio 67,1 e 59,9 ms com o `node -e 0` a 234,6 e 207,1 ms, contra
// 1,2–23,1 ms nas outras), porque com a CPU disputada a metade das amostras de um lado cai em picos que o outro lado não teve.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { instalaPerfilDeTeste } from './apoio/perfil-de-teste.mjs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// P19b (ADR-0020): mede-se com os dados do perfil carregados: a cópia do portão em <projeto>/forge/portao/ e o perfil de teste instalado no projeto
const PROJ = mkdtempSync(join(tmpdir(), 'fv2-desempenho-proj-'));
cpSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'portao'), join(PROJ, 'forge', 'portao'), { recursive: true });
instalaPerfilDeTeste(PROJ);
process.on('exit', () => rmSync(PROJ, { recursive: true, force: true }));
const LANCADOR = join(PROJ, 'forge', 'portao', 'portao-forge.mjs');
const N = 21, N_MAX = 81, LIMITE_MS = 25, LIMITE_PUSH_MS = 1000;
const mediana = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }; // P08: com a amostragem a mais o número de pares pode ser par
const minimo = (xs) => Math.min(...xs);
// o tempo de CPU do próprio processo (user + system), escrito no stderr à saída por um --import igual nos dois lados: a disputa da CPU atrasa o relógio
// mas quase não muda o trabalho que o processo faz
const CPU = `--import=data:text/javascript,${encodeURIComponent("process.on('exit',()=>{const u=process.cpuUsage();process.stderr.write('\\nCPU_MS '+((u.user+u.system)/1000)+'\\n')})")}`;
const cpu = (args, input) => { const r = spawnSync(process.execPath, [CPU, ...args], { input, encoding: 'utf8', windowsHide: true }); const m = /CPU_MS (\d+(?:\.\d+)?)/.exec(r.stderr); assert.ok(m, r.stderr); return Number(m[1]); };
const mede = (args, input) => { const t0 = process.hrtime.bigint(); const r = spawnSync(process.execPath, args, { input, encoding: 'utf8', windowsHide: true }); return [Number(process.hrtime.bigint() - t0) / 1e6, r]; };

test(`o portão num ls custa ≤ ${LIMITE_MS} ms acima de um node -e 0 (mínimo de ${N} a ${N_MAX}, intercaladas); o git push, mediana de 11 ≤ ${LIMITE_PUSH_MS} ms`, (t) => {
  const entrada = (command, cwd) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd });
  const base = [], portao = [];
  mede([LANCADOR], entrada('ls', tmpdir())); // aquece a cache do disco
  // P08: dentro da suíte completa (o node --test corre os ficheiros em paralelo) o mínimo de 21 ainda falhou 2 vezes em 3 corridas. A carga só SOMA
  // tempo, por isso o mínimo de cada lado só desce com mais amostras e nunca passa abaixo do custo real: depois das 21, continua-se (até 81) enquanto a
  // diferença dos mínimos passar o limite. Uma regressão real (> 25 ms em todas as amostras) falha nas 81.
  for (let i = 0; i < N_MAX && (i < N || minimo(portao) - minimo(base) > LIMITE_MS); i++) {
    base.push(mede(['-e', '0'])[0]);
    const [ms, r] = mede([LANCADOR], entrada('ls', tmpdir()));
    assert.equal(r.status, 0, r.stderr);
    portao.push(ms);
  }
  const d = tmpdir(), repo = mkdtempSync(join(d, 'fv2-desempenho-'));
  try {
    const g = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@exemplo.invalid', '-c', 'commit.gpgsign=false', ...a], { windowsHide: true });
    g('init', '-q'); instalaPerfilDeTeste(repo); writeFileSync(join(repo, 'a.txt'), 'x\n'); g('add', 'a.txt'); g('commit', '-q', '-m', 'feat: a');
    const pushs = [];
    for (let i = 0; i < 11; i++) { const [ms, r] = mede([LANCADOR], entrada('git push', repo)); assert.equal(r.status, 0, r.stderr); pushs.push(ms); }
    const [mb, mp, mg] = [minimo(base), minimo(portao), minimo(pushs)];
    t.diagnostic(`${base.length} pares; mínimos: node -e 0 ${mb.toFixed(1)} ms; portão num ls ${mp.toFixed(1)} ms (custo próprio ${(mp - mb).toFixed(1)} ms); portão num git push ${mg.toFixed(1)} ms (${(mg - mb).toFixed(1)} ms acima)`);
    t.diagnostic(`medianas: node -e 0 ${mediana(base).toFixed(1)} ms; portão num ls ${mediana(portao).toFixed(1)} ms; portão num git push ${mediana(pushs).toFixed(1)} ms`);
    // P08: a suíte completa ainda pôs o mínimo dos 81 pares acima do limite 1 vez em 3 (a disputa da CPU dura a janela toda e atrasa mais quem
    // trabalha mais). Só aí se mede o tempo de CPU (21 pares intercalados, mínimo): se o trabalho próprio do portão cabe nos 25 ms, o relógio
    // subiu pela carga; uma regressão real (mais código no caminho de cada chamada) sobe também a CPU e falha.
    let cpuProprio = null;
    if (mp - mb > LIMITE_MS) {
      const cb = [], cp = [];
      for (let i = 0; i < N; i++) { cb.push(cpu(['-e', '0'])); cp.push(cpu([LANCADOR], entrada('ls', tmpdir()))); }
      cpuProprio = minimo(cp) - minimo(cb);
      t.diagnostic(`relógio acima do limite; CPU (mínimos de ${N}): node -e 0 ${minimo(cb).toFixed(1)} ms; portão ${minimo(cp).toFixed(1)} ms (próprio ${cpuProprio.toFixed(1)} ms)`);
    }
    assert.ok(mp - mb <= LIMITE_MS || cpuProprio <= LIMITE_MS, `custo próprio do portão ${(mp - mb).toFixed(1)} ms > ${LIMITE_MS} ms (mínimos de ${base.length} pares: node -e 0 ${mb.toFixed(1)} ms, portão ${mp.toFixed(1)} ms; CPU própria ${cpuProprio?.toFixed(1)} ms)`);
    const mpush = mediana(pushs);
    t.diagnostic(`git push: mediana ${mpush.toFixed(1)} ms (antes dos ajustes, 5ee6690: 406–486 ms; limite ${LIMITE_PUSH_MS} ms)`);
    assert.ok(mpush <= LIMITE_PUSH_MS, `portão num git push: mediana de ${pushs.length} ${mpush.toFixed(1)} ms > ${LIMITE_PUSH_MS} ms (amostras: ${pushs.map((x) => x.toFixed(0)).join(', ')} ms; mínimo ${mg.toFixed(1)} ms; node -e 0 mínimo ${mb.toFixed(1)} ms)`);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
