/**
 * The step a page shows for the one its address asks: that one when it
 * can be reached, else the last one that can before it, so that an
 * address kept from an earlier visit opens where the work can go on.
 */
export function stepShown<Step extends string>(
  steps: readonly Step[],
  asked: Step | undefined,
  reachable: (step: Step) => boolean,
): Step {
  const first = steps[0];
  if (first === undefined) throw new Error("A page of steps has a step");
  const at = asked === undefined ? 0 : Math.max(0, steps.indexOf(asked));
  for (let index = at; index > 0; index -= 1) {
    const step = steps[index];
    if (step !== undefined && reachable(step)) return step;
  }
  return first;
}
