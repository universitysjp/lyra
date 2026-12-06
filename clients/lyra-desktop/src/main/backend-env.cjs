const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_REGISTRY = 'ghcr.io/universitysjp';
const DEFAULT_GATEWAY_PORT = 47822;
const PLACEHOLDER_RAG_KEY = 'local-embeddings-not-configured';

/** Creates a directory that only the current user can read. */
function ensurePrivateDir(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
}

/** Loads or generates the per-install secrets for the local backend stack. */
function loadSecrets(dataDir) {
  const file = path.join(dataDir, 'secrets.json');

  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));

      if (
        typeof parsed.postgresPassword === 'string' &&
        typeof parsed.rabbitPassword === 'string' &&
        typeof parsed.internalApiKey === 'string'
      ) {
        return { secrets: parsed, generated: false };
      }
    } catch {
      // Fall through and replace a corrupt secrets file.
    }
  }

  const secrets = {
    postgresPassword: crypto.randomBytes(24).toString('base64url'),
    rabbitPassword: crypto.randomBytes(24).toString('base64url'),
    internalApiKey: crypto.randomBytes(48).toString('base64url'),
  };

  fs.writeFileSync(file, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });

  return { secrets, generated: true };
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

const envLine = (key, value) => `${key}=${String(value).replace(/\r?\n/g, '')}`;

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
  DEFAULT_GATEWAY_PORT,
  DEFAULT_REGISTRY,
  PLACEHOLDER_RAG_KEY,
  ensureBackendEnv,
};
