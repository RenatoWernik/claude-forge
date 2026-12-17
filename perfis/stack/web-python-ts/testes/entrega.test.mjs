// P20, critério 1: a entrega do web-python-ts. O Dockerfile da API (entrega/Dockerfile) e o modelo do workflow (entrega/entrega.yml) que o
// forge init instala, renderizado com o adaptador escolhido (ADR-0009): build e push da imagem e deploy na cloud pelo adaptador, front no mesmo job para a
// Vercel, tudo atrás da variável de ativação; nenhum segredo no repositório (só ${{ secrets.<NOME> }}). Sem parser de YAML (só a biblioteca
// padrão): o workflow lê-se por blocos de job, como o workflow-suite.test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADAPTADORES, lerAdaptador, renderizarWorkflow } from '../../../../nucleo/entrega/entrega.mjs';
import { validarPerfilStack } from '../../../../nucleo/config.mjs';

const PERFIL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PERFIL = JSON.parse(readFileSync(join(PERFIL_DIR, 'perfil.json'), 'utf8'));
const MODELO = readFileSync(join(PERFIL_DIR, 'entrega', 'entrega.yml'), 'utf8');
const DOCKERFILE = readFileSync(join(PERFIL_DIR, 'entrega', 'Dockerfile'), 'utf8');
const NOMES = readdirSync(ADAPTADORES).sort();
// valores que parecem segredos escritos no ficheiro (chaves, tokens, URLs com credenciais)
const SEGREDO = /(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[bp]-|-----BEGIN|sk_live_|:\/\/[^\s/:@]+:[^\s/@]+@|(?:token|senha|password|secret|api[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9+/_-]{12,})/i;
const jobs = (texto) => {
  const s = texto.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  return Object.fromEntries([...s.split(/^jobs:\n/m)[1].matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n)*)/gm)].map((m) => [m[1], m[2]]));
};

