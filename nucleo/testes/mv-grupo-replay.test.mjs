// P12 (porta do mv-grupo-replay-550 do projeto anterior): o replay do piloto de grupos sobre provas guardadas (sintéticas) atribui os ids NOVA ao ticket certo e não perde
// nenhum vermelho; a bisseção custa menos corridas que um a um quando há poucos vermelhos. (O medidor `grupo-merge` do medir-heuristica.mjs, que importa
// membrosDe e simula daqui, é testado com o medir-heuristica, no P11.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formata, membrosDe, replay, simula } from '../motor/mv-grupo-replay.mjs';

const prova = (pasta, i, ticket, ids) => writeFileSync(join(pasta, `${String(i).padStart(7, '0')}-abcdef0.json`), JSON.stringify({ origem: { ref: ticket }, destino: { ref: 'lote-x' }, quando: `2026-12-03T10:${String(i).padStart(2, '0')}:00Z`, codigo: ids.length ? 1 : 0, falhas: ids.map((id) => ({ id, suite: 's', classe: 'nova' })), conflitos: [] }));

test('replay: 4 tickets, 1 vermelho: culpado e ids no ticket certo, 5 corridas contra 4; a linha de comando sai 0', () => {
  const d = mkdtempSync(join(tmpdir(), 'mv-replay-'));
  try {
    prova(d, 1, 't1', []); prova(d, 2, 't2', ['s::um', 's::dois']); prova(d, 3, 't3', []); prova(d, 4, 't4', []); prova(d, 5, 't2', []); // a 2.ª prova do t2 (verde) não conta: vale a 1.ª
    const ls = replay(d, [4]);
    assert.equal(ls.length, 1);
    assert.deepEqual([ls[0].vermelhos, ls[0].ids, ls[0].ok], [['t2'], { t2: ['s::um', 's::dois'] }, true]);
    assert.equal(ls[0].corridas, 5, '1 do grupo + 2 metades + 2 do lado vermelho');
    assert.match(formata(ls), /t2: s::um; s::dois/);
    assert.deepEqual([...membrosDe(d).get('lote-x').map((m) => m.ticket)], ['t1', 't2', 't3', 't4']);
    const x = spawnSync(process.execPath, [fileURLToPath(new URL('../motor/mv-grupo-replay.mjs', import.meta.url)), '--pasta', d, '--k', '4'], { encoding: 'utf8', windowsHide: true });
    assert.equal(x.status, 0, x.stdout + x.stderr);
    assert.match(x.stdout, /k=4: 1 grupos, 5 corridas contra 4 um a um; 0 falhas do oráculo/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('replay: nenhum vermelho perdido, em todas as combinações de vermelhos de 2, 3 e 4 tickets', () => {
  for (const k of [2, 3, 4]) for (let m = 0; m < 1 << k; m++) {
    const ms = Array.from({ length: k }, (_, i) => ({ ticket: `t${i}`, vermelho: !!(m >> i & 1), ids: [] })), r = simula(ms);
    assert.deepEqual([...r.culpados].sort(), ms.filter((x) => x.vermelho).map((x) => x.ticket).sort(), `k=${k} máscara ${m}`);
    assert.equal(r.entraram.length + r.culpados.length, k);
    if (m === 0) assert.equal(r.corridas, 1);
  }
});
