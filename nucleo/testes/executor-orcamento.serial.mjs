// P04b, «C3 orçamento» (vinha do executor-robustez-morte.test.mjs; decisão (f) do construtor, 08/12): o teste inteiro, sem mudar nada do
// que prova, passa ao passo série (`node scripts/testes-sem-saltados.mjs --fase desempenho`: depois da suíte, sozinho, --test-concurrency=1).
// Motivo medido: a asserção «cada chamada ≤ orcamento_s + 10 s» é um relógio que a carga da própria suíte estica, e é ela o comportamento
// (a chamada devolve dentro do orçamento): dentro da suíte paralela falhou 3 em 10 corridas com carga (R11: 12853, 13695 e 18043 ms) e 3 em
// 64 suítes completas no Windows (r10: «chamada 3: 12408 ms (> orcamento_s + 10 s)»), já com as unidades presas por sinal do teste e a
// cadeia por prazo (R2). Sozinho não falhou (R2: 10/10).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
// o `limpo` do apoio: o teste mata no fim os motores que lançou e ainda vivem (R6/R11)
import { FINAIS, correr, esperaAte, inicios, k, limpaTudo, montar, motores, porFicheiro, resultados, limpo, umResultado, validaResultado } from './apoio/motor-robustez.mjs';

after(limpaTudo);

const env = () => k.ambiente();

test('C3 orçamento: com orcamento_s curto cada chamada sai com 3 sem matar nada (o motor continua) e a cadeia --continuar acaba em 0 sem voltar a correr uma unidade final (PID e início)', limpo(async () => {
  // cada unidade só acaba quando o teste a solta (.forge/sonda/solta-q-N), uma por chamada: enquanto uma está presa o motor não pode acabar,
  // por isso o `completo` lido depois da chamada é o que ela decidiu. Com unidades de 1200 ms o motor seguia entre a saída 3 da chamada e a
  // leitura do teste (com a leitura atrasada 1,5 s: «completo true com a saída 3» em 5 de 10 sob carga), e as 8 chamadas fixas eram um
  // orçamento de tempo. A cadeia vai até sair de 3, com um prazo generoso; o motor acaba antes da última chamada (a que tem de sair 0)
  const d = montar('orcamento', { paralelo: 1, orcamento_s: 2, suites: [{ nome: 'q', limite_s: 600 }] },
    Object.fromEntries(Array.from({ length: 4 }, (_, j) => [`q-${j}`, { ms: 300000, solta: `solta-q-${j}` }]))), e = env();
  const vistos = new Map(), codigos = [], chamadas = [], soltas = new Set();
  let visto = 'nada lido';
  const ve = (cond, o) => () => { try { return cond(); } catch (err) { visto = `erro a ler ${o}: ${err.message}`; return false; } };
  for (const fim = Date.now() + 180000; Date.now() < fim;) {
    const i = codigos.length, r = await correr(d, e, ['--todas', ...(i ? ['--continuar'] : [])]);
    codigos.push(r.rc);
    chamadas.push(`${r.rc}@${r.ms}ms`);
    assert.ok(r.ms <= (2 + 10) * 1000, `chamada ${i + 1}: ${r.ms} ms (> orcamento_s + 10 s)`);
    assert.ok(r.rc === 0 || r.rc === 3, `chamada ${i + 1}: ${r.rc}\n${r.saida}`);
    if (i === 0) assert.ok(motores(d).some((m) => !m.fim && k.vivo(m.pid)), 'o motor não continuou depois da 1.ª chamada (a chamada não pode matar)');
    assert.ok(await esperaAte(ve(() => { visto = `${resultados(d).length} ficheiros de resultados`; return resultados(d).length === 1; }, 'os resultados'), 90000), `chamada ${i + 1}: sem o ficheiro de resultados em 90 s (${visto})`);
    const res = umResultado(d);
    assert.deepEqual(validaResultado(res, { raiz: d }), [], `chamada ${i + 1}`);
    assert.equal(res.completo, r.rc === 0, `chamada ${i + 1}: completo ${res.completo} com a saída ${r.rc}`);
    for (const u of res.unidades.filter((x) => FINAIS.includes(x.estado))) {
      const antes = vistos.get(u.ficheiro), agora = { pid: u.pid, inicio: u.inicio, estado: u.estado };
      if (antes) assert.deepEqual(agora, antes, `chamada ${i + 1}: ${u.ficheiro} voltou a correr`);
      else vistos.set(u.ficheiro, agora);
    }
    if (r.rc === 0) break;
    if (soltas.size === 4) continue; // todas soltas e finais: o motor acabou; a chamada seguinte fecha a cadeia
    // solta a unidade que está a correr e espera que fique final; depois da última, que o motor acabe
    const presa = () => inicios(d).map((x) => x.f).find((f) => !soltas.has(f));
    assert.ok(await esperaAte(ve(() => { visto = `arrancadas ${inicios(d).map((x) => x.f)}, soltas ${[...soltas]}`; return !!presa(); }, 'os eventos'), 90000), `chamada ${i + 1}: nenhuma unidade por soltar arrancou em 90 s (${visto})`);
    const f = presa();
    soltas.add(f);
    writeFileSync(join(d, '.forge', 'sonda', `solta-${f.slice(2, -9)}`), '');
    assert.ok(await esperaAte(ve(() => { const u = porFicheiro(umResultado(d))[f]; visto = `${f} ${u?.estado}`; return FINAIS.includes(u?.estado); }, 'os resultados'), 90000), `${f} solta não ficou final em 90 s (${visto})`);
    if (soltas.size === 4) {
      assert.ok(await esperaAte(ve(() => { visto = `motores ${JSON.stringify(motores(d).map((m) => m.fim ?? 'sem fim'))}`; return motores(d).every((m) => m.fim); }, 'o motor'), 90000), `o motor não acabou em 90 s depois da última unidade (${visto})`);
      // o último escreve é do motor (a chamada seguinte chega sem motor vivo e fecharia o resultado pela reconciliação, que também grava completo)
      assert.equal(umResultado(d).completo, true, 'o motor acabou sem fechar o resultado como completo');
    }
  }
  assert.ok(codigos.includes(3), `nenhuma chamada saiu com 3: ${chamadas}`);
  assert.equal(codigos.at(-1), 0, `a cadeia não acabou em 180 s: ${chamadas}`);
  for (const [f, v] of vistos) {
    assert.equal(v.estado, 'pass', f);
    assert.equal(inicios(d, f).length, 1, `${f} correu mais de uma vez`);
    assert.equal(v.pid, inicios(d, f)[0].ppid, `${f}: o pid da unidade não é o do node --test que a correu`);
  }
}));
