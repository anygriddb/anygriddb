import { describe, expect, it } from "vitest";
import { INSTANT_ZONE, isIsoDateTime, zonedInstantSchema } from "./iso-date";

/** Zones the database keeps, the widest in use (+14:00) included. */
const KEPT = ["Z", "+00:00", "+05:45", "-12:00", "+14:00", "+15:59", "-15:59"];

/** Offsets RFC 3339 writes and PostgreSQL refuses, with the whole statement. */
const REFUSED = ["+16:00", "-16:00", "+23:59", "-23:59"];

const at = (zone: string) => `2026-12-06T00:00:00${zone}`;

describe("an instant's zone", () => {
  it.each(KEPT)("takes %s", (zone) => {
    expect(isIsoDateTime(at(zone))).toBe(true);
    expect(zonedInstantSchema.safeParse(at(zone)).success).toBe(true);
    expect(new RegExp(INSTANT_ZONE).test(at(zone))).toBe(true);
  });

  it.each(REFUSED)("refuses %s, past what the database keeps", (zone) => {
    expect(isIsoDateTime(at(zone))).toBe(false);
    expect(zonedInstantSchema.safeParse(at(zone)).success).toBe(false);
    expect(new RegExp(INSTANT_ZONE).test(at(zone))).toBe(false);
  });

  it("refuses an offset whose minutes are past the hour", () => {
    expect(isIsoDateTime(at("+15:60"))).toBe(false);
    expect(zonedInstantSchema.safeParse(at("+15:60")).success).toBe(false);
  });

  it("asks a request's instant to say its zone", () => {
    expect(zonedInstantSchema.safeParse("2026-12-06T00:00:00").success).toBe(
      false,
    );
  });
});
