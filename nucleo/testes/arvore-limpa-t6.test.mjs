// T6 · K11 (achado M8 da revisão de código de 13/12): a «árvore limpa» das repetições do merge verificado, nas duas funções que a fazem
// (executor.mjs: fotografaArvore, antes da 1.ª corrida; repoeArvore, antes de cada repetição).
// Caso de origem: o teste B depende de um ficheiro que o teste A, que corre depois dele, deixa em disco; repetido na pasta suja pela 1.ª corrida, o B
// passava e saía como intermitente. Repor a árvore apaga ficheiros, por isso o que aqui se fixa é sobretudo o que ela NUNCA toca: o que já existia antes
// da 1.ª corrida (as ligações das dependências, o trabalho por commitar de quem chamou), a pasta .forge/ e o alvo de uma ligação (projeto anterior #482: apagar
// através de uma ligação esvaziava a cache de dependências). Git real, em repositórios sintéticos.
// O último teste é de ponta a ponta (merge verificado e executor reais): as dependências que o `prepara` do manifesto instala dentro da corrida do executor.
import './ambiente-executor.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fotografaArvore, repoeArvore } from '../motor/executor.mjs';
import { CMD, MANIFESTO, comCorpo, emProcesso, repo as repoMv } from './apoio/mv-repo.mjs';

function repo(ficheiros) {
  const d = mkdtempSync(join(tmpdir(), 'arvore-limpa-t6-'));
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  const ler = (rel) => readFileSync(join(d, rel), 'utf8'), ha = (rel) => existsSync(join(d, rel));
  g('init', '-q', '-b', 'base'); g('config', 'core.autocrlf', 'false'); // os fins de linha são os do commit também quando é o repoeArvore a chamar o git
  for (const [rel, txt] of Object.entries(ficheiros)) escreve(rel, txt);
  g('add', '.'); g('commit', '-q', '-m', 'base');
  return { d, escreve, g, ler, ha, limpa: () => rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) };
}
const BASE = { '.gitignore': '.forge/\ndeps/\n*.cache\n', 'web/a.txt': 'a do commit\n', 'web/b.txt': 'b do commit\n', 'web/c [1].txt': 'c do commit\n' };

test('T6 K11: repor a árvore apaga o que a corrida criou (por rastrear, ignorado, acrescentado ao índice) e devolve ao commit os rastreados alterados ou apagados', () => {
  const r = repo(BASE);
  try {
    const foto = fotografaArvore(r.d);
    assert.deepEqual(foto, { git: true, caminhos: [] }, 'antes da corrida a árvore está limpa');
    // a «1.ª corrida»
    r.escreve('web/novo.txt', 'x'); r.escreve('web/pasta-nova/dentro/y.txt', 'y'); r.escreve('web/gerado.cache', '{}');
    r.escreve('web/a.txt', 'a alterado\n'); r.escreve('web/c [1].txt', 'c alterado\n'); rmSync(join(r.d, 'web/b.txt'));
    r.escreve('web/no-indice.txt', 'z'); r.g('add', 'web/no-indice.txt');
    assert.equal(repoeArvore(r.d, foto), true);
    for (const f of ['web/novo.txt', 'web/pasta-nova', 'web/gerado.cache', 'web/no-indice.txt']) assert.ok(!r.ha(f), `${f} ficou na árvore`);
    assert.equal(r.ler('web/a.txt'), 'a do commit\n');
    assert.equal(r.ler('web/b.txt'), 'b do commit\n', 'o ficheiro rastreado que a corrida apagou voltou');
    assert.equal(r.ler('web/c [1].txt'), 'c do commit\n', 'um nome com [ ] e espaço é um caminho, não um padrão');
    assert.equal(r.g('status', '--porcelain', '--ignored').trim(), '', 'a árvore ficou igual ao commit');
  } finally { r.limpa(); }
});

test('T6 K11: o que já existia antes da 1.ª corrida nunca é tocado (por rastrear, ignorado, rastreado já alterado), nem a pasta .forge/', () => {
  const r = repo(BASE);
  try {
    // antes da corrida: trabalho por commitar de quem chamou e uma pasta de dependências ignorada
    r.escreve('web/rascunho.txt', 'meu\n'); r.escreve('deps/pacote/index.js', '1\n'); r.escreve('web/antigo.cache', 'antes\n'); r.escreve('web/a.txt', 'a por commitar\n');
    const foto = fotografaArvore(r.d);
    // a «1.ª corrida»: mexe no que já existia (o limite declarado: não se vê) e cria coisas novas; o Forge escreve os seus logs em .forge/
    r.escreve('deps/pacote/extra.js', '2\n'); r.escreve('web/antigo.cache', 'depois\n'); r.escreve('web/novo.txt', 'x');
    r.escreve('.forge/ci/local/front_windows.log', 'log da 1.ª corrida\n'); r.escreve('.forge/resultados/r.json', '{}');
    assert.equal(repoeArvore(r.d, foto), true);
    assert.ok(!r.ha('web/novo.txt'), 'o ficheiro novo ficou');
    assert.equal(r.ler('web/rascunho.txt'), 'meu\n');
    assert.equal(r.ler('web/a.txt'), 'a por commitar\n', 'um rastreado que já estava alterado antes da corrida não volta ao commit');
    assert.equal(r.ler('deps/pacote/index.js'), '1\n');
    assert.equal(r.ler('deps/pacote/extra.js'), '2\n', 'limite: dentro de uma pasta ignorada que já existia nada se repõe');
    assert.equal(r.ler('web/antigo.cache'), 'depois\n', 'limite: um ficheiro ignorado que já existia não se repõe');
    assert.equal(r.ler('.forge/ci/local/front_windows.log'), 'log da 1.ª corrida\n', 'o log da 1.ª corrida (que o merge verificado ainda lê) foi apagado');
    assert.ok(r.ha('.forge/resultados/r.json'));
  } finally { r.limpa(); }
});

