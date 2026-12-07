import type { RiskLevel, TaskCreate } from '@factory/contracts';

export interface RiskAssessment {
  level: RiskLevel;
  reasons: string[];
  /** High/critical work requires independent cross-provider review and explicit approval. */
  requiresCrossProviderReview: boolean;
  requiresHumanApproval: boolean;
}

const ORDER: RiskLevel[] = ['low', 'medium', 'high', 'critical'];
const max = (a: RiskLevel, b: RiskLevel): RiskLevel => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

const CRITICAL_TEXT = [
  /drop\s+(table|database)/i,
  /delete\s+production/i,
  /production\s+data/i,
  /truncate\s+table/i,
];
const HIGH_TEXT = [
  /\bauth(entication|orization)?\b/i,
  /\bpermission/i,
  /\bpayment/i,
  /\bpassword/i,
  /\bsecret/i,
  /\bmigration/i,
  /\brbac\b/i,
  /\bpii\b/i,
];
const HIGH_PATHS = [
  /auth/i,
  /security/i,
  /migrations?\//i,
  /prisma\//i,
  /infra(structure)?\//i,
  /\.github\/workflows/i,
  /docker/i,
  /terraform/i,
  /\.env/i,
];

/** Deterministic, explainable risk classification. Humans may override (recorded in the audit trail). */
export function classifyRisk(
  task: Pick<TaskCreate, 'kind' | 'title' | 'objective' | 'description' | 'allowedPaths' | 'risk'>,
): RiskAssessment {
  const reasons: string[] = [];
  let level: RiskLevel = task.kind === 'docs' || task.kind === 'test' ? 'low' : 'medium';
  reasons.push(`base level from kind "${task.kind}": ${level}`);
  if (task.kind === 'security') {
    level = max(level, 'high');
    reasons.push('security task kind');
  }
  const text = `${task.title}\n${task.objective}\n${task.description}`;
  for (const re of CRITICAL_TEXT)
    if (re.test(text)) {
      level = max(level, 'critical');
      reasons.push(`text matches ${re}`);
    }
  for (const re of HIGH_TEXT)
    if (re.test(text)) {
      level = max(level, 'high');
      reasons.push(`text matches ${re}`);
    }
  for (const p of task.allowedPaths)
    for (const re of HIGH_PATHS)
      if (re.test(p)) {
        level = max(level, 'high');
        reasons.push(`path "${p}" matches ${re}`);
      }
  if (task.risk && task.risk !== level) {
    reasons.push(`explicit override: ${level} -> ${task.risk}`);
    level = task.risk;
  }
  return {
    level,
    reasons,
    requiresCrossProviderReview: level === 'high' || level === 'critical',
    requiresHumanApproval: true, // Level 2 default: merge always needs a human.
  };
}
