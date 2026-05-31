import { describe, expect, it } from "vitest";
import {
  alertFromRaw,
  alertSubjectId,
  alertUrl,
  alertsFromResponse,
  alertsUrl,
  labelsFromAlert,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  parseAlertSubjectId,
  parseBulletin,
  parseSwpcTime,
  priorityFromAlert,
  sortAlerts,
  statusFromAlert,
  subjectFromAlert,
} from "./index";

const config = {
  alertsUrl: "https://services.swpc.noaa.gov/products/alerts.json",
  limit: 100,
};

const message =
  "Space Weather Message Code: ALTK04\r\n" +
  "Serial Number: 2663\r\n" +
  "Issue Time: 2026 May 30 2036 UTC\r\n" +
  "\r\n" +
  "ALERT: Geomagnetic K-index of 4 \n" +
  "Threshold Reached: 2026 May 30 2035 UTC\n" +
  "Synoptic Period: 1800-2100\n" +
  "Active Warning: YES\n" +
  "Comment: \r\n" +
  "\n" +
  "\r\n" +
  "\r\n" +
  "NOAA Space Weather Scale descriptions can be found at\r\n" +
  "www.swpc.noaa.gov/noaa-scales-explanation\r\n" +
  "\r\n" +
  "Potential Impacts: Area of impact primarily poleward of 65 degrees Geomagnetic Latitude.\r\n" +
  "Induced Currents - Weak power grid fluctuations can occur.\r\n" +
  "Aurora - Aurora may be visible at high latitudes such as Canada and Alaska.";

const raw = {
  product_id: "K04A",
  issue_datetime: "2026-05-30 20:36:21.880",
  message,
};

const alert = {
  productId: "K04A",
  issueDatetime: "2026-05-30 20:36:21.880",
  issueAt: "2026-05-30T20:36:21.880Z",
  message,
  messageCode: "ALTK04",
  serialNumber: "2663",
  issueTime: "2026 May 30 2036 UTC",
  messageType: "alert",
  headline: "Geomagnetic K-index of 4",
  thresholdReached: "2026 May 30 2035 UTC",
  validFrom: undefined,
  validTo: undefined,
  activeWarning: "YES",
  warningConditions: undefined,
  potentialImpacts: "Area of impact primarily poleward of 65 degrees Geomagnetic Latitude. Induced Currents - Weak power grid fluctuations can occur. Aurora - Aurora may be visible at high latitudes such as Canada and Alaska.",
  raw,
};

describe("NOAA SWPC alert helpers", () => {
  it("parses bulletin metadata, times, ids, and payloads", () => {
    expect(parseSwpcTime("2026-05-30 20:36:21.880")).toBe("2026-05-30T20:36:21.880Z");
    expect(parseSwpcTime("2026 May 30 2036 UTC")).toBe("2026-05-30T20:36:00.000Z");
    expect(parseBulletin(message)).toEqual({
      messageCode: "ALTK04",
      serialNumber: "2663",
      issueTime: "2026 May 30 2036 UTC",
      messageType: "alert",
      headline: "Geomagnetic K-index of 4",
      thresholdReached: "2026 May 30 2035 UTC",
      validFrom: undefined,
      validTo: undefined,
      activeWarning: "YES",
      warningConditions: undefined,
      potentialImpacts: alert.potentialImpacts,
    });
    const id = alertSubjectId(alert);
    expect(id.startsWith("noaa.swpc.alert:K04A:2026-05-30T20%3A36%3A21.880Z:")).toBe(true);
    expect(parseAlertSubjectId(id)).toEqual(alert);
  });

  it("builds URLs and maps raw API records", () => {
    expect(alertsUrl(config).toString()).toBe("https://services.swpc.noaa.gov/products/alerts.json");
    expect(alertUrl(alert)).toBe("https://www.swpc.noaa.gov/products/alerts-watches-and-warnings");
    expect(alertFromRaw(raw, 0)).toEqual(alert);
    expect(alertsFromResponse([raw])).toEqual([alert]);
  });

  it("maps status, priority, labels, and subjects", () => {
    expect(nativeStatus(alert)).toBe("alert");
    expect(statusFromAlert(alert)).toBe("done");
    expect(priorityFromAlert(alert)).toBe(4);
    expect(priorityFromAlert({ ...alert, messageType: "warning" })).toBe(3);
    expect(priorityFromAlert({ ...alert, messageType: "watch" })).toBe(2);
    expect(labelsFromAlert(alert)).toEqual(["noaa", "swpc", "space-weather", "alert", "product:k04a", "code:altk04", "active-warning:yes"]);
    const subject = subjectFromAlert(alert);
    expect(subject.id).toBe(alertSubjectId(alert));
    expect(subject.kind).toBe("noaa.swpc.alert");
    expect(subject.title).toBe("ALERT: Geomagnetic K-index of 4");
    expect(subject.status).toBe("done");
    expect(subject.native_status).toBe("alert");
    expect(subject.priority).toBe(4);
    expect(subject.custom?.message_code).toBe("ALTK04");
  });

  it("filters configured alerts and Animus subject filters", () => {
    expect(matchesConfiguredFilters({ ...config, productId: "K04A" }, alert)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, productId: "K05A" }, alert)).toBe(false);
    expect(matchesConfiguredFilters({ ...config, messageCode: "ALTK04" }, alert)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, severity: "alert" }, alert)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "aurora" }, alert)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "missing" }, alert)).toBe(false);
    expect(matchesFilters(config, alert, { labels_all: ["swpc", "product:k04a"] })).toBe(true);
  });

  it("sorts and windows alerts", () => {
    expect(sortAlerts([{ ...alert, issueAt: "2026-05-29T20:36:21.880Z" }, alert])[0]?.issueAt).toBe("2026-05-30T20:36:21.880Z");
    expect(listWindow([1, 2, 3, 4], { cursor: "1", limit: 2 }, 50)).toEqual({ items: [2, 3], nextCursor: "3" });
  });
});
