// forge doctor completo (P21, critérios 4 e 8). Oráculo do 4: numa instalação boa, estragar um item do P21 de cada vez dá exatamente um FAIL com a
// correção e saída 1. Oráculo do 8 (antes do P19c, o detetor falso): os avisos EXATOS do perfil generico de fixture, e os casos da função pura.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGO_FORGE, avisosDoPerfil, doctor as doctorForge, init, main } from '../../bin/forge.mjs';

const FIX = fileURLToPath(new URL('./fixtures/perfis/', import.meta.url));

function instalacao(fn, { perfil = 'rascunho', detetor = null } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'fv2-doctor21-'));
  const responsavel = { env: {}, home: base };
  try {
    const pasta = join(base, 'p');
    init(pasta, { responsavel, catalogos: [FIX], detetor, terminal: false, env: {}, which: () => null, claudeDir: base, ...(perfil ? { perfis: [{ perfil, pasta: '.' }] } : { sim: true }) });
    return fn(pasta, { base, responsavel, doctor: (p, o = {}) => doctorForge(p, { responsavel, which: () => null, claudeDir: base, ...o }) });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

// P19c-2 (E7): com o perfil_stack em lista, cada perfil confere-se uma vez; a variante de cada entrada confronta-se com a do detetor para a mesma pasta
// (AVISO exato, nunca FAIL); uma suíte do manifesto com comando null é um AVISO.
test('E7: lista de perfis — um «ok» por perfil, o AVISO da variante configurada × detetor por entrada e o da suíte por preencher; saída 0', () => {
  instalacao((pasta, { doctor }) => {
    const f = join(pasta, 'forge.config.json'), c = JSON.parse(readFileSync(f, 'utf8'));
    c.perfil_stack = [{ perfil: 'rascunho', pasta: '.', variante: 'rascunho' }, { perfil: 'generico', pasta: 'web', variante: 'x' }, { perfil: 'generico', pasta: 'api', variante: 'y' }];
    writeFileSync(f, JSON.stringify(c));
    mkdirSync(join(pasta, 'forge', 'perfis', 'generico'), { recursive: true });
    writeFileSync(join(pasta, 'forge', 'perfis', 'generico', 'perfil.json'), readFileSync(join(FIX, 'generico', 'perfil.json')));
    writeFileSync(join(pasta, 'forge', 'suites.json'), JSON.stringify({ versao: 1, suites: [{ nome: 'web-testes', tipo: 'comando', comando: null, por_preencher: true }] }));
    const detetor = () => [{ perfil: 'generico', pasta: 'web', variante: 'z' }, { perfil: 'generico', pasta: 'api', variante: 'y' }];
    const r = doctor(pasta, { detetor });
    assert.deepEqual(r.filter((x) => /^perfil de stack \(/.test(x.item)).map((x) => x.item), ['perfil de stack (forge/perfis/rascunho/)', 'perfil de stack (forge/perfis/generico/)']);
    assert.deepEqual(r.filter((x) => /variante configurada/.test(x.aviso ?? '')).map((x) => `${x.item}: ${x.aviso}`), [
      'perfil de stack generico: forge/perfis/generico/perfil.json: a variante configurada é «x», mas os lockfiles da pasta web dão «z»',
    ]);
    assert.deepEqual(r.filter((x) => x.item === 'manifesto das suítes').map((x) => x.aviso), ['forge/suites.json: a suíte «web-testes» está por preencher (comando null): o executor sai 2 enquanto o tiver']);
    assert.ok(r.every((x) => x.ok), r.filter((x) => !x.ok).map((x) => `${x.item}: ${x.problema}`).join('\n'));
  });
});

// achado da revisão do README (2.0.3): `doctor <pasta> --catalogo <pasta>` estava no uso e no README e saía 2. Oráculo: o detetor que o doctor
// chama recebe o catálogo pedido antes do do Forge (o mesmo do init), e o efeito vê-se no AVISO da variante, que só esse catálogo dá.
test('doctor --catalogo: o detetor recebe o catálogo pedido antes do do Forge, pelo main; sem ele, só o do Forge', () => {
  instalacao((pasta, { responsavel }) => {
    const f = join(pasta, 'forge.config.json'), c = JSON.parse(readFileSync(f, 'utf8'));
    c.perfil_stack = [{ perfil: 'rascunho', pasta: '.', variante: 'rascunho' }];
    writeFileSync(f, JSON.stringify(c));
    const vistos = [];
    const detetor = (p, { catalogos }) => { vistos.push(catalogos); return catalogos.includes(resolve(FIX)) ? [{ perfil: 'rascunho', pasta: '.', variante: 'z' }] : []; };
    const correr = (...extra) => { let out = ''; const codigo = main(['doctor', pasta, ...extra], { escrever: (t) => (out += t), erro: (t) => (out += t), responsavel, which: () => null, detetor }); return { codigo, out }; };
    let r = correr('--catalogo', FIX);
    assert.equal(r.codigo, 0, r.out);
    assert.deepEqual(vistos.at(-1), [resolve(FIX), CATALOGO_FORGE]);
    assert.match(r.out, /^AVISO perfil de stack rascunho: .*a variante configurada é «rascunho», mas .* dão «z»/m);
    r = correr();
    assert.equal(r.codigo, 0, r.out);
    assert.deepEqual(vistos.at(-1), [CATALOGO_FORGE]);
    assert.doesNotMatch(r.out, /variante configurada/);
    assert.equal(correr('--nome', 'x').codigo, 2, 'o doctor só aceita --catalogo');
  });
});

const ESTRAGOS = [
  ['perfil de stack', (p) => writeFileSync(join(p, 'forge', 'perfis', 'rascunho', 'perfil.json'), '{"versao":1,"nome":"outro"}')],
  ['hooks do Claude Code', (p) => { // P21b: sem os hooks, mas com os plugins das camadas
    const f = join(p, '.claude', 'settings.json');
    const s = JSON.parse(readFileSync(f, 'utf8'));
    delete s.hooks;
    writeFileSync(f, JSON.stringify(s));
  }],
  ['skills e plugins (nucleo): ponytail', (p) => {
    const f = join(p, '.claude', 'settings.json');
    const s = JSON.parse(readFileSync(f, 'utf8'));
    delete s.enabledPlugins['ponytail@ponytail'];
    writeFileSync(f, JSON.stringify(s));
  }],
  ['skills e plugins (nucleo): humanizer', (p) => rmSync(join(p, '.claude', 'skills', 'humanizer', 'LICENSE'))],
  ['hooks do Claude Code', (p) => writeFileSync(join(p, '.claude', 'settings.json'), '{ nao json')],
  ['hooks do Claude Code', (p) => rmSync(join(p, '.forge', 'hooks', 'portao', 'portao.mjs'))],
  ['.claude/settings.json versionado', (p) => {
    const f = join(p, '.claude', 'settings.json');
    const s = JSON.parse(readFileSync(f, 'utf8'));
    s.hooks.Stop = [{ hooks: [{ type: 'command', command: 'node', args: [['C:', 'Users', 'alguem', 'hook.mjs'].join('\\')] /* um caminho da máquina, montado por partes (o verificador de dados pessoais) */ }] }];
    writeFileSync(f, JSON.stringify(s));
  }],
  ['modelos por papel', (p) => {
    const f = join(p, 'forge.config.json');
    const c = JSON.parse(readFileSync(f, 'utf8'));
    delete c.modelos.merge;
    writeFileSync(f, JSON.stringify(c));
  }],
];

test('critério 4: numa instalação boa, o doctor sai 0; cada item do P21 estragado dá um único FAIL com a correção e saída 1', () => {
  instalacao((pasta, { responsavel }) => {
    let out = '';
    assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {}, responsavel, which: () => null }), 0, out);
    assert.match(out, /^ok perfil de stack \(forge\/perfis\/rascunho\/\)$/m);
    assert.match(out, /^ok hooks do Claude Code /m);
    assert.match(out, /^ok modelos por papel \(orquestrador=opus, implementador=sonnet, merge=sonnet, revisores=sonnet\)$/m);
  });
  for (const [item, estragar] of ESTRAGOS) {
    instalacao((pasta, { responsavel, doctor }) => {
      estragar(pasta);
      const falhas = doctor(pasta).filter((x) => !x.ok);
      assert.equal(falhas.length, 1, `${item}: ${JSON.stringify(falhas)}`);
      assert.equal(falhas[0].item, item);
      assert.ok(falhas[0].correcao, item);
      let out = '';
      assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {}, responsavel, which: () => null }), 1);
      assert.match(out, new RegExp(`^FAIL ${item.replace(/[.*/()]/g, '\\$&')}: .*Correção: `, 'm'));
    });
  }
});

