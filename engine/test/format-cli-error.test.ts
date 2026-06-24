import { describe, it, expect } from "vitest";
import { formatCliError } from "../src/cli/format-cli-error.js";
import { PersonalRealmCloudWallError } from "../src/kernel/model/realm-guard.js";

describe("formatCliError", () => {
  it("contains 'cloud-walled' for PersonalRealmCloudWallError", () => {
    expect(formatCliError(new PersonalRealmCloudWallError())).toContain("cloud-walled");
  });

  it("contains 'storage and recall still work' for PersonalRealmCloudWallError", () => {
    expect(formatCliError(new PersonalRealmCloudWallError())).toContain(
      "storage and recall still work",
    );
  });

  it("returns 'error: boom' for a generic Error", () => {
    expect(formatCliError(new Error("boom"))).toBe("error: boom");
  });
});
