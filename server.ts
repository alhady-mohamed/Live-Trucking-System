import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AlertNotification,
  AlertRule,
  AlertTriggerEvent,
  CustomerCompany,
  EpodSubmission,
  FleetVehicle,
  InventoryItem,
  LoadPriority,
  LoadRequest,
  RbacAction,
  RbacPageId,
  RolePermissionMatrix,
  RolePreset,
  Shipment,
  ShipmentStatus,
  SystemUser,
  VehicleApplication,
  VehicleType,
} from './src/types/logistics.ts';
import { createEmptyMatrix, hasPermission } from './src/lib/rbac.ts';
import {
  calculateBearing,
  getHubByName,
  haversineDistanceKm,
  interpolateCoords,
  VEHICLE_DEFAULT_CAPACITY,
  VEHICLE_TYPES,
} from './src/lib/somaliaCorridors.ts';
import {
  consumeWebAuthnChallenge,
  hashPassword,
  isBackupEncryptionConfigured,
  saveWebAuthnChallenge,
  signSessionToken,
  timingSafeStringEqual,
  validateOutboundWebhookUrl,
  verifyInventoryWebhookSignature,
  verifyPassword,
  verifySessionToken,
} from './server/security.ts';
import {
  appendAuditLog,
  appendHistoryAction,
  createBackupSnapshot,
  loadDb,
  readBackupFile,
  restoreBackupSnapshot,
  saveDb,
  toPublicUser,
} from './server/store.ts';

interface AuthContext {
  user: SystemUser;
  actualRole: RolePreset;
  effectiveRole: RolePreset;
  isPreviewing: boolean;
}

interface AuthedRequest extends Request {
  auth?: AuthContext;
  rawBody?: string;
}

const app = express();
app.set('trust proxy', true);

app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as AuthedRequest).rawBody = buf.toString('utf8');
    },
  })
);

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.ip || '127.0.0.1';
}

function getDeviceInfo(req: Request): string {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 120) : 'Unknown Client';
}

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const allowedPrefix =
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/jpg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,');
  if (!allowedPrefix || trimmed.length > 600_000) return undefined;
  return trimmed;
}

function getRpConfig(req: Request): { rpID: string; expectedOrigin: string } {
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').toString().split(',')[0].trim();
  const protoHeader = (req.headers['x-forwarded-proto'] || req.protocol || 'http').toString().split(',')[0].trim();
  const hostname = hostHeader.split(':')[0];
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : `${protoHeader}://${hostHeader}`;
  return {
    rpID: process.env.RP_ID?.trim() || hostname,
    expectedOrigin: process.env.RP_ORIGIN?.trim() || originHeader,
  };
}

function isAdminBootstrapped(db: ReturnType<typeof loadDb>): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return true;
  }
  const admin = db.users.find((u) => u.roleId === 'role-super-admin');
  return Boolean(db.meta.bootstrapped && admin && admin.passwordHash);
}

function resolveAuth(req: AuthedRequest): AuthContext | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const db = loadDb();
  const user = db.users.find((u) => u.id === payload.uid);
  if (!user || user.status !== 'Active') return null;
  const actualRole = db.roles.find((r) => r.id === user.roleId) ?? db.roles[0];
  if (!actualRole) return null;

  let effectiveRole = actualRole;
  let isPreviewing = false;
  const previewRoleId = req.headers['x-preview-role'];
  if (
    actualRole.id === 'role-super-admin' &&
    typeof previewRoleId === 'string' &&
    previewRoleId.trim().length > 0 &&
    previewRoleId !== actualRole.id
  ) {
    const candidate = db.roles.find((r) => r.id === previewRoleId.trim());
    if (candidate) {
      effectiveRole = candidate;
      isPreviewing = true;
    }
  }
  return { user, actualRole, effectiveRole, isPreviewing };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const ctx = resolveAuth(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.auth = ctx;
  next();
}

function requirePermission(pageId: RbacPageId, tabId: string, action: RbacAction) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const ctx = req.auth ?? resolveAuth(req);
    if (!ctx) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.auth = ctx;
    if (!hasPermission(ctx.effectiveRole.permissions, pageId, tabId, action)) {
      res.status(403).json({
        error: `Permission denied: ${pageId}.${tabId}.${action} required.`,
      });
      return;
    }
    next();
  };
}

function triggerMatchingAlertRules(
  db: ReturnType<typeof loadDb>,
  triggerEvent: AlertTriggerEvent,
  payload: {
    category: AlertNotification['category'];
    title: string;
    message: string;
    shipmentId?: string;
    trackingCode?: string;
    loadRequestId?: string;
  }
): void {
  const matching = db.alertRules.filter((r) => r.enabled && r.triggerEvent === triggerEvent);
  const now = new Date().toISOString();
  if (matching.length === 0) {
    db.notifications.unshift({
      id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
      category: payload.category,
      channel: 'email',
      triggerEvent,
      title: payload.title,
      message: payload.message,
      read: false,
      shipmentId: payload.shipmentId,
      trackingCode: payload.trackingCode,
      loadRequestId: payload.loadRequestId,
      createdAt: now,
    });
    return;
  }
  for (const rule of matching) {
    rule.lastTriggeredAt = now;
    const primaryChannel = rule.channels[0] ?? 'email';
    db.notifications.unshift({
      id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
      category: payload.category,
      channel: primaryChannel,
      triggerEvent,
      title: payload.title,
      message: `${payload.message} [${rule.name}]`,
      read: false,
      shipmentId: payload.shipmentId,
      trackingCode: payload.trackingCode,
      loadRequestId: payload.loadRequestId,
      createdAt: now,
    });
  }
  if (db.notifications.length > 200) db.notifications.length = 200;
}

function generateTrackingCode(db: ReturnType<typeof loadDb>): string {
  const base = 4820 + db.shipments.length;
  let code = `SOM-2026-${base}`;
  while (db.shipments.some((s) => s.trackingCode === code)) {
    code = `SOM-2026-${Math.floor(4900 + Math.random() * 5000)}`;
  }
  return code;
}

function generateLoadRequestCode(db: ReturnType<typeof loadDb>): string {
  const num = 107 + db.loadRequests.length;
  return `RAR-2026-${num}`;
}

function releaseVehicleForShipment(db: ReturnType<typeof loadDb>, shipment: Shipment): void {
  if (!shipment.vehicleId) return;
  const veh = db.vehicles.find((v) => v.id === shipment.vehicleId);
  if (veh) {
    veh.availability = 'Available';
    veh.currentHub = shipment.destinationCity;
    if (veh.activeShipmentId === shipment.id) {
      veh.activeShipmentId = undefined;
    }
  }
}

// ============================================================================
// AUTH & SECURITY ROUTES
// ============================================================================

app.get('/api/auth/status', (_req, res) => {
  const db = loadDb();
  const bootstrapped = isAdminBootstrapped(db);
  const envPasscodeActive = Boolean(process.env.ADMIN_PASSCODE?.trim());
  res.json({
    bootstrapped,
    envPasscodeActive,
    companyName: db.settings.companyName,
    defaultLocale: db.settings.defaultLocale,
    backupEncryptionEnabled: isBackupEncryptionConfigured(),
  });
});

app.post('/api/auth/bootstrap-admin', (req, res) => {
  const db = loadDb();
  if (isAdminBootstrapped(db)) {
    res.status(409).json({ error: 'Super Admin account is already initialized.' });
    return;
  }
  const { username, email, fullName, password } = req.body as {
    username?: string;
    email?: string;
    fullName?: string;
    password?: string;
  };
  if (!password || typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }
  const admin = db.users.find((u) => u.roleId === 'role-super-admin');
  if (!admin) {
    res.status(500).json({ error: 'Super Admin record missing.' });
    return;
  }
  if (username && username.trim()) admin.username = username.trim().replace(/^@/, '').toLowerCase();
  if (email && email.trim()) admin.email = email.trim().toLowerCase();
  if (fullName && fullName.trim()) admin.fullName = fullName.trim();
  admin.passwordHash = hashPassword(password);
  admin.lastLoginAt = new Date().toISOString();
  admin.updatedAt = admin.lastLoginAt;
  db.meta.bootstrapped = true;

  appendAuditLog(db, {
    actionType: 'SYSTEM',
    status: 'Success',
    actorId: admin.id,
    actorName: admin.fullName,
    actorRole: admin.roleName,
    resource: 'auth/bootstrap-admin',
    summary: `Initial Super Admin (@${admin.username}) claimed and initialized.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);

  const role = db.roles.find((r) => r.id === admin.roleId)!;
  const token = signSessionToken({ uid: admin.id, username: admin.username, roleId: admin.roleId });
  res.json({
    token,
    user: toPublicUser(admin),
    role,
    roles: db.roles,
    settings: db.settings,
  });
});

app.post('/api/auth/login', (req, res) => {
  const db = loadDb();
  const { identifier, password } = req.body as { identifier?: string; password?: string };
  if (!identifier || !password) {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }
  const cleanId = identifier.trim().replace(/^@/, '').toLowerCase();
  const user = db.users.find(
    (u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId
  );

  if (!user) {
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Failed',
      actorId: 'unknown',
      actorName: cleanId,
      actorRole: 'Unknown',
      resource: 'auth/login',
      summary: `Failed password login attempt for unknown identifier "${cleanId}".`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  if (user.status !== 'Active') {
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Flagged',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.roleName,
      resource: 'auth/login',
      summary: `Blocked login attempt on ${user.status.toLowerCase()} account @${user.username}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.status(403).json({ error: `Account is currently ${user.status}. Contact Super Admin.` });
    return;
  }

  let authenticated = false;
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (user.roleId === 'role-super-admin' && envPasscode) {
    // Configured process.env ADMIN_PASSCODE always overrides claimed fallback hash
    authenticated = timingSafeStringEqual(password, envPasscode);
  } else if (user.passwordHash) {
    authenticated = verifyPassword(password, user.passwordHash);
  }

  if (!authenticated) {
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Failed',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.roleName,
      resource: 'auth/login',
      summary: `Invalid password provided for @${user.username}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  user.lastLoginAt = new Date().toISOString();
  const role = db.roles.find((r) => r.id === user.roleId) ?? db.roles[0];
  appendAuditLog(db, {
    actionType: 'LOGIN',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: role.name,
    resource: 'auth/login',
    summary: `Password login succeeded for @${user.username}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);

  const token = signSessionToken({ uid: user.id, username: user.username, roleId: user.roleId });
  res.json({
    token,
    user: toPublicUser(user),
    role,
    roles: db.roles,
    settings: db.settings,
  });
});

// Cryptographic Firebase ID Token verification via Google's official public X.509 certs (no IAM required)
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > Date.now()) {
    return cachedFirebaseCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase public signing certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedFirebaseCerts = {
    certs,
    expiresAt: Date.now() + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId: string
): Promise<{ uid: string; email: string; name: string; emailVerified: boolean }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Firebase ID token format.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token signing algorithm.');
  }
  const certs = await getGoogleSecureTokenCerts();
  const pem = certs[header.kid];
  if (!pem) {
    throw new Error('Unknown Firebase token signing key.');
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(signatureB64, 'base64url');
  if (!verifier.verify(pem, signature)) {
    throw new Error('Firebase ID token signature verification failed.');
  }
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== expectedProjectId) {
    throw new Error('Firebase token project audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub || !payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase token has expired.');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Firebase token issued-at timestamp is invalid.');
  }
  if (!payload.email || payload.email_verified !== true) {
    throw new Error('A verified Google email address is required.');
  }
  return {
    uid: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name || payload.email.split('@')[0],
    emailVerified: true,
  };
}

