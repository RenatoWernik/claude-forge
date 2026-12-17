// Oráculo da guarda de recursos (P14b, critério 3; porta do tools/guarda-recursos.ps1 do projeto anterior, que não tinha testes). Medidas, relógio e espera
// injetados: nenhum teste espera 5 s nem 30 min a sério. A tabela de opções, padrões e saídas do cabeçalho do .ps1 está transcrita abaixo.
// Regra que o critério fixa: sem medida no sistema a guarda diz «não medido», nunca «há folga» (nem «OK»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPCOES, PADROES, avaliar, commitDoMeminfo, commitDoWindows, cpuEntre, guarda, limiares, medir } from '../motor/guarda-recursos.mjs';

const SCRIPT = fileURLToPath(new URL('../motor/guarda-recursos.mjs', import.meta.url));
const FOLGA = { livre_gb: 20, commit_pct: 50, cpu_pct: 30 };

test('as opções e os padrões são os do cabeçalho do .ps1 (MinLivreGB 10, MaxCommitPct 80, MaxCpuPct 85, MaxEsperaMin 30, SoVer)', () => {
  assert.deepEqual({ ...PADROES }, { min_livre_gb: 10, max_commit_pct: 80, max_cpu_pct: 85, max_espera_min: 30 });
  assert.deepEqual({ ...OPCOES }, { '--min-livre-gb': 'min_livre_gb', '--max-commit-pct': 'max_commit_pct', '--max-cpu-pct': 'max_cpu_pct', '--max-espera-min': 'max_espera_min' });
});

test('avaliar: folga só com as três medidas dentro dos limites (os limites contam como folga, sobre os valores arredondados, como no .ps1)', () => {
  const l = limiares();
  assert.equal(avaliar(FOLGA, l).estado, 'folga');
  assert.equal(avaliar({ livre_gb: 10, commit_pct: 80, cpu_pct: 85 }, l).estado, 'folga', 'no limite há folga');
  assert.equal(avaliar({ livre_gb: 9.96, commit_pct: 80.4, cpu_pct: 85.4 }, l).estado, 'folga', '9,96 GB mostra-se 10,0; 80,4 % mostra-se 80');
  for (const [m, qual] of [[{ ...FOLGA, livre_gb: 9.9 }, 'RAM'], [{ ...FOLGA, commit_pct: 81 }, 'commit'], [{ ...FOLGA, cpu_pct: 86 }, 'CPU']]) assert.equal(avaliar(m, l).estado, 'sem-folga', qual);
  assert.equal(avaliar(FOLGA, l).linha, 'guarda-recursos: RAM livre 20 GB (mín 10 GB), commit 50 % (máx 80 %), CPU 30 % (máx 85 %)');
});

test('sem medida no sistema: «não medido», nunca «há folga» nem «OK»; com o limite desligado no perfil (null): «não verificado» e não bloqueia', async () => {
  const l = limiares();
  for (const k of ['livre_gb', 'commit_pct', 'cpu_pct']) {
    const a = avaliar({ ...FOLGA, [k]: null }, l);
    assert.equal(a.estado, 'nao-medido', k);
    assert.match(a.linha, /não medido/);
    const linhas = [];
    const rc = await guarda({ limiares: l, medir: async () => ({ ...FOLGA, [k]: null }), escrever: (t) => linhas.push(t), dormir: async () => assert.fail('não espera por uma medida que não existe') });
    assert.equal(rc, 4, k);
    assert.doesNotMatch(linhas.join('\n'), /-> OK|há folga/i, k);
    assert.match(linhas.join('\n'), /NÃO MEDIDO .*não há prova de folga/);
    assert.equal(await guarda({ limiares: l, medir: async () => ({ ...FOLGA, [k]: undefined }), escrever: () => {}, soVer: true }), 4, `${k} --so-ver`);
  }
  const desligado = limiares({ max_commit_pct: null });
  const a = avaliar({ ...FOLGA, commit_pct: null }, desligado);
  assert.equal(a.estado, 'folga');
  assert.match(a.linha, /commit não verificado \(limite desligado no perfil\)/);
  assert.equal(avaliar({ ...FOLGA, commit_pct: null, cpu_pct: 99 }, desligado).estado, 'sem-folga', 'uma medida acima do limite manda, mesmo com outra por medir');
});

test('espera: mede de 30 em 30 s até haver folga (saída 0); sem folga ao fim de --max-espera-min sai 2, sem arrancar', async () => {
  let t = 0; const dormidas = []; const linhas = [];
  const seq = [{ ...FOLGA, cpu_pct: 99 }, { ...FOLGA, livre_gb: 2 }, FOLGA];
  const rc = await guarda({ limiares: limiares(), medir: async () => seq.shift(), agora: () => t, dormir: async (ms) => { dormidas.push(ms); t += ms + 5000; }, escrever: (x) => linhas.push(x) });
  assert.equal(rc, 0);
  assert.deepEqual(dormidas, [25000, 25000]);
  assert.match(linhas.at(-1), /-> OK$/);
  assert.equal(linhas.filter((x) => /a esperar 30 s$/.test(x)).length, 2);

  t = 0; const l2 = [];
  const rc2 = await guarda({ limiares: limiares({}, { max_espera_min: 2 }), medir: async () => ({ ...FOLGA, commit_pct: 95 }), agora: () => t, dormir: async (ms) => { t += ms + 5000; }, escrever: (x) => l2.push(x) });
  assert.equal(rc2, 2);
  assert.match(l2.at(-1), /SEM FOLGA há 2 min: não arrancar; avisar o orquestrador$/);
  assert.equal(l2.length, 5, 'mede em 0, 30, 60, 90 e 120 s');
});

