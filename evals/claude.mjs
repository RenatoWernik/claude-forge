// Como os evals chamam o Claude Code (P25). FORGE_CLAUDE = uma lista JSON [executável, ...argumentos iniciais] (os testes passam o
// falso: [node, apoio/claude-falso.mjs]); sem ela, `claude` do PATH. No Windows o `claude` do npm é um .cmd, que só arranca por uma
// shell: os argumentos com espaços vão entre aspas. O texto grande (o pedido do modo com modelo) vai sempre pelo stdin.
import { spawnSync } from 'node:child_process';

export function claude(args, { env = process.env, input, cwd } = {}) {
  const [cmd, ...pre] = env.FORGE_CLAUDE ? JSON.parse(env.FORGE_CLAUDE) : ['claude'];
  const shell = process.platform === 'win32' && !/[\\/]/.test(cmd);
  const todos = [...pre, ...args].map((a) => (shell && /[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a));
  return spawnSync(cmd, todos, { env, input, cwd, shell, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
}
