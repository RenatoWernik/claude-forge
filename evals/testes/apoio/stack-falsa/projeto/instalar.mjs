// a instalação da stack falsa: nada a instalar; com FALSA_GERAR_LOCK=1 cria um lockfile novo (como um gestor de pacotes sem o lockfile versionado)
import { existsSync, writeFileSync } from 'node:fs';

if (process.env.FALSA_GERAR_LOCK === '1' && !existsSync('falsa.lock')) writeFileSync('falsa.lock', 'versao 1\n');
console.log('instalar: feito');
