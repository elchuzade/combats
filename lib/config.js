// Game rules and every limit that protects the AI bill. Each limit can be
// changed with an environment variable of the same name, without a code change.

const num = (name, fallback) => {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) && value >= 0 ? value : fallback;
};

export const ZONES = ['head', 'body', 'legs'];
export const WIN_HITS = 10;
// Two players who always guess right would never finish, and each round costs money.
export const MAX_ROUNDS = 40;
export const PICK_MS = 10_000;
// Time the page needs to show the last round's two exchanges before the next clock starts.
export const REVEAL_MS = 4_500;
// Rounds a person can miss in a row before they forfeit.
export const MAX_MISSED = 2;
// A fight that is left earlier than this counts for nobody.
export const MIN_COUNTED_ROUNDS = 3;

export const limits = () => ({
  // Hard ceiling on money: no AI call starts unless its worst case still fits.
  dailyBudgetUsd: num('DAILY_BUDGET_USD', 2),
  monthlyBudgetUsd: num('MONTHLY_BUDGET_USD', 20),
  // Fights with at least one AI agent.
  aiPerVisitorHour: num('AI_FIGHTS_PER_VISITOR_HOUR', 6),
  aiPerVisitorDay: num('AI_FIGHTS_PER_VISITOR_DAY', 20),
  aiPerDay: num('AI_FIGHTS_PER_DAY', 200),
  aiAtOncePerVisitor: num('AI_FIGHTS_AT_ONCE_PER_VISITOR', 2),
  aiAtOnce: num('AI_FIGHTS_AT_ONCE', 8),
  // Fights without AI cost nothing, so this only stops someone flooding the table.
  freePerVisitorHour: num('FREE_FIGHTS_PER_VISITOR_HOUR', 60),
});
