import 'reflect-metadata';
import { Controller, Get, Res } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Response } from 'express';
import { ClientRequest, get, IncomingMessage, Server } from 'node:http';
import { SSEManager } from '../src/common/sse/sse-manager';

@Controller()
class SSEShutdownTestController {
  constructor(private readonly sse: SSEManager) {}

  @Get('events')
  stream(@Res() response: Response): void {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    const connection = this.sse.connect('synthetic-user', 'synthetic-tenant');
    this.sse.bind(connection as never, response);
    response.write(': connected\n\n');
  }
}

async function withDeadline<T>(operation: Promise<T>, label: string, milliseconds = 1000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded ${milliseconds} ms`)), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

describe('SSEManager HTTP shutdown', () => {
  it('ends a managed SSE response before app.close() waits for the HTTP server', async () => {
    const module = await Test.createTestingModule({
      controllers: [SSEShutdownTestController],
      providers: [SSEManager],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    const server = app.getHttpServer() as Server;
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let closing: Promise<void> | undefined;

    try {
      await app.listen(0, '127.0.0.1');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP test server');
      response = await withDeadline(new Promise<IncomingMessage>((resolve, reject) => {
        request = get({ hostname: '127.0.0.1', port: address.port, path: '/events', agent: false }, (stream) => {
          response = stream;
          // Cleanup may destroy the stream after a failing deadline; never leave an unhandled error.
          stream.on('error', () => undefined);
          stream.resume();
          resolve(stream);
        });
        request.once('error', reject);
      }), 'SSE connection', 2000);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('text/event-stream');
      expect(response.readableEnded).toBe(false);
      const streamEnded = new Promise<void>((resolve, reject) => {
        response!.once('end', resolve);
        response!.once('error', reject);
      });

      closing = app.close();
      await withDeadline(Promise.all([closing, streamEnded]), 'Managed SSE shutdown');

      expect(response.readableEnded).toBe(true);
      expect(response.complete).toBe(true);
      expect(server.listening).toBe(false);
    } finally {
      // Force-release the socket even on the unfixed manager, so the regression fails without hanging Jest.
      response?.destroy();
      request?.destroy();
      server.closeAllConnections();
      await withDeadline(closing ?? app.close(), 'SSE test cleanup', 2000);
    }
  }, 10000);
});