app.post('/api/auth/firebase-session', async (req, res) => {
  try {
    const { idToken } = req.body as { idToken?: string };
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    const fs = await import('fs');
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      res.status(503).json({ error: 'Firebase configuration is not present on the server.' });
      return;
    }
    const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
    if (!fbConfig.projectId) {
      res.status(503).json({ error: 'Invalid Firebase project configuration.' });
      return;
    }

    const verified = await verifyFirebaseIdToken(idToken, fbConfig.projectId);
    const db = loadDb();
    const now = new Date().toISOString();

    let existingUser = db.users.find((u) => u.email.toLowerCase() === verified.email);
    const isBootstrapAdminEmail = verified.email === 'meta.mainacount@gmail.com';
    let activeUser: SystemUser;

    if (!existingUser) {
      const hasSuperAdmin = db.users.some((u) => u.roleId === 'role-super-admin');
      const roleId =
        !hasSuperAdmin || isBootstrapAdminEmail ? 'role-super-admin' : 'role-lead-dispatcher';
      const assignedRole = db.roles.find((r) => r.id === roleId) ?? db.roles[0];
      const baseUsername =
        verified.email
          .split('@')[0]
          .replace(/[^a-zA-Z0-9._-]/g, '')
          .toLowerCase()
          .slice(0, 24) || 'operator';
      let username = baseUsername;
      let suffix = 1;
      while (db.users.some((u) => u.username.toLowerCase() === username)) {
        username = `${baseUsername}${suffix++}`;
      }
      activeUser = {
        id: `usr-fb-${verified.uid.slice(0, 12)}`,
        username,
        email: verified.email,
        fullName: verified.name,
        phone: '+252 61 000 0000',
        roleId: assignedRole.id,
        roleName: assignedRole.name,
        status: 'Active',
        terminal: 'Muqdisho Port HQ',
        region: 'Banaadir',
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        passkeys: [],
        lastLoginAt: now,
        createdAt: now,
        updatedAt: now,
      };
      db.users.push(activeUser);
      if (assignedRole.id === 'role-super-admin') {
        db.meta.bootstrapped = true;
      }
    } else {
      if (existingUser.status !== 'Active') {
        res
          .status(403)
          .json({ error: `Account is currently ${existingUser.status}. Contact an administrator.` });
        return;
      }
      existingUser.lastLoginAt = now;
      existingUser.updatedAt = now;
      activeUser = existingUser;
    }

    const role = db.roles.find((r) => r.id === activeUser.roleId) ?? db.roles[0];
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Success',
      actorId: activeUser.id,
      actorName: activeUser.fullName,
      actorRole: role.name,
      resource: 'auth/firebase-google',
      summary: `Verified Firebase Google login succeeded for ${verified.email}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);

    const token = signSessionToken({
      uid: activeUser.id,
      username: activeUser.username,
      roleId: activeUser.roleId,
    });
    res.json({
      token,
      user: toPublicUser(activeUser),
      role,
      roles: db.roles,
      settings: db.settings,
    });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Firebase Google authentication failed.',
    });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, actualRole, effectiveRole, isPreviewing } = req.auth!;
  res.json({
    user: toPublicUser(user),
    actualRole,
    role: effectiveRole,
    isPreviewing,
    roles: db.roles,
    settings: db.settings,
    backupEncryptionEnabled: isBackupEncryptionConfigured(),
  });
});

// WebAuthn Passkey Registration (Authenticated user)
app.post('/api/auth/passkey/register-options', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const { user } = req.auth!;
    const { rpID } = getRpConfig(req);
    const options = await generateRegistrationOptions({
      rpName: 'Sahan Xamuul',
      rpID,
      userName: user.username,
      userDisplayName: user.fullName,
      userID: new Uint8Array(Buffer.from(user.id, 'utf8')),
      attestationType: 'none',
      excludeCredentials: (user.passkeys || []).map((pk) => ({ id: pk.id })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });
    saveWebAuthnChallenge(`reg:${user.id}`, options.challenge, user.id);
    res.json(options);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to start passkey enrollment.' });
  }
});

app.post('/api/auth/passkey/register-verify', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const db = loadDb();
    const { user, actualRole } = req.auth!;
    const stored = consumeWebAuthnChallenge(`reg:${user.id}`);
    if (!stored) {
      res.status(400).json({ error: 'Passkey registration challenge expired. Please try again.' });
      return;
    }
    const { response: attResp, label } = req.body as { response: unknown; label?: string };
    const { rpID, expectedOrigin } = getRpConfig(req);
    const verification = await verifyRegistrationResponse({
      response: attResp as Parameters<typeof verifyRegistrationResponse>[0]['response'],
      expectedChallenge: stored.challenge,
      expectedOrigin,
      expectedRPID: rpID,
    });
    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'Passkey verification failed.' });
      return;
    }
    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    const dbUser = db.users.find((u) => u.id === user.id)!;
    dbUser.passkeys = dbUser.passkeys || [];
    dbUser.passkeys.push({
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      transports: credential.transports,
      label: label?.trim() || 'Biometric Security Key',
      createdAt: new Date().toISOString(),
    });
    appendAuditLog(db, {
      actionType: 'UPDATE',
      status: 'Success',
      actorId: dbUser.id,
      actorName: dbUser.fullName,
      actorRole: actualRole.name,
      resource: 'auth/passkey',
      summary: `Enrolled new WebAuthn passkey for @${dbUser.username}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.json({ verified: true, user: toPublicUser(dbUser) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Passkey registration failed.' });
  }
});

// WebAuthn Passkey Login
app.post('/api/auth/passkey/login-options', async (req, res) => {
  try {
    const db = loadDb();
    const { identifier } = req.body as { identifier?: string };
    const cleanId = (identifier || '').trim().replace(/^@/, '').toLowerCase();
    const user = cleanId
      ? db.users.find((u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId)
      : undefined;
    if (cleanId && (!user || !user.passkeys?.length)) {
      res.status(404).json({ error: 'No enrolled passkeys found for that account.' });
      return;
    }
    const { rpID } = getRpConfig(req);
    const allowCredentials = user
      ? user.passkeys.map((pk) => ({ id: pk.id }))
      : db.users.flatMap((u) => (u.passkeys || []).map((pk) => ({ id: pk.id })));
    if (allowCredentials.length === 0) {
      res.status(404).json({ error: 'No biometric passkeys have been enrolled yet. Sign in with password first and enroll a passkey in Settings.' });
      return;
    }
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials,
      userVerification: 'preferred',
    });
    const challengeKey = `auth:${options.challenge}`;
    saveWebAuthnChallenge(challengeKey, options.challenge, user?.id);
    res.json({ options, challengeKey });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate passkey options.' });
  }
});

