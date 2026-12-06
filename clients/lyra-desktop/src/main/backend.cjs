const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const { DEFAULT_DATA_DIR, DEFAULT_GATEWAY_PORT, ensureBackendEnv } = require('./backend-env.cjs');

const REMOTE_GATEWAY = process.env.LYRA_GATEWAY_URL ?? 'http://localhost:5000';
const PROJECT_NAME = 'lyra-desktop';
const START_TIMEOUT_MS = 180_000;

let status = {
  state: 'stopped',
  enabled: false,
  keepRunning: false,
  hasContainers: false,
  port: DEFAULT_GATEWAY_PORT,
  gatewayUrl: null,
  message: null,
  error: null,
  desktopVersion: app.getVersion(),
  backendImageTag: imageTag(),
};
let operation = null;
let composeCommandPromise = null;

function dataDir() {
  return process.env.LYRA_BACKEND_DATA_DIR
    ? path.resolve(process.env.LYRA_BACKEND_DATA_DIR)
    : DEFAULT_DATA_DIR;
}

function configPath() {
  return path.join(dataDir(), 'backend.json');
}

function readConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));

    return {
      enabled: Boolean(parsed.enabled),
      keepRunning: Boolean(parsed.keepRunning),
      port: Number.isInteger(parsed.port) ? parsed.port : DEFAULT_GATEWAY_PORT,
    };
  } catch {
    return { enabled: false, keepRunning: false, port: DEFAULT_GATEWAY_PORT };
  }
}

function writeConfig(config) {
  fs.mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(configPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function composeFile() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'docker-compose.yml')
    : path.join(app.getAppPath(), 'backend', 'docker-compose.yml');
}

function buildComposeFile() {
  return app.isPackaged
    ? null
    : path.join(app.getAppPath(), 'backend', 'docker-compose.build.yml');
}

function postgresInitPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'postgres', 'init-databases.sh')
    : path.resolve(app.getAppPath(), '..', '..', 'infra', 'postgres', 'init-databases.sh');
}

function imageTag() {
  return process.env.LYRA_IMAGE_TAG ?? (app.isPackaged ? app.getVersion() : 'dev');
}

function registry() {
  const pkg = require('../../package.json');

  return process.env.LYRA_REGISTRY ?? pkg.lyra?.registry ?? 'ghcr.io/universitysjp';
}

function setStatus(next) {
  status = { ...status, ...next };

  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('lyra:backend:status', status);
  }

  return status;
}

function getStatus() {
  return { ...status };
}

function run(command, args, { timeoutMs, onOutput } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timer;

    // Decode streams, not chunks: a UTF-8 character can span two chunks.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    const forward = (chunk) => {
      const text = String(chunk);
      stdout = (stdout + text).slice(-16_384);

      if (onOutput) {
        onOutput(text);
      }
    };

    child.stdout.on('data', forward);
    child.stderr.on('data', (chunk) => {
      const text = String(chunk);
      stderr = (stderr + text).slice(-16_384);

      if (onOutput) {
        onOutput(text);
      }
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      clearTimeout(timer);

      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      const detail = (stderr || stdout).trim().split('\n').slice(-6).join('\n');
      const error = new Error(detail || `${command} exited with code ${code}`);
      error.code = code;
      reject(error);
    });

    if (timeoutMs) {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        const error = new Error(`${command} timed out`);
        error.code = 'ETIMEDOUT';
        reject(error);
      }, timeoutMs);
    }
  });
}

async function composeCommand() {
  if (composeCommandPromise) {
    return composeCommandPromise;
  }

  const detection = (async () => {
    try {
      await run('docker', ['compose', 'version'], { timeoutMs: 10_000 });
      return { command: 'docker', prefix: ['compose'] };
    } catch {
      try {
        await run('docker-compose', ['version'], { timeoutMs: 10_000 });
        return { command: 'docker-compose', prefix: [] };
      } catch {
        throw new Error('Docker Compose is not installed. Install Docker Desktop and try again.');
      }
    }
  })();

  composeCommandPromise = detection;

  try {
    return await detection;
  } catch (error) {
    // Let a later Start retry after the user installs Compose.
    composeCommandPromise = null;
    throw error;
  }
}

async function assertDockerRunning() {
  try {
    await run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 15_000 });
  } catch {
    throw new Error(
      'Docker is not running. Start Docker Desktop, wait for it to finish starting, then try again.',
    );
  }
}

async function ensureEnvironment({ port }) {
  const paths = {
    dataDir: dataDir(),
    imageTag: imageTag(),
    gatewayPort: port,
    ragApiKey: process.env.LYRA_RAG_API_KEY,
    postgresInitPath: postgresInitPath(),
    registry: registry(),
  };

  if (!fs.existsSync(paths.postgresInitPath)) {
    throw new Error(`The database init script is missing: ${paths.postgresInitPath}`);
  }

  return ensureBackendEnv(paths);
}

async function compose(args, { envFile, includeBuildOverride = false, onOutput } = {}) {
  const { command, prefix } = await composeCommand();
  const argsPrefix = ['--env-file', envFile, '-f', composeFile()];
  const buildFile = buildComposeFile();

  if (includeBuildOverride && buildFile) {
    argsPrefix.push('-f', buildFile);
  }

  return run(
    command,
    [...prefix, ...argsPrefix, '-p', PROJECT_NAME, ...args],
    { onOutput },
  );
}

