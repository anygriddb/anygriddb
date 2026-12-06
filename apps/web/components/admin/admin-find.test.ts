import { LayoutDashboard, LockKeyhole, Plug } from "lucide-react";
import { describe, expect, it } from "vitest";
import { findSettings, folded } from "./admin-find";
import type { AdminSection } from "./admin-sections";

const sections: AdminSection[] = [
  {
    id: "overview",
    label: "Overview",
    icon: LayoutDashboard,
    pages: [{ to: "/admin", label: "Overview", keywords: "alerts, usage" }],
  },
  {
    id: "security",
    label: "Sécurité",
    icon: LockKeyhole,
    pages: [
      {
        to: "/admin/security",
        label: "Sécurité",
        keywords: "second facteur, mots de passe",
      },
      {
        to: "/admin/security/relaxed",
        label: "Exigences assouplies",
        keywords: "TLS, HTTPS, réseaux privés",
      },
    ],
  },
  {
    id: "connections",
    label: "Connexions externes",
    icon: Plug,
    pages: [
      {
        to: "/admin/connections",
        label: "Connexions externes",
        keywords: "SMTP, SAML, syslog, TLS",
      },
      { to: "/admin/connections/api", label: "API d’administration" },
    ],
  },
];

const found = (typed: string) =>
  findSettings(sections, typed).map((section) =>
    section.pages.map((page) => page.to),
  );

describe("Find a setting", () => {
  it("finds the pages whose name, section or keywords hold every word", () => {
    expect(found("TLS")).toEqual([
      ["/admin/security/relaxed"],
      ["/admin/connections"],
    ]);
    expect(found("securite")).toEqual([
      ["/admin/security", "/admin/security/relaxed"],
    ]);
    expect(found("  second   FACTEUR ")).toEqual([["/admin/security"]]);
    expect(found("")).toEqual([
      ["/admin"],
      ["/admin/security", "/admin/security/relaxed"],
      ["/admin/connections", "/admin/connections/api"],
    ]);
  });

  it("finds nothing when a word is nowhere", () => {
    expect(found("kerberos")).toEqual([]);
    expect(found("TLS kerberos")).toEqual([]);
  });

  it("folds case and accents", () => {
    expect(folded("Réseaux PRIVÉS")).toBe("reseaux prives");
  });
});
