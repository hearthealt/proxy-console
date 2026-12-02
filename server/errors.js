export class HttpError extends Error {
  constructor(status, message, code = 'invalid_request_error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function requireThat(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}
