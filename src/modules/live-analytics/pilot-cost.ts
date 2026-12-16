import { readFileSync } from 'node:fs';

// Offline only. All amounts are integer millionths of one currency for
// the same pilot window. Audience size cannot stand in for viewer time.
type Evidence = {
  currency: string;
  reconciledViewerSeconds: number;
  mediaAndEgressMicros: number;
  infrastructureMicros: number;
  moderationMicros: number;
  ceilingPerViewerMinuteMicros: number;
};

export function pilotCost(input: Partial<Evidence> | null) {
  const costs = [input?.mediaAndEgressMicros, input?.infrastructureMicros, input?.moderationMicros];
  const seconds = input?.reconciledViewerSeconds;
  const ceiling = input?.ceilingPerViewerMinuteMicros;
  if (!input?.currency || !/^[A-Z]{3}$/.test(input.currency) || !seconds || seconds <= 0 ||
      !ceiling || ceiling <= 0 || ![seconds, ceiling, ...costs].every(n => Number.isSafeInteger(n) && n! >= 0)) {
    return { outcome: 'insufficient-evidence' };
  }
  const amount = costs.reduce<bigint>((total, n) => total + BigInt(n!), 0n) * 60n;
  const time = BigInt(seconds);
  return {
    currency: input.currency,
    // Round the displayed unit cost up. Compare the original exact amounts.
    microsPerViewerMinute: ((amount + time - 1n) / time).toString(),
    outcome: amount <= time * BigInt(ceiling) ? 'within-budget' : 'over-budget',
  };
}

if (require.main === module) {
  const result = pilotCost(JSON.parse(readFileSync(0, 'utf8')));
  console.log(JSON.stringify(result));
  if (result.outcome !== 'within-budget') process.exitCode = 1;
}