test('T6 K11: uma ligação nova sai sem que o alvo seja tocado, também dentro de uma pasta nova (projeto anterior #482)', () => {
  const r = repo(BASE), fora = mkdtempSync(join(tmpdir(), 'arvore-limpa-t6-cache-'));
  try {
    writeFileSync(join(fora, 'pacote.txt'), 'cache partilhada\n');
    const foto = fotografaArvore(r.d);
    symlinkSync(fora, join(r.d, 'ligacao-nova'), 'junction');
    mkdirSync(join(r.d, 'web', 'pasta-nova')); symlinkSync(fora, join(r.d, 'web', 'pasta-nova', 'ligacao'), 'junction');
    assert.equal(repoeArvore(r.d, foto), true);
    assert.ok(!r.ha('ligacao-nova') && !r.ha('web/pasta-nova'), 'as ligações novas ficaram');
    assert.equal(readFileSync(join(fora, 'pacote.txt'), 'utf8'), 'cache partilhada\n', 'apagou através da ligação');
  } finally { r.limpa(); rmSync(fora, { recursive: true, force: true }); }
});

test('T6 K11: fora da raiz de uma árvore git não há fotografia a comparar e nada se repõe; sem fotografia (o git falhou) não há prova', () => {
  const solta = mkdtempSync(join(tmpdir(), 'arvore-limpa-t6-solta-')), r = repo(BASE);
  try {
    // uma pasta que não é um repositório (os complementos do complemento-repetir-745 correm assim), a não ser que a pasta temporária esteja dentro de um
    const foto = fotografaArvore(solta);
    assert.deepEqual(foto, { git: false });
    writeFileSync(join(solta, 'novo.txt'), 'x');
    assert.equal(repoeArvore(solta, foto), true, 'sem árvore git a repetição corre como antes');
    assert.ok(existsSync(join(solta, 'novo.txt')), 'apagou um ficheiro fora de um repositório');
    // uma subpasta de um repositório: a árvore não é desta corrida
    assert.deepEqual(fotografaArvore(join(r.d, 'web')), { git: false });
    r.escreve('web/novo.txt', 'x');
    assert.equal(repoeArvore(join(r.d, 'web'), { git: false }), true);
    assert.ok(r.ha('web/novo.txt'));
    assert.equal(repoeArvore(r.d, null), false, 'sem fotografia a árvore nunca se dá por limpa');
    assert.ok(r.ha('web/novo.txt'), 'sem fotografia nada se apaga');
  } finally { r.limpa(); rmSync(solta, { recursive: true, force: true }); }
});

// Num projeto cujo perfil não declara `dependencias`, é o executor que as instala (o `prepara` do manifesto, com --preparar), já DENTRO da 1.ª corrida da
// junção. Uma fotografia tirada antes dessa corrida dava-as por «novas» e a reposição apagava-as: os isolados falhavam sem elas e todo o flaky de carga
// saía NOVA FALHA (recusa falsa). O motor tira a fotografia depois do `prepara`, e é essa que vale.
test('T6 K4 + K11: as dependências que o `prepara` do manifesto instala (ignoradas pelo git) sobrevivem à reposição da árvore: o flaky de carga continua CARGA', async () => {
  const r = repoMv({ manifesto: { ...MANIFESTO, prepara: ['node', 'web/ferr/instala.mjs'] } });
  try {
    r.escreve('web/.gitignore', 'deps/\n');
    r.escreve('web/ferr/instala.mjs', "import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('web/deps', { recursive: true });\nwriteFileSync('web/deps/pronto.txt', 'ok');\n");
    r.g('add', '.'); r.g('commit', '-q', '-m', 'prepara');
    const marca = join(r.d, 'marca').replace(/\\/g, '/'); // fora da worktree da junção: a causa do flaky não se repõe com a árvore
    const corpo = `assert.ok(existsSync(new URL('../deps/pronto.txt', import.meta.url)), 'dependências em falta'); if (!existsSync('${marca}')) { writeFileSync('${marca}', ''); assert.fail('só na 1.ª corrida'); }`;
    r.ramo('lado-a', () => r.escreve('web/lib/n.txt', 'a\n'));
    r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', comCorpo('carga', corpo)); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); });
    const o = await emProcesso(r, ['lado-b', 'lado-a']);
    assert.equal(o.codigo, 0, `recusa falsa: a reposição da árvore tirou as dependências a um flaky de carga\n${o.texto}`);
    assert.match(o.texto, /CARGA front::carga/);
  } finally { r.limpa(); }
});