app.post('/api/auth/passkey/login-verify', async (req, res) => {
  try {
    const db = loadDb();
    const { challengeKey, response: authResp } = req.body as {
      challengeKey?: string;
      response?: { id?: string };
    };
    if (!challengeKey || !authResp?.id) {
      res.status(400).json({ error: 'Missing passkey assertion payload.' });
      return;
    }
    const stored = consumeWebAuthnChallenge(challengeKey);
    if (!stored) {
      res.status(400).json({ error: 'Passkey challenge expired.' });
      return;
    }
    let matchedUser: SystemUser | undefined;
    let matchedKey: SystemUser['passkeys'][number] | undefined;
    for (const u of db.users) {
      const pk = (u.passkeys || []).find((k) => k.id === authResp.id);
      if (pk) {
        matchedUser = u;
        matchedKey = pk;
        break;
      }
    }
    if (!matchedUser || !matchedKey || matchedUser.status !== 'Active') {
      res.status(401).json({ error: 'Passkey not recognized or account inactive.' });
      return;
    }
    const { rpID, expectedOrigin } = getRpConfig(req);
    const verification = await verifyAuthenticationResponse({
      response: authResp as Parameters<typeof verifyAuthenticationResponse>[0]['response'],
      expectedChallenge: stored.challenge,
      expectedOrigin,
      expectedRPID: rpID,
      credential: {
        id: matchedKey.id,
        publicKey: new Uint8Array(Buffer.from(matchedKey.publicKey, 'base64url')),
        counter: matchedKey.counter,
      },
    });
    if (!verification.verified) {
      res.status(401).json({ error: 'Passkey verification failed.' });
      return;
    }
    matchedKey.counter = verification.authenticationInfo.newCounter;
    matchedUser.lastLoginAt = new Date().toISOString();
    const role = db.roles.find((r) => r.id === matchedUser!.roleId) ?? db.roles[0];
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Success',
      actorId: matchedUser.id,
      actorName: matchedUser.fullName,
      actorRole: role.name,
      resource: 'auth/passkey-login',
      summary: `Biometric passkey login succeeded for @${matchedUser.username}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);

    const token = signSessionToken({
      uid: matchedUser.id,
      username: matchedUser.username,
      roleId: matchedUser.roleId,
    });
    res.json({
      token,
      user: toPublicUser(matchedUser),
      role,
      roles: db.roles,
      settings: db.settings,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Passkey authentication error.' });
  }
});

// ============================================================================
// PUBLIC CUSTOMER TRACKING PORTAL (NO LOGIN REQUIRED, PII-REDACTED)
// ============================================================================

app.get('/api/tracking/:trackingCode', (req, res) => {
  const db = loadDb();
  const code = req.params.trackingCode.trim().toUpperCase();
  const shipment = db.shipments.find((s) => s.trackingCode.toUpperCase() === code);
  if (!shipment) {
    res.status(404).json({ error: `No shipment found with tracking code ${code}.` });
    return;
  }
  const epod = db.epods.find((e) => e.shipmentId === shipment.id);
  // Strictly PII-redacted response (no driver phone, no customer email/phone, no billing rates)
  res.json({
    trackingCode: shipment.trackingCode,
    status: shipment.status,
    priority: shipment.priority,
    cargoTitle: shipment.cargoTitle,
    packageCount: shipment.packageCount,
    cargoWeightKg: shipment.cargoWeightKg,
    originCity: shipment.originCity,
    destinationCity: shipment.destinationCity,
    originCoords: shipment.originCoords,
    destinationCoords: shipment.destinationCoords,
    currentCoords: shipment.currentCoords,
    heading: shipment.heading,
    speedKmh: shipment.speedKmh,
    progressPct: shipment.progressPct,
    distanceKm: shipment.distanceKm,
    etaHours: shipment.etaHours,
    etaIso: shipment.etaIso,
    delayReason: shipment.delayReason || null,
    vehicleType: shipment.vehicleType,
    carrierName: shipment.carrierName,
    epodVerified: shipment.epodVerified || Boolean(epod?.verified),
    epodSubmittedAt: epod?.submittedAt ?? null,
    milestones: shipment.milestones.map((m) => ({
      id: m.id,
      status: m.status,
      location: m.location,
      note: m.note,
      timestamp: m.timestamp,
    })),
    updatedAt: shipment.updatedAt,
    companyName: db.settings.companyName,
    hotlinePhone: db.settings.hotlinePhone,
  });
});

// ============================================================================
// LIVE MAP, SHIPMENTS & TELEMETRY
// ============================================================================

app.get('/api/shipments', requirePermission('map', 'live_tracking', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ shipments: db.shipments });
});

app.post('/api/shipments', requirePermission('map', 'live_tracking', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<Shipment> & {
    originCity: string;
    destinationCity: string;
    cargoTitle: string;
  };
  if (!body.originCity || !body.destinationCity || !body.cargoTitle) {
    res.status(400).json({ error: 'Origin, destination, and cargo title are required.' });
    return;
  }
  const originHub = getHubByName(body.originCity);
  const destHub = getHubByName(body.destinationCity);
  const distanceKm = haversineDistanceKm(originHub, destHub);
  const vehicle = body.vehicleId ? db.vehicles.find((v) => v.id === body.vehicleId) : undefined;
  const nowIso = new Date().toISOString();
  const trackingCode = generateTrackingCode(db);
  const status: ShipmentStatus = body.status ?? (vehicle ? 'Dispatched' : 'Pending');
  const etaHours = Math.max(2, Math.round(distanceKm / 55));

  const shipment: Shipment = {
    id: `shp-${crypto.randomUUID().slice(0, 8)}`,
    trackingCode,
    customerId: body.customerId,
    customerName: body.customerName?.trim() || 'Direct Corridor Shipper',
    cargoTitle: body.cargoTitle.trim(),
    cargoWeightKg: Number(body.cargoWeightKg) || 12000,
    packageCount: Number(body.packageCount) || 100,
    priority: (body.priority as LoadPriority) || 'Standard',
    originCity: originHub.name,
    destinationCity: destHub.name,
    originCoords: { lat: originHub.lat, lng: originHub.lng },
    destinationCoords: { lat: destHub.lat, lng: destHub.lng },
    currentCoords: { lat: originHub.lat, lng: originHub.lng },
    heading: calculateBearing(originHub, destHub),
    speedKmh: status === 'In-Transit' || status === 'Dispatched' ? 52 : 0,
    progressPct: status === 'Dispatched' ? 6 : 0,
    distanceKm,
    etaHours,
    etaIso: new Date(Date.now() + etaHours * 3600 * 1000).toISOString(),
    status,
    vehicleId: vehicle?.id,
    vehiclePlate: vehicle?.plateNumber || body.vehiclePlate || 'UNASSIGNED',
    vehicleType: vehicle?.vehicleType || (body.vehicleType as VehicleType) || 'Xamuul Weyn 20T',
    driverName: vehicle?.driverName || body.driverName || 'Assigned at Gate',
    driverPhone: vehicle?.driverPhone || body.driverPhone || db.settings.hotlinePhone,
    carrierName: vehicle?.carrierName || body.carrierName || db.settings.companyName,
    rateUsd: Number(body.rateUsd) || 1450,
    epodVerified: false,
    milestones: [
      {
        id: `ms-${crypto.randomUUID().slice(0, 6)}`,
        status,
        location: `${originHub.name} Freight Terminal`,
        note: `Load ${trackingCode} created and queued for ${originHub.name} → ${destHub.name}.`,
        timestamp: nowIso,
        actor: user.fullName,
      },
    ],
    telemetryHistory: [
      {
        lat: originHub.lat,
        lng: originHub.lng,
        speedKmh: 0,
        heading: calculateBearing(originHub, destHub),
        timestamp: nowIso,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (vehicle) {
    vehicle.availability = 'On-Trip';
    vehicle.activeShipmentId = shipment.id;
  }

  db.shipments.unshift(shipment);
  triggerMatchingAlertRules(db, status, {
    category: 'shipment',
    title: `New Load ${status} — ${trackingCode}`,
    message: `${shipment.originCity} → ${shipment.destinationCity} (${shipment.cargoTitle})`,
    shipmentId: shipment.id,
    trackingCode,
  });
  appendHistoryAction(db, {
    module: 'Dispatch',
    action: 'SHIPMENT_CREATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: trackingCode,
    summary: `Dispatched ${trackingCode} (${shipment.originCity} → ${shipment.destinationCity}).`,
  });
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `shipments/${shipment.id}`,
    summary: `Created shipment ${trackingCode}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ shipment });
});