test('critério 4 (alinhado com o P19b c5): sem perfil de stack instalado é AVISO e a saída 0; um perfil inválido é FAIL', () => {
  instalacao((pasta, { doctor }) => {
    rmSync(join(pasta, 'forge', 'perfis', 'rascunho', 'perfil.json'));
    const r = doctor(pasta).filter((x) => x.item === 'perfil de stack');
    assert.equal(r.length, 1);
    assert.ok(r[0].ok && /em falta: só corre a base neutra/.test(r[0].aviso), JSON.stringify(r));
    assert.ok(doctor(pasta).every((x) => x.ok));
  });
});

test('critério 4: o ai-memory é FAIL quando o perfil do responsável tem o binário e o projeto não o tem instalado; AVISO quando não há binário', () => {
  instalacao((pasta, { base, doctor }) => {
    const r = doctor(pasta).find((x) => x.item === 'ai-memory');
    assert.ok(r.ok && r.aviso && /forge memoria --aplicar/.test(r.correcao), JSON.stringify(r));
    const resp = join(base, 'resp.json');
    writeFileSync(resp, JSON.stringify({ versao: 1, pastas: { ai_memory_binario: join(base, 'bin-falso') } }));
    const f = doctor(pasta, { responsavel: { env: { FORGE_RESPONSAVEL: resp }, home: base } }).find((x) => x.item === 'ai-memory');
    assert.equal(f.ok, false);
    assert.match(f.correcao, /forge memoria --aplicar/);
  });
});

