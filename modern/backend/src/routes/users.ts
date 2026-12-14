import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { requireAdmin, requireAuth, resolveExistingAvatar } from '../auth.js';
import { config, LEVEL_LABELS } from '../config.js';
import { pool } from '../db.js';

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/users', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const res = await pool.query(
      `SELECT id, nama, username, level, level_label, foto, jabatan, is_active, created_at
       FROM users
       ORDER BY id ASC`
    );
    return { users: res.rows };
  });

  app.post<{
    Body: { nama?: string; username?: string; password?: string; level?: number; jabatan?: string };
  }>('/api/users', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const nama = (request.body?.nama ?? '').trim();
    const username = (request.body?.username ?? '').trim();
    const password = request.body?.password ?? '';
    const level = Number(request.body?.level ?? 7);
    const jabatan = (request.body?.jabatan ?? '').trim();

    if (!nama || !username || password.length < 4) {
      return reply.code(400).send({ error: 'Nama, username, and password (min 4 chars) are required' });
    }
    const levelLabel = LEVEL_LABELS[level] ?? 'User';
    const hash = await bcrypt.hash(password, 10);

    try {
      const ins = await pool.query(
        `INSERT INTO users (nama, username, password_hash, password_is_legacy, level, level_label, jabatan)
         VALUES ($1, $2, $3, FALSE, $4, $5, $6)
         RETURNING id, nama, username, level, level_label, foto, jabatan, is_active, created_at`,
        [nama, username, hash, level, levelLabel, jabatan]
      );
      return reply.code(201).send({ user: ins.rows[0] });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Database error';
      if (msg.includes('unique')) {
        return reply.code(409).send({ error: 'Username sudah terdaftar' });
      }
      throw err;
    }
  });

  app.put<{
    Params: { id: string };
    Body: { nama?: string; username?: string; password?: string; level?: number; jabatan?: string; is_active?: boolean };
  }>('/api/users/:id', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid user ID' });
    }

    const nama = (request.body?.nama ?? '').trim();
    const username = (request.body?.username ?? '').trim();
    const level = Number(request.body?.level ?? 7);
    const levelLabel = LEVEL_LABELS[level] ?? 'User';
    const jabatan = (request.body?.jabatan ?? '').trim();
    const isActive = request.body?.is_active ?? true;
    const password = request.body?.password ?? '';

    if (!nama || !username) {
      return reply.code(400).send({ error: 'Nama and username are required' });
    }

    if (password.trim().length > 0) {
      const hash = await bcrypt.hash(password, 10);
      const upd = await pool.query(
        `UPDATE users
         SET nama = $1, username = $2, password_hash = $3, password_is_legacy = FALSE,
             level = $4, level_label = $5, jabatan = $6, is_active = $7, updated_at = NOW()
         WHERE id = $8
         RETURNING id, nama, username, level, level_label, foto, jabatan, is_active`,
        [nama, username, hash, level, levelLabel, jabatan, isActive, id]
      );
      if (upd.rowCount === 0) return reply.code(404).send({ error: 'User not found' });
      return { user: upd.rows[0] };
    }

    const upd = await pool.query(
      `UPDATE users
       SET nama = $1, username = $2, level = $3, level_label = $4, jabatan = $5, is_active = $6, updated_at = NOW()
       WHERE id = $7
       RETURNING id, nama, username, level, level_label, foto, jabatan, is_active`,
      [nama, username, level, levelLabel, jabatan, isActive, id]
    );
    if (upd.rowCount === 0) return reply.code(404).send({ error: 'User not found' });
    return { user: upd.rows[0] };
  });

  app.delete<{ Params: { id: string } }>('/api/users/:id', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ error: 'Invalid user ID' });
    }
    if (id === admin.id) {
      return reply.code(400).send({ error: 'Tidak dapat menghapus akun sendiri' });
    }
    const del = await pool.query('DELETE FROM users WHERE id = $1', [id]);
    if (del.rowCount === 0) return reply.code(404).send({ error: 'User not found' });
    return { ok: true };
  });

  app.put<{
    Body: { nama?: string; password?: string; jabatan?: string };
  }>('/api/profile', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const nama = (request.body?.nama ?? user.nama).trim();
    const jabatan = (request.body?.jabatan ?? user.jabatan).trim();
    const password = request.body?.password ?? '';

    if (!nama) {
      return reply.code(400).send({ error: 'Nama is required' });
    }

    if (password.trim().length > 0) {
      const hash = await bcrypt.hash(password, 10);
      await pool.query(
        `UPDATE users SET nama = $1, jabatan = $2, password_hash = $3, password_is_legacy = FALSE, updated_at = NOW() WHERE id = $4`,
        [nama, jabatan, hash, user.id]
      );
    } else {
      await pool.query(
        `UPDATE users SET nama = $1, jabatan = $2, updated_at = NOW() WHERE id = $3`,
        [nama, jabatan, user.id]
      );
    }

    const refreshed = await pool.query(
      `SELECT id, username, nama, level, level_label AS "levelLabel", foto, jabatan FROM users WHERE id = $1`,
      [user.id]
    );
    const updatedUser = refreshed.rows[0];
    if (updatedUser) {
      updatedUser.foto = await resolveExistingAvatar(updatedUser.foto);
    }
    return { user: updatedUser };
  });

  app.post('/api/profile/avatar', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const file = await request.file();
    if (!file) {
      return reply.code(400).send({ error: 'No file uploaded' });
    }

    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowed.has(file.mimetype)) {
      return reply.code(400).send({ error: 'File harus berupa JPG, PNG, atau WebP' });
    }

    const ext = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
    const filename = `user_${user.id}_${Date.now()}${ext}`;
    await fs.mkdir(config.uploadDir, { recursive: true });
    const targetPath = path.join(config.uploadDir, filename);

    await pipeline(file.file, createWriteStream(targetPath));
    if (file.file.truncated) {
      await fs.unlink(targetPath).catch(() => {});
      return reply.code(413).send({ error: 'Ukuran gambar maksimal 2MB' });
    }

    await pool.query(`UPDATE users SET foto = $1, updated_at = NOW() WHERE id = $2`, [
      filename,
      user.id,
    ]);

    return { foto: filename };
  });
}
