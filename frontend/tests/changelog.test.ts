import { describe, expect, it } from "vitest";
import { changesSince, compareVersions, startupFlow, releases } from "../src/changelog";
import { APP_VERSION } from "../src/version";

describe("release notes", () => {
  it("compares numeric components and validates local values", () => {
    expect(compareVersions("v1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("0.5.5", "v0.5.5")).toBe(0);
    expect(compareVersions("1.20.1", "2.0.0")).toBe(-1);
    expect(() => compareVersions("invalid", "1.0.0")).toThrow();
  });
  it("silently baselines a fresh install and resumes unfinished onboarding", () => {
    expect(startupFlow(null, APP_VERSION, APP_VERSION, false).kind).toBe("welcome");
    expect(startupFlow(APP_VERSION, APP_VERSION, APP_VERSION, false).kind).toBe("welcome");
    expect(startupFlow(APP_VERSION, APP_VERSION, APP_VERSION, true).kind).toBe("none");
    expect(changesSince(null, APP_VERSION)).toEqual([releases[0]]);
  });
  it("never onboards legacy configurations or shows downgrade notices", () => {
    expect(startupFlow(null, APP_VERSION, undefined, false).kind).toBe("news");
    expect(startupFlow("0.4.1", APP_VERSION, undefined, false).previous).toBe("0.4.1");
    expect(startupFlow("1.0.0", "0.9.0", undefined, true).kind).toBe("none");
    expect(startupFlow(APP_VERSION, APP_VERSION, undefined, false).kind).toBe("none");
  });
  it("aggregates only the open-closed upgrade interval, newest first", () => {
    const history = ["1.1.0", "1.12.0", "1.2.0", "1.9.0", "1.10.0"].map((version) => ({ ...releases[0], version }));
    const highlights = changesSince("1.2.0", "1.10.0", history);
    expect(highlights.map((item) => item.version)).toEqual(["1.10.0", "1.9.0"]);
    expect(highlights.flatMap((item) => item.features)).toHaveLength(2 * releases[0].features.length);
  });
});
