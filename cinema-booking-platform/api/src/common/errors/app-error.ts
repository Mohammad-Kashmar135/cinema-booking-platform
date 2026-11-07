import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Domain error with a stable machine-readable code the client can localise.
 * The `message` is an English developer-facing fallback.
 */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super({ statusCode: status, code, message, details }, status);
  }

  static badRequest(code: string, message: string, details?: Record<string, unknown>) {
    return new AppError(HttpStatus.BAD_REQUEST, code, message, details);
  }
  static notFound(code: string, message: string) {
    return new AppError(HttpStatus.NOT_FOUND, code, message);
  }
  static conflict(code: string, message: string, details?: Record<string, unknown>) {
    return new AppError(HttpStatus.CONFLICT, code, message, details);
  }
  static forbidden(code: string, message: string) {
    return new AppError(HttpStatus.FORBIDDEN, code, message);
  }
  static unauthorized(code: string, message: string) {
    return new AppError(HttpStatus.UNAUTHORIZED, code, message);
  }
  static tooMany(code: string, message: string, details?: Record<string, unknown>) {
    return new AppError(HttpStatus.TOO_MANY_REQUESTS, code, message, details);
  }
  static unavailable(code: string, message: string) {
    return new AppError(HttpStatus.SERVICE_UNAVAILABLE, code, message);
  }
}
