/**
 * A table's status circuit in a copy of the table (ADR 0167): the state
 * each copied row goes to, and the circuit the copy has while its rows
 * are written.
 */
import { AppError } from "./errors";
import type { CircuitDefinition } from "./schemas";

type State = CircuitDefinition["states"][number];

function firstState(circuit: CircuitDefinition): State {
  const first = circuit.states.find((state) => state.initial);
  if (!first) throw new AppError("invalid_status");
  return first;
}

/** Whether `state` lets nothing be done to a row that `than` does not. */
function asClosed(state: State, than: State): boolean {
  if (than.seal && !state.seal) return false;
  if (state.delete && !than.delete) return false;
  if (!state.writable) return true;
  if (!than.writable) return false;
  const allowed = than.writableFields;
  return (
    allowed === null ||
    (state.writableFields?.every((field) => allowed.includes(field)) ?? false)
  );
}

/**
 * Where a row in the state `key` goes in a copy, and whether that state
 * says the row was signed: every step into it asks for a signature. A
 * signature stays with what was signed, so such a row goes back to the
 * nearest state before it that says no such thing and is as closed. When
 * there is none, it keeps its own: a copy never opens a row.
 */
export function copiedState(
  circuit: CircuitDefinition,
  key: string,
): { key: string; signed: boolean } {
  const states = new Map(circuit.states.map((state) => [state.key, state]));
  const own = states.get(key);
  if (!own) throw new AppError("invalid_status");
  const stepsInto = (state: State) =>
    circuit.steps.filter((step) => step.to === state.key);
  const saysSigned = (state: State) => {
    const into = stepsInto(state);
    return (
      !state.initial &&
      into.length > 0 &&
      into.every((step) => step.signature !== "none")
    );
  };
  if (!saysSigned(own)) return { key, signed: false };
  const seen = new Set([key]);
  let reached = [own];
  while (reached.length > 0) {
    const before: State[] = [];
    for (const step of reached.flatMap(stepsInto)) {
      const state = states.get(step.from);
      if (!state || seen.has(state.key) || !asClosed(state, own)) continue;
      seen.add(state.key);
      before.push(state);
    }
    const unsigned = before.find((state) => !saysSigned(state));
    if (unsigned) return { key: unsigned.key, signed: true };
    reached = before;
  }
  return { key, signed: true };
}

/**
 * The circuit a copy has while its rows are written, and the key of the
 * step that puts a row in each state. Its first state lets the rows and
 * their links be written, whatever it allows once the copy is made. From
 * there, one step goes straight to each other state, the ones no step
 * leads to any more included. No role is named on them: only the copy
 * takes them.
 */
export function openedCircuit(circuit: CircuitDefinition): {
  circuit: CircuitDefinition;
  first: string;
  stepTo: ReadonlyMap<string, string>;
} {
  const first = firstState(circuit);
  const others = circuit.states.filter((state) => state !== first);
  const stepTo = new Map(
    others.map((state, index) => [state.key, `copied_${index + 1}`]),
  );
  return {
    first: first.key,
    stepTo,
    circuit: {
      name: circuit.name,
      states: circuit.states.map((state) =>
        state === first
          ? {
              ...state,
              writable: true,
              writableFields: null,
              delete: true,
              seal: false,
            }
          : state,
      ),
      steps: others.map((state) => ({
        key: stepTo.get(state.key) ?? "",
        label: state.label,
        from: first.key,
        to: state.key,
        reason: false,
        fields: [],
        signature: "none" as const,
        fourEyes: false,
        roles: [],
        madeRoles: [],
      })),
    },
  };
}
