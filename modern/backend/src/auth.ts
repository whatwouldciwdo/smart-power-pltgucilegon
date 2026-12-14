import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config, LEVEL_LABELS } from './config.js';
import { pool } from './db.js';

export async function resolveExistingAvatar(foto: string | null | undefined): Promise<string> {
  const clean = path.basename((foto ?? '').trim());
  if (!clean) return '';
  try {
    await fs.access(path.join(config.uploadDir, clean));
    return clean;
  } catch {
    return '';
  }
}

export const SESSION_COOKIE_NAME = 'sp_session';

export interface SessionUser {
  id: number;
  username: string;
  nama: string;
  level: number;
  levelLabel: string;
  foto: string;
  jabatan: string;
}

interface TokenPayload {
  uid: number;
  exp: number;
}

function signToken(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string | undefined): TokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(body)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setSessionCookie(reply: FastifyReply, userId: number): void {
  const maxAgeSec = 60 * 60 * 12; // 12 hours
  const token = signToken({ uid: userId, exp: Date.now() + maxAgeSec * 1000 });
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: maxAgeSec,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export async function getSessionUser(request: FastifyRequest): Promise<SessionUser | null> {
  const token = request.cookies?.[SESSION_COOKIE_NAME];
  const payload = verifyToken(token);
  if (!payload) return null;

  const res = await pool.query<{
    id: number;
    username: string;
    nama: string;
    level: number;
    level_label: string;
    foto: string;
    jabatan: string;
    is_active: boolean;
  }>(
    `SELECT id, username, nama, level, level_label, foto, jabatan, is_active
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [payload.uid]
  );

  const row = res.rows[0];
  if (!row || !row.is_active) return null;
  return {
    id: row.id,
    username: row.username,
    nama: row.nama,
    level: row.level,
    levelLabel: row.level_label || LEVEL_LABELS[row.level] || 'User',
    foto: await resolveExistingAvatar(row.foto),
    jabatan: row.jabatan || '',
  };
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<SessionUser | null> {
  const user = await getSessionUser(request);
  if (!user) {
    reply.code(401).send({ error: 'Unauthorized' });
    return null;
  }
  return user;
}

export async function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<SessionUser | null> {
  const user = await requireAuth(request, reply);
  if (!user) return null;
  if (user.level > 2) {
    reply.code(403).send({ error: 'Forbidden: Admin access required' });
    return null;
  }
  return user;
}

/**
 * Verifies login password. Supports transparent lazy upgrade for legacy plaintext
 * passwords migrated from MariaDB `smartpower.user`.
 */
export async function verifyAndUpgradePassword(
  userId: number,
  plainInput: string,
  storedHash: string,
  isLegacyPlaintext: boolean
): Promise<boolean> {
  if (isLegacyPlaintext) {
    const a = Buffer.from(plainInput, 'utf8');
    const b = Buffer.from(storedHash, 'utf8');
    const match = a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!match) return false;
    const newHash = await bcrypt.hash(plainInput, 10);
    await pool.query(
      `UPDATE users SET password_hash = $1, password_is_legacy = FALSE, updated_at = NOW() WHERE id = $2`,
      [newHash, userId]
    );
    return true;
  }
  return bcrypt.compare(plainInput, storedHash);
}
