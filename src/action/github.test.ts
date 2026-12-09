import { describe, expect, it } from "vitest";
import { request } from "./github";

describe("request", () => {
  it("names the method, the path and the status of a failed call", async () => {
    await expect(
      request("GET", "/repos/acme/app/pulls/1/files", () =>
        Promise.reject(Object.assign(new Error("Not Found"), { status: 404 })),
      ),
    ).rejects.toThrow("GET /repos/acme/app/pulls/1/files failed with 404: Not Found");
  });
});
