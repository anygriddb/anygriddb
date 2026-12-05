import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeSarifForCodeScanning,
  scannedPath,
} from "./sarif-for-code-scanning.mjs";

describe("scannedPath", () => {
  it("maps an https URL to a path under scanned/", () => {
    assert.equal(
      scannedPath("https://verify.example.test:8443/sign-in"),
      "scanned/verify.example.test:8443/sign-in",
    );
  });

  it("maps the site root to index and drops query and fragment", () => {
    assert.equal(
      scannedPath("https://verify.example.test/?q=1#top"),
      "scanned/verify.example.test/index",
    );
  });

  it("leaves relative paths and non-http schemes alone", () => {
    assert.equal(scannedPath("apps/web/page.tsx"), null);
    assert.equal(scannedPath("file:///tmp/report.json"), null);
    assert.equal(scannedPath("not a uri"), null);
  });
});

describe("normalizeSarifForCodeScanning", () => {
  it("rewrites result and related locations, keeps the URL, leaves helpUri", () => {
    const sarif = {
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "ZAP",
              rules: [
                {
                  id: "10035",
                  helpUri: "https://www.zaproxy.org/docs/alerts/10035/",
                },
              ],
            },
          },
          results: [
            {
              ruleId: "10035",
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: {
                      uri: "https://verify.example.test:8443/api/v1/health",
                      uriBaseId: "SITE",
                    },
                  },
                },
              ],
              relatedLocations: [
                {
                  physicalLocation: {
                    artifactLocation: {
                      uri: "https://verify.example.test:8443/",
                      description: { text: "Response body" },
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    };

    assert.equal(normalizeSarifForCodeScanning(sarif), 2);

    const [result] = sarif.runs[0].results;
    const location = result.locations[0].physicalLocation.artifactLocation;
    assert.equal(
      location.uri,
      "scanned/verify.example.test:8443/api/v1/health",
    );
    assert.equal(
      location.description.text,
      "Scanned URL: https://verify.example.test:8443/api/v1/health",
    );
    assert.equal(location.uriBaseId, undefined);

    const related =
      result.relatedLocations[0].physicalLocation.artifactLocation;
    assert.equal(related.uri, "scanned/verify.example.test:8443/index");
    assert.equal(
      related.description.text,
      "Response body — Scanned URL: https://verify.example.test:8443/",
    );

    assert.equal(
      sarif.runs[0].tool.driver.rules[0].helpUri,
      "https://www.zaproxy.org/docs/alerts/10035/",
    );
  });

  it("leaves a report with no http locations unchanged", () => {
    const sarif = {
      runs: [
        {
          results: [
            {
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: "scripts/verify/zap.sh" },
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    assert.equal(normalizeSarifForCodeScanning(sarif), 0);
    assert.equal(
      sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation
        .uri,
      "scripts/verify/zap.sh",
    );
  });
});
