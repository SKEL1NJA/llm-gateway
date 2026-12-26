import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { AppError, formatErrorResponse } from "../lib/errors.js";

export function registerErrorHandling(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Request-Id", request.id);
  });

  app.setNotFoundHandler(async (request, reply) => {
    return reply
      .code(404)
      .send(
        formatErrorResponse(
          "NOT_FOUND",
          `Route ${request.method} ${request.url} not found.`,
          request.id,
        ),
      );
  });

  app.setErrorHandler(async (error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .code(error.statusCode)
        .send(
          formatErrorResponse(
            error.code,
            error.message,
            request.id,
            error.details,
          ),
        );
    }

    if (error instanceof ZodError) {
      return reply
        .code(400)
        .send(
          formatErrorResponse(
            "VALIDATION_ERROR",
            "Request validation failed.",
            request.id,
            { issues: error.issues },
          ),
        );
    }

    request.log.error({ err: error }, "unhandled error");

    return reply
      .code(500)
      .send(
        formatErrorResponse(
          "INTERNAL_ERROR",
          "Internal server error.",
          request.id,
        ),
      );
  });
}
