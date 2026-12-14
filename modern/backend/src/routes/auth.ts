import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import {
  clearSessionCookie,
  getSessionUser,
  resolveExistingAvatar,
  setSessionCookie,
  verifyAndUpgradePassword,
} from '../auth.js';
import { LEVEL_LABELS } from '../config.js';
import { pool } from '../db.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/status', async () => {
    const res = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
    const count = Number(res.rows[0]?.cnt ?? '0');
    return { needsBootstrap: count === 0 };
  });

  app.post<{
    Body: { nama?: string; username?: string; password?: string };
  }>('/api/auth/bootstrap', async (request, reply) => {
    const countRes = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
    if (Number(countRes.rows[0]?.cnt ?? '0') > 0) {
      return reply.code(409).send({ error: 'Setup already completed; users already exist' });
    }

    const nama = (request.body?.nama ?? '').trim();
    const username = (request.body?.username ?? '').trim();
    const password = request.body?.password ?? '';

    if (!nama || !username || password.length < 4) {
      return reply.code(400).send({ error: 'Nama, username, and password (min 4 chars) are required' });
    }

    const hash = await bcrypt.hash(password, 10);
    const ins = await pool.query<{
      id: number;
      username: string;
      nama: string;
      level: number;
      level_label: string;
      foto: string;
      jabatan: string;
    }>(
      `INSERT INTO users (nama, username, password_hash, password_is_legacy, level, level_label)
       VALUES ($1, $2, $3, FALSE, 2, $4)
       RETURNING id, username, nama, level, level_label, foto, jabatan`,
      [nama, username, hash, LEVEL_LABELS[2]]
    );

    const user = ins.rows[0];
    setSessionCookie(reply, user.id);
    return {
      user: {
        id: user.id,
        username: user.username,
        nama: user.nama,
        level: user.level,
        levelLabel: user.level_label,
        foto: user.foto,
        jabatan: user.jabatan,
      },
    };
  });

  app.post<{
    Body: { username?: string; password?: string };
  }>('/api/auth/login', async (request, reply) => {
    const username = (request.body?.username ?? '').trim();
    const password = request.body?.password ?? '';

    if (!username || !password) {
      return reply.code(400).send({ error: 'Username and password are required' });
    }

    const res = await pool.query<{
      id: number;
      username: string;
      nama: string;
      password_hash: string;
      password_is_legacy: boolean;
      level: number;
      level_label: string;
      foto: string;
      jabatan: string;
      is_active: boolean;
    }>(
      `SELECT id, username, nama, password_hash, password_is_legacy, level, level_label, foto, jabatan, is_active
       FROM users
       WHERE username = $1
       LIMIT 1`,
      [username]
    );

    const user = res.rows[0];
    if (!user || !user.is_active) {
      return reply.code(401).send({ error: 'Username atau password salah' });
    }

    const valid = await verifyAndUpgradePassword(
      user.id,
      password,
      user.password_hash,
      user.password_is_legacy
    );
    if (!valid) {
      return reply.code(401).send({ error: 'Username atau password salah' });
    }

    setSessionCookie(reply, user.id);
    return {
      user: {
        id: user.id,
        username: user.username,
        nama: user.nama,
        level: user.level,
        levelLabel: user.level_label || LEVEL_LABELS[user.level] || 'User',
        foto: await resolveExistingAvatar(user.foto),
        jabatan: user.jabatan || '',
      },
    };
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request, reply) => {
    const user = await getSessionUser(request);
    if (!user) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    return { user };
  });
}
