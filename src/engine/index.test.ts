import { describe, expect, it } from "vitest";
import { InvariantError } from "../errors";
import { opengrepAsset, opengrepCachePath } from "./index";

describe("opengrepAsset", () => {
  it.each([
    ["linux", "x64", "opengrep_linux_x86", "d6a68a84c01a3d8ee933f60847decf1b4d0fd7791a26833b32b95922baf28974"],
    ["linux", "arm64", "opengrep_linux_aarch64", "3abfc87d66f208efd143a1b408d489af934cea7d9968ab1f37dca001f9886092"],
    ["darwin", "arm64", "opengrep_osx_arm64", "0beb60121c3f1702c0aee34c0a7ca02599902f16676f54e4a95f317838f19bdd"],
    ["darwin", "x64", "opengrep_osx_x86", "4009b6fa5c45e027835b54837eedf7aa5ea7d778c77a9f98f27cfbc463b2a0da"],
  ])("pins the v2.1.0 asset for %s %s", (platform, arch, name, sha256) => {
    expect(opengrepAsset(platform, arch)).toEqual({ name, sha256 });
  });

  it("names the unsupported platform", () => {
    expect(() => opengrepAsset("win32", "x64")).toThrow(InvariantError);
    expect(() => opengrepAsset("win32", "x64")).toThrow(/win32 x64/);
  });
});

describe("opengrepCachePath", () => {
  it.each([
    [{ XDG_CACHE_HOME: "/var/cache/user" }, "/var/cache/user/invariant/opengrep-2.1.0"],
    [{ HOME: "/home/someone" }, "/home/someone/.cache/invariant/opengrep-2.1.0"],
  ])("is %s -> %s", (env, path) => {
    expect(opengrepCachePath(env)).toBe(path);
  });
});