function probeGateway(port, timeoutMs = 2_000) {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    fetch(`http://127.0.0.1:${port}/health/ready`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        resolve(response.ok && body?.status === 'ready');
      })
      .catch(() => resolve(false))
      .finally(() => clearTimeout(timer));
  });
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function findFreePort(start, attempts = 25) {
  for (let candidate = start; candidate < start + attempts; candidate += 1) {
    if (await canListen(candidate)) {
      return candidate;
    }
  }

  throw new Error(`No free loopback port between ${start} and ${start + attempts}.`);
}

async function waitForGateway(port) {
  const deadline = Date.now() + START_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await probeGateway(port)) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }

  throw new Error('The backend did not become ready in time. Open Docker Desktop and check its logs.');
}

function activate(port) {
  const gatewayUrl = `http://127.0.0.1:${port}`;
  process.env.LYRA_GATEWAY_URL = gatewayUrl;

  return setStatus({
    state: 'running',
    hasContainers: true,
    port,
    gatewayUrl,
    message: null,
    error: null,
  });
}

function shouldPull() {
  return app.isPackaged && process.env.LYRA_BACKEND_PULL !== '0';
}

/** True when the running gateway container uses the image this app expects. */
async function gatewayImageMatches(envFile) {
  try {
    const { stdout } = await compose(['ps', '--format', 'json', 'gateway'], { envFile });
    const rows = stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const parsed = JSON.parse(line);

          return Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          return [];
        }
      });
    const expected = `${registry()}/lyra-gateway:${imageTag()}`;

    return rows.some((row) => row.Image === expected);
  } catch {
    return false;
  }
}

async function start() {
  if (operation) {
    return operation;
  }

  operation = (async () => {
    const config = readConfig();
    setStatus({
      state: 'starting',
      enabled: config.enabled,
      message: 'Checking Docker…',
      error: null,
    });

    try {
      await assertDockerRunning();

      const initialEnvironment = await ensureEnvironment({ port: config.port });

      // A stack can survive an Electron restart. Reuse it only when its gateway
      // still runs the image this desktop version expects.
      if (
        (await probeGateway(config.port)) &&
        (await gatewayImageMatches(initialEnvironment.envFile))
      ) {
        return activate(config.port);
      }

      const port = await findFreePort(config.port);
      // Re-read before writing: Settings can change preferences while Docker starts.
      const stored = readConfig();
      stored.port = port;
      writeConfig(stored);

      const environment = await ensureEnvironment({ port });
      const output = (chunk) => {
        const line = chunk.trim().split('\n').filter(Boolean).at(-1);

        if (line) {
          setStatus({ state: 'starting', message: line.slice(0, 180) });
        }
      };

      if (shouldPull()) {
        setStatus({ state: 'starting', message: 'Pulling backend images…' });
        await compose(['pull'], { envFile: environment.envFile, onOutput: output });
      }

      setStatus({ state: 'starting', message: 'Starting backend containers…' });
      // Source checkouts build their :dev images here; packaged apps use the
      // versioned images pulled above.
      const upArgs = ['up', '-d', '--remove-orphans'];
      const includeBuildOverride = !app.isPackaged;

      if (includeBuildOverride) {
        upArgs.push('--build');
      }

      setStatus({ hasContainers: true });
      await compose(upArgs, {
        envFile: environment.envFile,
        includeBuildOverride,
        onOutput: output,
      });

      setStatus({ state: 'starting', message: 'Waiting for the gateway…' });
      await waitForGateway(port);

      return activate(port);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      return setStatus({ state: 'error', message, error: message });
    } finally {
      operation = null;
    }
  })();

  return operation;
}
async function stop() {
  const config = readConfig();

  if (operation) {
    await operation;
  }

  operation = (async () => {
    setStatus({ state: 'starting', message: 'Stopping backend containers…' });

    try {
      const environment = await ensureEnvironment({ port: config.port });
      await compose(['down'], { envFile: environment.envFile });

      process.env.LYRA_GATEWAY_URL = REMOTE_GATEWAY;

      return setStatus({
        state: 'stopped',
        hasContainers: false,
        gatewayUrl: null,
        message: null,
        error: null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      return setStatus({ state: 'error', message, error: message });
    } finally {
      operation = null;
    }
  })();

  return operation;
}

async function setEnabled(enabled) {
  const config = readConfig();
  config.enabled = Boolean(enabled);
  writeConfig(config);

  if (enabled && status.state !== 'running' && status.state !== 'starting') {
    return start();
  }

  return setStatus({ enabled: Boolean(enabled) });
}

async function setKeepRunning(keepRunning) {
  const config = readConfig();
  config.keepRunning = Boolean(keepRunning);
  writeConfig(config);

  return setStatus({ keepRunning: Boolean(keepRunning) });
}

async function startIfEnabled() {
  const config = readConfig();
  status.enabled = config.enabled;
  status.keepRunning = config.keepRunning;

  if (config.enabled) {
    await start();
  }
}

function registerBackendIpc() {
  ipcMain.handle('lyra:backend:status', () => getStatus());
  ipcMain.handle('lyra:backend:start', () => start());
  ipcMain.handle('lyra:backend:stop', () => stop());
  ipcMain.handle('lyra:backend:set-enabled', (_event, enabled) => setEnabled(enabled));
  ipcMain.handle('lyra:backend:set-keep-running', (_event, keepRunning) =>
    setKeepRunning(keepRunning),
  );
}

module.exports = {
  getStatus,
  registerBackendIpc,
  setEnabled,
  setKeepRunning,
  start,
  startIfEnabled,
  stop,
};
