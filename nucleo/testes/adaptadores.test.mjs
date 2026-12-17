// P20, critérios 0 e 0b (ADR-0009, emendada pela ADR-0020 decisão 7): os adaptadores de entrega neutros em nucleo/entrega/adaptadores/<nome>/
// (instalados em forge/entrega/adaptadores/). Oráculos: o contrato (adaptador.json) de cada adaptador valida; a escolha (forge.config.json >
// perfil do responsável > cloud-run) e o erro com a lista dos válidos; o fluxo simulado com comandos FALSOS (nenhuma cloud real: o `correr` é
// injetado e nunca lança um processo) passa com o perfil web-python-ts e com um perfil base do catálogo (go, com um Dockerfile de fixture numa
// pasta que não é a raiz) sem mudar o adaptador; sem a variável de ativação nenhum comando corre; um perfil sem entrega dá o AVISO do doctor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADAPTADORES, ErroEntrega, POR_OMISSAO, adaptadoresDisponiveis, entregar, escolherAdaptador, lerAdaptador, ligada, validarAdaptador,
} from '../entrega/entrega.mjs';
import { avisosDoPerfil } from '../../bin/forge.mjs';
import { validarConfig } from '../config.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NOMES = ['cloud-run', 'fly', 'outro', 'railway', 'render', 'vps'];
const lerJ = (f) => JSON.parse(readFileSync(f, 'utf8'));
const PERFIL_WEB = lerJ(join(RAIZ, 'perfis', 'stack', 'web-python-ts', 'perfil.json'));

// O que o adaptador precisa, com valores sintéticos; a ativação ligada.
const envDe = (a, extra = {}) => ({
  ...Object.fromEntries([...a.precisa.variaveis, ...a.precisa.segredos].map((n) => [n, `valor-${n.toLowerCase()}`])),
  GITHUB_REPOSITORY: 'Dona/Projeto', GITHUB_SHA: 'abc123def4567890', [a.ativacao]: '1', ...extra,
});
// O `correr` falso: regista (fase, comando, env) e responde pelo mapa `falha` (fase → código); o `atual` devolve a imagem anterior.
function falso({ falha = {}, anterior = 'registo/app:anterior' } = {}) {
  const chamadas = [];
  const correr = (comando, env, fase) => {
    chamadas.push({ fase, comando, env });
    return { status: falha[fase] ?? 0, stdout: fase === 'atual' ? `${anterior}\n` : '' };
  };
  return { chamadas, correr, fases: () => chamadas.map((c) => c.fase) };
}
const projeto = () => {
  const raiz = mkdtempSync(join(tmpdir(), 'p20-adaptadores-'));
  return { raiz, limpa: () => rmSync(raiz, { recursive: true, force: true }) };
};
const relogio = () => { let t = Date.parse('2026-12-09T10:00:00Z'); return () => new Date((t += 60000)); };

test('critério 0: os seis adaptadores da ADR-0009 existem na pasta neutra e cada adaptador.json cumpre o contrato', () => {
  assert.equal(ADAPTADORES, join(RAIZ, 'nucleo', 'entrega', 'adaptadores'));
  assert.deepEqual(readdirSync(ADAPTADORES).sort(), NOMES);
  assert.equal(POR_OMISSAO, 'cloud-run');
  for (const nome of NOMES) {
    const a = lerJ(join(ADAPTADORES, nome, 'adaptador.json'));
    assert.doesNotThrow(() => validarAdaptador(a, nome), nome);
    assert.equal(a.nome, nome);
    assert.match(a.ativacao, /^[A-Z][A-Z0-9_]*$/, nome);
    assert.ok(existsSync(join(ADAPTADORES, nome, 'passos.yml')), `${nome}: o passo do workflow (passos.yml)`);
    assert.equal(a.verificado, false, `${nome}: nunca correu contra a cloud real (o doctor avisa)`);
    for (const f of ['construir', 'publicar', 'verificar', 'reverter']) assert.ok(f in a.comandos, `${nome}: comandos.${f}`);
    if (nome === 'outro') assert.ok(['construir', 'publicar', 'verificar', 'reverter'].every((f) => a.comandos[f] === null), 'o outro é o esqueleto do contrato (por preencher)');
    else assert.ok(['construir', 'publicar', 'verificar', 'reverter'].every((f) => typeof a.comandos[f] === 'string'), nome);
  }
});

