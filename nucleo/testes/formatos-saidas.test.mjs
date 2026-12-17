// P25b critério 4 (ADR-0020): as saídas reais da matriz de prova (job prova-stacks do forge.yml, evals/prova-stack.mjs --saidas) ficam versionadas
// em perfis/stack/<perfil>/saidas/ com contagens.json = { "<stack>/<suíte>": { formato, verde: { ficheiro, pass, fail, skip }, vermelho: { … } } }
// (as contagens são as do executor na mesma corrida). Oráculo: o formato do perfil lê de cada saída exatamente essas contagens (e, num formato com
// falha_id, um id por teste vermelho); e um formato só fica `verificado: true` com uma saída verde e uma vermelha versionadas. Um perfil com o
// próprio teste das saídas reais (testes/formatos-reais.test.mjs, o web-python-ts do P19-CI) prova-as lá.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NATIVOS, contagensResumo, formatosDoPerfil, idsDeFalha } from '../motor/formatos.mjs';

const CATALOGO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'perfis', 'stack');
const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const perfis = readdirSync(CATALOGO).filter((n) => existsSync(join(CATALOGO, n, 'perfil.json'))).sort();

for (const nome of perfis) {
  const dir = join(CATALOGO, nome), perfil = lerJson(join(dir, 'perfil.json'));
  const fc = join(dir, 'saidas', 'contagens.json');
  const saidas = existsSync(fc) ? lerJson(fc) : {};
  const proprio = existsSync(join(dir, 'testes', 'formatos-reais.test.mjs'));

  test(`${nome}: cada saída real versionada lê, pelo formato do perfil, as contagens do executor da mesma corrida`, () => {
    const formatos = formatosDoPerfil(perfil);
    for (const [chave, s] of Object.entries(saidas)) {
      if (NATIVOS.includes(s.formato)) continue; // codigo e tap são do núcleo (os testes do executor)
      const d = formatos[s.formato];
      assert.ok(d, `${chave}: o formato ${s.formato} não está no perfil ${nome}`);
      for (const rot of ['verde', 'vermelho']) {
        if (!s[rot]) continue;
        const texto = readFileSync(join(dir, 'saidas', s[rot].ficheiro), 'utf8');
        const c = contagensResumo(d, texto);
        assert.deepEqual({ pass: c.pass, fail: c.fail, skip: c.skip }, { pass: s[rot].pass, fail: s[rot].fail, skip: s[rot].skip }, `${chave} (${rot}, ${s[rot].ficheiro})`);
        if (d.falha_id) assert.equal(idsDeFalha(d, texto).length, s[rot].fail, `${chave} (${rot}): um id por teste vermelho`);
      }
    }
  });

  test(`${nome}: um formato verificado: true tem uma saída real verde (passados > 0) e uma vermelha (falhados > 0) versionadas`, () => {
    if (proprio) return; // o perfil prova as saídas no próprio teste
    for (const [f, d] of Object.entries(perfil.formatos ?? {})) {
      if (d.verificado !== true) continue;
      const deste = Object.values(saidas).filter((s) => s.formato === f);
      assert.ok(deste.some((s) => s.verde?.pass > 0 && s.verde.fail === 0), `${nome}: o formato ${f} está verificado sem uma saída verde versionada`);
      assert.ok(deste.some((s) => s.vermelho?.fail > 0), `${nome}: o formato ${f} está verificado sem uma saída vermelha versionada`);
    }
  });
}
