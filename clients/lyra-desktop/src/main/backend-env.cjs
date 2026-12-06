const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_REGISTRY = 'ghcr.io/universitysjp';
const DEFAULT_GATEWAY_PORT = 47822;
// One store for the app and the development CLI, so both use the same
// credentials against the same Docker volumes.
const DEFAULT_DATA_DIR = path.join(os.homedir(), '.lyra', 'backend');
const PLACEHOLDER_RAG_KEY = 'local-embeddings-not-configured';

/** Creates a directory that only the current user can read. */
function ensurePrivateDir(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

/** Loads or generates the per-install secrets for the local backend stack. */
function loadSecrets(dataDir) {
  const file = path.join(dataDir, 'secrets.json');

  if (!fs.existsSync(file)) {
    const secrets = {
      postgresPassword: crypto.randomBytes(24).toString('base64url'),
      rabbitPassword: crypto.randomBytes(24).toString('base64url'),
      internalApiKey: crypto.randomBytes(48).toString('base64url'),
    };

    fs.writeFileSync(file, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });

    return { secrets, generated: true };
  }

  let parsed;

  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    parsed = null;
  }

  if (
    !parsed ||
    typeof parsed.postgresPassword !== 'string' ||
    typeof parsed.rabbitPassword !== 'string' ||
    typeof parsed.internalApiKey !== 'string'
  ) {
    throw new Error(
      `The local backend secrets file is damaged: ${file}. Restore it, or move it aside and remove the local Docker volumes before starting fresh.`,
    );
  }

  return { secrets: parsed, generated: false };
}

/** A stable RSA key so access tokens survive an Identity container restart. */
function ensureSigningKey(keyPath) {
  if (fs.existsSync(keyPath)) {
    return false;
  }

  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  fs.writeFileSync(keyPath, privateKey, { mode: 0o600 });

  return true;
}

// Compose env-file values are interpolated and treat an unquoted " #" as a comment.
// Double quotes keep spaces/hashes literal; $ prevents $-interpolation.
const envLine = (key, value) =>
  `${key}="${String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '$$$$')
    .replace(/\r?\n/g, '\\n')}"`;

/**
 * Writes the compose interpolation file used by both Electron and the dev CLI.
 * Secrets are kept in secrets.json so restarting the app never changes credentials.
 */
function ensureBackendEnv({
  dataDir,
  imageTag,
  gatewayPort = DEFAULT_GATEWAY_PORT,
  ragApiKey,
  postgresInitPath,
  registry = DEFAULT_REGISTRY,
}) {
  ensurePrivateDir(dataDir);

  const { secrets, generated: generatedSecrets } = loadSecrets(dataDir);
  const keyPath = path.resolve(path.join(dataDir, 'identity-signing.pem'));
  const generatedSigningKey = ensureSigningKey(keyPath);
  const envFile = path.join(dataDir, 'backend.env');

  const values = {
    POSTGRES_USER: 'lyra',
    POSTGRES_PASSWORD: secrets.postgresPassword,
    RABBITMQ_DEFAULT_USER: 'lyra',
    RABBITMQ_DEFAULT_PASS: secrets.rabbitPassword,
    LYRA_INTERNAL_API_KEY: secrets.internalApiKey,
    LYRA_RAG_API_KEY: ragApiKey || PLACEHOLDER_RAG_KEY,
    LYRA_IMAGE_TAG: imageTag,
    LYRA_REGISTRY: registry,
    LYRA_GATEWAY_PORT: gatewayPort,
    LYRA_POSTGRES_INIT_PATH: path.resolve(postgresInitPath),
    LYRA_IDENTITY_KEY_PATH: keyPath,
  };

  fs.writeFileSync(
    envFile,
    `${Object.entries(values)
      .map(([key, value]) => envLine(key, value))
      .join('\n')}\n`,
    { mode: 0o600 },
  );

  return {
    envFile,
    keyPath,
    gatewayPort,
    generatedSecrets,
    generatedSigningKey,
    hasRealRagKey: Boolean(ragApiKey),
  };
}

module.exports = {
  DEFAULT_DATA_DIR,
  DEFAULT_GATEWAY_PORT,
  DEFAULT_REGISTRY,
  PLACEHOLDER_RAG_KEY,
  ensureBackendEnv,
};
