export class ApiError extends Error {
  status: number;
  data?: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function getServerDomain(): string {
  if (typeof window === 'undefined') return 'localhost';
  return window.location.hostname || 'localhost';
}

export function apiUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  if (path.startsWith('/api/')) return path;
  if (path.startsWith('/v1/') || path.startsWith('/v2/') || path.startsWith('/v3/')) {
    return `/api${path}`;
  }
  return `/api/v1${path.startsWith('/') ? path : `/${path}`}`;
}

export async function apiFetch<T = any>(
  path: string,
  options: Omit<RequestInit, 'body'> & { body?: unknown } = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Server-Domain', getServerDomain());

  let bodyInit: BodyInit | undefined;
  if (options.body instanceof FormData) {
    bodyInit = options.body;
  } else if (options.body !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    bodyInit = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }

  const res = await fetch(apiUrl(path), {
    ...options,
    headers,
    body: bodyInit,
    credentials: 'include',
  });

  const text = await res.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!res.ok) {
    const msg =
      (parsed && (parsed.error || parsed.message)) ||
      `Request failed (${res.status})`;
    throw new ApiError(String(msg), res.status, parsed);
  }

  return (parsed ?? {}) as T;
}

// Native zero-dependency WebAuthn Base64URL helpers
export function base64UrlToBuffer(base64url: string): ArrayBuffer {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const b64 = (base64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes.buffer;
}

export function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return window
    .btoa(bin)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export async function performPasskeyAuthentication(rawOptions: any): Promise<any> {
  const pubKey = rawOptions?.publicKey ?? rawOptions;
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: base64UrlToBuffer(pubKey.challenge),
    timeout: pubKey.timeout ?? 60000,
    rpId: pubKey.rpId,
    userVerification: pubKey.userVerification ?? 'preferred',
    allowCredentials: Array.isArray(pubKey.allowCredentials)
      ? pubKey.allowCredentials.map((c: any) => ({
          type: 'public-key' as const,
          id: base64UrlToBuffer(c.id),
          transports: c.transports,
        }))
      : undefined,
  };
  const cred = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Passkey authentication cancelled');
  const resp = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: (cred as any).authenticatorAttachment,
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    response: {
      authenticatorData: bufferToBase64Url(resp.authenticatorData),
      clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
      signature: bufferToBase64Url(resp.signature),
      userHandle: resp.userHandle ? bufferToBase64Url(resp.userHandle) : null,
    },
  };
}

export async function performPasskeyRegistration(rawOptions: any): Promise<any> {
  const pubKey = rawOptions?.publicKey ?? rawOptions;
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: base64UrlToBuffer(pubKey.challenge),
    rp: pubKey.rp,
    user: {
      ...pubKey.user,
      id: base64UrlToBuffer(pubKey.user.id),
    },
    pubKeyCredParams: pubKey.pubKeyCredParams ?? [
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    timeout: pubKey.timeout ?? 60000,
    attestation: pubKey.attestation ?? 'none',
    authenticatorSelection: pubKey.authenticatorSelection,
    excludeCredentials: Array.isArray(pubKey.excludeCredentials)
      ? pubKey.excludeCredentials.map((c: any) => ({
          type: 'public-key' as const,
          id: base64UrlToBuffer(c.id),
          transports: c.transports,
        }))
      : undefined,
  };
  const cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Passkey registration cancelled');
  const resp = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: (cred as any).authenticatorAttachment,
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    response: {
      attestationObject: bufferToBase64Url(resp.attestationObject),
      clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
      transports: resp.getTransports?.() ?? [],
    },
  };
}
