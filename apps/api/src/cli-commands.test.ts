import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "./cli-commands.js";

describe("anygriddb database prepare", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("ends on its sentence alone when the database gives no connection", async () => {
    // Port 9 takes no connection here: refused at once.
    vi.stubEnv("DATABASE_URL", "postgres://grid@127.0.0.1:9/grid");
    vi.stubEnv("DATABASE_PASSWORD", "");
    vi.stubEnv("DATABASE_PASSWORD_FILE", "");
    const said: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      said.push(String(chunk));
      return true;
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {
      return undefined;
    });
    expect(await main(["database", "prepare"])).toBe(1);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(
      /^AnyGridDB got no connection to its database \(ECONNREFUSED\)\. /,
    );
    // Nothing was asked of a database that gave no connection.
    expect(logged).not.toHaveBeenCalled();
  });
});