app.patch('/api/shipments/:id/status', requirePermission('map', 'live_tracking', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const shipment = db.shipments.find((s) => s.id === req.params.id);
  if (!shipment) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }
  const { status, note, delayReason, location } = req.body as {
    status?: ShipmentStatus;
    note?: string;
    delayReason?: string;
    location?: string;
  };
  const allowedStatuses: ShipmentStatus[] = ['Pending', 'Dispatched', 'In-Transit', 'Delayed', 'Delivered'];
  if (!status || !allowedStatuses.includes(status)) {
    res.status(400).json({ error: 'Invalid shipment status.' });
    return;
  }

  const nowIso = new Date().toISOString();
  shipment.status = status;
  shipment.updatedAt = nowIso;
  if (status === 'Delayed') {
    shipment.delayReason = delayReason?.trim() || note?.trim() || 'Operational corridor delay reported.';
    shipment.speedKmh = 0;
  } else {
    shipment.delayReason = undefined;
  }
  if (status === 'Dispatched' && shipment.progressPct < 8) {
    shipment.progressPct = 8;
    shipment.speedKmh = 52;
  }
  if (status === 'In-Transit') {
    if (shipment.progressPct < 20) shipment.progressPct = 25;
    shipment.speedKmh = 60;
  }
  if (status === 'Delivered') {
    shipment.progressPct = 100;
    shipment.speedKmh = 0;
    shipment.etaHours = 0;
    shipment.currentCoords = { ...shipment.destinationCoords };
    releaseVehicleForShipment(db, shipment);
  } else {
    shipment.currentCoords = interpolateCoords(
      shipment.originCoords,
      shipment.destinationCoords,
      shipment.progressPct
    );
  }

  shipment.milestones.push({
    id: `ms-${crypto.randomUUID().slice(0, 6)}`,
    status,
    location: location?.trim() || (status === 'Delivered' ? `${shipment.destinationCity} Hub` : `${shipment.originCity} → ${shipment.destinationCity}`),
    note: note?.trim() || delayReason?.trim() || `Status updated to ${status}.`,
    timestamp: nowIso,
    actor: user.fullName,
  });

  triggerMatchingAlertRules(db, status, {
    category: 'shipment',
    title: `Shipment ${status} — ${shipment.trackingCode}`,
    message: note?.trim() || delayReason?.trim() || `${shipment.originCity} → ${shipment.destinationCity} marked ${status}.`,
    shipmentId: shipment.id,
    trackingCode: shipment.trackingCode,
  });
  appendHistoryAction(db, {
    module: 'Dispatch',
    action: 'STATUS_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: shipment.trackingCode,
    summary: `Updated ${shipment.trackingCode} status to ${status}.`,
  });
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: status === 'Delayed' ? 'Warning' : 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `shipments/${shipment.id}`,
    summary: `Changed ${shipment.trackingCode} status to ${status}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ shipment });
});

app.post('/api/telemetry/ingest', requirePermission('map', 'telemetry_sim', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { shipmentId, lat, lng, speedKmh, heading, progressPct, clientMutationId } = req.body as {
    shipmentId?: string;
    lat?: number;
    lng?: number;
    speedKmh?: number;
    heading?: number;
    progressPct?: number;
    clientMutationId?: string;
  };
  if (clientMutationId && db.meta.processedMutationIds.includes(clientMutationId)) {
    const existing = db.shipments.find((s) => s.id === shipmentId);
    res.json({ deduplicated: true, shipment: existing ?? null });
    return;
  }
  const shipment = db.shipments.find((s) => s.id === shipmentId);
  if (!shipment) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }
  const nowIso = new Date().toISOString();
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    shipment.currentCoords = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
  }
  if (typeof speedKmh === 'number' && Number.isFinite(speedKmh)) {
    shipment.speedKmh = Math.max(0, Math.min(130, Math.round(speedKmh)));
  }
  if (typeof heading === 'number' && Number.isFinite(heading)) {
    shipment.heading = ((Math.round(heading) % 360) + 360) % 360;
  }
  if (typeof progressPct === 'number' && Number.isFinite(progressPct)) {
    shipment.progressPct = Math.max(0, Math.min(100, Math.round(progressPct)));
  }
  const remainingKm = Math.round(shipment.distanceKm * (1 - shipment.progressPct / 100));
  shipment.etaHours = shipment.status === 'Delivered' ? 0 : Math.max(1, Math.round(remainingKm / Math.max(35, shipment.speedKmh || 50)));
  shipment.etaIso = new Date(Date.now() + shipment.etaHours * 3600 * 1000).toISOString();
  shipment.updatedAt = nowIso;
  shipment.telemetryHistory.push({
    lat: shipment.currentCoords.lat,
    lng: shipment.currentCoords.lng,
    speedKmh: shipment.speedKmh,
    heading: shipment.heading,
    timestamp: nowIso,
  });
  if (shipment.telemetryHistory.length > 40) {
    shipment.telemetryHistory = shipment.telemetryHistory.slice(-40);
  }
  if (clientMutationId) {
    db.meta.processedMutationIds.push(clientMutationId);
    if (db.meta.processedMutationIds.length > 1000) {
      db.meta.processedMutationIds = db.meta.processedMutationIds.slice(-1000);
    }
  }
  saveDb(db);
  res.json({ deduplicated: false, shipment });
});

app.post('/api/telemetry/simulate-tick', requirePermission('map', 'telemetry_sim', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  for (const shp of db.shipments) {
    if (shp.status === 'Dispatched' || shp.status === 'In-Transit') {
      const step = Math.floor(4 + Math.random() * 6);
      shp.progressPct = Math.min(99, shp.progressPct + step);
      shp.status = 'In-Transit';
      const nextPos = interpolateCoords(shp.originCoords, shp.destinationCoords, shp.progressPct);
      const lookAhead = interpolateCoords(shp.originCoords, shp.destinationCoords, Math.min(100, shp.progressPct + 4));
      shp.heading = calculateBearing(nextPos, lookAhead);
      shp.currentCoords = nextPos;
      shp.speedKmh = Math.floor(48 + Math.random() * 24);
      const remainingKm = Math.round(shp.distanceKm * (1 - shp.progressPct / 100));
      shp.etaHours = Math.max(1, Math.round(remainingKm / Math.max(40, shp.speedKmh)));
      shp.etaIso = new Date(Date.now() + shp.etaHours * 3600 * 1000).toISOString();
      shp.updatedAt = nowIso;
      shp.telemetryHistory.push({
        lat: nextPos.lat,
        lng: nextPos.lng,
        speedKmh: shp.speedKmh,
        heading: shp.heading,
        timestamp: nowIso,
      });
      if (shp.telemetryHistory.length > 40) shp.telemetryHistory = shp.telemetryHistory.slice(-40);
      updatedCount++;
    }
  }

  appendHistoryAction(db, {
    module: 'Telemetry',
    action: 'SIMULATE_TICK',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    summary: `Simulated live GPS telemetry tick across ${updatedCount} active corridor trucks.`,
  });
  saveDb(db);
  res.json({ updatedCount, shipments: db.shipments });
});

// ============================================================================
// CUSTOMERS MARKETPLACE & LOAD REQUESTS
// ============================================================================

app.get('/api/customers', requirePermission('customers', 'directory', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ customers: db.customers });
});

app.post('/api/customers', requirePermission('customers', 'directory', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<CustomerCompany>;
  if (!body.companyName?.trim() || !body.contactName?.trim() || !body.city?.trim()) {
    res.status(400).json({ error: 'Company name, contact name, and city are required.' });
    return;
  }
  const customer: CustomerCompany = {
    id: `cust-${crypto.randomUUID().slice(0, 8)}`,
    companyName: body.companyName.trim(),
    registrationCode: body.registrationCode?.trim() || `SOM-COM-${Math.floor(1000 + Math.random() * 8999)}`,
    contactName: body.contactName.trim(),
    email: body.email?.trim() || '',
    phone: body.phone?.trim() || '',
    city: body.city.trim(),
    industry: body.industry?.trim() || 'General Freight',
    verified: Boolean(body.verified),
    totalLoads: 0,
    createdAt: new Date().toISOString(),
  };
  db.customers.unshift(customer);
  appendHistoryAction(db, {
    module: 'Customers',
    action: 'CUSTOMER_REGISTERED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: customer.registrationCode,
    summary: `Registered customer company ${customer.companyName} (${customer.city}).`,
  });
  saveDb(db);
  res.status(201).json({ customer });
});

app.patch('/api/customers/:id/verify', requirePermission('customers', 'directory', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const customer = db.customers.find((c) => c.id === req.params.id);
  if (!customer) {
    res.status(404).json({ error: 'Customer company not found.' });
    return;
  }
  customer.verified = Boolean(req.body.verified);
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `customers/${customer.id}`,
    summary: `${customer.verified ? 'Verified' : 'Unverified'} customer ${customer.companyName}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ customer });
});

app.get('/api/load-requests', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const perms = req.auth!.effectiveRole.permissions;
  const canRead =
    hasPermission(perms, 'customers', 'submissions', 'read') ||
    hasPermission(perms, 'customers', 'customer_view', 'read') ||
    hasPermission(perms, 'fleet', 'load_board', 'read');
  if (!canRead) {
    res.status(403).json({ error: 'Permission denied for load requests.' });
    return;
  }
  res.json({ loadRequests: db.loadRequests, settings: db.settings });
});

app.post('/api/load-requests', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const canWrite =
    hasPermission(effectiveRole.permissions, 'customers', 'customer_view', 'write') ||
    hasPermission(effectiveRole.permissions, 'customers', 'submissions', 'write');
  if (!canWrite) {
    res.status(403).json({ error: 'Permission denied to submit load requests.' });
    return;
  }
  const body = req.body as Partial<LoadRequest>;
  if (!body.originCity || !body.destinationCity || !body.cargoTitle?.trim()) {
    res.status(400).json({ error: 'Origin, destination, and cargo title are required.' });
    return;
  }
  const matchedCustomer = body.customerId
    ? db.customers.find((c) => c.id === body.customerId)
    : db.customers[0];
  const nowIso = new Date().toISOString();
  const requestCode = generateLoadRequestCode(db);
  const initialStatus: LoadRequest['status'] = db.settings.requireAdminApprovalForLoads
    ? 'PendingReview'
    : 'Published';

  const lr: LoadRequest = {
    id: `lr-${crypto.randomUUID().slice(0, 8)}`,
    requestCode,
    customerId: matchedCustomer?.id || 'cust-direct',
    customerName: body.customerName?.trim() || matchedCustomer?.companyName || user.fullName,
    originCity: getHubByName(body.originCity).name,
    destinationCity: getHubByName(body.destinationCity).name,
    cargoTitle: body.cargoTitle.trim(),
    cargoDescription: body.cargoDescription?.trim() || '',
    packageCount: Math.max(1, Number(body.packageCount) || 1),
    weightKg: Math.max(100, Number(body.weightKg) || 5000),
    requiredVehicleType: VEHICLE_TYPES.includes(body.requiredVehicleType as VehicleType)
      ? (body.requiredVehicleType as VehicleType)
      : 'Xamuul Weyn 20T',
    priority: (body.priority as LoadPriority) || 'Standard',
    offeredRateUsd: Math.max(100, Number(body.offeredRateUsd) || 1000),
    pickupDate: body.pickupDate || new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10),
    status: initialStatus,
    applications: [],
    createdBy: user.fullName,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (matchedCustomer) matchedCustomer.totalLoads += 1;
  db.loadRequests.unshift(lr);
  db.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    category: 'workflow',
    channel: 'email',
    triggerEvent: 'Workflow',
    title:
      initialStatus === 'PendingReview'
        ? `Load Request Pending Review — ${requestCode}`
        : `Load Auto-Published — ${requestCode}`,
    message: `${lr.customerName} submitted ${lr.cargoTitle} (${lr.originCity} → ${lr.destinationCity}).`,
    read: false,
    loadRequestId: lr.id,
    createdAt: nowIso,
  });
  appendHistoryAction(db, {
    module: 'Customers',
    action: 'LOAD_REQUEST_SUBMITTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: requestCode,
    summary: `Submitted ${requestCode} (${lr.originCity} → ${lr.destinationCity}, ${initialStatus}).`,
  });
  saveDb(db);
  res.status(201).json({ loadRequest: lr });
});

app.patch('/api/load-requests/:id/review', requirePermission('customers', 'submissions', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const lr = db.loadRequests.find((item) => item.id === req.params.id);
  if (!lr) {
    res.status(404).json({ error: 'Load request not found.' });
    return;
  }
  const { decision, reviewNote } = req.body as { decision?: 'Published' | 'Rejected'; reviewNote?: string };
  if (decision !== 'Published' && decision !== 'Rejected') {
    res.status(400).json({ error: 'Decision must be Published or Rejected.' });
    return;
  }
  lr.status = decision;
  lr.reviewNote = reviewNote?.trim() || '';
  lr.reviewedBy = user.fullName;
  lr.updatedAt = new Date().toISOString();

  db.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    category: 'workflow',
    channel: 'email',
    triggerEvent: 'Workflow',
    title: `Load ${decision} — ${lr.requestCode}`,
    message: `${lr.cargoTitle} (${lr.originCity} → ${lr.destinationCity}) marked ${decision} by ${user.fullName}.`,
    read: false,
    loadRequestId: lr.id,
    createdAt: lr.updatedAt,
  });
  appendHistoryAction(db, {
    module: 'Customers',
    action: decision === 'Published' ? 'LOAD_PUBLISHED' : 'LOAD_REJECTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: lr.requestCode,
    summary: `${decision} load request ${lr.requestCode}.`,
  });
  saveDb(db);
  res.json({ loadRequest: lr });
});

