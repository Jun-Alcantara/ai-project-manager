import { UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';

/** Long enough to keep proxies from reaping an idle stream, short enough to notice. */
const KEEPALIVE_MS = 15_000;

/**
 * `EventSource` cannot set an Authorization header, so a stream authenticates
 * with the same JWT in the query string — the shape the feature-discovery
 * stream already uses. Returns the user id so callers can do their own access
 * check on top; a valid token is not by itself permission to watch a board.
 */
export function verifyStreamToken(
  jwtService: JwtService,
  token: string,
): string {
  if (!token) {
    throw new UnauthorizedException('Token query parameter is required');
  }
  try {
    return jwtService.verify<{ sub: string }>(token).sub;
  } catch {
    throw new UnauthorizedException('Invalid or expired token');
  }
}

/**
 * Holds a response open and pumps whatever the subscription hands it. Cleanup
 * is driven by the client closing the socket, which is the only way one of
 * these ever ends.
 */
export function openSseStream<T>(
  req: Request,
  res: Response,
  subscribe: (send: (event: T) => void) => () => void,
): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  // Render and nginx both buffer proxied responses by default, which holds
  // events back until the buffer fills — this is what makes them flow.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // Tells the client the subscription is live rather than still connecting, so
  // it can stop treating what it has as possibly stale.
  res.write('event: ready\ndata: {}\n\n');

  const unsubscribe = subscribe((event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  const keepalive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, KEEPALIVE_MS);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepalive);
    unsubscribe();
    res.end();
  };
  req.on('close', close);
  req.on('error', close);
}
