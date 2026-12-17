// O `docker` falso dos testes do limpar-testes.mjs (porta do projeto anterior, P14b). Carrega-se por NODE_OPTIONS=--require numa cópia do node chamada
// docker (docker.exe no Windows), como o gh falso: o script corre `spawnSync('docker', ...)` a sério e responde-lhe isto, sem tocar no Docker da
// máquina. Regista cada chamada em $FAKE_DOCKER_LOG. `network ls` devolve as redes de $FAKE_DOCKER_REDES (uma por linha); qualquer outra chamada
// só fica registada (e os testes provam que não há nenhuma). Em qualquer outro node (o próprio script testado) não faz nada.
'use strict';
const fs = require('fs');
const path = require('path');
const exe = path.basename(process.execPath).toLowerCase();
if (exe === 'docker.exe' || exe === 'docker') {
  const args = [path.basename(process.argv[1] || ''), ...process.argv.slice(2)];
  fs.appendFileSync(process.env.FAKE_DOCKER_LOG, `${args.join(' ')}\n`);
  if (args[0] === 'network' && args[1] === 'ls') process.stdout.write(`${process.env.FAKE_DOCKER_REDES}\n`);
  process.exit(0);
}
