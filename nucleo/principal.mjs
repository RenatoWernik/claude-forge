// Confere se um módulo ESM foi corrido diretamente como entrada do Node,
// mesmo quando o caminho de invocação atravessa uma junção ou um symlink.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function ehPrincipal(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const modulo = fileURLToPath(metaUrl);
  const alvo = resolve(argv1);
  if (modulo === alvo) return true;
  try {
    return realpathSync.native(modulo) === realpathSync.native(alvo);
  } catch {
    return false;
  }
}
