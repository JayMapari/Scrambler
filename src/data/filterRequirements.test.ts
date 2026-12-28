import { describe, expect, it } from "vitest";
import { filterRequirements } from "./filterRequirements";
import { sampleRequest, sampleRequirements } from "./sample";

const statusFor = (requirement: (typeof sampleRequirements)[number]) => requirement.status;

describe("filterRequirements", () => {
  it("returns every item for an empty query and all statuses", () => {
    expect(filterRequirements(sampleRequirements, statusFor, "All", "", sampleRequest)).toHaveLength(11);
  });

  it("filters by status", () => {
    const missing = filterRequirements(sampleRequirements, statusFor, "Missing", "", sampleRequest);
    expect(missing.map((item) => item.id)).toEqual(["content-format"]);
  });

  it("searches the preserved client source text", () => {
    const results = filterRequirements(sampleRequirements, statusFor, "All", "next monday", sampleRequest);
    expect(results.map((item) => item.id)).toContain("content-format");
    expect(results.map((item) => item.id)).toContain("launch-timing");
  });

  it("applies the status filter and search query together", () => {
    const results = filterRequirements(sampleRequirements, statusFor, "Unmentioned", "wishlists", sampleRequest);
    expect(results.map((item) => item.id)).toEqual(["wishlists"]);
  });
});