test('critério 0: o contrato recusa, com a lista completa, o que fugiria dele (sem fase, variável não declarada, segredo na imagem, ativação mal escrita)', () => {
  const base = lerJ(join(ADAPTADORES, 'fly', 'adaptador.json'));
  const mau = { ...base, nome: 'x', ativacao: 'ligar-isto', imagem: '${UM_SEGREDO}/app', precisa: { variaveis: base.precisa.variaveis, segredos: [...base.precisa.segredos, 'UM_SEGREDO'] },
    comandos: { ...base.comandos, verificar: undefined, publicar: 'deploy "$NAO_DECLARADA"' } };
  delete mau.comandos.verificar;
  assert.throws(() => validarAdaptador(mau, 'fly'), (e) => {
    assert.ok(e instanceof ErroEntrega);
    for (const r of [/nome «x» não é o da pasta «fly»/, /ativacao/, /comandos\.verificar: em falta/, /\$NAO_DECLARADA/, /UM_SEGREDO.*imagem/]) assert.match(e.message, r);
    return true;
  });
  assert.throws(() => validarAdaptador({ ...base, comandos: { ...base.comandos, publicar: 'x', extra: 'y' } }, 'fly'), /comandos\.extra/);
});

test('critério 0: a escolha vem do forge.config.json, senão do perfil do responsável, senão cloud-run; um desconhecido dá erro com a lista dos válidos', () => {
  const { raiz, limpa } = projeto();
  try {
    const config = (entrega) => validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', ...(entrega ? { entrega } : {}) });
    assert.deepEqual(escolherAdaptador({ raiz, config: config(), responsavel: {}, env: {} }), { nome: 'cloud-run', origem: 'por omissão' });
    assert.deepEqual(escolherAdaptador({ raiz, config: config(), responsavel: { entrega: { adaptador: 'render' } }, env: {} }), { nome: 'render', origem: 'perfil do responsável' });
    assert.deepEqual(escolherAdaptador({ raiz, config: config({ adaptador: 'fly' }), responsavel: { entrega: { adaptador: 'render' } }, env: {} }), { nome: 'fly', origem: 'forge.config.json' });
    // o workflow gerado fixa o adaptador (na CI não há perfil do responsável): ganha à configuração
    assert.deepEqual(escolherAdaptador({ raiz, config: config({ adaptador: 'fly' }), responsavel: {}, env: { FORGE_ENTREGA_ADAPTADOR: 'vps' } }).nome, 'vps');
    assert.throws(() => escolherAdaptador({ raiz, config: config({ adaptador: 'heroku' }), responsavel: {}, env: {} }), (e) => {
      assert.ok(e instanceof ErroEntrega);
      assert.match(e.message, /adaptador de entrega «heroku» desconhecido \(forge\.config\.json\)/);
      assert.match(e.message, /válidos: cloud-run, fly, outro, railway, render, vps/);
      return true;
    });
    assert.throws(() => validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't', entrega: { adaptador: 'Com Espaço' } }), /entrega\.adaptador/);
    // um adaptador do projeto (entrega/adaptadores/<nome>/, fora de forge/) junta-se à lista
    mkdirSync(join(raiz, 'entrega', 'adaptadores', 'minha-cloud'), { recursive: true });
    writeFileSync(join(raiz, 'entrega', 'adaptadores', 'minha-cloud', 'adaptador.json'), JSON.stringify({ ...lerJ(join(ADAPTADORES, 'fly', 'adaptador.json')), nome: 'minha-cloud' }));
    assert.deepEqual(adaptadoresDisponiveis(raiz), [...NOMES.slice(0, 3), 'minha-cloud', ...NOMES.slice(3)].sort());
    assert.equal(escolherAdaptador({ raiz, config: config({ adaptador: 'minha-cloud' }), responsavel: {}, env: {} }).nome, 'minha-cloud');
  } finally { limpa(); }
});