// ============================================================================
// FLEET VEHICLES & LOAD BOARD BIDDING
// ============================================================================

app.get('/api/vehicles', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const perms = req.auth!.effectiveRole.permissions;
  const canRead =
    hasPermission(perms, 'fleet', 'registry', 'read') ||
    hasPermission(perms, 'fleet', 'load_board', 'read') ||
    hasPermission(perms, 'map', 'live_tracking', 'read');
  if (!canRead) {
    res.status(403).json({ error: 'Permission denied for fleet vehicles.' });
    return;
  }
  res.json({ vehicles: db.vehicles });
});

app.post('/api/vehicles', requirePermission('fleet', 'registry', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<FleetVehicle>;
  if (!body.plateNumber?.trim() || !body.driverName?.trim()) {
    res.status(400).json({ error: 'Plate number and driver name are required.' });
    return;
  }
  const vType: VehicleType = VEHICLE_TYPES.includes(body.vehicleType as VehicleType)
    ? (body.vehicleType as VehicleType)
    : 'Xamuul Weyn 20T';
  const vehicle: FleetVehicle = {
    id: `veh-${crypto.randomUUID().slice(0, 8)}`,
    plateNumber: body.plateNumber.trim().toUpperCase(),
    trailerNumber: body.trailerNumber?.trim().toUpperCase() || undefined,
    vehicleType: vType,
    capacityKg: Number(body.capacityKg) || VEHICLE_DEFAULT_CAPACITY[vType],
    driverName: body.driverName.trim(),
    driverPhone: body.driverPhone?.trim() || '+252 61 500 0000',
    carrierName: body.carrierName?.trim() || db.settings.companyName,
    homeHub: getHubByName(body.homeHub || 'Muqdisho').name,
    currentHub: getHubByName(body.currentHub || body.homeHub || 'Muqdisho').name,
    availability: body.availability === 'Maintenance' ? 'Maintenance' : 'Available',
    gpsDeviceId: body.gpsDeviceId?.trim() || `GPS-HORN-${Math.floor(200 + Math.random() * 799)}`,
    lastServiceDate: body.lastServiceDate || new Date().toISOString().slice(0, 10),
    createdAt: new Date().toISOString(),
  };
  db.vehicles.unshift(vehicle);
  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'VEHICLE_REGISTERED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: vehicle.plateNumber,
    summary: `Added ${vehicle.vehicleType} (${vehicle.plateNumber}) driven by ${vehicle.driverName}.`,
  });
  saveDb(db);
  res.status(201).json({ vehicle });
});

app.patch('/api/vehicles/:id', requirePermission('fleet', 'registry', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const vehicle = db.vehicles.find((v) => v.id === req.params.id);
  if (!vehicle) {
    res.status(404).json({ error: 'Vehicle not found.' });
    return;
  }
  const body = req.body as Partial<FleetVehicle>;
  if (body.availability && ['Available', 'On-Trip', 'Maintenance'].includes(body.availability)) {
    vehicle.availability = body.availability;
  }
  if (body.currentHub) vehicle.currentHub = getHubByName(body.currentHub).name;
  if (body.driverName?.trim()) vehicle.driverName = body.driverName.trim();
  if (body.driverPhone?.trim()) vehicle.driverPhone = body.driverPhone.trim();
  if (body.lastServiceDate) vehicle.lastServiceDate = body.lastServiceDate;
  if (body.trailerNumber !== undefined) vehicle.trailerNumber = body.trailerNumber.trim() || undefined;

  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'VEHICLE_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: vehicle.plateNumber,
    summary: `Updated vehicle ${vehicle.plateNumber} (${vehicle.availability}, hub: ${vehicle.currentHub}).`,
  });
  saveDb(db);
  res.json({ vehicle });
});

app.post('/api/load-requests/:id/apply', requirePermission('fleet', 'load_board', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const lr = db.loadRequests.find((item) => item.id === req.params.id);
  if (!lr) {
    res.status(404).json({ error: 'Load request not found.' });
    return;
  }
  if (lr.status !== 'Published') {
    res.status(400).json({ error: 'Only Published load requests can accept vehicle bids.' });
    return;
  }
  const { vehicleId, proposedRateUsd, estimatedHours, note } = req.body as {
    vehicleId?: string;
    proposedRateUsd?: number;
    estimatedHours?: number;
    note?: string;
  };
  const vehicle = db.vehicles.find((v) => v.id === vehicleId);
  if (!vehicle) {
    res.status(404).json({ error: 'Selected vehicle not found.' });
    return;
  }
  if (db.settings.onlyIdleVehiclesCanApply && vehicle.availability !== 'Available') {
    res.status(400).json({ error: `Vehicle ${vehicle.plateNumber} is currently ${vehicle.availability}. Only Available (idle) trucks can apply.` });
    return;
  }
  const duplicate = lr.applications.find((a) => a.vehicleId === vehicle.id && a.status === 'Pending');
  if (duplicate) {
    res.status(409).json({ error: `Vehicle ${vehicle.plateNumber} already has an active bid on ${lr.requestCode}.` });
    return;
  }

  const application: VehicleApplication = {
    id: `app-${crypto.randomUUID().slice(0, 8)}`,
    loadRequestId: lr.id,
    vehicleId: vehicle.id,
    vehiclePlate: vehicle.plateNumber,
    vehicleType: vehicle.vehicleType,
    driverName: vehicle.driverName,
    driverPhone: vehicle.driverPhone,
    carrierName: vehicle.carrierName,
    proposedRateUsd: Math.max(100, Number(proposedRateUsd) || lr.offeredRateUsd),
    estimatedHours: Math.max(1, Number(estimatedHours) || 12),
    note: note?.trim() || '',
    status: 'Pending',
    submittedBy: user.fullName,
    createdAt: new Date().toISOString(),
  };
  lr.applications.unshift(application);
  lr.updatedAt = application.createdAt;

  db.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    category: 'workflow',
    channel: 'email',
    triggerEvent: 'Workflow',
    title: `New Carrier Bid on ${lr.requestCode}`,
    message: `${vehicle.plateNumber} (${vehicle.carrierName}) bid $${application.proposedRateUsd} (${application.estimatedHours}h).`,
    read: false,
    loadRequestId: lr.id,
    createdAt: application.createdAt,
  });
  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'BID_SUBMITTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: lr.requestCode,
    summary: `Vehicle ${vehicle.plateNumber} bid $${application.proposedRateUsd} on ${lr.requestCode}.`,
  });
  saveDb(db);
  res.status(201).json({ application, loadRequest: lr });
});

