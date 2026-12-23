import fs from 'node:fs/promises';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { getSessionUser } from './auth.js';
import { config } from './config.js';
import { pool } from './db.js';
import { authRoutes } from './routes/auth.js';
import { datacenterApiRoutes, ensureDcApiKeysTable } from './routes/datacenterApi.js';
import { devCompatRoutes } from './routes/devCompat.js';
import { telemetryRoutes } from './routes/telemetryRoutes.js';
import { userRoutes } from './routes/users.js';
import { isolarRoutes } from './isolarcloud/routes.js';
import { startISolarPoller, stopISolarPoller } from './isolarcloud/service.js';
import { fusionsolarRoutes } from './fusionsolar/routes.js';
import { startFusionSolarPoller, stopFusionSolarPoller } from './fusionsolar/service.js';
import {
  flushDirtyReadingsToHistory,
  initTelemetryCache,
  registerWsClient,
  startHistoricalDaemon,
  stopHistoricalDaemon,
} from './telemetry.js';

async function main() {
  await fs.mkdir(config.uploadDir, { recursive: true });
  await ensureDcApiKeysTable();
  await initTelemetryCache();

  const app = Fastify({
    logger: {
      level: 'info',
    },
  });

  await app.register(fastifyCookie);
  await app.register(fastifyFormbody);
  await app.register(fastifyMultipart, {
    limits: { fileSize: 2 * 1024 * 1024 },
  });
  await app.register(fastifyWebsocket);

  // Uploaded profile avatars
  await app.register(fastifyStatic, {
    root: config.uploadDir,
    prefix: '/uploads/',
    decorateReply: false,
  });

  // Built React frontend (single-origin, 100% offline)
  let hasFrontendDist = false;
  if (config.serveFrontend) {
    try {
      await fs.access(path.join(config.frontendDistDir, 'index.html'));
      hasFrontendDist = true;
      await app.register(fastifyStatic, {
        root: config.frontendDistDir,
        prefix: '/',
        wildcard: true,
      });
    } catch {
      app.log.warn(`Frontend dist not found at ${config.frontendDistDir}; running API-only mode.`);
    }
  }

  // WebSocket live telemetry stream (authenticated via session cookie)
  app.get('/ws/telemetry', { websocket: true }, async (socket, request) => {
    const user = await getSessionUser(request);
    if (!user) {
      socket.close(1008, 'Unauthorized');
      return;
    }
    registerWsClient(socket);
  });

  await app.register(authRoutes);
  await app.register(userRoutes);
  await app.register(devCompatRoutes);
  await app.register(telemetryRoutes);
  await app.register(isolarRoutes);
  await app.register(fusionsolarRoutes);
  await app.register(datacenterApiRoutes);

  // Redirect legacy browser bookmarks (/SmartPower/, /SmartPower/FM/index.php, etc.) to '/'
  // while leaving /SmartPower/Dev/* untouched for field IoT power meters.
  for (const legacyPath of [
    '/SmartPower',
    '/SmartPower/',
    '/smartpower',
    '/smartpower/',
    '/SmartPower/index.php',
    '/SmartPower/login.php',
    '/SmartPower/FM',
    '/SmartPower/FM/',
    '/SmartPower/FM/index.php',
  ]) {
    app.get(legacyPath, async (_request, reply) => reply.redirect('/'));
  }

  if (hasFrontendDist) {
    app.setNotFoundHandler((request, reply) => {
      if (
        request.url.startsWith('/api/') ||
        request.url.startsWith('/Dev/') ||
        request.url.startsWith('/SmartPower/Dev/') ||
        request.url.startsWith('/assets/') ||
        request.url.startsWith('/uploads/')
      ) {
        return reply.code(404).send({ error: 'Not Found' });
      }
      return reply.sendFile('index.html');
    });
  }

  startHistoricalDaemon();
  startISolarPoller().catch((err) => {
    app.log.warn(`iSolarCloud poller startup warning: ${err instanceof Error ? err.message : err}`);
  });
  startFusionSolarPoller().catch((err) => {
    app.log.warn(`FusionSolar poller startup warning: ${err instanceof Error ? err.message : err}`);
  });

  const shutdown = async () => {
    stopHistoricalDaemon();
    stopISolarPoller();
    stopFusionSolarPoller();
    await flushDirtyReadingsToHistory().catch(() => {});
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: config.port, host: config.host });
  app.log.info(`SmartPower v2 server listening on http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
