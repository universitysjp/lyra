import { hasUsableToken, type Session, type SessionStore } from './session';
import type { AuthResponse } from '../types/lyra';

/** RFC 9110 problem details as emitted by the Lyra exception middleware. */
export interface ProblemDetails {
  type?: string;
  title?: string;
  detail?: string;
  status?: number;
  errors?: Record<string, string[]>;
}

export interface ValidationIssue {
  field: 'email' | 'password' | 'general';
  message: string;
}

const STATUS_MESSAGES: Record<number, string> = {
  400: 'The request was rejected. Check the highlighted fields.',
  401: 'You are not signed in.',
  403: 'You are not allowed to do that.',
  404: 'Not found.',
  409: 'That resource already exists.',
  423: 'Too many failed attempts. Try again in 15 minutes.',
  429: 'Too many attempts. Wait a moment and try again.',
  500: 'The backend failed to handle the request.',
  502: 'The gateway could not reach the service.',
  503: 'The backend is unavailable.',
};

const fieldForIdentityCode = (code: string): ValidationIssue['field'] => {
  switch (code) {
    case 'DuplicateEmail':
    case 'DuplicateUserName':
    case 'InvalidEmail':
      return 'email';
    case 'PasswordTooShort':
    case 'PasswordRequiresDigit':
    case 'PasswordRequiresLower':
    case 'PasswordRequiresUpper':
    case 'PasswordRequiresNonAlphanumeric':
    case 'PasswordRequiresUniqueChars':
    case 'PasswordMismatch':
      return 'password';
    default:
      return 'general';
  }
};

const friendlyIdentityMessage = (code: string, description: string): string => {
  switch (code) {
    case 'DuplicateEmail':
    case 'DuplicateUserName':
      return 'An account with this email already exists. Sign in instead.';
    case 'InvalidEmail':
      return 'Enter a valid email address.';
    case 'PasswordTooShort':
      return 'Use at least 8 characters.';
    case 'PasswordRequiresDigit':
      return 'Add at least one number.';
    case 'PasswordRequiresLower':
      return 'Add at least one lowercase letter.';
    case 'PasswordRequiresUpper':
      return 'Add at least one uppercase letter.';
    case 'PasswordRequiresNonAlphanumeric':
      return 'Add at least one symbol.';
    case 'PasswordMismatch':
      return 'The passwords do not match.';
    default:
      return description.trim() || 'Check this value.';
  }
};

const normalizeField = (key: string): ValidationIssue['field'] => {
  const normalized = key.trim().toLowerCase();

  if (normalized === 'email' || normalized.endsWith('email')) {
    return 'email';
  }

  if (normalized === 'password' || normalized.includes('password')) {
    return 'password';
  }

  return 'general';
};