app.post(
  '/api/load-requests/:id/applications/:appId/accept',
  requirePermission('fleet', 'load_board', 'update'),
  (req: AuthedRequest, res) => {
    const db = loadDb();
    const { user, effectiveRole } = req.auth!;
    const lr = db.loadRequests.find((item) => item.id === req.params.id);
    if (!lr) {
      res.status(404).json({ error: 'Load request not found.' });
      return;
    }
    if (lr.status !== 'Published') {
      res.status(400).json({ error: 'Load request is no longer open for assignment.' });
      return;
    }
    const targetApp = lr.applications.find((a) => a.id === req.params.appId);
    if (!targetApp) {
      res.status(404).json({ error: 'Vehicle bid not found.' });
      return;
    }
    const vehicle = db.vehicles.find((v) => v.id === targetApp.vehicleId);
    if (!vehicle) {
      res.status(404).json({ error: 'Assigned vehicle no longer exists.' });
      return;
    }
    if (db.settings.onlyIdleVehiclesCanApply && vehicle.availability !== 'Available') {
      res.status(400).json({ error: `Vehicle ${vehicle.plateNumber} is no longer Available.` });
      return;
    }

    const nowIso = new Date().toISOString();
    for (const appItem of lr.applications) {
      appItem.status = appItem.id === targetApp.id ? 'Accepted' : 'Declined';
    }
    lr.status = 'Assigned';
    lr.updatedAt = nowIso;

    const originHub = getHubByName(lr.originCity);
    const destHub = getHubByName(lr.destinationCity);
    const distanceKm = haversineDistanceKm(originHub, destHub);
    const trackingCode = generateTrackingCode(db);
    const initialShipStatus: ShipmentStatus = db.settings.autoDispatchShipmentOnAccept
      ? 'Dispatched'
      : 'Pending';

    const shipment: Shipment = {
      id: `shp-${crypto.randomUUID().slice(0, 8)}`,
      trackingCode,
      linkedLoadRequestId: lr.id,
      customerId: lr.customerId,
      customerName: lr.customerName,
      cargoTitle: lr.cargoTitle,
      cargoWeightKg: lr.weightKg,
      packageCount: lr.packageCount,
      priority: lr.priority,
      originCity: originHub.name,
      destinationCity: destHub.name,
      originCoords: { lat: originHub.lat, lng: originHub.lng },
      destinationCoords: { lat: destHub.lat, lng: destHub.lng },
      currentCoords: { lat: originHub.lat, lng: originHub.lng },
      heading: calculateBearing(originHub, destHub),
      speedKmh: initialShipStatus === 'Dispatched' ? 50 : 0,
      progressPct: initialShipStatus === 'Dispatched' ? 5 : 0,
      distanceKm,
      etaHours: targetApp.estimatedHours,
      etaIso: new Date(Date.now() + targetApp.estimatedHours * 3600 * 1000).toISOString(),
      status: initialShipStatus,
      vehicleId: vehicle.id,
      vehiclePlate: vehicle.plateNumber,
      vehicleType: vehicle.vehicleType,
      driverName: vehicle.driverName,
      driverPhone: vehicle.driverPhone,
      carrierName: vehicle.carrierName,
      rateUsd: targetApp.proposedRateUsd,
      epodVerified: false,
      milestones: [
        {
          id: `ms-${crypto.randomUUID().slice(0, 6)}`,
          status: initialShipStatus,
          location: `${originHub.name} Freight Terminal`,
          note: `Bid accepted for ${vehicle.plateNumber} from load request ${lr.requestCode}.`,
          timestamp: nowIso,
          actor: user.fullName,
        },
      ],
      telemetryHistory: [
        {
          lat: originHub.lat,
          lng: originHub.lng,
          speedKmh: 0,
          heading: calculateBearing(originHub, destHub),
          timestamp: nowIso,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    vehicle.availability = 'On-Trip';
    vehicle.activeShipmentId = shipment.id;
    lr.linkedShipmentId = shipment.id;
    lr.linkedTrackingCode = trackingCode;
    db.shipments.unshift(shipment);

    triggerMatchingAlertRules(db, initialShipStatus, {
      category: 'shipment',
      title: `Bid Accepted & Dispatched — ${trackingCode}`,
      message: `${vehicle.plateNumber} assigned to ${lr.requestCode} (${lr.originCity} → ${lr.destinationCity}).`,
      shipmentId: shipment.id,
      trackingCode,
      loadRequestId: lr.id,
    });
    appendHistoryAction(db, {
      module: 'Fleet',
      action: 'BID_ACCEPTED',
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      entityCode: trackingCode,
      summary: `Accepted ${vehicle.plateNumber} bid on ${lr.requestCode}; created shipment ${trackingCode}.`,
    });
    appendAuditLog(db, {
      actionType: 'UPDATE',
      status: 'Success',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      resource: `load-requests/${lr.id}`,
      summary: `Assigned ${lr.requestCode} to ${vehicle.plateNumber} → ${trackingCode}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.json({ loadRequest: lr, shipment, vehicle });
  }
);

// ============================================================================
// DRIVER ePOD (OFFLINE-SYNC READY WITH IDEMPOTENT clientMutationId)
// ============================================================================

app.get('/api/epods', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const perms = req.auth!.effectiveRole.permissions;
  const canRead =
    hasPermission(perms, 'epod', 'capture', 'read') ||
    hasPermission(perms, 'epod', 'receipts', 'read');
  if (!canRead) {
    res.status(403).json({ error: 'Permission denied for ePOD records.' });
    return;
  }
  res.json({ epods: db.epods });
});

app.post('/api/epods', requirePermission('epod', 'capture', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<EpodSubmission>;
  if (!body.shipmentId || !body.recipientName?.trim() || !body.signatureDataUrl) {
    res.status(400).json({ error: 'Shipment, recipient name, and digital signature are required.' });
    return;
  }
  const mutationId = body.clientMutationId?.trim() || `epod-${crypto.randomUUID()}`;
  const existing = db.epods.find((e) => e.clientMutationId === mutationId);
  if (existing) {
    res.json({ deduplicated: true, epod: existing });
    return;
  }

  const shipment = db.shipments.find((s) => s.id === body.shipmentId);
  if (!shipment) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const epod: EpodSubmission = {
    id: `epod-${crypto.randomUUID().slice(0, 8)}`,
    clientMutationId: mutationId,
    shipmentId: shipment.id,
    trackingCode: shipment.trackingCode,
    recipientName: body.recipientName.trim(),
    recipientTitle: body.recipientTitle?.trim() || 'Receiving Officer',
    deliveryNotes: body.deliveryNotes?.trim() || '',
    signatureDataUrl: body.signatureDataUrl,
    gpsCoords: body.gpsCoords ?? shipment.currentCoords,
    attachments: Array.isArray(body.attachments) ? body.attachments.slice(0, 6) : [],
    submittedBy: user.fullName,
    submittedAt: body.submittedAt || nowIso,
    verified: true,
  };

  db.epods.unshift(epod);
  shipment.epodId = epod.id;
  shipment.epodVerified = true;
  shipment.status = 'Delivered';
  shipment.progressPct = 100;
  shipment.speedKmh = 0;
  shipment.etaHours = 0;
  shipment.currentCoords = { ...shipment.destinationCoords };
  shipment.updatedAt = nowIso;
  shipment.milestones.push({
    id: `ms-${crypto.randomUUID().slice(0, 6)}`,
    status: 'Delivered',
    location: `${shipment.destinationCity} Receiving Hub`,
    note: `ePOD signed by ${epod.recipientName} (${epod.recipientTitle}).`,
    timestamp: nowIso,
    actor: user.fullName,
  });

  // Automatically return linked vehicle to Available!
  releaseVehicleForShipment(db, shipment);

  triggerMatchingAlertRules(db, 'Delivered', {
    category: 'shipment',
    title: `ePOD Verified & Delivered — ${shipment.trackingCode}`,
    message: `Signed by ${epod.recipientName} at ${shipment.destinationCity}. Truck ${shipment.vehiclePlate} returned to Available.`,
    shipmentId: shipment.id,
    trackingCode: shipment.trackingCode,
  });
  appendHistoryAction(db, {
    module: 'ePOD',
    action: 'EPOD_SUBMITTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: shipment.trackingCode,
    summary: `Submitted verified ePOD for ${shipment.trackingCode}; released ${shipment.vehiclePlate}.`,
  });
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `epods/${epod.id}`,
    summary: `Verified ePOD receipt for ${shipment.trackingCode}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ deduplicated: false, epod, shipment });
});

// ============================================================================
// WAREHOUSE & INVENTORY + INBOUND WMS WEBHOOK
// ============================================================================

app.get('/api/inventory', requirePermission('inventory', 'stock', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({
    inventory: db.inventory,
    webhookSecretConfigured: Boolean(process.env.INVENTORY_WEBHOOK_SECRET?.trim()),
  });
});

app.post('/api/inventory', requirePermission('inventory', 'stock', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<InventoryItem>;
  if (!body.sku?.trim() || !body.name?.trim() || !body.hubCity?.trim()) {
    res.status(400).json({ error: 'SKU, item name, and hub city are required.' });
    return;
  }
  const skuUpper = body.sku.trim().toUpperCase();
  if (db.inventory.some((i) => i.sku.toUpperCase() === skuUpper)) {
    res.status(409).json({ error: `SKU ${skuUpper} already exists.` });
    return;
  }
  const item: InventoryItem = {
    id: `inv-${crypto.randomUUID().slice(0, 8)}`,
    sku: skuUpper,
    name: body.name.trim(),
    category: body.category?.trim() || 'General Cargo',
    hubCity: getHubByName(body.hubCity).name,
    warehouseZone: body.warehouseZone?.trim() || 'Main Bay 1',
    unit: body.unit?.trim() || 'units',
    quantityOnHand: Math.max(0, Number(body.quantityOnHand) || 0),
    reservedQty: Math.max(0, Number(body.reservedQty) || 0),
    reorderThreshold: Math.max(0, Number(body.reorderThreshold) || 25),
    lastSyncedAt: new Date().toISOString(),
    source: 'manual',
  };
  db.inventory.unshift(item);
  if (item.quantityOnHand < item.reorderThreshold) {
    triggerMatchingAlertRules(db, 'LowStock', {
      category: 'system',
      title: `Low Stock Alert — ${item.sku} (${item.hubCity})`,
      message: `${item.name}: ${item.quantityOnHand} ${item.unit} on hand (threshold: ${item.reorderThreshold}).`,
    });
  }
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'SKU_CREATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: item.sku,
    summary: `Added SKU ${item.sku} (${item.quantityOnHand} ${item.unit}) at ${item.hubCity}.`,
  });
  saveDb(db);
  res.status(201).json({ item });
});

app.patch('/api/inventory/:id', requirePermission('inventory', 'stock', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const item = db.inventory.find((i) => i.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Inventory SKU not found.' });
    return;
  }
  const body = req.body as Partial<InventoryItem>;
  if (typeof body.quantityOnHand === 'number') item.quantityOnHand = Math.max(0, Math.round(body.quantityOnHand));
  if (typeof body.reservedQty === 'number') item.reservedQty = Math.max(0, Math.round(body.reservedQty));
  if (typeof body.reorderThreshold === 'number') item.reorderThreshold = Math.max(0, Math.round(body.reorderThreshold));
  if (body.warehouseZone?.trim()) item.warehouseZone = body.warehouseZone.trim();
  item.lastSyncedAt = new Date().toISOString();

  if (item.quantityOnHand < item.reorderThreshold) {
    triggerMatchingAlertRules(db, 'LowStock', {
      category: 'system',
      title: `Low Stock Alert — ${item.sku} (${item.hubCity})`,
      message: `${item.name} dropped to ${item.quantityOnHand} ${item.unit} (reorder threshold: ${item.reorderThreshold}).`,
    });
  }
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'STOCK_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: item.sku,
    summary: `Updated ${item.sku} on-hand to ${item.quantityOnHand} ${item.unit} (${item.hubCity}).`,
  });
  saveDb(db);
  res.json({ item });
});

