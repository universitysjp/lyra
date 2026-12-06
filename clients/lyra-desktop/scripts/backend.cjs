#!/usr/bin/env node
/* Developer CLI for the same compose stack the Electron app manages. */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { DEFAULT_GATEWAY_PORT, ensureBackendEnv } = require('../src/main/backend-env.cjs');

const appRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appRoot, '..', '..');
const dataDir = path.join(appRoot, '.backend');
const composeFile = path.join(appRoot, 'backend', 'docker-compose.yml');
const buildFile = path.join(appRoot, 'backend', 'docker-compose.build.yml');
const postgresInitPath = path.join(repoRoot, 'infra', 'postgres', 'init-databases.sh');

const command = process.argv[2] ?? 'up';
const port = Number(process.env.LYRA_GATEWAY_PORT ?? DEFAULT_GATEWAY_PORT);

const environment = ensureBackendEnv({
  dataDir,
  imageTag: process.env.LYRA_IMAGE_TAG ?? 'dev',
  gatewayPort: port,
  ragApiKey: process.env.LYRA_RAG_API_KEY,
  postgresInitPath,
  registry: process.env.LYRA_REGISTRY ?? require('../package.json').lyra.registry,
});

if (!fs.existsSync(composeFile)) {
  console.error(`Compose file not found: ${composeFile}`);
  process.exit(1);
}

const composeArgs = [
  'compose',
  '--env-file',
  environment.envFile,
  '-f',
  composeFile,
  '-f',
  buildFile,
  '-p',
  'lyra-desktop',
];

function run(args, { interactive = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [...composeArgs, ...args], {
      stdio: interactive ? 'inherit' : ['ignore', 'inherit', 'inherit'],
      env: process.env,
      windowsHide: true,
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`docker compose ${args.join(' ')} exited with code ${code}`));
    });
  });
}

async function main() {
  switch (command) {
    case 'up':
      await run(['build']);
      await run(['up', '-d', '--remove-orphans']);
      console.log('\nLocal backend ready at http://127.0.0.1:' + port);
      console.log('Compose environment:', environment.envFile);
      break;
    case 'down':
      await run(['down']);
      break;
    case 'build':
      await run(['build']);
      break;
    case 'logs':
      await run(['logs', '--no-color', '--tail', '200'], { interactive: true });
      break;
    case 'status':
      await run(['ps']);
      break;
    default:
      console.error('Usage: node scripts/backend.cjs [up|down|build|logs|status]');
      process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