test('o perfil declara a entrega: o workflow no projeto, o Dockerfile da API e o contexto (relativos à pasta do perfil no projeto) e a saúde', () => {
  assert.doesNotThrow(() => validarPerfilStack(PERFIL));
  assert.equal(PERFIL.entrega.workflow, '.github/workflows/entrega.yml');
  assert.deepEqual(PERFIL.entrega.imagem, { dockerfile: 'forge/perfis/web-python-ts/entrega/Dockerfile', contexto: 'backend' });
  assert.match(PERFIL.entrega.saude, /^\//);
});

test('o Dockerfile da API: imagem base fixada, dependências pelo lock, utilizador sem privilégios, porta pela variável PORT, nenhum segredo', () => {
  assert.match(DOCKERFILE, /^FROM python:\d+\.\d+(?:\.\d+)?-slim\b/m, 'a imagem base com a versão fixada');
  assert.match(DOCKERFILE, /requirements[\w.-]*\.lock/, 'instala pelo lock (o mesmo que os testes usam)');
  assert.match(DOCKERFILE, /^USER (?!root\b)\S+/m, 'nunca corre como root');
  assert.match(DOCKERFILE, /\$\{?PORT\b/, 'a porta vem da cloud (PORT)');
  assert.doesNotMatch(DOCKERFILE, /^(?:ENV|ARG)\s+\S*(?:TOKEN|SECRET|SENHA|PASSWORD|KEY)\S*[\s=]/im, 'nenhum segredo em ENV/ARG');
  assert.doesNotMatch(DOCKERFILE, SEGREDO);
});

test('o modelo: disparo manual da principal com a suíte da mesma versão; o adaptador e a ativação entram pelos marcadores; nenhum segredo nem marcador por resolver depois de renderizado', () => {
  assert.doesNotMatch(MODELO, SEGREDO);
  for (const m of ['# forge:adaptador-env', '# forge:adaptador-passos', '# forge:adaptador-permissoes']) assert.ok(MODELO.includes(m), m);
  const on = MODELO.split(/^on:\n/m)[1].split(/^\S/m)[0];
  assert.doesNotMatch(on, /push:|workflow_run:/);
  assert.match(on, /sha:[\s\S]*required: true/);
  assert.match(on, /^ {2}workflow_dispatch:/m);
  assert.doesNotMatch(on, /pull_request/, 'um PR nunca entrega em produção');
  for (const nome of NOMES) {
    const w = renderizarWorkflow(MODELO, { adaptador: lerAdaptador(null, nome), ativacao: 'FORGE_ENTREGA_ATIVA' });
    assert.doesNotMatch(w, /# forge:/, `${nome}: marcadores por resolver`);
    assert.doesNotMatch(w, SEGREDO, nome);
    // os segredos só por referência ao cofre do GitHub; os do adaptador todos lá
    for (const s of lerAdaptador(null, nome).precisa.segredos) assert.match(w, new RegExp(`^ {6}${s}: \\$\\{\\{ secrets\\.${s} \\}\\}$`, 'm'), `${nome}: ${s}`);
    for (const v of lerAdaptador(null, nome).precisa.variaveis) assert.match(w, new RegExp(`^ {6}${v}: \\$\\{\\{ vars\\.${v} \\}\\}$`, 'm'), `${nome}: ${v}`);
    assert.match(w, new RegExp(`^ {6}FORGE_ENTREGA_ADAPTADOR: ${nome}$`, 'm'), `${nome}: o workflow fixa o adaptador (na CI não há perfil do responsável)`);
  }
});

test('reprova do P20: cada job do workflow renderizado (API e front) só corre com a variável de ativação a «1», com qualquer adaptador e com uma ativação própria', () => {
  for (const nome of NOMES) {
    for (const ativacao of ['FORGE_ENTREGA_ATIVA', 'MINHA_ATIVACAO']) {
      const w = renderizarWorkflow(MODELO, { adaptador: lerAdaptador(null, nome), ativacao });
      const js = jobs(w);
      assert.deepEqual(Object.keys(js), ['ci', 'api'], nome);
      for (const [j, corpo] of Object.entries(js)) assert.match(corpo, new RegExp(`^ {4}if: vars\\.${ativacao} == '1'(?: &&|$)`, 'm'), `${nome}/${ativacao}: o job ${j} sem a ativação`);
      assert.match(js.api, new RegExp(`^ {6}${ativacao}: \\$\\{\\{ vars\\.${ativacao} \\}\\}$`, 'm'), 'o motor confere a mesma variável (defesa em profundidade)');
      if (ativacao !== 'FORGE_ENTREGA_ATIVA') assert.doesNotMatch(w, /FORGE_ENTREGA_ATIVA/);
    }
  }
});

test('o job da API: o passo do adaptador, o motor (construir, publicar, verificar, reverter) e o registo para a DORA como artefacto, mesmo quando falha', () => {
  for (const nome of NOMES) {
    const a = lerAdaptador(null, nome);
    const w = renderizarWorkflow(MODELO, { adaptador: a, ativacao: 'FORGE_ENTREGA_ATIVA' });
    const api = jobs(w).api;
    const passos = readFileSync(join(ADAPTADORES, nome, 'passos.yml'), 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
    for (const l of passos) assert.ok(api.includes(`      ${l}\n`), `${nome}: o passo do adaptador (${l})`);
    assert.match(api, /^ {8}run: node forge\/entrega\/entrega\.mjs$/m);
    assert.match(api, /uses: actions\/upload-artifact@[0-9a-f]{40} # v\d[\w.]*\n {8}with:\n {10}name: forge-entregas-/);
    assert.match(api, /if: always\(\)\n {8}uses: actions\/upload-artifact/);
    assert.match(api, /path: \.forge\/entregas\//);
    assert.match(api, /^ {10}include-hidden-files: true$/m, 'o upload-artifact v4 salta as pastas escondidas (.forge) sem isto: o registo nunca sairia do runner');
    const perms = api.split(/^    permissions:\n/m)[1].split(/^    env:/m)[0];
    for (const [k, v] of Object.entries(a.permissoes ?? {})) assert.match(perms, new RegExp(`^ {6}${k}: ${v}$`, 'm'), `${nome}: permissão ${k}`);
    if (a.oidc) assert.match(perms, /^ {6}id-token: write$/m, `${nome}: OIDC pede id-token`);
  }
});

test('interface e API usam a mesma aprovação e execução, com verificação da interface após publicar', () => {
  const { api, ci } = jobs(renderizarWorkflow(MODELO, { adaptador: lerAdaptador(null, 'cloud-run') }));
  assert.match(ci, /^ {4}uses: \.\/\.github\/workflows\/suite\.yml$/m);
  assert.match(api, /^ {4}needs: ci$/m);
  assert.match(api, /environment: producao/);
  assert.match(api, /needs\.ci\.result == 'success'/);
  assert.ok(api.includes("needs.ci.outputs.fora == '[]'"), 'o complemento não comprovado impede publicação');
  assert.match(api, /FORGE_ENTREGA_INTERFACE: .*vars\.VERCEL_PROJECT_ID != ''/);
  assert.match(api, /VERCEL_TOKEN: \$\{\{ secrets\.VERCEL_TOKEN \}\}/);
  const conferir = api.indexOf('run: node forge/entrega/aprovacao.mjs');
  assert.ok(conferir > 0 && conferir < api.indexOf('uses: google-github-actions/auth@'));
  assert.ok(conferir < api.indexOf('run: node forge/entrega/entrega.mjs'));
  const front = readFileSync(join(PERFIL_DIR, 'entrega', 'interface.sh'), 'utf8');
  assert.match(front, /vercel@\d+\.\d+\.\d+ /);
  assert.match(front, /deploy --prebuilt --prod[\s\S]*curl .*FORGE_ENTREGA_URL_INTERFACE/);
});

test('exige o commit selecionado em ambos os jobs, no ramo configurado e com a suíte local', () => {
  const a = lerAdaptador(null, 'cloud-run');
  for (const principal of ['main', 'trunk', 'release/2.x']) {
    const w = renderizarWorkflow(MODELO, { adaptador: a, principal, suite: '.github/workflows/testes.yaml' });
    for (const corpo of Object.values(jobs(w))) {
      assert.ok(corpo.includes("github.ref == 'refs/heads/" + principal + "'"));
      assert.match(corpo, /inputs\.sha == github\.sha/);
    }
    assert.ok(w.includes('uses: ./.github/workflows/testes.yaml'));
    assert.match(w, /ref: \$\{\{ github\.sha \}\}/);
  }
  assert.throws(() => renderizarWorkflow(MODELO, { adaptador: a, suite: 'externo/a@main' }));
});