// Inbound WMS Webhook verified via HMAC-SHA256 (INVENTORY_WEBHOOK_SECRET) OR authorized Bearer token
app.post('/api/webhooks/inventory/store-command', (req: AuthedRequest, res) => {
  const sigHeader = req.headers['x-webhook-signature'] as string | undefined;
  const hmacValid = verifyInventoryWebhookSignature(req.rawBody || JSON.stringify(req.body), sigHeader);
  let actorName = 'WMS Store Command (HMAC)';
  let actorRole = 'System Webhook';

  if (!hmacValid) {
    const ctx = resolveAuth(req);
    if (!ctx || !hasPermission(ctx.effectiveRole.permissions, 'inventory', 'stock', 'update')) {
      res.status(401).json({
        error: 'Unauthorized WMS webhook: valid x-webhook-signature (HMAC-SHA256) or Bearer token with inventory.stock.update permission required.',
      });
      return;
    }
    actorName = `${ctx.user.fullName} (WMS Sync)`;
    actorRole = ctx.effectiveRole.name;
  }

  const db = loadDb();
  const { sku, delta, quantityOnHand, reservedQty, hubCity, name } = req.body as {
    sku?: string;
    delta?: number;
    quantityOnHand?: number;
    reservedQty?: number;
    hubCity?: string;
    name?: string;
  };
  if (!sku?.trim()) {
    res.status(400).json({ error: 'sku is required in WMS store-command payload.' });
    return;
  }
  const skuUpper = sku.trim().toUpperCase();
  let item = db.inventory.find((i) => i.sku.toUpperCase() === skuUpper);
  const nowIso = new Date().toISOString();
  if (!item) {
    item = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      sku: skuUpper,
      name: name?.trim() || `WMS Item ${skuUpper}`,
      category: 'WMS Synced',
      hubCity: getHubByName(hubCity || 'Muqdisho').name,
      warehouseZone: 'Inbound Dock',
      unit: 'units',
      quantityOnHand: Math.max(0, Number(quantityOnHand ?? delta ?? 0)),
      reservedQty: Math.max(0, Number(reservedQty) || 0),
      reorderThreshold: 40,
      lastSyncedAt: nowIso,
      source: 'wms_webhook',
    };
    db.inventory.unshift(item);
  } else {
    if (typeof quantityOnHand === 'number') {
      item.quantityOnHand = Math.max(0, Math.round(quantityOnHand));
    } else if (typeof delta === 'number') {
      item.quantityOnHand = Math.max(0, Math.round(item.quantityOnHand + delta));
    }
    if (typeof reservedQty === 'number') {
      item.reservedQty = Math.max(0, Math.round(reservedQty));
    }
    item.lastSyncedAt = nowIso;
    item.source = 'wms_webhook';
  }

  let lowStockTriggered = false;
  if (item.quantityOnHand < item.reorderThreshold) {
    lowStockTriggered = true;
    triggerMatchingAlertRules(db, 'LowStock', {
      category: 'system',
      title: `WMS Low Stock Alert — ${item.sku} (${item.hubCity})`,
      message: `${item.name} synced at ${item.quantityOnHand} ${item.unit} (below threshold ${item.reorderThreshold}).`,
    });
  }
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'WMS_WEBHOOK_SYNC',
    actorName,
    actorRole,
    entityCode: item.sku,
    summary: `WMS synced ${item.sku} to ${item.quantityOnHand} ${item.unit} at ${item.hubCity}.`,
  });
  saveDb(db);
  res.json({ item, lowStockTriggered });
});

// ============================================================================
// ANALYTICS & EXPORTS
// ============================================================================

app.get('/api/analytics/summary', requirePermission('analytics', 'kpis', 'read'), (_req, res) => {
  const db = loadDb();
  const shipments = db.shipments;
  const totalShipments = shipments.length;
  const delivered = shipments.filter((s) => s.status === 'Delivered');
  const delayed = shipments.filter((s) => s.status === 'Delayed');
  const onTimeCount = Math.max(0, totalShipments - delayed.length);
  const onTimePct = totalShipments > 0 ? Math.round((onTimeCount / totalShipments) * 100) : 100;
  const totalTonnage = Number(
    (shipments.reduce((acc, s) => acc + s.cargoWeightKg, 0) / 1000).toFixed(1)
  );
  const moving = shipments.filter((s) => s.speedKmh > 0);
  const avgFleetSpeedKmh =
    moving.length > 0
      ? Math.round(moving.reduce((acc, s) => acc + s.speedKmh, 0) / moving.length)
      : 0;
  const avgTransitHours =
    totalShipments > 0
      ? Number(
          (
            shipments.reduce((acc, s) => acc + Math.max(3, Math.round(s.distanceKm / 54)), 0) /
            totalShipments
          ).toFixed(1)
        )
      : 0;
  const epodVerifiedCount = shipments.filter((s) => s.epodVerified).length;
  const epodCoveragePct =
    delivered.length > 0 ? Math.round((epodVerifiedCount / delivered.length) * 100) : 100;

  const carrierMap: Record<
    string,
    { carrierName: string; loads: number; delivered: number; delayed: number; revenueUsd: number; tonnage: number }
  > = {};
  for (const s of shipments) {
    if (!carrierMap[s.carrierName]) {
      carrierMap[s.carrierName] = {
        carrierName: s.carrierName,
        loads: 0,
        delivered: 0,
        delayed: 0,
        revenueUsd: 0,
        tonnage: 0,
      };
    }
    const row = carrierMap[s.carrierName];
    row.loads += 1;
    if (s.status === 'Delivered') row.delivered += 1;
    if (s.status === 'Delayed') row.delayed += 1;
    row.revenueUsd += s.rateUsd;
    row.tonnage += s.cargoWeightKg / 1000;
  }

  const carrierScorecard = Object.values(carrierMap).map((c) => ({
    ...c,
    tonnage: Number(c.tonnage.toFixed(1)),
    onTimeRate: c.loads > 0 ? Math.round(((c.loads - c.delayed) / c.loads) * 100) : 100,
  }));

  res.json({
    kpis: {
      totalShipments,
      onTimeDeliveryPct: onTimePct,
      avgTransitHours,
      totalTonnage,
      avgFleetSpeedKmh,
      epodCoveragePct,
    },
    carrierScorecard,
    shipments,
  });
});

// ============================================================================
// NOTIFICATIONS ENGINE & ALERT RULES (SSRF-VALIDATED WEBHOOKS)
// ============================================================================

app.get('/api/notifications', requirePermission('notifications', 'inbox', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ notifications: db.notifications, alertRules: db.alertRules });
});

app.patch('/api/notifications/:id/read', requirePermission('notifications', 'inbox', 'update'), (req, res) => {
  const db = loadDb();
  const item = db.notifications.find((n) => n.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  item.read = true;
  saveDb(db);
  res.json({ notification: item });
});

app.post('/api/notifications/read-all', requirePermission('notifications', 'inbox', 'update'), (_req, res) => {
  const db = loadDb();
  for (const n of db.notifications) n.read = true;
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/alert-rules', requirePermission('notifications', 'rules', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<AlertRule>;
  if (!body.name?.trim() || !body.triggerEvent) {
    res.status(400).json({ error: 'Rule name and trigger event are required.' });
    return;
  }
  if (body.webhookUrl) {
    const check = validateOutboundWebhookUrl(body.webhookUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Blocked outbound webhook URL.' });
      return;
    }
  }
  const rule: AlertRule = {
    id: `rule-${crypto.randomUUID().slice(0, 8)}`,
    name: body.name.trim(),
    triggerEvent: body.triggerEvent,
    channels: Array.isArray(body.channels) && body.channels.length > 0 ? body.channels : ['email'],
    recipientTarget: body.recipientTarget?.trim() || db.settings.supportEmail,
    webhookUrl: body.webhookUrl?.trim() || undefined,
    enabled: body.enabled ?? true,
    createdAt: new Date().toISOString(),
  };
  db.alertRules.unshift(rule);
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `alert-rules/${rule.id}`,
    summary: `Created alert rule "${rule.name}" for ${rule.triggerEvent}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ rule });
});

app.patch('/api/alert-rules/:id', requirePermission('notifications', 'rules', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const rule = db.alertRules.find((r) => r.id === req.params.id);
  if (!rule) {
    res.status(404).json({ error: 'Alert rule not found.' });
    return;
  }
  const body = req.body as Partial<AlertRule>;
  if (body.webhookUrl !== undefined) {
    const check = validateOutboundWebhookUrl(body.webhookUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Blocked outbound webhook URL.' });
      return;
    }
    rule.webhookUrl = body.webhookUrl.trim() || undefined;
  }
  if (typeof body.enabled === 'boolean') rule.enabled = body.enabled;
  if (body.name?.trim()) rule.name = body.name.trim();
  if (body.recipientTarget?.trim()) rule.recipientTarget = body.recipientTarget.trim();
  if (Array.isArray(body.channels) && body.channels.length > 0) rule.channels = body.channels;
  saveDb(db);
  res.json({ rule });
});

app.delete('/api/alert-rules/:id', requirePermission('notifications', 'rules', 'update'), (req, res) => {
  const db = loadDb();
  db.alertRules = db.alertRules.filter((r) => r.id !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

// ============================================================================
// SYSTEM MANAGEMENT CONSOLE (USERS, ROLES, HISTORY, SECURITY AUDIT)
// ============================================================================

app.get('/api/management/users', requirePermission('management', 'users', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ users: db.users.map(toPublicUser), roles: db.roles });
});

app.post('/api/management/users', requirePermission('management', 'users', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const body = req.body as Partial<SystemUser> & { password?: string };
  if (!body.username?.trim() || !body.email?.trim() || !body.fullName?.trim() || !body.roleId) {
    res.status(400).json({ error: 'Username, email, full name, and role are required.' });
    return;
  }
  const cleanUser = body.username.trim().replace(/^@/, '').toLowerCase();
  const cleanEmail = body.email.trim().toLowerCase();
  if (db.users.some((u) => u.username.toLowerCase() === cleanUser || u.email.toLowerCase() === cleanEmail)) {
    res.status(409).json({ error: 'A user with that username or email already exists.' });
    return;
  }
  const role = db.roles.find((r) => r.id === body.roleId);
  if (!role) {
    res.status(400).json({ error: 'Invalid role selected.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const created: SystemUser = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    username: cleanUser,
    email: cleanEmail,
    fullName: body.fullName.trim(),
    phone: body.phone?.trim() || '',
    roleId: role.id,
    roleName: role.name,
    status: 'Active',
    linkedDriverId: body.linkedDriverId || undefined,
    terminal: body.terminal?.trim() || '',
    region: body.region?.trim() || '',
    avatarUrl: sanitizeAvatarUrl(body.avatarUrl),
    passwordHash: body.password && body.password.length >= 6 ? hashPassword(body.password) : '',
    passkeys: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.users.unshift(created);
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `users/${created.id}`,
    summary: `Created system user @${created.username} with role ${role.name}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  appendHistoryAction(db, {
    module: 'Management',
    action: 'USER_CREATED',
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    entityCode: `@${created.username}`,
    summary: `Provisioned @${created.username} (${role.name}).`,
  });
  saveDb(db);
  res.status(201).json({ user: toPublicUser(created) });
});

app.patch('/api/management/users/:id', requirePermission('management', 'users', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const body = req.body as Partial<SystemUser> & { password?: string };
  const prevStatus = target.status;
  const prevRole = target.roleId;

  if (body.fullName?.trim()) target.fullName = body.fullName.trim();
  if (body.email?.trim()) target.email = body.email.trim().toLowerCase();
  if (body.phone !== undefined) target.phone = body.phone.trim();
  if (body.terminal !== undefined) target.terminal = body.terminal.trim();
  if (body.region !== undefined) target.region = body.region.trim();
  if (body.avatarUrl !== undefined) target.avatarUrl = sanitizeAvatarUrl(body.avatarUrl);
  if (body.linkedDriverId !== undefined) target.linkedDriverId = body.linkedDriverId || undefined;
  if (body.roleId && body.roleId !== target.roleId) {
    const newRole = db.roles.find((r) => r.id === body.roleId);
    if (newRole) {
      target.roleId = newRole.id;
      target.roleName = newRole.name;
    }
  }
  if (body.status && ['Active', 'Locked', 'Disabled'].includes(body.status)) {
    if (target.id === actor.id && body.status !== 'Active') {
      res.status(400).json({ error: 'You cannot lock or disable your own active account.' });
      return;
    }
    target.status = body.status;
  }
  if (body.password && body.password.length >= 6) {
    target.passwordHash = hashPassword(body.password);
  }
  target.updatedAt = new Date().toISOString();

  const actionType =
    prevStatus !== target.status && target.status !== 'Active'
      ? 'ACCOUNT_LOCK'
      : prevRole !== target.roleId
      ? 'PERMISSION_CHANGE'
      : 'UPDATE';

  appendAuditLog(db, {
    actionType,
    status: actionType === 'ACCOUNT_LOCK' ? 'Warning' : 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `users/${target.id}`,
    summary: `Updated user @${target.username} (role: ${target.roleName}, status: ${target.status}).`,
    details: { prevStatus, nextStatus: target.status, prevRole, nextRole: target.roleId },
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ user: toPublicUser(target) });
});

app.delete('/api/management/users/:id', requirePermission('management', 'users', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.id === actor.id || target.roleId === 'role-super-admin') {
    res.status(400).json({ error: 'Super Admin or current user cannot be deleted.' });
    return;
  }
  db.users = db.users.filter((u) => u.id !== target.id);
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Warning',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `users/${target.id}`,
    summary: `Deleted user account @${target.username}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true });
});

app.get('/api/management/roles', requirePermission('management', 'roles', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ roles: db.roles });
});

app.post('/api/management/roles', requirePermission('management', 'roles', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const { name, description, permissions } = req.body as {
    name?: string;
    description?: string;
    permissions?: RolePermissionMatrix;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: 'Role name is required.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const role: RolePreset = {
    id: `role-${crypto.randomUUID().slice(0, 8)}`,
    name: name.trim(),
    description: description?.trim() || 'Custom operational role preset.',
    locked: false,
    permissions: permissions ?? createEmptyMatrix(false),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.roles.push(role);
  appendAuditLog(db, {
    actionType: 'PERMISSION_CHANGE',
    status: 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `roles/${role.id}`,
    summary: `Created custom role preset "${role.name}".`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ role });
});

app.patch('/api/management/roles/:id', requirePermission('management', 'roles', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const role = db.roles.find((r) => r.id === req.params.id);
  if (!role) {
    res.status(404).json({ error: 'Role preset not found.' });
    return;
  }
  if (role.locked) {
    res.status(403).json({ error: `${role.name} is a locked system preset and cannot be modified.` });
    return;
  }
  const { name, description, permissions } = req.body as Partial<RolePreset>;
  if (name?.trim()) role.name = name.trim();
  if (description !== undefined) role.description = description.trim();
  if (permissions) role.permissions = permissions;
  role.updatedAt = new Date().toISOString();

  for (const u of db.users) {
    if (u.roleId === role.id) u.roleName = role.name;
  }

  appendAuditLog(db, {
    actionType: 'PERMISSION_CHANGE',
    status: 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `roles/${role.id}`,
    summary: `Updated granular RBAC matrix for role "${role.name}".`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ role });
});

app.delete('/api/management/roles/:id', requirePermission('management', 'roles', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const role = db.roles.find((r) => r.id === req.params.id);
  if (!role) {
    res.status(404).json({ error: 'Role not found.' });
    return;
  }
  if (role.locked) {
    res.status(403).json({ error: 'Locked system presets cannot be deleted.' });
    return;
  }
  const assignedCount = db.users.filter((u) => u.roleId === role.id).length;
  if (assignedCount > 0) {
    res.status(409).json({ error: `Cannot delete role while ${assignedCount} user(s) are assigned to it.` });
    return;
  }
  db.roles = db.roles.filter((r) => r.id !== role.id);
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Warning',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `roles/${role.id}`,
    summary: `Deleted custom role preset "${role.name}".`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true });
});

app.get('/api/management/history', requirePermission('management', 'history', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ history: db.historyActions });
});

app.get('/api/management/audit', requirePermission('management', 'audit', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ auditLogs: db.auditLogs });
});

app.post('/api/management/audit/export-event', requirePermission('management', 'audit', 'export'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const { resource, rowCount } = req.body as { resource?: string; rowCount?: number };
  appendAuditLog(db, {
    actionType: 'EXPORT',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: resource || 'audit/csv',
    summary: `Exported ${rowCount ?? 0} records from ${resource || 'audit log'}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true });
});

