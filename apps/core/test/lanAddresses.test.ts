import type { NetworkInterfaceInfo } from "node:os";
import { expect, it } from "vitest";
import { lanAddresses } from "../src/remote/settings.js";

it("offers a real adapter before those of virtual machines and WSL", () => {
  const a = (address: string, internal = false) => [{ family: "IPv4", address, internal } as NetworkInterfaceInfo];
  const adapters = { "vEthernet (WSL)": a("172.20.0.1"), "Wi-Fi": a("192.168.1.5"), Tailscale: a("100.64.0.3"), Loopback: a("127.0.0.1", true) };
  expect(lanAddresses(undefined, adapters)).toEqual(["192.168.1.5", "172.20.0.1"]);
});
