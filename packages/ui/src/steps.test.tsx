import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Steps } from "./steps";

const STEPS = [
  { id: "file", label: "File" },
  { id: "fields", label: "Fields" },
  { id: "preview", label: "Preview" },
] as const;

function drawn(reachable: (step: string) => boolean) {
  return renderToStaticMarkup(
    <Steps
      label="Steps of the import"
      steps={STEPS}
      current="fields"
      reachable={reachable}
      onStep={() => undefined}
    />,
  );
}

describe("the steps of a page", () => {
  it("says which step is the current one, by its number and its name", () => {
    const markup = drawn(() => true);
    expect(markup).toContain('aria-label="Steps of the import"');
    expect(markup).toMatch(/aria-current="step"[^>]*>.*2<\/span>Fields/);
    // The others may be opened: each a button.
    expect(markup.match(/<button/g)).toHaveLength(2);
  });

  it("offers no step that cannot be opened yet", () => {
    const markup = drawn((step) => step === "file");
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(markup).toContain("Preview");
  });
});
