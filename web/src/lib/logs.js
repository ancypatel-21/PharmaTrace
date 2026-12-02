// eth_getLogs over a long block range, for public RPCs that cap the range per request.
//
// PublicNode (our default Amoy endpoint) rejects ranges over 10,000 blocks, and other free
// endpoints allow as little as 1,000 or 100. Amoy adds ~43,000 blocks a day, so a scan from the
// deployment block outgrows any single request within hours. This splits the scan into windows,
// and halves a window again if the endpoint still says it is too large.

const WINDOW = 9_000;
const MIN_WINDOW = 100;
const CONCURRENCY = 4;
const RANGE_ERROR = /block range|range|exceed|too many|too large|limit|10000|1000 blocks/i;

function errorText(err) {
  return [err?.message, err?.shortMessage, err?.info?.error?.message, err?.error?.message].filter(Boolean).join(" ");
}

/**
 * All logs matching `filter` ({ address, topics }) from `fromBlock` to `toBlock` (default: the
 * chain head), oldest first. Falls back to a single request for providers that cannot report the
 * head block.
 */
export async function getLogsChunked(provider, filter, { fromBlock = 0, toBlock, window = WINDOW } = {}) {
  let head = toBlock;
  if (head === undefined && typeof provider.getBlockNumber === "function") {
    head = await provider.getBlockNumber();
  }
  if (head === undefined) return provider.getLogs({ ...filter, fromBlock, toBlock: "latest" });
  if (fromBlock > head) return [];

  async function fetchRange(start, end) {
    try {
      return await provider.getLogs({ ...filter, fromBlock: start, toBlock: end });
    } catch (err) {
      const size = end - start + 1;
      if (size > MIN_WINDOW && RANGE_ERROR.test(errorText(err))) {
        const mid = start + Math.floor(size / 2) - 1;
        const left = await fetchRange(start, mid);
        const right = await fetchRange(mid + 1, end);
        return [...left, ...right];
      }
      throw err;
    }
  }

  const ranges = [];
  for (let start = fromBlock; start <= head; start += window) {
    ranges.push([start, Math.min(start + window - 1, head)]);
  }

  const results = new Array(ranges.length);
  let next = 0;
  async function worker() {
    while (next < ranges.length) {
      const i = next++;
      results[i] = await fetchRange(...ranges[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ranges.length) }, worker));

  return results.flat().sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
}
