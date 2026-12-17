// Oráculo das fronteiras de importação (porta do fronteiras.test.mjs do projeto anterior; a regressão da C6 do projeto anterior era desta classe: um módulo de negócio a
// importar o executor e o cliente de escrita). As regras são as do teste (o modelo do perfil vem vazio); os nomes dos módulos são neutros.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PERFIL = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(PERFIL, 'fronteiras.py');
const corre = (raiz, ...extra) => spawnSync(process.env.FORGE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [SCRIPT, '--raiz', raiz, ...extra], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
const REGRAS = {
  versao: 1,
  regras: [
    { alvo: 'app.acoes.executores', permitidos: ['app/acoes/service.py'], permitidos_prefixo: ['app/acoes/executores/'], porque: 'só o serviço chama os executores', como_corrigir: 'mova a constante para app/acoes/regras.py e importe-a' },
    { alvo: 'app.clientes.escrita', permitidos: ['app/acoes/executores/externo.py'], porque: 'só o executor escreve fora', como_corrigir: 'leia a regra de app/clientes/regras.py' },
  ],
};

function arvore(ficheiros, { backend = 'backend' } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'fronteiras-'));
  writeFileSync(join(d, 'fronteiras.json'), JSON.stringify(REGRAS));
  mkdirSync(join(d, backend, 'app'), { recursive: true });
  for (const [f, src] of Object.entries(ficheiros)) {
    const p = join(d, backend, f);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, src);
  }
  return d;
}

test('o modelo do perfil (sem regras) passa num backend qualquer', () => {
  const d = arvore({ 'app/a.py': 'import os\n' });
  try {
    const r = corre(d);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /fronteiras: ok \(0 regras\)/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a forma da regressão (negócio a importar o executor e o cliente de escrita) é apanhada, com o porquê e como corrigir', () => {
  const d = arvore({
    'app/acoes/service.py': 'from app.acoes.executores import externo\n',
    'app/acoes/executores/externo.py': 'from app.clientes import escrita\n',
    'app/clientes/escrita.py': '',
    'app/negocios/perfil.py': 'from app.acoes.executores.externo import Executor\nfrom app.clientes.escrita import Cliente\n',
  });
  try {
    const r = corre(d, '--regras', join(d, 'fronteiras.json'));
    assert.equal(r.status, 5, r.stdout + r.stderr);
    assert.match(r.stdout, /app\/negocios\/perfil\.py:1 importa app\.acoes\.executores/);
    assert.match(r.stdout, /app\/negocios\/perfil\.py:2 importa app\.clientes\.escrita/);
    assert.match(r.stdout, /Como corrigir: .*regras\.py/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('import relativo e importlib também contam', () => {
  const d = arvore({
    'app/acoes/service.py': '', 'app/acoes/outro.py': 'from .executores import externo\n',
    'app/negocios/dinamico.py': "import importlib\nimportlib.import_module('app.clientes.escrita')\n",
  });
  try {
    const r = corre(d, '--regras', join(d, 'fronteiras.json'));
    assert.equal(r.status, 5);
    assert.match(r.stdout, /app\/acoes\/outro\.py:1/);
    assert.match(r.stdout, /app\/negocios\/dinamico\.py:2/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('um módulo neutro pode ser importado por qualquer um; --backend muda a pasta; sem a pasta, saída 2', () => {
  const d = arvore({ 'app/negocios/perfil.py': 'from app.clientes.regras import LIMITE\n' }, { backend: 'api' });
  try {
    assert.equal(corre(d, '--regras', join(d, 'fronteiras.json'), '--backend', 'api').status, 0);
    assert.equal(corre(d, '--regras', join(d, 'fronteiras.json')).status, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
