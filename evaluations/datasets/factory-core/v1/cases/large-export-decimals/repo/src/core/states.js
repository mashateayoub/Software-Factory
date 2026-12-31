import { RuleError } from './errors.js';

/** `states` maps each state to the ones that may follow it. */
export function assertTransition(states, from, to) {
  if (!states[to]) throw new RuleError('UNKNOWN_STATE', `${to} is not a state`);
  if (!states[from].includes(to))
    throw new RuleError('WRONG_STATE', `${from} cannot become ${to}`, { from, to });
}
