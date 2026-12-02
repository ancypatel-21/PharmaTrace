import { describe, expect, it } from "vitest";
import { getLogsChunked } from "./logs.js";

/** A provider that enforces a per-request block range, like a public RPC, over a set of logs. */
function fakeProvider({ head, logs, limit, calls = [] }) {
  return {
    calls,
    async getBlockNumber() {
      return head;
    },
    async getLogs({ fromBlock, toBlock }) {
      const to = toBlock === "latest" ? head : toBlock;
      calls.push([fromBlock, to]);
      if (to - fromBlock + 1 > limit) {
        throw new Error(`could not coalesce error (error={ "code": -32701, "message": "exceed maximum block range: ${limit}" })`);
      }
      return logs.filter((l) => l.blockNumber >= fromBlock && l.blockNumber <= to);
    },
  };
}

const log = (blockNumber, index = 0) => ({ blockNumber, index });

describe("getLogsChunked", () => {
  it("returns logs from a range far larger than the RPC allows", async () => {
    const logs = [log(54_000_100), log(54_100_000), log(54_380_000)];
    const provider = fakeProvider({ head: 54_384_000, logs, limit: 10_000 });
    const found = await getLogsChunked(provider, { address: "0xabc", topics: [] }, { fromBlock: 54_000_000 });
    expect(found.map((l) => l.blockNumber)).toEqual([54_000_100, 54_100_000, 54_380_000]);
    // every request stayed inside the limit
    expect(provider.calls.every(([from, to]) => to - from + 1 <= 10_000)).toBe(true);
  });

  it("covers the whole range with no gaps or overlaps", async () => {
    const provider = fakeProvider({ head: 25_000, logs: [], limit: 10_000 });
    await getLogsChunked(provider, {}, { fromBlock: 5 });
    const sorted = [...provider.calls].sort((a, b) => a[0] - b[0]);
    expect(sorted[0][0]).toBe(5);
    expect(sorted[sorted.length - 1][1]).toBe(25_000);
    for (let i = 1; i < sorted.length; i += 1) expect(sorted[i][0]).toBe(sorted[i - 1][1] + 1);
  });

  it("halves windows when the endpoint allows less than the default", async () => {
    const logs = [log(450), log(2_100), log(4_999)];
    const provider = fakeProvider({ head: 5_000, logs, limit: 1_000 });
    const found = await getLogsChunked(provider, {}, { fromBlock: 0 });
    expect(found.map((l) => l.blockNumber)).toEqual([450, 2_100, 4_999]);
    expect(provider.calls.some(([from, to]) => to - from + 1 <= 1_000)).toBe(true);
  });

  it("keeps logs in block then index order", async () => {
    const logs = [log(30_000, 1), log(100, 0), log(30_000, 0), log(12_000, 5)];
    const provider = fakeProvider({ head: 40_000, logs, limit: 10_000 });
    const found = await getLogsChunked(provider, {}, { fromBlock: 0 });
    expect(found.map((l) => [l.blockNumber, l.index])).toEqual([
      [100, 0],
      [12_000, 5],
      [30_000, 0],
      [30_000, 1],
    ]);
  });

  it("returns nothing when the start is past the head", async () => {
    const provider = fakeProvider({ head: 100, logs: [log(50)], limit: 10_000 });
    expect(await getLogsChunked(provider, {}, { fromBlock: 200 })).toEqual([]);
    expect(provider.calls).toEqual([]);
  });

  it("makes a single request when the provider cannot report the head block", async () => {
    const calls = [];
    const provider = {
      async getLogs(f) {
        calls.push(f);
        return [log(7)];
      },
    };
    const found = await getLogsChunked(provider, { address: "0xabc" }, { fromBlock: 3 });
    expect(found).toEqual([log(7)]);
    expect(calls).toEqual([{ address: "0xabc", fromBlock: 3, toBlock: "latest" }]);
  });

  it("rethrows errors that are not about the range", async () => {
    const provider = {
      async getBlockNumber() {
        return 1_000;
      },
      async getLogs() {
        throw new Error("network down");
      },
    };
    await expect(getLogsChunked(provider, {}, { fromBlock: 0 })).rejects.toThrow("network down");
  });
});
