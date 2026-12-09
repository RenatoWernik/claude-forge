// O estado de um repositório para os oráculos «nada mudou» (issues #12 e #14): { chave: valor }.
// - A árvore de trabalho SEM o .git da raiz, byte a byte (sha256 por ficheiro).
// - O SIGNIFICADO do estado do git, nunca os bytes do .git, que o próprio git reescreve sozinho (o índice com stat novo, COMMIT_EDITMSG,
//   objects/maintenance.lock da manutenção automática, refs e objetos empacotados pelo gc, info/refs, hooks/*.sample): o HEAD, cada ref
//   (for-each-ref), cada chave da configuração local, cada hook ativo (sem .sample), o conteúdo do índice (ls-files -s) e os ficheiros de
//   info/ que mudam o comportamento (exclude, attributes, sparse-checkout).
// As chaves do git ficam sob «.git/» (nenhum ficheiro da árvore de trabalho começa assim, porque o .git da raiz fica de fora).
// As chamadas ao git só leem (GIT_OPTIONAL_LOCKS=0: nem o refresh oportunista do índice) e ignoram um GIT_DIR herdado (de um hook, p. ex.).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|COMMON_DIR|NAMESPACE)$/i.test(k))), GIT_OPTIONAL_LOCKS: '0' };
const INFO = ['exclude', 'attributes', 'sparse-checkout'];

export function arvore(dir) {
  const out = {};
  const andar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (d === dir && e.name === '.git') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) andar(p);
      else out[relative(dir, p).split('\\').join('/')] = sha(readFileSync(p));
    }
  };
  andar(dir);
  if (existsSync(join(dir, '.git'))) Object.assign(out, estadoGit(dir));
  return out;
}

function estadoGit(dir) {
  const git = (args, falhaOk = false) => {
    const r = spawnSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
    if (r.status !== 0 && !falhaOk) throw new Error(`arvore-repo: git ${args.join(' ')} saiu ${r.status}: ${r.stderr}`);
    return r.status === 0 ? r.stdout : null;
  };
  const out = {};
  // HEAD: o ramo para onde aponta (ou destacado) e o commit (ou nenhum, num repositório sem commits)
  out['.git/HEAD'] = `${git(['symbolic-ref', '-q', 'HEAD'], true)?.trim() ?? '(destacado)'} ${git(['rev-parse', '-q', '--verify', 'HEAD'], true)?.trim() ?? '(sem commits)'}`;
  for (const l of git(['for-each-ref', '--format=%(refname) %(objectname)']).split('\n').filter(Boolean)) {
    const i = l.lastIndexOf(' ');
    out[`.git/${l.slice(0, i)}`] = l.slice(i + 1);
  }
  // config --list -z: «chave\nvalor\0»; uma chave com vários valores junta-os por ordem
  for (const e of git(['config', '--list', '--local', '-z']).split('\0').filter(Boolean)) {
    const i = e.indexOf('\n');
    const [k, v] = i < 0 ? [e, ''] : [e.slice(0, i), e.slice(i + 1)];
    const c = `.git/config/${k}`;
    out[c] = c in out ? `${out[c]}\0${v}` : v;
  }
  out['.git/index'] = sha(git(['ls-files', '-s', '-z']));
  const comum = resolve(dir, git(['rev-parse', '--git-common-dir']).trim());
  const hooks = join(comum, 'hooks');
  if (existsSync(hooks)) for (const h of readdirSync(hooks, { withFileTypes: true })) if (!h.isDirectory() && !h.name.endsWith('.sample')) out[`.git/hooks/${h.name}`] = sha(readFileSync(join(hooks, h.name)));
  for (const f of INFO) if (existsSync(join(comum, 'info', f))) out[`.git/info/${f}`] = sha(readFileSync(join(comum, 'info', f)));
  return out;
}