test('--so-ver: só mostra o estado e sai (0 folga, 1 sem folga, 4 não medido), sem esperar', async () => {
  const sem = async () => assert.fail('o --so-ver não espera');
  for (const [m, rc] of [[FOLGA, 0], [{ ...FOLGA, cpu_pct: 90 }, 1], [{ ...FOLGA, commit_pct: null }, 4]]) {
    const linhas = [];
    assert.equal(await guarda({ limiares: limiares(), medir: async () => m, dormir: sem, soVer: true, escrever: (x) => linhas.push(x) }), rc);
    assert.equal(linhas.length, 1);
    assert.doesNotMatch(linhas[0], /-> OK/);
  }
});

test('os limites: a opção da linha de comandos manda, depois as `recursos` do perfil do responsável, depois o .ps1', () => {
  assert.deepEqual(limiares(), { ...PADROES });
  assert.deepEqual(limiares({ min_livre_gb: 4, max_cpu_pct: null }), { min_livre_gb: 4, max_commit_pct: 80, max_cpu_pct: null, max_espera_min: 30 });
  assert.deepEqual(limiares({ min_livre_gb: 4 }, { min_livre_gb: 6, max_espera_min: 0 }), { min_livre_gb: 6, max_commit_pct: 80, max_cpu_pct: 85, max_espera_min: 0 });
});

test('as medidas: o commit do /proc/meminfo (Linux) e do Win32_OperatingSystem (Windows), a CPU por os.cpus(); o ilegível é não medido', () => {
  const meminfo = 'MemTotal:       16000000 kB\nMemFree:         1000000 kB\nMemAvailable:    6000000 kB\nSwapTotal:       4000000 kB\nSwapFree:        2000000 kB\n';
  assert.equal(commitDoMeminfo(meminfo), 60); // (16 + 4 − 6 − 2) / (16 + 4)
  assert.equal(commitDoMeminfo('MemTotal: 1 kB\n'), null);
  assert.equal(commitDoWindows('4000000 16000000\r\n'), 75);
  for (const lixo of ['', 'Get-CimInstance: acesso negado', '5 0']) assert.equal(commitDoWindows(lixo), null, lixo);
  const t = (user, idle) => ({ user, nice: 0, sys: 0, idle, irq: 0 });
  assert.equal(cpuEntre([t(100, 100), t(0, 0)], [t(150, 150), t(100, 0)]), 75); // (50 + 100) ocupados de (100 + 100)
  assert.equal(cpuEntre([], []), null);
  assert.equal(cpuEntre([t(1, 1)], [t(1, 1)]), null, 'sem tempo decorrido não há medida');
});

test('medir() nesta máquina devolve números ou null (nunca um valor inventado), sem esperar 5 s', async () => {
  const m = await medir({ amostraMs: 50 });
  assert.ok(typeof m.livre_gb === 'number' && m.livre_gb > 0);
  for (const k of ['commit_pct', 'cpu_pct']) assert.ok(m[k] === null || (typeof m[k] === 'number' && m[k] >= 0 && m[k] <= 100), `${k}: ${m[k]}`);
  if (process.platform === 'linux' || process.platform === 'win32') assert.equal(typeof m.commit_pct, 'number', 'o commit mede-se no Linux e no Windows');
});

test('a CLI: medidas injetadas (FORGE_TESTE_RECURSOS), limites do perfil do responsável, saídas 0, 2, 4, e uso errado 2', () => {
  const home = mkdtempSync(join(tmpdir(), 'fv2-guarda-'));
  try {
    const perfil = join(home, 'resp.json');
    writeFileSync(perfil, JSON.stringify({ versao: 1, recursos: { min_livre_gb: 30 } }));
    const corre = (medidas, args = [], extra = {}) => {
      const env = { ...process.env, HOME: home, USERPROFILE: home, FORGE_TESTE_RECURSOS: JSON.stringify(medidas), ...extra };
      delete env.FORGE_RESPONSAVEL; Object.assign(env, extra);
      return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env, timeout: 30000, windowsHide: true });
    };
    const ok = corre(FOLGA);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /-> OK$/m);
    const doPerfil = corre(FOLGA, ['--max-espera-min', '1'], { FORGE_RESPONSAVEL: perfil });
    assert.equal(doPerfil.status, 2, 'o perfil pede 30 GB livres e há 20: sem folga até ao fim da espera');
    assert.match(doPerfil.stdout, /RAM livre 20 GB \(mín 30 GB\)[\s\S]*SEM FOLGA há 1 min/);
    assert.equal(corre(FOLGA, ['--min-livre-gb', '5'], { FORGE_RESPONSAVEL: perfil }).status, 0, 'a linha de comandos manda sobre o perfil');
    const nm = corre({ ...FOLGA, cpu_pct: null });
    assert.equal(nm.status, 4);
    assert.doesNotMatch(nm.stdout, /-> OK/);
    assert.equal(corre(FOLGA, ['--so-ver']).status, 0);
    assert.equal(corre({ ...FOLGA, commit_pct: 99 }, ['--so-ver']).status, 1);
    for (const mau of [['--max-cpu'], ['--max-cpu-pct'], ['--max-cpu-pct', 'x'], ['--max-cpu-pct', '-1']]) assert.equal(corre(FOLGA, mau).status, 2, mau.join(' '));
  } finally { rmSync(home, { recursive: true, force: true }); }
});