const parseValidationIssues = (payload: unknown): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];

  if (Array.isArray(payload)) {
    for (const item of payload) {
      if (!item || typeof item !== 'object') {
        continue;
      }

      const record = item as { code?: unknown; description?: unknown };
      const code = typeof record.code === 'string' ? record.code : '';
      const description = typeof record.description === 'string' ? record.description : '';

      if (!description.trim()) {
        continue;
      }

      issues.push({
        field: fieldForIdentityCode(code),
        message: friendlyIdentityMessage(code, description),
      });
    }
  } else if (payload && typeof payload === 'object' && 'errors' in payload) {
    const errors = (payload as { errors?: unknown }).errors;

    if (errors && typeof errors === 'object') {
      for (const [key, value] of Object.entries(errors as Record<string, unknown>)) {
        const messages = Array.isArray(value) ? value : [value];

        for (const message of messages) {
          if (typeof message === 'string' && message.trim()) {
            issues.push({
              field: normalizeField(key),
              message: friendlyIdentityMessage('', message),
            });
          }
        }
      }
    }
  }

  const seen = new Set<string>();

  return issues.filter((issue) => {
    const key = `${issue.field}:${issue.message}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
};

const isProblemDetails = (value: unknown): value is ProblemDetails =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export class ApiError extends Error {
  readonly status: number;
  readonly title?: string;
  readonly detail?: string;
  readonly validationIssues: ValidationIssue[];

  constructor(
    status: number,
    message: string,
    problem?: ProblemDetails,
    validationIssues: ValidationIssue[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.title = problem?.title;
    this.detail = problem?.detail;
    this.validationIssues = validationIssues;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Attach the bearer token, default true. */
  auth?: boolean;
  signal?: AbortSignal;
  /** Force the request out even when the access token looks expired. */
  skipPreRefresh?: boolean;
}

export interface LyraClientOptions {
  store: SessionStore;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  onSessionLost?: () => void;
}

export interface LyraClient {
  session(): Session | null;
  saveSession(session: Session): void;
  clearSession(): void;
  /** Rotates the refresh token; resolves null when the session is gone. */
  refresh(): Promise<Session | null>;
  request<T>(path: string, options?: RequestOptions): Promise<T>;
  /** Opens an authenticated streaming response (for example an SSE endpoint). */
  stream(path: string, options?: { signal?: AbortSignal }): Promise<Response>;
}

const readProblem = async (response: Response): Promise<unknown> => {
  const contentType = response.headers.get('content-type') ?? '';

  if (!contentType.includes('json')) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    return null;
  }
};

const toError = (response: Response, payload: unknown): ApiError => {
  const issues = parseValidationIssues(payload);
  const problem = isProblemDetails(payload) ? payload : undefined;
  const message =
    problem?.detail?.trim() ||
    problem?.title?.trim() ||
    issues[0]?.message ||
    STATUS_MESSAGES[response.status] ||
    `Request failed with status ${response.status}.`;

  return new ApiError(response.status, message, problem, issues);
};

/**
 * Thin fetch wrapper for the Lyra gateway. Adds bearer tokens, refreshes an expired access
 * token once per request through POST /api/auth/refresh, and surfaces problem+json errors.
 */
export const createLyraClient = (options: LyraClientOptions): LyraClient => {
  const { store, baseUrl = '', onSessionLost } = options;
  const fetchImpl: typeof fetch = (...args) => (options.fetchImpl ?? globalThis.fetch)(...args);

  let current = store.load();
  let inflight: Promise<Session | null> | null = null;

  const persist = (session: Session | null): void => {
    current = session;

    if (session) {
      store.save(session);
    } else {
      store.clear();
    }
  };

  const send = async <T>(
    path: string,
    init: RequestInit & { headers: Record<string, string> },
    expectJson = true,
  ): Promise<T> => {
    const response = await fetchImpl(`${baseUrl}${path}`, init);

    if (!response.ok) {
      throw toError(response, await readProblem(response));
    }

    if (!expectJson || response.status === 204) {
      return undefined as T;
    }

    const contentType = response.headers.get('content-type') ?? '';

    if (!contentType.includes('json')) {
      return (await response.text()) as T;
    }

    return (await response.json()) as T;
  };

  const buildHeaders = (
    session: Session | null,
    options: { body?: unknown; auth?: boolean },
  ): Record<string, string> => {
    const headers: Record<string, string> = { Accept: 'application/json' };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (options.auth !== false && session?.accessToken) {
      headers.Authorization = `Bearer ${session.accessToken}`;
    }

    return headers;
  };

  const doRefresh = async (): Promise<Session | null> => {
    const refreshToken = current?.refreshToken;

    if (!refreshToken) {
      return null;
    }

    try {
      const issued = await send<AuthResponse>('/api/auth/refresh', {
        method: 'POST',
        headers: buildHeaders(null, { body: { refreshToken } }),
        body: JSON.stringify({ refreshToken }),
      });

      const session: Session = {
        userId: issued.userId,
        email: current?.email ?? '',
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        expiresAt: Date.now() + issued.expiresInSeconds * 1000,
      };

      persist(session);

      return session;
    } catch {
      persist(null);
      onSessionLost?.();

      return null;
    }
  };

  const refresh = (): Promise<Session | null> => {
    inflight ??= doRefresh().finally(() => {
      inflight = null;
    });

    return inflight;
  };

  const request = async <T>(path: string, requestOptions: RequestOptions = {}): Promise<T> => {
    const { auth = true, body, method = 'GET', signal, skipPreRefresh } = requestOptions;

    if (auth && !skipPreRefresh && current && !hasUsableToken(current) && current.refreshToken) {
      await refresh();
    }

    const execute = (): Promise<T> =>
      send<T>(
        path,
        {
          method,
          headers: buildHeaders(current, { body, auth }),
          body: body === undefined ? undefined : JSON.stringify(body),
          signal,
        },
        true,
      );

    try {
      return await execute();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && auth && current?.refreshToken) {
        const rotated = await refresh();

        if (rotated) {
          return execute();
        }
      }

      throw error;
    }
  };

  const stream = async (
    path: string,
    streamOptions: { signal?: AbortSignal } = {},
  ): Promise<Response> => {
    const { signal } = streamOptions;

    if (current && !hasUsableToken(current) && current.refreshToken) {
      await refresh();
    }

    const execute = (): Promise<Response> =>
      fetchImpl(`${baseUrl}${path}`, {
        method: 'GET',
        headers: { ...buildHeaders(current, { auth: true }), Accept: 'text/event-stream' },
        signal,
      });

    let response = await execute();

    if (response.status === 401 && current?.refreshToken) {
      const rotated = await refresh();

      if (rotated) {
        response = await execute();
      }
    }

    if (!response.ok) {
      throw toError(response, await readProblem(response));
    }

    return response;
  };

  return {
    session: () => current,
    saveSession: (session) => persist(session),
    clearSession: () => {
      persist(null);
      onSessionLost?.();
    },
    refresh,
    request,
    stream,
  };
};
