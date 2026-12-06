import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FieldMarks } from "./field-marks";

i18n.load("en", {});
i18n.activate("en");

function marks(required: boolean, requireReason: boolean): string {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      { i18n },
      createElement(FieldMarks, { required, requireReason }),
    ),
  );
}

/** What a screen reader reads: the text outside tags, past what is hidden. */
function spoken(markup: string): string {
  let text = "";
  let tag = "";
  let inTag = false;
  let hidden = 0;
  for (const character of markup) {
    if (character === "<") {
      inTag = true;
      tag = "";
    } else if (character === ">") {
      inTag = false;
      if (tag.startsWith("/")) hidden = Math.max(0, hidden - 1);
      else if (hidden > 0 || tag.includes('aria-hidden="true"')) hidden += 1;
    } else if (inTag) tag += character;
    else if (hidden === 0) text += character;
  }
  return text;
}

describe("FieldMarks", () => {
  it("says in words what each sign asks", () => {
    const both = marks(true, true);
    expect(spoken(both)).toBe(", Value required, Reason required");
    expect(spoken(marks(false, true))).toBe(", Reason required");
    // The signs are drawn, and kept from the screen reader.
    expect(both.match(/aria-hidden="true"[^>]*>\*</g)).toHaveLength(2);
  });

  it("draws nothing for a field that asks nothing", () => {
    expect(marks(false, false)).toBe("");
  });
});
