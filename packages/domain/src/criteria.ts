/**
 * An acceptance criterion a person checks by hand, because no gate can show it (a real device, a paid
 * service). It is part of the text, so it survives wherever a criterion can be written.
 */
const MARK = /^\[person\]\s*/i;

export const checkedByPerson = (criterion: string) => MARK.test(criterion);
export const criterionText = (criterion: string) => criterion.replace(MARK, '');
export const markCriterion = (criterion: string, person: boolean) =>
  `${person ? '[person] ' : ''}${criterionText(criterion)}`;

/** The criterion as agents read it: missing evidence would otherwise come back in every review. */
export const criterionForAgents = (criterion: string) =>
  checkedByPerson(criterion)
    ? `${criterionText(criterion)} (A person checks this one by hand before approving. The change has to do it, but nobody has to show it: missing evidence for it is not a finding.)`
    : criterion;