test('critério 4: os rótulos em falta no GitHub (gh falso) são FAIL com a correção; o gh calado é «não verificado», nunca FAIL', () => {
  instalacao((pasta, { doctor }) => {
    spawnSync('git', ['-C', pasta, 'remote', 'add', 'origin', 'https://github.com/exemplo/p.git'], { windowsHide: true });
    rmSync(join(pasta, '.github', 'workflows', 'suite.yml')); // sem o workflow, o runner da CI não pergunta ao gh
    const so = (stdout) => (a) => (a[0] === 'label' ? { status: 0, stdout } : assert.fail(a.join(' ')));
    const r = doctor(pasta, { gh: so('flaky\n') }).find((x) => x.item === 'rótulos do GitHub');
    assert.equal(r.ok, false);
    assert.match(r.problema, /^em falta: virar-checagem, needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix$/);
    const nv = doctor(pasta, { gh: () => ({ status: 1, stdout: '', stderr: 'sem rede' }) }).find((x) => x.item.startsWith('rótulos'));
    assert.ok(nv.ok);
    assert.match(nv.item, /não verificado \(o gh não respondeu: sem rede\)/);
  });
});

test('critério 8: stack desconhecida → o generico instalado; o doctor sai 0 com os avisos EXATOS dos campos por preencher', () => {
  instalacao(
    (pasta, { responsavel }) => {
      assert.equal(JSON.parse(readFileSync(join(pasta, 'forge.config.json'), 'utf8')).perfil_stack, 'generico');
      let out = '';
      assert.equal(main(['doctor', pasta], { escrever: (t) => (out += t), erro: () => {}, responsavel, which: () => null }), 0, out);
      assert.deepEqual(out.split('\n').filter((l) => l.startsWith('AVISO perfil de stack')), [
        'AVISO perfil de stack generico: forge/perfis/generico/perfil.json: comandos.instalar por preencher (null). Correção: escreva o comando em comandos.instalar (o executor sai 2 enquanto o de testar for null)',
        'AVISO perfil de stack generico: forge/perfis/generico/perfil.json: comandos.testar por preencher (null). Correção: escreva o comando em comandos.testar (o executor sai 2 enquanto o de testar for null)',
        'AVISO perfil de stack generico: forge/perfis/generico/perfil.json: o formato «codigo» está por verificar (verificado: false): as contagens podem não se ler. Correção: confirme-o com a saída real de uma corrida da CI versionada no perfil',
        'AVISO perfil de stack generico: forge/perfis/generico/perfil.json: sem entrega (o perfil não declara como se entrega em produção). Correção: acrescente o campo entrega ao perfil quando houver produção (ADR-0009)',
      ]);
      assert.doesNotMatch(out, /^FAIL /m);
    },
    { perfil: null, detetor: () => [] },
  );
});

test('critério 8: avisosDoPerfil — comandos por variante com null, ferramenta fora do PATH, variante que já não bate com os lockfiles; nunca lança', () => {
  const p = { nome: 'x', comandos: { pip: { testar: 'ok', lint: null } }, ferramentas: ['tem', 'falta'], formatos: { r: { verificado: true } }, entrega: { workflow: 'e.yml' } };
  const avisos = avisosDoPerfil(p, { which: (n) => (n === 'tem' ? '/bin/tem' : null), entrada: { pasta: 'api', variante: 'pip' }, proposta: { variante: 'uv' } }).map((a) => a.aviso);
  assert.deepEqual(avisos, [
    'forge/perfis/x/perfil.json: comandos.pip.lint por preencher (null)',
    'forge/perfis/x/perfil.json: a ferramenta «falta» não está no PATH',
    'forge/perfis/x/perfil.json: a variante configurada é «pip», mas os lockfiles da pasta api dão «uv»',
  ]);
  assert.deepEqual(avisosDoPerfil({ ...p, comandos: {}, ferramentas: [] }, { which: () => null, entrada: { variante: 'pip' }, proposta: { variante: 'pip' } }), []);
  assert.equal(avisosDoPerfil({ nome: 'y' }).length, 1, 'só o «sem entrega»');
});
