import type { AutonomyLevel, RiskLevel } from '@factory/contracts';

export interface AutonomyPermissions {
  level: AutonomyLevel;
  mayModifyCode: boolean;
  mayRunGateCommands: boolean;
  mayPreparePullRequest: boolean;
  /** Whether a merge for the given risk may proceed without a human approval. */
  mayMergeWithoutApproval: (risk: RiskLevel) => boolean;
}

export function autonomyPermissions(level: AutonomyLevel): AutonomyPermissions {
  return {
    level,
    mayModifyCode: level >= 1,
    mayRunGateCommands: level >= 1,
    mayPreparePullRequest: level >= 2,
    // Only explicitly low-risk work may auto-merge, and only from level 3 upward. Production is never automatic.
    mayMergeWithoutApproval: (risk) => level >= 3 && risk === 'low',
  };
}

export const DEFAULT_AUTONOMY_LEVEL: AutonomyLevel = 2;
