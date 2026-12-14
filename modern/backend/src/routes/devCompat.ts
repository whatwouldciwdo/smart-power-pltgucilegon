import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireAdmin } from '../auth.js';
import { flushDirtyReadingsToHistory, ingestLegacyDevPayload } from '../telemetry.js';

const LEGACY_DEV_NAMES = [
  'Dev1',
  'Dev2',
  'Dev3',
  'Dev4',
  'Dev5',
  'Dev6',
  'Dev8',
  'Dev10',
  'Dev7111',
  'Dev944',
] as const;

export async function devCompatRoutes(app: FastifyInstance): Promise<void> {
  const registerEndpoint = (devName: string) => {
    const handler = async (
      request: FastifyRequest<{ Body: Record<string, unknown> }>,
      reply: FastifyReply
    ) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      await ingestLegacyDevPayload(devName, body);
      return reply.type('text/plain').send('OK');
    };

    app.post(`/Dev/${devName}.php`, handler);
    app.post(`/SmartPower/Dev/${devName}.php`, handler);
  };

  for (const name of LEGACY_DEV_NAMES) {
    registerEndpoint(name);
  }

  /**
   * Admin-only telemetry simulator for verifying live WebSocket gauges,
   * building detail tables, and historical logging without field PLCs.
   */
  app.post<{ Querystring: { persist?: string } }>('/api/dev/simulate', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const j = (base: number, spread: number) =>
      Number((base + (Math.random() - 0.5) * spread).toFixed(2));

    await ingestLegacyDevPayload('Dev1', {
      val1: 0, val2: 0, val3: 15, val4: 28000,
      val5: j(3.4, 0.8), val6: j(365, 2), val7: j(364, 2), val8: j(365, 2),
      val9: j(211, 1.5), val10: j(210, 1.5), val11: j(210, 1.5), val12: j(364.8, 1.5),
      val13: j(24.5, 4), val14: j(34.2, 4), val15: j(17.1, 3), val16: j(35, 8),
      val17: 0.18, val18: 0.55, val19: j(50.0, 0.1), temp1: j(33.8, 1.5),
    });

    await ingestLegacyDevPayload('Dev2', {
      val1: 0, val2: 1, val3: 37800, val4: 12000,
      val5: j(14.5, 2.2), val6: j(366, 2), val7: j(367, 2), val8: j(365, 2),
      val9: j(209, 1.5), val10: j(213, 1.5), val11: j(211, 1.5), val12: j(366.1, 1.5),
      val13: j(32.0, 4), val14: j(19.5, 3), val15: j(19.1, 3), val16: j(36, 6),
      val17: 0.4, val18: 1.1, val19: j(50.02, 0.1), temp1: j(25.2, 1.2),
    });

    await ingestLegacyDevPayload('Dev3', {
      val1: 0, val2: 0, val3: 20, val4: 5000,
      val5: j(22.4, 4.0), val6: j(380, 2), val7: j(381, 2), val8: j(379, 2),
      val9: j(220, 1.5), val10: j(220, 1.5), val11: j(219, 1.5), val12: j(380, 1.5),
      val13: j(34.0, 5), val14: j(33.5, 5), val15: j(34.1, 5), val16: 1.8,
      val17: 0.3, val18: 0.4, val19: j(50.0, 0.08), val20: j(17.5, 3), val21: j(16.8, 3),
    });

    await ingestLegacyDevPayload('Dev4', {
      val1: 0, val2: 0, val3: 2, val4: 4100,
      val5: j(0.95, 0.3), val6: j(379, 2), val7: j(380, 2), val8: j(379, 2),
      val9: j(219, 1), val10: j(220, 1), val11: j(219, 1), val12: j(379.5, 1),
      val13: j(1.6, 0.4), val14: j(1.5, 0.4), val15: j(1.6, 0.4), val16: 2.1,
      val17: 0.2, val18: 0.3, val19: j(50.01, 0.06), val20: j(3.1, 0.6),
    });

    await ingestLegacyDevPayload('Dev5', {
      val1: 0, val2: 0, val3: 15, val4: 9000,
      val5: j(14.8, 2.5), val6: j(381, 2), val7: j(381, 2), val8: j(380, 2),
      val9: j(220, 1), val10: j(220, 1), val11: j(220, 1), val12: j(380.6, 1),
      val13: j(22.4, 4), val14: j(22.1, 4), val15: j(22.6, 4), val16: 1.5,
      val17: 0.25, val18: 0.35, val19: j(50.0, 0.06), val20: j(11.2, 2), val21: j(11.5, 2),
    });
    await ingestLegacyDevPayload('Dev10', { val1: j(10.8, 2) });

    await ingestLegacyDevPayload('Dev6', {
      val1: 0, val2: 0, val3: 6, val4: 1200,
      val5: j(4.1, 0.9), val6: j(380, 2), val7: j(380, 2), val8: j(379, 2),
      val9: j(220, 1), val10: j(219, 1), val11: j(220, 1), val12: j(379.8, 1),
      val13: j(6.4, 1.5), val14: j(6.2, 1.5), val15: j(6.3, 1.5), val16: 1.4,
      val17: 0.2, val18: 0.3, val19: j(50.01, 0.06), val20: j(6.5, 1.2), val21: j(6.3, 1.2),
    });

    await ingestLegacyDevPayload('Dev7111', {
      val1: j(224, 1.5), val2: j(12.5, 2.5), val3: j(2800, 450), val4: j(180, 40),
      val5: 2992, val6: 0.99, val7: j(50.0, 0.08), val8: 2994,
      val9: j(2750, 300), val10: 5986, val11: 185, val12: 100, val13: 85,
      val20: j(6.1, 1.1), val21: j(5.9, 1.1),
    });

    let flushed = 0;
    if (request.query?.persist === 'true') {
      flushed = await flushDirtyReadingsToHistory();
    }

    return { ok: true, simulatedMeters: 7, persistedRows: flushed };
  });
}
