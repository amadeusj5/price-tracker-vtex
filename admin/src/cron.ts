// Next firing of a Cloudflare cron expression, for the two the API Worker uses (worker/src/schedule.ts):
// minute and hour fields with numbers, lists, ranges and steps; day, month and weekday must be "*".
// Cloudflare runs cron triggers in UTC.

function parseField(field: string, min: number, max: number): number[] {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    let from: number;
    let to: number;
    if (range === '*') {
      from = min;
      to = max;
    } else if (range.includes('-')) {
      [from, to] = range.split('-').map(Number);
    } else {
      from = Number(range);
      to = stepText === undefined ? from : max;
    }
    if (![from, to, step].every(Number.isInteger) || step < 1 || from < min || to > max || from > to) {
      throw new Error(`unsupported cron field "${field}"`);
    }
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return [...values].sort((a, b) => a - b);
}

/** The first moment strictly after `after` when the expression fires. */
export function nextCronTime(expression: string, after: Date): Date {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 || fields.slice(2).some((field) => field !== '*')) {
    throw new Error(`unsupported cron expression "${expression}"`);
  }
  const minutes = parseField(fields[0], 0, 59);
  const hours = parseField(fields[1], 0, 23);

  const start = new Date(after.getTime());
  start.setUTCSeconds(0, 0);
  // Two days always hold the next firing of an expression that runs every day.
  for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
    for (const hour of hours) {
      for (const minute of minutes) {
        const candidate = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + dayOffset, hour, minute));
        if (candidate.getTime() > after.getTime()) return candidate;
      }
    }
  }
  throw new Error(`no firing found for "${expression}"`);
}
