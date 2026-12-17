// Um corredor de testes falso para os testes da CARGA do merge verificado em formatos que não são TAP (T6, achado A3 da revisão de 13/12). Não é um teste.
// O teste copia-o para o repositório sintético, ao lado de um `casos.json`: { estilo, contador, casos: [{ nome, modo }] }.
//   node corredor-de-casos.mjs [opções]                 corre a suíte inteira, pela ordem do casos.json (a sequência original)
//   … --so <nome> | … <ficheiro>::<nome> | … --grep "<nome>"     corre só esse caso (a forma que o gancho `isolar` de cada estilo dá à linha da unidade)
// O que cada caso faz não depende de contar chamadas: depende de a corrida ser a suíte inteira ou só o caso, e de uma marca da 1.ª corrida:
//   ok       passa sempre
//   muta     passa e altera o estado partilhado do processo
//   espera   falha se o estado foi alterado antes dele: falha na suíte inteira (depois de um `muta`) e passa sozinho
//   carga    falha só na 1.ª corrida da suíte inteira; depois passa, e passa sozinho
//   avesso   falha na 1.ª corrida da suíte inteira e sempre que corre sozinho; passa quando a suíte inteira volta a correr
//   sempre   falha sempre
// As marcas e os contadores ficam em `contador`, um caminho absoluto FORA de qualquer worktree (a confirmação pode correr noutra árvore):
// <nome>.conjunto e <nome>.isolado = quantas vezes o caso correu em cada forma. O teste lê-os para provar que as corridas existiram.
// `estilo` é só a forma do texto: `linhas` («MAU <id>», «N ok, M maus»), `pytest` («FAILED <id> - …», «M failed, N passed in 0.10s») ou
// `playwright` («  1) [desktop] › t6.spec.ts:3:5 › <nome> ───», «  M failed», «  N passed»).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { estilo, contador, casos } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'casos.json'), 'utf8'));
const args = process.argv.slice(2);
const depoisDe = (opcao) => (args.includes(opcao) ? args[args.indexOf(opcao) + 1] : undefined);
const pedido = depoisDe('--so') ?? args.find((a) => a.includes('::'))?.split('::').pop() ?? depoisDe('--grep');
const isolado = pedido !== undefined;
const correm = isolado ? casos.filter((c) => c.nome === pedido) : casos;
if (!correm.length) { console.error(`corredor-de-casos: nenhum caso se chama «${pedido}»`); process.exit(3); }

mkdirSync(contador, { recursive: true });
// devolve quantas vezes o caso já tinha corrido nesta forma, e conta mais uma
const vez = (nome) => { const f = join(contador, `${nome}.${isolado ? 'isolado' : 'conjunto'}`); const n = existsSync(f) ? Number(readFileSync(f, 'utf8')) : 0; writeFileSync(f, String(n + 1)); return n; };
let mutado = false;
const falha = { ok: () => false, muta: () => { mutado = true; return false; }, espera: () => mutado, carga: (n) => !isolado && n === 0, avesso: (n) => isolado || n === 0, sempre: () => true };
const idDe = { linhas: (n) => n, pytest: (n) => `tests/test_t6.py::${n}`, playwright: (n) => `[desktop] › t6.spec.ts:3:5 › ${n}` }[estilo];

const maus = [];
let bons = 0;
for (const c of correm) { if (falha[c.modo](vez(c.nome))) maus.push(idDe(c.nome)); else bons++; }
const linhas = [];
if (estilo === 'linhas') linhas.push(...maus.map((id) => `MAU ${id}`), `${bons} ok, ${maus.length} maus`);
else if (estilo === 'pytest') linhas.push(...maus.map((id) => `FAILED ${id} - AssertionError: assert 1 == 2`), `${[maus.length && `${maus.length} failed`, bons && `${bons} passed`].filter(Boolean).join(', ')} in 0.10s`);
else linhas.push(...maus.map((id, i) => `  ${i + 1}) ${id} ───────────────`), ...(maus.length ? [`  ${maus.length} failed`] : []), `  ${bons} passed (1.0s)`);
console.log(linhas.join('\n'));
process.exitCode = maus.length ? 1 : 0;
