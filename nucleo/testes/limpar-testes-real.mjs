// Prova real do limpar-testes com o Docker (o teste «critério 1 e 2 reais» do projeto anterior #451, P14b). Não é um *.test.mjs: no PC o Docker é
// partilhado e não se toca nele (PLANO 6.1); corre-se à mão ou na CI que tem Docker (o perfil web-python-ts, P19).
//   node nucleo/testes/limpar-testes-real.mjs [--imagem <imagem local>]     (por omissão alpine:3; nunca faz pull)
// Arranca um projeto compose de nome único, limpa-o pelo limpar(), e confere: 0 contentores, 0 redes, e nenhum volume apareceu nem desapareceu.
// Sai 0 provado; 1 falhou; 2 sem Docker ou sem a imagem (não provado, nunca «limpo»).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { limpar } from '../motor/limpar-testes.mjs';

const i = process.argv.indexOf('--imagem');
const imagem = i >= 0 ? process.argv[i + 1] : 'alpine:3';
const dk = (...a) => spawnSync('docker', a, { encoding: 'utf8', windowsHide: true });
if (dk('image', 'inspect', imagem, '--format', '{{.Id}}').status !== 0) { console.log(`limpar-testes-real: NÃO PROVADO: sem Docker ou sem a imagem ${imagem} (não faço pull)`); process.exit(2); }

const prefixo = 'fv2real-teste-', slug = `z${process.pid}-${Date.now().toString(36)}`, projeto = prefixo + slug;
const dir = mkdtempSync(join(tmpdir(), 'limpar-real-'));
const compose = join(dir, 'compose.yml');
const subrede = `10.${200 + (process.pid % 50)}.${Date.now() % 256}.0/24`; // sub-rede explícita: o pool automático do Docker pode estar esgotado (é o próprio caso de origem)
writeFileSync(compose, `services:\n  banco-teste:\n    image: ${imagem}\n    container_name: ${projeto}\n    entrypoint: ["sleep", "600"]\nnetworks:\n  default:\n    ipam:\n      config:\n        - subnet: ${subrede}\n`);
const volumes = () => dk('volume', 'ls', '-q').stdout.split(/\r?\n/).filter(Boolean).sort().join(',');
const antes = volumes();
let codigo = 1;
try {
  const up = dk('compose', '-f', compose, '-p', projeto, 'up', '-d', '--no-build', '--pull', 'never');
  if (up.status !== 0) throw new Error(`compose up: ${up.stderr}`);
  const r = limpar(slug, { prefixo, compose });
  const restoC = dk('ps', '-a', '--filter', `name=${projeto}`, '--format', '{{.Names}}').stdout.trim();
  const restoR = dk('network', 'ls', '--filter', `name=${projeto}`, '--format', '{{.Name}}').stdout.trim();
  const falhas = [r.sobras.contentores.length || r.sobras.redes.length ? `sobras ${JSON.stringify(r.sobras)}` : '', restoC && `contentor ${restoC}`, restoR && `rede ${restoR}`, volumes() !== antes && 'os volumes mudaram'].filter(Boolean);
  console.log(falhas.length ? `limpar-testes-real: FALHOU: ${falhas.join('; ')}` : `limpar-testes-real: provado (${projeto}: 0 contentores, 0 redes, volumes intactos)`);
  codigo = falhas.length ? 1 : 0;
} catch (e) {
  console.log(`limpar-testes-real: FALHOU: ${e.message}`);
} finally {
  dk('rm', '-f', projeto); // só o contentor desta prova, caso o código sob prova falhe
  dk('network', 'rm', `${projeto}_default`);
  rmSync(dir, { recursive: true, force: true });
}
process.exit(codigo);
