export class BudgetExceededError extends Error {
  constructor(message, resumeAt) { super(message); this.name = 'BudgetExceededError'; this.resumeAt = resumeAt; }
}
export class NonRetryableError extends Error {
  constructor(message) { super(message); this.name = 'NonRetryableError'; }
}
export class NotConfiguredError extends NonRetryableError {
  constructor(message) { super(message); this.name = 'NotConfiguredError'; }
}
