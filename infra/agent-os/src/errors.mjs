export class Unavailable extends Error {
  constructor(message = 'Service unavailable', { retryAfterMs = 0, category = 'unavailable', httpStatus, finishReason, usage } = {}) {
    super(message);
    this.retryAfterMs = retryAfterMs;
    this.category = ['unavailable','rate-limit','http-error','incomplete-output','invalid-output'].includes(category) ? category : 'unavailable';
    this.httpStatus = Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : undefined;
    this.finishReason = ['stop','length','tool_calls','content_filter'].includes(finishReason) ? finishReason : undefined;
    this.usage = usage;
  }
}
