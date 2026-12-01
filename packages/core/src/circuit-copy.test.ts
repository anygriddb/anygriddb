import { describe, expect, it } from "vitest";
import { copiedState, openedCircuit } from "./circuit-copy";
import {
  assertCircuitDefinition,
  circuitDefinitionSchema,
  type CircuitDefinition,
} from "./schemas";

type State = CircuitDefinition["states"][number];
type Step = CircuitDefinition["steps"][number];

const state = (key: string, more: Partial<State> = {}): State => ({
  key,
  label: key,
  initial: false,
  writable: true,
  writableFields: null,
  delete: true,
  seal: false,
  ...more,
});
const SEALED = { writable: false, delete: false, seal: true };
const step = (
  from: string,
  to: string,
  signature: Step["signature"] = "none",
): Step => ({
  key: `${from}_${to}`,
  label: to,
  from,
  to,
  reason: false,
  fields: [],
  signature,
  fourEyes: false,
  roles: ["owner"],
  madeRoles: [],
});
const circuit = (states: State[], steps: Step[]): CircuitDefinition => ({
  name: "Circuit",
  states: [state("draft", { initial: true }), ...states],
  steps,
});

describe("where a copied row goes", () => {
  const compliance = circuit(
    [state("submitted"), state("locked", SEALED), state("signed", SEALED)],
    [
      step("draft", "submitted"),
      step("submitted", "locked"),
      step("locked", "signed", "password"),
      step("locked", "draft"),
      step("signed", "draft"),
    ],
  );

  it("keeps its state, unless that state says it was signed", () => {
    for (const key of ["draft", "submitted", "locked"]) {
      expect(copiedState(compliance, key)).toEqual({ key, signed: false });
    }
    expect(copiedState(compliance, "signed")).toEqual({
      key: "locked",
      signed: true,
    });
  });

  it("goes back past several signatures, as far as it is as closed", () => {
    const twice = circuit(
      [state("held", SEALED), state("once", SEALED), state("twice", SEALED)],
      [
        step("draft", "held"),
        step("held", "once", "password"),
        step("once", "twice", "step_up"),
      ],
    );
    expect(copiedState(twice, "twice")).toEqual({ key: "held", signed: true });
  });

  it("keeps the state of a signed row that going back would open", () => {
    for (const before of [
      state("review"),
      state("review", { writable: false, delete: true }),
      state("review", { writable: false, delete: false }),
    ]) {
      expect(
        copiedState(
          circuit(
            [before, state("approved", SEALED)],
            [step("draft", "review"), step("review", "approved", "password")],
          ),
          "approved",
        ),
      ).toEqual({ key: "approved", signed: true });
    }
  });

  it("compares the fields two writable states leave open", () => {
    const from = (fields: string[] | null) =>
      copiedState(
        circuit(
          [
            state("review", { writableFields: fields }),
            state("approved", { writableFields: ["note", "due"] }),
          ],
          [step("draft", "review"), step("review", "approved", "password")],
        ),
        "approved",
      ).key;
    expect(from(["note"])).toBe("review");
    expect(from([])).toBe("review");
    expect(from(["note", "amount"])).toBe("approved");
    expect(from(null)).toBe("approved");
  });

  it("says nothing of a state that a step without a signature leads to", () => {
    const either = circuit(
      [state("approved", SEALED), state("left", SEALED)],
      [step("draft", "approved", "password"), step("draft", "approved")],
    );
    expect(copiedState(either, "approved").signed).toBe(false);
    // Nor of one no step leads to any more.
    expect(copiedState(either, "left")).toEqual({ key: "left", signed: false });
  });

  it("ends on a loop of signed steps, and refuses a state it lacks", () => {
    const loop = circuit(
      [state("a", SEALED), state("b", SEALED)],
      [step("a", "b", "password"), step("b", "a", "password")],
    );
    expect(copiedState(loop, "a")).toEqual({ key: "a", signed: true });
    expect(() => copiedState(loop, "elsewhere")).toThrow("Invalid status");
  });
});

describe("the circuit a copy has while its rows are written", () => {
  it("opens its first state, and leads straight to each other one", () => {
    const held = circuit(
      [state("approved", SEALED), state("left", SEALED)],
      [step("draft", "approved", "password")],
    );
    held.states[0] = state("draft", {
      ...SEALED,
      initial: true,
      writableFields: ["note"],
    });
    const opened = openedCircuit(held);
    expect(opened.first).toBe("draft");
    expect(opened.circuit.states).toEqual([
      state("draft", { initial: true }),
      state("approved", SEALED),
      state("left", SEALED),
    ]);
    expect(
      opened.circuit.steps.map(({ key, from, to, roles, madeRoles }) => ({
        key,
        from,
        to,
        roles,
        madeRoles,
      })),
    ).toEqual(
      ["approved", "left"].map((to) => ({
        key: opened.stepTo.get(to),
        from: "draft",
        to,
        roles: [],
        madeRoles: [],
      })),
    );
    // What the circuit's editor may save, the copy's may too.
    expect(circuitDefinitionSchema.parse(opened.circuit)).toEqual(
      opened.circuit,
    );
    expect(() => assertCircuitDefinition(opened.circuit)).not.toThrow();
    // The circuit the copy keeps is untouched.
    expect(held.states[0].seal).toBe(true);
  });

  it("holds the most states a circuit may have", () => {
    const most = circuit(
      Array.from({ length: 29 }, (_, index) => state(`s${index}`)),
      [],
    );
    expect(
      circuitDefinitionSchema.safeParse(openedCircuit(most).circuit).success,
    ).toBe(true);
  });

  it("refuses a circuit with no first state", () => {
    expect(() =>
      openedCircuit({ name: "None", states: [state("a")], steps: [] }),
    ).toThrow("Invalid status");
  });
});
