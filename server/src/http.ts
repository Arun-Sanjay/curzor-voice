// Shared reply helpers: every error is a JSON ApiError, and the tutor's
// server-sent events are written straight to the socket, one event per
// write, so each delta reaches the browser at once.

import type { FastifyReply, FastifyRequest } from "fastify";
import type { ApiError } from "../../shared/protocol";
import type { RateLimiter } from "./rateLimit";

export function sendApiError(reply: FastifyReply, statusCode: number, error: string, message: string): FastifyReply {
  const body: ApiError = { error, message };
  return reply.code(statusCode).header("cache-control", "no-store").type("application/json; charset=utf-8").send(body);
}

/** Sends a 429 ApiError and returns false when the caller's IP is over the limit. */
export function passesRateLimit(limiter: RateLimiter, request: FastifyRequest, reply: FastifyReply, what: string): boolean {
  const decision = limiter.check(request.ip || "unknown");
  if (decision.allowed) return true;
  reply.header("retry-after", String(decision.retryAfterSeconds));
  sendApiError(reply, 429, "rate_limited", `Too many ${what} requests. Try again in ${decision.retryAfterSeconds} seconds.`);
  return false;
}

export interface EventStream<Event> {
  /** Writes one `data: <json>` event; ignored once the stream has ended or the client left. */
  send(event: Event): void;
  end(): void;
  /** Aborts when the client disconnects, so the upstream model call stops too. */
  readonly signal: AbortSignal;
  readonly isOpen: boolean;
}

/** Takes the response over from Fastify and opens a text/event-stream on it. */
export function openEventStream<Event>(request: FastifyRequest, reply: FastifyReply): EventStream<Event> {
  const abortController = new AbortController();
  let ended = false;
  reply.hijack();
  const response = reply.raw;
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    // Tells nginx-style proxies not to buffer the stream.
    "x-accel-buffering": "no",
  });
  response.flushHeaders();
  // Small events must not wait for Nagle's algorithm.
  request.raw.socket?.setNoDelay(true);

  // "close" on the response fires when the connection goes away; before the
  // stream has ended that means the client left (closed the tab, interrupted).
  response.on("close", () => {
    if (!ended) {
      ended = true;
      abortController.abort();
    }
  });

  return {
    send(event) {
      if (ended || response.destroyed || response.writableEnded) return;
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    end() {
      if (ended) return;
      ended = true;
      if (!response.writableEnded) response.end();
    },
    get signal() {
      return abortController.signal;
    },
    get isOpen() {
      return !ended && !response.destroyed;
    },
  };
}
