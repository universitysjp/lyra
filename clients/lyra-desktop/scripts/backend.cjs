#!/usr/bin/env node
/* Developer CLI for the same compose stack the Electron app manages. */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const {
  DEFAULT_DATA_DIR,
  DEFAULT_GATEWAY_PORT,
  ensureBackendEnv,
} = require('../src/main/backend-env.cjs');

const appRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appRoot, '..', '..');
const dataDir = process.env.LYRA_BACKEND_DATA_DIR
  ? path.resolve(process.env.LYRA_BACKEND_DATA_DIR)
  : DEFAULT_DATA_DIR;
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
  // Same project and credential store as the desktop app.
  '-p',
  'lyra-desktop',
];

function gatewayReady(port) {
  return new Promise((resolve) => {
    const request = http.get(`http://127.0.0.1:${port}/health/ready`, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });

    request.setTimeout(2_000, () => {
      request.destroy();
      resolve(false);
    });
    request.on('error', () => resolve(false));
  });
}

async function waitForGateway(port, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await gatewayReady(port)) {
      return true;
    }

    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }

  return false;
}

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

      if (await waitForGateway(port)) {
        console.log('\nLocal backend ready at http://127.0.0.1:' + port);
      } else {
        console.error('\nContainers started, but the gateway is not ready yet.');
        process.exitCode = 1;
      }

      console.log('Compose environment:', environment.envFile);
      break;
    case 'down':
      await run(['down']);
      break;
    case 'build':
      await run(['build']);
      break;
    case 'logs':
      await run(['logs', '--follow', '--no-color', '--tail', '200'], { interactive: true });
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
