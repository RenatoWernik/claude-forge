// P04b, propriedade com gerador: uma sequência PSEUDOALEATÓRIA (semente fixa, várias sementes) de mortes do motor (a árvore do PID lido de
// .forge/motor/*.json, depois de uma unidade nova acabar e de um atraso sorteado) e de --continuar acaba SEMPRE com as mesmas unidades e os
// mesmos estados finais que uma corrida sem mortes, e nenhuma unidade que já estava `pass` volta a correr. É a classe do C9-b e do A4 do v1
// (matar o motor 12× a meio) com o momento da morte sorteado em vez de fixo. Cada morte vem depois de progresso: duas mortes sem progresso
// fazem o executor parar com 1 de propósito (o contador «sem progresso»), o que é outro teste.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { FINAIS, cadeia, correr, esperaAte, estados, inicios, k, limpaTudo, mataMotorSeVivo, montar, porFicheiro, resultados, validaResultado, limpo } from './apoio/motor-robustez.mjs';

after(limpaTudo);

// gerador congruencial (os parâmetros do glibc): a mesma semente dá sempre a mesma sequência
const gerador = (semente) => () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
const UNIDADES = { 'q-0': 300, 'q-1': 700, 'q-2': 1000, 'q-3': 400, 'q-4': 800, 'q-5': { ms: 300, falha: true } };
const MANIFESTO = { paralelo: 2, orcamento_s: 60, suites: [{ nome: 'q', limite_s: 60 }] };
const SEMENTES = [1, 7, 42, 2026];

const finais = (d) => { const r = resultados(d)[0]?.dados; return r ? r.unidades.filter((u) => FINAIS.includes(u.estado)) : []; };

describe('propriedade: mortes sorteadas do motor e --continuar acabam como uma corrida sem mortes', { concurrency: true }, () => {
  let base;
  const referencia = async () => {
    base ??= (async () => {
      const d = montar('prop-base', MANIFESTO, UNIDADES), r = await correr(d, k.ambiente());
      return { rc: r.rc, estados: estados(resultados(d)[0].dados) };
    })();
    return base;
  };

  for (const semente of SEMENTES) {
    test(`semente ${semente}`, limpo(async () => {
      const ref = await referencia(), aleatorio = gerador(semente), env = k.ambiente();
      assert.equal(ref.rc, 1, 'a corrida sem mortes devia acabar com 1 (uma unidade falha a sério)');
      const d = montar(`prop-${semente}`, MANIFESTO, UNIDADES), mortes = 1 + Math.floor(aleatorio() * 3), passVistas = new Map(), feitas = [];
      for (let i = 0; i < mortes; i++) {
        const antes = finais(d).length, chamada = k.lancaExecutor(d, env, ['--todas', ...(i ? ['--continuar'] : [])]);
        // uma unidade nova acaba (ou o motor acaba sozinho) e depois um atraso sorteado: a morte cai a meio de outra unidade, entre unidades ou no arranque
        await esperaAte(() => finais(d).length > antes || chamada.exitCode !== null, 30000);
        await k.dorme(Math.floor(aleatorio() * 900));
        const m = await mataMotorSeVivo(d);
        await chamada.fim;
        feitas.push(m ? `morte ${i + 1} depois de ${finais(d).length} finais` : `morte ${i + 1}: o motor já tinha acabado`);
        for (const u of finais(d).filter((x) => x.estado === 'pass')) if (!passVistas.has(u.ficheiro)) passVistas.set(u.ficheiro, { pid: u.pid, inicio: u.inicio, visto: Date.now() });
      }
      const cod = await cadeia(d, env, 6);
      const res = resultados(d)[0].dados, depois = porFicheiro(res), passo = `semente ${semente} (${feitas.join('; ')}; cadeia ${cod})`;
      assert.equal(cod.at(-1), ref.rc, `${passo}: a cadeia acabou com ${cod.at(-1)}, a corrida sem mortes com ${ref.rc}`);
      assert.deepEqual(estados(res), ref.estados, `${passo}: os estados finais não são os da corrida sem mortes`);
      assert.deepEqual(validaResultado(res, { raiz: d }), [], passo);
      for (const [f, v] of passVistas) {
        assert.deepEqual({ pid: depois[f].pid, inicio: depois[f].inicio }, { pid: v.pid, inicio: v.inicio }, `${passo}: ${f} já estava pass e voltou a correr`);
        const novos = inicios(d, f).filter((e) => e.t >= v.visto); // depois de a ver pass (a morte do motor já tinha acontecido)
        assert.deepEqual(novos, [], `${passo}: ${f} já estava pass e voltou a arrancar`);
      }
    }));
  }
});
