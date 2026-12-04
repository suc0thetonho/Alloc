export const MAX_PERIOD_DAYS = 366;

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export function periodLengthInDays(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  return Math.floor((end - start) / MILLISECONDS_PER_DAY) + 1;
}

export function exceedsMaximumPeriod(startDate: string, endDate: string): boolean {
  return periodLengthInDays(startDate, endDate) > MAX_PERIOD_DAYS;
}
