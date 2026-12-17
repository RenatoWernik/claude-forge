// Disco livre (P04; as duas funções que o executor do projeto anterior importava do preflight-testes.mjs em versão anterior). O preflight do núcleo (P14a,
// forge/motor/preflight.mjs) importa daqui. Sem espaço não se lança nada: um motor morto por ENOSPC dava «NOVA FALHA» numa corrida inválida (projeto anterior #482).
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { lerPerfil } from '../perfil.mjs';

// o mínimo padrão para arrancar uma corrida: 2 h ao pior ritmo medido no projeto anterior (~12 GB/h) com folga
export const MIN_DISCO_GB = 30;

// P14a: o mínimo vem de FORGE_MIN_DISCO_GB, senão do perfil do responsável (`recursos.min_disco_gb`), senão MIN_DISCO_GB. O executor e o preflight usam
// o mesmo: um preflight verde nunca deixa o executor recusar a seguir. Um perfil ilegível não muda o mínimo (o executor não pára por isso).
export function minDiscoGB({ env = process.env } = {}) {
  if (Number(env.FORGE_MIN_DISCO_GB) > 0) return Number(env.FORGE_MIN_DISCO_GB);
  try {
    const v = lerPerfil({ env, home: (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir() }).perfil.recursos?.min_disco_gb;
    if (typeof v === 'number' && v >= 0) return v;
  } catch { /* perfil ilegível: o padrão */ }
  return MIN_DISCO_GB;
}

// GB livres no disco de `dir`, ou null se não se consegue medir (sem medida não há prova de falta de disco). Os testes injetam o valor.
export function discoLivreGB(dir) {
  if (process.env.FORGE_TESTE_DISCO_LIVRE_GB !== undefined) return Number(process.env.FORGE_TESTE_DISCO_LIVRE_GB);
  try {
    const f = statfsSync(dir);
    return (f.bavail * f.bsize) / 1024 ** 3;
  } catch {
    return null;
  }
}