// ============================================================================
// SYSTEM SETTINGS, PROFILE & BACKUPS
// ============================================================================

app.get('/api/settings', requireAuth, (_req, res) => {
  const db = loadDb();
  res.json({
    settings: db.settings,
    backupEncryptionEnabled: isBackupEncryptionConfigured(),
  });
});

app.patch('/api/settings', requirePermission('settings', 'general', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<typeof db.settings>;
  db.settings = {
    ...db.settings,
    companyName: body.companyName?.trim() || db.settings.companyName,
    hotlinePhone: body.hotlinePhone?.trim() || db.settings.hotlinePhone,
    supportEmail: body.supportEmail?.trim() || db.settings.supportEmail,
    headquartersCity: body.headquartersCity?.trim() || db.settings.headquartersCity,
    defaultLocale: body.defaultLocale || db.settings.defaultLocale,
    currency: body.currency === 'SOS' ? 'SOS' : body.currency === 'USD' ? 'USD' : db.settings.currency,
    requireAdminApprovalForLoads:
      typeof body.requireAdminApprovalForLoads === 'boolean'
        ? body.requireAdminApprovalForLoads
        : db.settings.requireAdminApprovalForLoads,
    onlyIdleVehiclesCanApply:
      typeof body.onlyIdleVehiclesCanApply === 'boolean'
        ? body.onlyIdleVehiclesCanApply
        : db.settings.onlyIdleVehiclesCanApply,
    autoDispatchShipmentOnAccept:
      typeof body.autoDispatchShipmentOnAccept === 'boolean'
        ? body.autoDispatchShipmentOnAccept
        : db.settings.autoDispatchShipmentOnAccept,
    autoDailyBackups:
      typeof body.autoDailyBackups === 'boolean'
        ? body.autoDailyBackups
        : db.settings.autoDailyBackups,
    updatedAt: new Date().toISOString(),
  };
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: 'settings/general',
    summary: 'Updated company profile and workflow automation settings.',
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ settings: db.settings });
});

app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user } = req.auth!;
  const dbUser = db.users.find((u) => u.id === user.id)!;
  const { fullName, phone, terminal, region, avatarUrl, newPassword } = req.body as {
    fullName?: string;
    phone?: string;
    terminal?: string;
    region?: string;
    avatarUrl?: string;
    newPassword?: string;
  };
  if (fullName?.trim()) dbUser.fullName = fullName.trim();
  if (phone !== undefined) dbUser.phone = phone.trim();
  if (terminal !== undefined) dbUser.terminal = terminal.trim();
  if (region !== undefined) dbUser.region = region.trim();
  if (avatarUrl !== undefined) dbUser.avatarUrl = sanitizeAvatarUrl(avatarUrl);
  if (newPassword && newPassword.length >= 8) {
    dbUser.passwordHash = hashPassword(newPassword);
  }
  dbUser.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ user: toPublicUser(dbUser) });
});

app.get('/api/backups', requirePermission('settings', 'backups', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({
    backups: db.backups,
    encryptionEnabled: isBackupEncryptionConfigured(),
  });
});

app.post('/api/backups/create', requirePermission('settings', 'backups', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const meta = createBackupSnapshot(db, user.fullName, 'manual');
  appendAuditLog(db, {
    actionType: 'SYSTEM',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `backups/${meta.id}`,
    summary: `Created manual JSON backup snapshot ${meta.id} (${meta.encrypted ? 'AES-256-GCM encrypted' : 'plain JSON'}).`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ backup: meta });
});

app.get('/api/backups/:id/download', requirePermission('settings', 'backups', 'export'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const meta = db.backups.find((b) => b.id === req.params.id);
  if (!meta) {
    res.status(404).json({ error: 'Backup snapshot not found.' });
    return;
  }
  try {
    const { raw, verified } = readBackupFile(meta);
    if (!verified) {
      res.status(500).json({ error: 'Backup integrity verification failed.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${meta.fileName}"`);
    res.send(raw);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Backup unavailable.' });
  }
});

app.post('/api/backups/:id/restore', requirePermission('settings', 'backups', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  try {
    const restored = restoreBackupSnapshot(db, req.params.id);
    appendAuditLog(restored, {
      actionType: 'SYSTEM',
      status: 'Warning',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      resource: `backups/${req.params.id}`,
      summary: `Restored datastore from backup snapshot ${req.params.id}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(restored);
    res.json({ restored: true, settings: restored.settings });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Backup restore failed.' });
  }
});

// Automated daily backup scheduler (checks every 6 hours, runs once per 24h)
setInterval(() => {
  try {
    const db = loadDb();
    if (!db.settings.autoDailyBackups) return;
    const latest = db.backups[0];
    const ageMs = latest ? Date.now() - new Date(latest.createdAt).getTime() : Infinity;
    if (ageMs >= 24 * 60 * 60 * 1000) {
      createBackupSnapshot(db, 'Automated Daily Scheduler', 'scheduled');
    }
  } catch {
    // Ignore scheduled backup error to avoid crashing server
  }
}, 6 * 60 * 60 * 1000).unref();

// ============================================================================
// VITE MIDDLEWARE (DEV) OR STATIC BUILD (PROD)
// ============================================================================

async function startServer(): Promise<void> {
  loadDb();
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = isProd ? Number(process.env.PORT) || 3000 : 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sahan Xamuul server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
