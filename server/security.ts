import crypto from 'crypto';
import net from 'net';

// Signing key: read from process.env.SESSION_SECRET; if unset on serverless hosts with
// server-only Firebase credentials, derive a consistent key from that private credential
// so multiple serverless instances validate sessions consistently; otherwise ephemeral random key.
function resolveSessionSigningKey(): string {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return explicit;
  }
  const saSecret =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
    process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (saSecret && saSecret.length >= 32) {
    return crypto
      .createHash('sha256')
      .update(`sahan-xamuul-session-v1:${saSecret}`, 'utf8')
      .digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SIGNING_KEY = resolveSessionSigningKey();

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export interface SessionPayload {
  uid: string;
  username: string;
  roleId: string;
  iat: number;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>): string {
  const now = Date.now();
  const fullPayload: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  if (!timingSafeStringEqual(providedSig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function getBackupEncryptionKey(): Buffer | null {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isBackupEncryptionConfigured(): boolean {
  return getBackupEncryptionKey() !== null;
}

export function encryptBackupPayload(plaintextJson: string): {
  payload: string;
  encrypted: boolean;
} {
  const key = getBackupEncryptionKey();
  if (!key) {
    return { payload: plaintextJson, encrypted: false };
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = {
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
  return { payload: JSON.stringify(envelope, null, 2), encrypted: true };
}

export function decryptBackupPayload(rawContent: string, encrypted: boolean): string {
  if (!encrypted) return rawContent;
  const key = getBackupEncryptionKey();
  if (!key) {
    throw new Error('DATA_ENCRYPTION_KEY is required to decrypt this backup snapshot.');
  }
  const envelope = JSON.parse(rawContent) as {
    alg: string;
    iv: string;
    tag: string;
    ciphertext: string;
  };
  if (envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported backup encryption algorithm.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(envelope.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export function verifyInventoryWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined
): boolean {
  const secret = process.env.INVENTORY_WEBHOOK_SECRET?.trim();
  if (!secret || !signatureHeader) return false;
  const cleaned = signatureHeader.replace(/^sha256=/i, '').trim();
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return timingSafeStringEqual(cleaned, expected);
}

function isPrivateIpv4(ip: string): boolean {
  const octets = ip.split('.').map((n) => Number(n));
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateOutboundWebhookUrl(rawUrl: string): { valid: boolean; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http:// and https:// webhook URLs are allowed.' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80')
  ) {
    return { valid: false, reason: 'Private, loopback, or metadata hosts are blocked.' };
  }
  const ipKind = net.isIP(host);
  if (ipKind === 4 && isPrivateIpv4(host)) {
    return { valid: false, reason: 'Private or loopback IPv4 ranges are blocked.' };
  }
  if (ipKind === 6) {
    return { valid: false, reason: 'Direct IPv6 literal hosts are blocked for outbound webhooks.' };
  }
  return { valid: true };
}

// Ephemeral in-memory WebAuthn challenge store (5-minute TTL)
const webauthnChallenges = new Map<string, { challenge: string; userId?: string; expiresAt: number }>();

export function saveWebAuthnChallenge(key: string, challenge: string, userId?: string): void {
  const now = Date.now();
  for (const [k, v] of webauthnChallenges.entries()) {
    if (v.expiresAt < now) webauthnChallenges.delete(k);
  }
  webauthnChallenges.set(key, { challenge, userId, expiresAt: now + 5 * 60 * 1000 });
}

export function consumeWebAuthnChallenge(key: string): { challenge: string; userId?: string } | null {
  const item = webauthnChallenges.get(key);
  webauthnChallenges.delete(key);
  if (!item || Date.now() > item.expiresAt) return null;
  return { challenge: item.challenge, userId: item.userId };
}