test('reprova do P20: sem a variável de ativação a «1» nenhum comando corre (nem o atual), nada se regista, e a saída é 0', () => {
  const { raiz, limpa } = projeto();
  try {
    for (const nome of NOMES.filter((n) => n !== 'outro')) {
      const a = lerAdaptador(raiz, nome);
      for (const valor of [undefined, '', '0', 'false', 'true', 'sim', ' 1']) {
        const f = falso();
        const env = envDe(a);
        if (valor === undefined) delete env[a.ativacao]; else env[a.ativacao] = valor;
        const r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: nome, env, correr: f.correr });
        assert.equal(r.codigo, 0, `${nome} ${valor}`);
        assert.equal(r.resultado, 'desligada');
        assert.deepEqual(f.chamadas, [], `${nome} com ${a.ativacao}=${JSON.stringify(valor)}: correu ${f.fases()}`);
        assert.equal(ligada(valor), false);
      }
    }
    // a variável do perfil (entrega.variavel_ativacao) manda: a do adaptador a «1» não liga nada
    const a = lerAdaptador(raiz, 'fly'), f = falso();
    const r = entregar({ raiz, perfil: { ...PERFIL_WEB, entrega: { ...PERFIL_WEB.entrega, variavel_ativacao: 'DO_PERFIL' } }, adaptador: 'fly', env: envDe(a), correr: f.correr });
    assert.equal(r.resultado, 'desligada');
    assert.match(r.mensagem, /DO_PERFIL não é «1»/);
    assert.deepEqual(f.chamadas, []);
    assert.ok(!existsSync(join(raiz, '.forge', 'entregas')), 'uma entrega que não aconteceu não deixa registo');
    assert.equal(ligada('1'), true);
  } finally { limpa(); }
});

test('critério 0: falta uma variável ou um segredo que o adaptador pede → saída 1 antes de qualquer comando, com os nomes (nunca os valores)', () => {
  const { raiz, limpa } = projeto();
  try {
    const a = lerAdaptador(raiz, 'cloud-run');
    const env = envDe(a);
    delete env[a.precisa.segredos[0]];
    env[a.precisa.variaveis[0]] = '';
    const f = falso();
    const r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'cloud-run', env, correr: f.correr });
    assert.equal(r.codigo, 1);
    assert.deepEqual(f.chamadas, []);
    assert.match(r.mensagem, new RegExp(`${a.precisa.variaveis[0]}.*${a.precisa.segredos[0]}|${a.precisa.segredos[0]}.*${a.precisa.variaveis[0]}`));
    assert.doesNotMatch(r.mensagem, /valor-/);
  } finally { limpa(); }
});

