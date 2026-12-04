import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

/** What a snapshot's import, or a base's copy, could not bring as it was. */
type SnapshotReport = {
  files: number;
  filesMissing: number;
  /** Absent from a report written before refused file types. */
  filesRefused?: number;
  people: number;
  peopleDropped: number;
  members: number;
  membersMissing: number;
  /** Absent from a report written before restore points. */
  membersLeft?: number;
  /** Absent from a report written before dashboards came over. */
  widgetsLeft?: number;
  /** Present when signed rows came without their signature. */
  signaturesLeft?: number;
  /** Present when a restore point's group roles could not come back. */
  groupsLeft?: number;
};

/** The report in a finished job's result, when it has one. */
function snapshotReport(result: unknown): SnapshotReport | null {
  if (!result || typeof result !== "object" || !("report" in result)) {
    return null;
  }
  const report = result.report;
  return report && typeof report === "object"
    ? (report as SnapshotReport)
    : null;
}

/**
 * Says what did not come over, so it is not left to be found: one short
 * sentence per kind, none when everything came.
 */
export function useSnapshotGaps(): (result: unknown) => string[] {
  const { t } = useLingui();
  return (result) => {
    const report = snapshotReport(result);
    if (!report) return [];
    const widgets = report.widgetsLeft ?? 0;
    return [
      report.filesMissing > 0
        ? t`${plural(report.filesMissing, {
            one: "# file missing or damaged",
            other: "# files missing or damaged",
          })}`
        : null,
      (report.filesRefused ?? 0) > 0
        ? t`${plural(report.filesRefused ?? 0, {
            one: "# file of a type this instance refuses, left out",
            other: "# files of a type this instance refuses, left out",
          })}`
        : null,
      (report.signaturesLeft ?? 0) > 0
        ? t`${plural(report.signaturesLeft ?? 0, {
            one: "# signed row came without its signature",
            other: "# signed rows came without their signature",
          })}`
        : null,
      report.peopleDropped > 0
        ? t`${plural(report.peopleDropped, {
            one: "# person without access to the base, left out of Collaborator fields",
            other:
              "# people without access to the base, left out of Collaborator fields",
          })}`
        : null,
      report.membersMissing > 0
        ? t`${plural(report.membersMissing, {
            one: "# member without an active account here",
            other: "# members without an active account here",
          })}`
        : null,
      (report.membersLeft ?? 0) > 0
        ? t`${plural(report.membersLeft ?? 0, {
            one: "# member who has left the base since, left out",
            other: "# members who have left the base since, left out",
          })}`
        : null,
      (report.groupsLeft ?? 0) > 0
        ? t`${plural(report.groupsLeft ?? 0, {
            one: "# role of a group that has left the base or been deleted since, or of a role that changed, left out",
            other:
              "# roles of groups that have left the base or been deleted since, or of roles that changed, left out",
          })}`
        : null,
      widgets > 0
        ? t`${plural(widgets, {
            one: "# widget that reads a source's table or a personal view, left out of its dashboard",
            other:
              "# widgets that read a source's table or a personal view, left out of their dashboards",
          })}`
        : null,
    ].filter((item): item is string => item !== null);
  };
}
