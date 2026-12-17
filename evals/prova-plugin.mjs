// Prova da instalação pelo plugin (P25, critério 1; forma de ref:addyosmani__agent-skills/.github/workflows/test-plugin-install.yml).
// Numa pasta de configuração do Claude Code temporária (CLAUDE_CONFIG_DIR; a do utilizador nunca se toca): `claude plugin validate`,
// `claude plugin marketplace add <este repositório>`, `claude plugin install forge@forge --scope user`, e o installPath pelo
// `claude plugin list --json` (tem de ficar dentro da pasta temporária). Depois, a partir da CÓPIA INSTALADA, numa pasta nova:
// `forge init <pasta> --nome prova --sim` (ADR-0020 / PLANO §6.4: a proposta do detetor aceite) e `forge doctor <pasta>`.
// Corre no job instalacao-* do forge.yml, com o Claude Code de versão fixada.
//
//   node evals/prova-plugin.mjs [--pasta <pasta nova>] [--manter]
//
// Saída: 0 tudo passou; 1 um passo falhou (o passo e a saída dele no stderr); 2 uso errado.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claude } from './claude.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
class Falhou extends Error {}

export function provar({ pasta, manter = false, env = process.env, escrever = (t) => process.stdout.write(t) } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'forge-plugin-'));
  const conf = join(base, 'claude');
  const home = join(base, 'home'); // o forge init/doctor sem o perfil do responsável de quem corre: o neutro
  mkdirSync(conf);
  mkdirSync(home);
  const projeto = resolve(pasta ?? join(base, 'projeto'));
  const envClaude = { ...env, CLAUDE_CONFIG_DIR: conf };
  const passo = (nome, x) => {
    if (x.error || x.status !== 0) throw new Falhou(`${nome} saiu com ${x.error ? x.error.message : x.status}\n${`${x.stdout ?? ''}${x.stderr ?? ''}`.trim()}`);
    escrever(`ok ${nome} (saída 0)\n`);
    return x;
  };
  try {
    passo('plugin validate', claude(['plugin', 'validate', RAIZ], { env: envClaude }));
    passo('plugin marketplace add', claude(['plugin', 'marketplace', 'add', RAIZ], { env: envClaude }));
    passo('plugin install', claude(['plugin', 'install', 'forge@forge', '--scope', 'user'], { env: envClaude }));
    const lista = JSON.parse(passo('plugin list', claude(['plugin', 'list', '--json'], { env: envClaude })).stdout);
    const forge = lista.find((p) => p.id === 'forge@forge');
    if (!forge?.installPath) throw new Falhou(`forge@forge não está na lista dos plugins instalados (${lista.map((p) => p.id).join(', ') || 'vazia'})`);
    const real = (p) => (existsSync(p) ? realpathSync.native(p) : resolve(p)); // nomes curtos 8.3 do Windows e ligações simbólicas no tmp
    const r = relative(real(conf), real(forge.installPath));
    if (!r || r.startsWith('..') || isAbsolute(r)) throw new Falhou(`a cópia instalada (${forge.installPath}) ficou fora da pasta de configuração temporária (${conf})`);
    escrever(`instalado em ${forge.installPath}\n`);
    const cli = join(forge.installPath, 'bin', 'forge.mjs');
    if (!existsSync(cli)) throw new Falhou(`a cópia instalada não tem bin/forge.mjs (${cli})`);
    const envForge = { ...env, HOME: home, USERPROFILE: home };
    delete envForge.FORGE_RESPONSAVEL;
    const node = (args) => spawnSync(process.execPath, [cli, ...args], { env: envForge, encoding: 'utf8', windowsHide: true });
    escrever(passo('init --sim', node(['init', projeto, '--nome', 'prova', '--sim'])).stdout);
    escrever(passo('doctor', node(['doctor', projeto])).stdout);
    return 0;
  } finally {
    if (!manter) rmSync(base, { recursive: true, force: true });
  }
}

export function main(argv, { erro = (t) => process.stderr.write(t), ...opcoes } = {}) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--pasta' && argv[i + 1]) o.pasta = argv[++i];
    else if (argv[i] === '--manter') o.manter = true;
    else {
      erro(`uso: node evals/prova-plugin.mjs [--pasta <pasta nova>] [--manter] (argumento desconhecido: ${argv[i]})\n`);
      return 2;
    }
  }
  try {
    return provar({ ...o, ...opcoes });
  } catch (e) {
    if (!(e instanceof Falhou)) throw e;
    erro(`FALHOU ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