// O fluxo simulado de um adaptador com um perfil: as fases pela ordem, o env das fases (o artefacto do perfil, a imagem do modelo do adaptador),
// e o registo da entrega. `pasta` = a pasta do perfil no projeto.
function fluxoVerde(nome, perfil, pasta, esperado) {
  const { raiz, limpa } = projeto();
  try {
    const a = lerAdaptador(raiz, nome);
    const f = falso();
    const r = entregar({ raiz, perfil, pastaDoPerfil: pasta, adaptador: nome, env: envDe(a), correr: f.correr, agora: relogio() });
    assert.equal(r.codigo, 0, `${nome}: ${r.mensagem}`);
    assert.equal(r.resultado, 'sucesso');
    assert.deepEqual(f.fases(), [...('atual' in a.comandos ? ['atual'] : []), 'construir', 'publicar', 'verificar'], nome);
    for (const c of f.chamadas) {
      assert.equal(c.comando, a.comandos[c.fase], `${nome}.${c.fase}: o comando do adaptador, sem mudanças`);
      assert.equal(c.env.FORGE_ENTREGA_DOCKERFILE, esperado.dockerfile, nome);
      assert.equal(c.env.FORGE_ENTREGA_CONTEXTO, esperado.contexto, nome);
      assert.equal(c.env.FORGE_ENTREGA_VERSAO, 'abc123def4567890');
      assert.match(c.env.FORGE_ENTREGA_IMAGEM, /^[a-z0-9./_-]+:abc123def4567890$/,`${nome}: imagem em minúsculas com a versão (${c.env.FORGE_ENTREGA_IMAGEM})`);
      assert.doesNotMatch(c.env.FORGE_ENTREGA_IMAGEM, /\$\{/, `${nome}: o modelo da imagem resolveu-se`);
      assert.equal(c.env.FORGE_ENTREGA_SAUDE, esperado.saude);
    }
    assert.equal(f.chamadas.find((c) => c.fase === 'publicar').env.FORGE_ENTREGA_ANTERIOR, 'atual' in a.comandos ? 'registo/app:anterior' : '');
    const reg = lerJ(r.registo);
    assert.equal(reg.resultado, 'sucesso');
    assert.equal(reg.adaptador, nome);
    assert.equal(reg.versao_app, 'abc123def4567890');
    for (const s of a.precisa.segredos) assert.ok(!JSON.stringify(reg).includes(`valor-${s.toLowerCase()}`), `${nome}: o registo nunca leva o valor de ${s}`);
  } finally { limpa(); }
}

test('critério 0: o fluxo simulado de cada adaptador passa com o web-python-ts (comandos falsos; o construir lê o entrega.imagem do perfil)', () => {
  const im = PERFIL_WEB.entrega.imagem;
  for (const nome of NOMES.filter((n) => n !== 'outro')) fluxoVerde(nome, PERFIL_WEB, '.', { dockerfile: im.dockerfile, contexto: im.contexto ?? '.', saude: PERFIL_WEB.entrega.saude ?? '/' });
});

// (os comandos são falsos: o Dockerfile de api/ não se lê, o que se confere é o caminho que o construir recebe)
test('critério 0b: o mesmo fluxo passa com um perfil base do catálogo (go) e o Dockerfile em api/, sem mudar o adaptador', () => {
  const go = lerJ(join(RAIZ, 'perfis', 'stack', 'go', 'perfil.json'));
  assert.equal(go.entrega, undefined, 'o go do catálogo não declara entrega (fica fora da v2.0)');
  const comEntrega = { ...go, entrega: { imagem: { dockerfile: 'Dockerfile', contexto: '.' } } };
  // os caminhos do entrega.imagem são relativos à pasta do perfil no projeto (aqui api/, de um perfil_stack em lista)
  for (const nome of NOMES.filter((n) => n !== 'outro')) fluxoVerde(nome, comEntrega, 'api', { dockerfile: 'api/Dockerfile', contexto: 'api', saude: '/' });
  // e o doctor: o go sem entrega dá o AVISO (nunca um erro); com entrega deixa de o dar
  const avisos = avisosDoPerfil(go, { which: () => '/bin/x' }).map((a) => a.aviso);
  assert.ok(avisos.some((a) => /forge\/perfis\/go\/perfil\.json: sem entrega/.test(a)), avisos.join('\n'));
  assert.ok(!avisosDoPerfil(comEntrega, { which: () => '/bin/x' }).some((a) => /sem entrega/.test(a.aviso)));
});

test('critério 0: um perfil com entrega mas sem entrega.imagem sai 2 com a correção, antes de qualquer comando', () => {
  const { raiz, limpa } = projeto();
  try {
    const a = lerAdaptador(raiz, 'fly');
    const f = falso();
    const r = entregar({ raiz, perfil: { nome: 'x', entrega: {} }, adaptador: 'fly', env: envDe(a), correr: f.correr });
    assert.equal(r.codigo, 2);
    assert.match(r.mensagem, /entrega\.imagem/);
    assert.deepEqual(f.chamadas, []);
  } finally { limpa(); }
});

test('critério 0: a verificação falha → reverter para a imagem anterior (registo «revertido», saída 1); falha a publicar sem anterior → «falhou»; falha a construir → «abortado» (a produção nem se tocou)', () => {
  const { raiz, limpa } = projeto();
  try {
    const a = lerAdaptador(raiz, 'cloud-run');
    let f = falso({ falha: { verificar: 1 } });
    let r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'cloud-run', env: envDe(a), correr: f.correr, agora: relogio() });
    assert.equal(r.codigo, 1);
    assert.deepEqual(f.fases(), ['atual', 'construir', 'publicar', 'verificar', 'reverter', 'verificar_reversao']);
    assert.equal(f.chamadas.at(-1).env.FORGE_ENTREGA_ANTERIOR, 'registo/app:anterior');
    assert.equal(lerJ(r.registo).resultado, 'revertido');
    assert.equal(lerJ(r.registo).fase, 'verificar');

    f = falso({ falha: { publicar: 1 }, anterior: '@ausente' });
    r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'cloud-run', env: envDe(a, { FORGE_ENTREGA_PRIMEIRA: '1' }), correr: f.correr, agora: relogio() });
    assert.deepEqual(f.fases(), ['atual', 'construir', 'publicar'], 'sem versão anterior (1.ª entrega) não há para onde reverter');
    assert.equal(lerJ(r.registo).resultado, 'falhou');

    f = falso({ falha: { verificar: 1, reverter: 1 } });
    r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'cloud-run', env: envDe(a), correr: f.correr, agora: relogio() });
    assert.equal(lerJ(r.registo).resultado, 'falhou', 'o reverter também falhou: a produção ficou partida');

    f = falso({ falha: { construir: 1 } });
    r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'cloud-run', env: envDe(a), correr: f.correr, agora: relogio() });
    assert.equal(r.codigo, 1);
    assert.deepEqual(f.fases(), ['atual', 'construir']);
    assert.equal(lerJ(r.registo).resultado, 'abortado');
  } finally { limpa(); }
});

