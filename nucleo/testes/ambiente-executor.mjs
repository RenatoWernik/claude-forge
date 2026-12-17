// #615 (classe do #573, caso novo: dora-fecho-547) e #594 (classe «o teste lê o estado real da máquina»). Um teste que lança o executor real (mergeVerificado sem `executar` injetado, executa(), mv-ci,
// mv-retoma) lê o disco livre real da máquina (executor.mjs, saída 4 abaixo de MIN_DISCO_GB) e as vagas partilhadas da máquina (D-0108): numa máquina com pouco disco ou ocupada ficava vermelho sem
// nada ter mudado no código. Importar este ficheiro PRIMEIRO fixa, para o processo do teste (e os filhos que herdam o ambiente): disco «livre» de 500 GB (sempre, também quando a máquina o simula
// pequeno), uma pasta de vagas própria (SEMPRE: uma FORGE_VAGAS_DIR herdada é a das suítes reais da máquina) e nenhuma das variáveis que mudam o comportamento do executor ou do git que a máquina
// (o merge, uma suíte, um gancho do git) possa trazer. A checagem de que nenhum teste o esquece é ambiente-executor-615.test.mjs; a de que isto se cumpre é ambiente-isolado-594.test.mjs.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const n of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX', // um gancho do git ou um merge trazem o repositório deles: o repositório sintético do teste ficava o errado
  'FORGE_TESTE_MORTE_MOTOR', 'FORGE_TESTE_ENOSPC', 'FORGE_TESTE_ATRASO_FINAL_MS', // ganchos que só o próprio teste liga
  'FORGE_MODO_LOTE', 'FORGE_REPETIR', 'FORGE_RESPONSAVEL', 'E2E_RELATORIO']) delete process.env[n];
process.env.FORGE_TESTE_DISCO_LIVRE_GB = '500';
const vagas = mkdtempSync(join(tmpdir(), 'vagas-teste-'));
process.env.FORGE_VAGAS_DIR = vagas;
process.on('exit', () => { try { rmSync(vagas, { recursive: true, force: true }); } catch { /* já não existe */ } });