// Achado da revisão do README (2.0.3): o render tinha um reverter com $FORGE_ENTREGA_ANTERIOR e nenhum «atual»; o motor só reverte com a imagem
// anterior, que só o «atual» escreve, por isso o reverter dele nunca corria. Oráculo (a classe): todo o adaptador do Forge com um reverter que
// usa $FORGE_ENTREGA_ANTERIOR chega a «revertido» quando a verificação falha; e o contrato recusa um reverter assim sem o «atual».
test('reverter: cada adaptador cujo reverter usa a imagem anterior reverte de facto quando a verificação falha', () => {
  const { raiz, limpa } = projeto();
  try {
    const comReverter = NOMES.filter((n) => /\$\{?FORGE_ENTREGA_ANTERIOR\b/.test(lerAdaptador(raiz, n).comandos.reverter ?? ''));
    assert.deepEqual(comReverter, NOMES.filter((n) => n !== 'outro'), 'não vácuo: os cinco adaptadores preenchidos revertem para a imagem anterior');
    const problemas = [];
    for (const nome of comReverter) {
      const a = lerAdaptador(raiz, nome);
      const f = falso({ falha: { verificar: 1 } });
      const r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: nome, env: envDe(a), correr: f.correr, agora: relogio() });
      if (r.resultado !== 'revertido' || f.fases().at(-2) !== 'reverter' || f.fases().at(-1) !== 'verificar_reversao') problemas.push(`${nome}: ${r.resultado} (fases ${f.fases().join(', ')})`);
      else if (f.chamadas.at(-1).env.FORGE_ENTREGA_ANTERIOR !== 'registo/app:anterior') problemas.push(`${nome}: o reverter não recebeu a imagem anterior`);
    }
    assert.deepEqual(problemas, []);
  } finally { limpa(); }
});

test('reverter: o contrato recusa um reverter com $FORGE_ENTREGA_ANTERIOR sem o «atual» (nunca correria); sem a imagem anterior no reverter, o atual é opcional', () => {
  const base = lerJ(join(ADAPTADORES, 'fly', 'adaptador.json'));
  const { atual, ...semAtual } = base.comandos;
  assert.ok(atual);
  assert.throws(() => validarAdaptador({ ...base, comandos: semAtual }, 'fly'), (e) => {
    assert.ok(e instanceof ErroEntrega);
    assert.match(e.message, /comandos\.atual: em falta.*reverter.*nunca corre/);
    return true;
  });
  assert.throws(() => validarAdaptador({ ...base, comandos: { ...semAtual, atual: null } }, 'fly'), /comandos\.atual: em falta/);
  assert.doesNotThrow(() => validarAdaptador({ ...base, comandos: { ...semAtual, reverter: 'echo reverter' } }, 'fly'));
});

test('critério 0: o outro é um esqueleto (sai 2 «por preencher»); preenchido no projeto (entrega/adaptadores/outro/, fora de forge/) ganha ao do núcleo e o fluxo passa', () => {
  const { raiz, limpa } = projeto();
  try {
    const esqueleto = lerAdaptador(raiz, 'outro');
    let f = falso();
    let r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'outro', env: envDe(esqueleto), correr: f.correr });
    assert.equal(r.codigo, 2);
    assert.match(r.mensagem, /adaptador «outro» por preencher: comandos\.construir, comandos\.publicar, comandos\.verificar, comandos\.reverter/);
    assert.match(r.mensagem, /entrega\/adaptadores\/outro\/adaptador\.json/);
    assert.deepEqual(f.chamadas, []);
    const dest = join(raiz, 'entrega', 'adaptadores', 'outro');
    cpSync(join(ADAPTADORES, 'outro'), dest, { recursive: true });
    const preenchido = { ...esqueleto, comandos: { atual: 'echo registo:velho', construir: 'echo construir', publicar: 'echo publicar', verificar: 'echo verificar', reverter: 'echo reverter' } };
    writeFileSync(join(dest, 'adaptador.json'), JSON.stringify(preenchido));
    f = falso();
    r = entregar({ raiz, perfil: PERFIL_WEB, adaptador: 'outro', env: envDe(preenchido), correr: f.correr, agora: relogio() });
    assert.equal(r.codigo, 0, r.mensagem);
    assert.deepEqual(f.fases(), ['atual', 'construir', 'publicar', 'verificar']);
    assert.equal(f.chamadas[1].comando, 'echo construir');
  } finally { limpa(); }
});
