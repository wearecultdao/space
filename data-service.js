import {
  CONFIG,
  DCULT_GOVERNANCE_ABI,
  ERC20_ABI,
  MULTICALL3_ABI,
  POSITION_MANAGER_ABI,
  UNCX_VESTING_ABI,
  UNISWAP_V2_PAIR_ABI,
  UNISWAP_V3_FACTORY_ABI,
  UNISWAP_V3_POOL_ABI
} from "./config.js?v=20260828-dark-hub";
import { UNICRYPT_WALLETS } from "./unicrypt-wallets.js";

const { ethers } = window;
const UNICRYPT_SET = new Set(UNICRYPT_WALLETS.map((address) => address.toLowerCase()));
const ZERO = ethers.BigNumber.from(0);
const ZERO_ADDRESS = ethers.constants.AddressZero.toLowerCase();
const MAX_UINT128 = ethers.BigNumber.from(2).pow(128).sub(1);
const Q96 = 1n << 96n;
const MAX_UINT256 = (1n << 256n) - 1n;
const TICK_CONSTANTS = [
  0xfffcb933bd6fad37aa2d162d1a594001n,
  0xfff97272373d413259a46990580e213an,
  0xfff2e50f5f656932ef12357cf3c7fdccn,
  0xffe5caca7e10e4e61c3624eaa0941cd0n,
  0xffcb9843d60f6159c9db58835c926644n,
  0xff973b41fa98c081472e6896dfb254c0n,
  0xff2ea16466c96a3843ec78b326b52861n,
  0xfe5dee046a99a2a811c461f1969c3053n,
  0xfcbe86c790a88aedcffc83b479aa3a4n,
  0xf987a7253ac413176f2b074cf7815e54n,
  0xf3392b0822b70005940c7a398e4b70f3n,
  0xe7159475a2c29b7443b29c7fa6e889d9n,
  0xd097f3bdfd2022b8845ad8f792aa5825n,
  0xa9f746462d870fdf8a65dc1f90e061e5n,
  0x70d869a156d2a1b890bb3df62baf32f7n,
  0x31be135f97d08fd981231505542fcfa6n,
  0x9aa508b5b7a84e1c677de54f3e99bc9n,
  0x5d6af8dedb81196699c329225ee604n,
  0x2216e584f5fa1ea926041bedfe98n,
  0x48a170391f7dc42444e8fa2n
];

const KNOWN_IDENTITIES = new Map([
  [CONFIG.protocol.treasury.toLowerCase(), { label: "Treasury", role: "treasury" }],
  [CONFIG.protocol.burns[0].toLowerCase(), { label: "Burn Wallet 01", role: "burn" }],
  [CONFIG.protocol.burns[1].toLowerCase(), { label: "Burn Wallet 02", role: "burn" }],
  [CONFIG.protocol.cultWethPair.toLowerCase(), { label: "CULT / WETH", role: "pool" }],
  [CONFIG.protocol.uncxVesting.toLowerCase(), { label: "UNCX Vesting Contract", role: "unicrypt-vesting", isContract: true }],
  ...CONFIG.lmWallets.map((wallet, index) => [wallet.address.toLowerCase(), { label: wallet.label, role: `lm-${index + 1}` }])
]);

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function withTimeout(promise, milliseconds, label = "Request") {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), milliseconds))
  ]);
}

async function fetchJson(url, { attempts = CONFIG.loading.retryCount, timeout = CONFIG.loading.requestTimeoutMs } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await delay(450 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("Request failed");
}

let providerPromise;

export async function getReadProvider() {
  if (providerPromise) return providerPromise;
  providerPromise = (async () => {
    let lastError;
    for (const url of CONFIG.network.rpc) {
      try {
        const provider = new ethers.providers.StaticJsonRpcProvider(url, { chainId: 1, name: "homestead" });
        await withTimeout(provider.getBlockNumber(), 6500, "Ethereum RPC");
        return provider;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("No Ethereum RPC available");
  })().catch((error) => {
    providerPromise = null;
    throw error;
  });
  return providerPromise;
}

function rawAddress(entry) {
  const candidate = entry?.address ?? entry?.address_hash ?? entry?.holder_address_hash;
  if (typeof candidate === "string") return candidate;
  return candidate?.hash || candidate?.address_hash || "";
}

function holderLabel(entry, address) {
  const source = entry?.address ?? entry?.address_hash ?? entry?.holder_address_hash ?? {};
  const identity = KNOWN_IDENTITIES.get(address.toLowerCase());
  return identity?.label || source.ens_domain_name || source.name || source.metadata?.name || shortAddress(address);
}

function normalizeRaw(raw, decimals = 18) {
  try {
    const amount = Number(ethers.utils.formatUnits(String(raw || "0"), decimals));
    return Number.isFinite(amount) ? amount : 0;
  } catch {
    return 0;
  }
}

function fallbackUnclaimableState(decimals = 18, reason = "Ethereum RPC unavailable") {
  const blockTag = CONFIG.protocol.uncxUnclaimableLastVerifiedBlock;
  const unclaimableLocks = CONFIG.protocol.uncxUnclaimableLocks.map((configured) => {
    const raw = String(configured.fallbackRaw);
    return {
      lockId: configured.lockId,
      token: ethers.utils.getAddress(CONFIG.tokens.cult.address),
      owner: ethers.utils.getAddress(configured.owner),
      ownerAddress: ethers.utils.getAddress(configured.owner),
      custodyAddress: ethers.utils.getAddress(CONFIG.protocol.uncxVesting),
      label: configured.label,
      reason: configured.reason,
      tokensDepositedRaw: raw,
      tokensWithdrawnRaw: "0",
      remainingRaw: raw,
      withdrawableRaw: raw,
      unclaimableRaw: raw,
      unclaimableSupply: normalizeRaw(raw, decimals),
      verified: false,
      verificationStatus: "fallback",
      blockTag
    };
  });
  const unclaimableRaw = unclaimableLocks
    .reduce((sum, lock) => sum.add(lock.unclaimableRaw), ZERO)
    .toString();
  return {
    vestingContract: ethers.utils.getAddress(CONFIG.protocol.uncxVesting),
    vestingBalanceRaw: null,
    vestingBalance: null,
    unclaimableLocks,
    unclaimableRaw,
    unclaimableSupply: normalizeRaw(unclaimableRaw, decimals),
    verified: false,
    verificationStatus: "fallback",
    verification: {
      status: "fallback",
      verified: false,
      blockTag,
      lastVerifiedBlock: CONFIG.protocol.uncxUnclaimableLastVerifiedBlock,
      lockCount: unclaimableLocks.length,
      vestingBalanceVerified: false,
      reason
    },
    warning: `UNCX unclaimable locks: ${reason}; using the verified block ${blockTag} fallback.`
  };
}

async function readUnclaimableState(provider, blockTag, decimals = 18) {
  if (!provider || !Number.isInteger(blockTag)) return fallbackUnclaimableState(decimals);
  try {
    const vesting = new ethers.Contract(CONFIG.protocol.uncxVesting, UNCX_VESTING_ABI, provider);
    const cult = new ethers.Contract(CONFIG.tokens.cult.address, ERC20_ABI, provider);
    const reads = CONFIG.protocol.uncxUnclaimableLocks.map(async (configured) => {
      const [lock, withdrawable] = await Promise.all([
        vesting.getLock(configured.lockId, { blockTag }),
        vesting.getWithdrawableTokens(configured.lockId, { blockTag })
      ]);
      const returnedLockId = ethers.BigNumber.from(lock.returnedLockId ?? lock[0]);
      const token = ethers.utils.getAddress(lock.token ?? lock[1]);
      const deposited = ethers.BigNumber.from(lock.tokensDeposited ?? lock[2]);
      const withdrawn = ethers.BigNumber.from(lock.tokensWithdrawn ?? lock[3]);
      const owner = ethers.utils.getAddress(lock.owner ?? lock[8]);
      const withdrawableRaw = ethers.BigNumber.from(withdrawable);
      if (!returnedLockId.eq(configured.lockId)) throw new Error(`lock ${configured.lockId} returned id ${returnedLockId.toString()}`);
      if (token.toLowerCase() !== CONFIG.tokens.cult.address.toLowerCase()) throw new Error(`lock ${configured.lockId} returned another token`);
      if (owner.toLowerCase() !== configured.owner.toLowerCase()) throw new Error(`lock ${configured.lockId} returned another owner`);
      if (withdrawn.gt(deposited)) throw new Error(`lock ${configured.lockId} has withdrawn more than deposited`);
      const remaining = deposited.sub(withdrawn);
      if (withdrawableRaw.gt(remaining)) throw new Error(`lock ${configured.lockId} reports excess withdrawable tokens`);
      const raw = remaining.toString();
      return {
        lockId: configured.lockId,
        token,
        owner,
        ownerAddress: owner,
        custodyAddress: ethers.utils.getAddress(CONFIG.protocol.uncxVesting),
        label: configured.label,
        reason: configured.reason,
        tokensDepositedRaw: deposited.toString(),
        tokensWithdrawnRaw: withdrawn.toString(),
        remainingRaw: raw,
        withdrawableRaw: withdrawableRaw.toString(),
        unclaimableRaw: raw,
        unclaimableSupply: normalizeRaw(raw, decimals),
        verified: true,
        verificationStatus: "verified",
        blockTag
      };
    });
    const [unclaimableLocks, vestingBalance] = await withTimeout(
      Promise.all([
        Promise.all(reads),
        cult.balanceOf(CONFIG.protocol.uncxVesting, { blockTag })
      ]),
      CONFIG.loading.requestTimeoutMs,
      "UNCX vesting verification"
    );
    const unclaimable = unclaimableLocks.reduce((sum, lock) => sum.add(lock.unclaimableRaw), ZERO);
    if (vestingBalance.lt(unclaimable)) throw new Error("vesting CULT balance is below the unclaimable lock total");
    return {
      vestingContract: ethers.utils.getAddress(CONFIG.protocol.uncxVesting),
      vestingBalanceRaw: vestingBalance.toString(),
      vestingBalance: normalizeRaw(vestingBalance.toString(), decimals),
      unclaimableLocks,
      unclaimableRaw: unclaimable.toString(),
      unclaimableSupply: normalizeRaw(unclaimable.toString(), decimals),
      verified: true,
      verificationStatus: "verified",
      verification: {
        status: "verified",
        verified: true,
        blockTag,
        lastVerifiedBlock: CONFIG.protocol.uncxUnclaimableLastVerifiedBlock,
        lockCount: unclaimableLocks.length,
        vestingBalanceVerified: true
      },
      warning: null
    };
  } catch (error) {
    return fallbackUnclaimableState(decimals, error?.message || "live verification failed");
  }
}

function shortAddress(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function tokenHolderCount(info) {
  return Number(info?.holders_count ?? info?.holders ?? info?.holder_count ?? 0) || 0;
}

function positiveRawBalance(raw) {
  try {
    return ethers.BigNumber.from(String(raw || "0")).gt(0);
  } catch {
    return false;
  }
}

function compareHolderBalance(a, b) {
  try {
    const first = ethers.BigNumber.from(a.balanceRaw);
    const second = ethers.BigNumber.from(b.balanceRaw);
    if (first.eq(second)) return a.address.localeCompare(b.address);
    return first.gt(second) ? -1 : 1;
  } catch {
    return b.amount - a.amount;
  }
}

function normalizeHolderEntry(entry, token) {
  const address = rawAddress(entry);
  if (!ethers.utils.isAddress(address)) return null;
  const balanceRaw = String(entry?.value ?? entry?.balance ?? entry?.balance_value ?? "0");
  if (!positiveRawBalance(balanceRaw)) return null;
  const normalized = ethers.utils.getAddress(address);
  return {
    address: normalized,
    balanceRaw,
    amount: normalizeRaw(balanceRaw, token.decimals),
    label: holderLabel(entry, normalized),
    isContract: Boolean((entry.address ?? entry.address_hash)?.is_contract),
    verified: false
  };
}

function uniqueSortedHolders(items) {
  const unique = new Map();
  items.forEach((item) => {
    if (item && positiveRawBalance(item.balanceRaw)) unique.set(item.address.toLowerCase(), item);
  });
  return [...unique.values()].sort(compareHolderBalance);
}

async function fetchTokenInfo(token) {
  const info = await fetchJson(`${CONFIG.network.blockscout}/api/v2/tokens/${token.address}`);
  return {
    ...token,
    decimals: Number(info.decimals ?? 18),
    totalSupplyRaw: String(info.total_supply ?? "0"),
    holderCount: tokenHolderCount(info),
    indexedUsd: Number(info.exchange_rate || 0),
    icon: info.icon_url || null
  };
}

async function fetchLegacyHolderCandidates(token, onProgress) {
  const pageSize = CONFIG.loading.legacyHolderPageSize;
  const expected = Math.max(0, token.holderCount || 0);
  const plannedPages = Math.max(1, Math.ceil(expected / pageSize));
  const items = [];
  const seenAddresses = new Set();
  let page = 1;
  let lastPageSize = pageSize;

  while (page <= plannedPages || lastPageSize === pageSize) {
    const params = new URLSearchParams({
      module: "token",
      action: "getTokenHolders",
      contractaddress: token.address,
      page: String(page),
      offset: String(pageSize)
    });
    const payload = await fetchJson(`${CONFIG.network.blockscout}/api?${params.toString()}`, {
      timeout: CONFIG.loading.holderRequestTimeoutMs
    });
    if (!Array.isArray(payload?.result) || String(payload.status) !== "1") {
      throw new Error(String(payload?.message || payload?.result || "Legacy holder API unavailable"));
    }
    const rows = payload.result;
    const beforePage = seenAddresses.size;
    rows.forEach((entry) => {
      const item = normalizeHolderEntry(entry, token);
      const key = item?.address.toLowerCase();
      if (item && !seenAddresses.has(key)) {
        seenAddresses.add(key);
        items.push(item);
      }
    });
    lastPageSize = rows.length;
    if (rows.length && seenAddresses.size === beforePage) {
      throw new Error("Legacy API repeated a holder page without new addresses");
    }
    onProgress?.({ token: token.symbol, source: "Blockscout Legacy", page, loaded: seenAddresses.size, total: expected });
    page += 1;
    if (!rows.length || (page > plannedPages && lastPageSize < pageSize)) break;
  }

  const rows = uniqueSortedHolders(items);
  if (expected > 0 && rows.length < expected) {
    throw new Error(`Legacy API returned ${rows.length} of ${expected} indexed holders`);
  }
  return {
    rows,
    source: "Blockscout Legacy API",
    sourceId: "blockscout-legacy",
    complete: expected > 0 ? rows.length >= expected : lastPageSize < pageSize,
    expected,
    pages: page - 1,
    fallbackReason: null
  };
}

async function fetchV2HolderCandidates(token, onProgress, fallbackReason = null) {
  const items = [];
  const seenAddresses = new Set();
  const seenCursors = new Set();
  const expected = Math.max(0, token.holderCount || 0);
  let nextPage = null;
  let page = 0;

  do {
    const params = new URLSearchParams();
    if (nextPage) {
      Object.entries(nextPage).forEach(([key, value]) => {
        if (value !== null && value !== undefined) params.set(key, String(value));
      });
    }
    const cursor = params.toString();
    if (page > 0 && seenCursors.has(cursor)) throw new Error("Blockscout V2 repeated the same holder cursor");
    seenCursors.add(cursor);
    const suffix = cursor ? `?${cursor}` : "";
    const payload = await fetchJson(`${CONFIG.network.blockscout}/api/v2/tokens/${token.address}/holders${suffix}`, {
      timeout: CONFIG.loading.holderRequestTimeoutMs
    });
    if (!Array.isArray(payload?.items)) throw new Error("Blockscout V2 returned no holder list");
    payload.items.forEach((entry) => {
      const item = normalizeHolderEntry(entry, token);
      const key = item?.address.toLowerCase();
      if (item && !seenAddresses.has(key)) {
        seenAddresses.add(key);
        items.push(item);
      }
    });
    page += 1;
    onProgress?.({ token: token.symbol, source: "Blockscout V2", page, loaded: seenAddresses.size, total: expected });
    const cursorValues = payload.next_page_params;
    nextPage = cursorValues && Object.keys(cursorValues).length ? cursorValues : null;
  } while (nextPage);

  const rows = uniqueSortedHolders(items);
  return {
    rows,
    source: "Blockscout V2 API",
    sourceId: "blockscout-v2",
    complete: true,
    expected,
    pages: page,
    fallbackReason
  };
}

async function fetchHolderCandidates(token, onProgress) {
  try {
    return await fetchLegacyHolderCandidates(token, onProgress);
  } catch (error) {
    console.warn(`${token.symbol} legacy holder API unavailable; using complete V2 pagination`, error);
    onProgress?.({ token: token.symbol, source: "Blockscout V2 fallback", page: 0, loaded: 0, total: token.holderCount || 0 });
    return fetchV2HolderCandidates(token, onProgress, error.message);
  }
}

async function readBalancesMulticall(provider, tokenAddress, addresses, blockTag) {
  if (!addresses.length) return new Map();
  const tokenInterface = new ethers.utils.Interface(ERC20_ABI);
  const multicall = new ethers.Contract(CONFIG.protocol.multicall3, MULTICALL3_ABI, provider);
  const balances = new Map();
  for (let start = 0; start < addresses.length; start += CONFIG.loading.onChainChunkSize) {
    const chunk = addresses.slice(start, start + CONFIG.loading.onChainChunkSize);
    const calls = chunk.map((address) => ({
      target: tokenAddress,
      callData: tokenInterface.encodeFunctionData("balanceOf", [address])
    }));
    const rows = await withTimeout(
      multicall.callStatic.tryAggregate(false, calls, { blockTag }),
      CONFIG.loading.requestTimeoutMs,
      "Multicall holder verification"
    );
    rows.forEach((row, index) => {
      const success = row.success ?? row[0];
      const returnData = row.returnData ?? row[1];
      if (!success || returnData === "0x") return;
      try {
        const decoded = tokenInterface.decodeFunctionResult("balanceOf", returnData)[0];
        balances.set(chunk[index].toLowerCase(), decoded);
      } catch { /* malformed calls are ignored */ }
    });
  }
  return balances;
}

async function verifyHolders(provider, token, candidates, blockTag) {
  const sampleSize = Math.min(CONFIG.loading.onChainHolderSampleSize, candidates.length);
  if (!provider || !sampleSize) {
    return { rows: candidates.filter((item) => item.amount > 0), sampled: 0, verified: 0, zeroRemoved: 0 };
  }
  try {
    const sample = candidates.slice(0, sampleSize);
    const live = await readBalancesMulticall(provider, token.address, sample.map((item) => item.address), blockTag);
    let verified = 0;
    let zeroRemoved = 0;
    const rows = candidates.map((item, index) => {
      if (index >= sampleSize) return item;
      const balance = live.get(item.address.toLowerCase());
      if (!balance) return item;
      const raw = balance.toString();
      verified += 1;
      if (balance.isZero()) zeroRemoved += 1;
      return { ...item, balanceRaw: raw, amount: normalizeRaw(raw, token.decimals), verified: true };
    }).filter((item) => item.amount > 0);
    return { rows, sampled: sampleSize, verified, zeroRemoved };
  } catch (error) {
    console.warn(`${token.symbol} holder verification unavailable`, error);
    return { rows: candidates.filter((item) => item.amount > 0), sampled: sampleSize, verified: 0, zeroRemoved: 0 };
  }
}

function emptyGovernanceState(blockTag = null, reason = null) {
  return {
    blockTag: Number.isInteger(blockTag) ? blockTag : null,
    source: "Ethereum",
    available: false,
    complete: false,
    wallets: [],
    counts: { guardians: 0, eligible: 0, ready: 0 },
    reason
  };
}

async function readGovernanceState(provider, dcultRows, blockTag, onProgress) {
  if (!provider || !Number.isInteger(blockTag)) {
    return emptyGovernanceState(blockTag, "Ethereum RPC unavailable");
  }

  const addresses = [...new Map((dcultRows || [])
    .filter((row) => positiveRawBalance(row?.balanceRaw))
    .map((row) => [row.address.toLowerCase(), ethers.utils.getAddress(row.address)])).values()];
  if (!addresses.length) return emptyGovernanceState(blockTag, "No dCULT holders were loaded");

  const governanceInterface = new ethers.utils.Interface(DCULT_GOVERNANCE_ABI);
  const multicall = new ethers.Contract(CONFIG.protocol.multicall3, MULTICALL3_ABI, provider);
  const states = new Map();
  let successfulReads = 0;

  for (let start = 0; start < addresses.length; start += CONFIG.loading.onChainChunkSize) {
    const chunk = addresses.slice(start, start + CONFIG.loading.onChainChunkSize);
    const calls = chunk.flatMap((address) => ([
      {
        target: CONFIG.tokens.dcult.address,
        callData: governanceInterface.encodeFunctionData("delegates", [address])
      },
      {
        target: CONFIG.tokens.dcult.address,
        callData: governanceInterface.encodeFunctionData("checkHighestStaker", [0, address])
      }
    ]));
    const results = await withTimeout(
      multicall.callStatic.tryAggregate(false, calls, { blockTag }),
      Math.max(CONFIG.loading.requestTimeoutMs, 15000),
      "Governance status batch"
    );

    chunk.forEach((address, index) => {
      const delegateResult = results[index * 2];
      const guardianResult = results[index * 2 + 1];
      const delegateSuccess = Boolean(delegateResult?.success ?? delegateResult?.[0]);
      const guardianSuccess = Boolean(guardianResult?.success ?? guardianResult?.[0]);
      let delegatee = ZERO_ADDRESS;
      let isGuardian = false;
      let delegateDecoded = false;
      let guardianDecoded = false;
      if (delegateSuccess) {
        try {
          const returnData = delegateResult.returnData ?? delegateResult[1];
          delegatee = String(governanceInterface.decodeFunctionResult("delegates", returnData)[0]).toLowerCase();
          delegateDecoded = true;
          successfulReads += 1;
        } catch { /* incomplete reads remain unavailable for this wallet */ }
      }
      if (guardianSuccess) {
        try {
          const returnData = guardianResult.returnData ?? guardianResult[1];
          isGuardian = Boolean(governanceInterface.decodeFunctionResult("checkHighestStaker", returnData)[0]);
          guardianDecoded = true;
          successfulReads += 1;
        } catch { /* incomplete reads remain unavailable for this wallet */ }
      }
      states.set(address.toLowerCase(), {
        address,
        delegatee,
        isGuardian,
        complete: delegateDecoded && guardianDecoded
      });
    });

    onProgress?.(`Governance: ${Math.min(start + chunk.length, addresses.length).toLocaleString("en-CH")} / ${addresses.length.toLocaleString("en-CH")} dCULT holders`);
  }

  const wallets = addresses.map((address) => {
    const key = address.toLowerCase();
    const state = states.get(key) || {};
    const isGuardian = Boolean(state.complete && state.isGuardian);
    const eligible = Boolean(state.complete && !isGuardian);
    const ready = eligible && state.delegatee === key;
    return {
      address,
      delegatee: state.delegatee || ZERO_ADDRESS,
      isGuardian,
      eligible,
      ready,
      complete: Boolean(state.complete)
    };
  });
  const complete = successfulReads === addresses.length * 2 && wallets.every((wallet) => wallet.complete);
  return {
    blockTag,
    source: "Ethereum dCULT governance",
    available: wallets.some((wallet) => wallet.complete),
    complete,
    wallets,
    counts: {
      guardians: wallets.filter((wallet) => wallet.isGuardian).length,
      eligible: wallets.filter((wallet) => wallet.eligible).length,
      ready: wallets.filter((wallet) => wallet.ready).length
    },
    reason: complete ? null : "Some governance reads were unavailable"
  };
}

async function fetchMarketPrices() {
  const ids = [CONFIG.tokens.cult.coingeckoId, CONFIG.tokens.weth.coingeckoId, CONFIG.tokens.ena.coingeckoId].join(",");
  const payload = await fetchJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd,eth`, { attempts: 2 });
  return {
    ethUsd: Number(payload[CONFIG.tokens.weth.coingeckoId]?.usd || 0),
    cultUsdIndexed: Number(payload[CONFIG.tokens.cult.coingeckoId]?.usd || 0),
    cultEthIndexed: Number(payload[CONFIG.tokens.cult.coingeckoId]?.eth || 0),
    enaUsd: Number(payload[CONFIG.tokens.ena.coingeckoId]?.usd || 0),
    source: "CoinGecko + CULT/WETH"
  };
}

async function fetchPoolState(provider, market) {
  if (!provider) return null;
  const pair = new ethers.Contract(CONFIG.protocol.cultWethPair, UNISWAP_V2_PAIR_ABI, provider);
  const [token0, token1, reserves] = await Promise.all([
    withTimeout(pair.token0(), 7000, "Pool token0"),
    withTimeout(pair.token1(), 7000, "Pool token1"),
    withTimeout(pair.getReserves(), 7000, "Pool reserves")
  ]);
  const cultFirst = token0.toLowerCase() === CONFIG.tokens.cult.address.toLowerCase();
  const cultRaw = cultFirst ? reserves.reserve0 : reserves.reserve1;
  const wethRaw = cultFirst ? reserves.reserve1 : reserves.reserve0;
  const cultAmount = normalizeRaw(cultRaw.toString(), 18);
  const wethAmount = normalizeRaw(wethRaw.toString(), 18);
  const cultEth = cultAmount > 0 ? wethAmount / cultAmount : market.cultEthIndexed;
  const cultUsd = cultEth > 0 && market.ethUsd > 0 ? cultEth * market.ethUsd : market.cultUsdIndexed;
  return {
    address: CONFIG.protocol.cultWethPair,
    label: "CULT / WETH Uniswap V2",
    token0,
    token1,
    cultRaw: cultRaw.toString(),
    wethRaw: wethRaw.toString(),
    cultAmount,
    wethAmount,
    cultEth,
    cultUsd,
    valueUsd: cultAmount * cultUsd + wethAmount * market.ethUsd
  };
}

function indexedAsset(entry, market) {
  const token = entry.token || {};
  const address = String(token.address_hash || "");
  if (!ethers.utils.isAddress(address)) return null;
  const type = token.type || "ERC-20";
  if (type !== "ERC-20") return null;
  const decimals = Number(token.decimals || 0);
  const amount = normalizeRaw(entry.value, decimals);
  if (!(amount > 0)) return null;
  const lower = address.toLowerCase();
  let unitUsd = Number(token.exchange_rate || 0);
  if (lower === CONFIG.tokens.cult.address.toLowerCase() || lower === CONFIG.tokens.dcult.address.toLowerCase()) unitUsd = market.cultUsd;
  if (lower === CONFIG.tokens.weth.address.toLowerCase()) unitUsd = market.ethUsd;
  if (lower === CONFIG.tokens.ena.address.toLowerCase() && market.enaUsd > 0) unitUsd = market.enaUsd;
  const known = unitUsd > 0 || [CONFIG.tokens.cult.address, CONFIG.tokens.dcult.address, CONFIG.tokens.weth.address, CONFIG.tokens.ena.address]
    .some((value) => value.toLowerCase() === lower);
  if (!known) return null;
  return {
    id: `${lower}:erc20`,
    address: ethers.utils.getAddress(address),
    name: token.name || token.symbol || shortAddress(address),
    symbol: token.symbol || token.name || "Token",
    type: "ERC-20",
    amount,
    valueUsd: unitUsd > 0 ? amount * unitUsd : 0,
    unitUsd,
    priced: unitUsd > 0
  };
}

async function tokenInfoForPosition(provider, address, market) {
  const lower = address.toLowerCase();
  const token = new ethers.Contract(address, ERC20_ABI, provider);
  const [symbol, decimals] = await Promise.all([
    withTimeout(token.symbol(), 6500, "LP token symbol").catch(() => shortAddress(address)),
    withTimeout(token.decimals(), 6500, "LP token decimals").catch(() => 18)
  ]);
  let price = 0;
  if (lower === CONFIG.tokens.weth.address.toLowerCase()) price = market.ethUsd;
  if (lower === CONFIG.tokens.ena.address.toLowerCase()) price = market.enaUsd;
  if (lower === CONFIG.tokens.cult.address.toLowerCase() || lower === CONFIG.tokens.dcult.address.toLowerCase()) price = market.cultUsd;
  if (!(price > 0)) {
    try {
      const indexed = await fetchJson(`${CONFIG.network.blockscout}/api/v2/tokens/${address}`, { attempts: 1, timeout: 6500 });
      price = Number(indexed.exchange_rate || 0);
    } catch { /* unpriced underlyings remain visible */ }
  }
  return { address: ethers.utils.getAddress(address), symbol: String(symbol), decimals: Number(decimals), price };
}

function sqrtRatioAtTick(tick) {
  if (tick < -887272 || tick > 887272) throw new Error("Invalid LP tick");
  const absTick = BigInt(tick < 0 ? -tick : tick);
  let ratio = (absTick & 1n) !== 0n ? TICK_CONSTANTS[0] : 0x100000000000000000000000000000000n;
  for (let index = 1; index < TICK_CONSTANTS.length; index += 1) {
    if ((absTick & (1n << BigInt(index))) !== 0n) ratio = (ratio * TICK_CONSTANTS[index]) >> 128n;
  }
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  const remainder = ratio & ((1n << 32n) - 1n);
  return (ratio >> 32n) + (remainder === 0n ? 0n : 1n);
}

function amount0ForLiquidity(sqrtA, sqrtB, liquidity) {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  return ((liquidity << 96n) * (sqrtB - sqrtA)) / sqrtB / sqrtA;
}

function amount1ForLiquidity(sqrtA, sqrtB, liquidity) {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  return liquidity * (sqrtB - sqrtA) / Q96;
}

function amountsForLiquidity(sqrtPrice, sqrtA, sqrtB, liquidity) {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  if (sqrtPrice <= sqrtA) return { amount0: amount0ForLiquidity(sqrtA, sqrtB, liquidity), amount1: 0n };
  if (sqrtPrice < sqrtB) return {
    amount0: amount0ForLiquidity(sqrtPrice, sqrtB, liquidity),
    amount1: amount1ForLiquidity(sqrtA, sqrtPrice, liquidity)
  };
  return { amount0: 0n, amount1: amount1ForLiquidity(sqrtA, sqrtB, liquidity) };
}

async function fetchV3Positions(provider, wallet, market) {
  if (!provider) return [];
  const manager = new ethers.Contract(CONFIG.protocol.uniswapV3PositionManager, POSITION_MANAGER_ABI, provider);
  const ownedCount = await withTimeout(manager.balanceOf(wallet), 7000, "Uniswap V3 position count");
  const positionCap = ethers.BigNumber.from(CONFIG.loading.maxUniswapV3Positions);
  const count = ownedCount.gt(positionCap) ? CONFIG.loading.maxUniswapV3Positions : ownedCount.toNumber();
  if (!count) return [];
  const factory = new ethers.Contract(CONFIG.protocol.uniswapV3Factory, UNISWAP_V3_FACTORY_ABI, provider);
  const tokenInfoCache = new Map();
  const poolStateCache = new Map();
  const getTokenInfo = (address) => {
    const key = address.toLowerCase();
    if (!tokenInfoCache.has(key)) tokenInfoCache.set(key, tokenInfoForPosition(provider, address, market));
    return tokenInfoCache.get(key);
  };
  const getPoolState = async (token0, token1, fee) => {
    const key = `${token0.toLowerCase()}:${token1.toLowerCase()}:${fee}`;
    if (!poolStateCache.has(key)) {
      poolStateCache.set(key, (async () => {
        const address = await withTimeout(factory.getPool(token0, token1, fee), 7000, "Uniswap V3 pool");
        if (address === ethers.constants.AddressZero) return null;
        const pool = new ethers.Contract(address, UNISWAP_V3_POOL_ABI, provider);
        const slot0 = await withTimeout(pool.slot0(), 7000, "Uniswap V3 pool state");
        return { address, slot0 };
      })());
    }
    return poolStateCache.get(key);
  };
  const positions = [];
  for (let index = 0; index < count; index += 1) {
    try {
      const tokenId = await withTimeout(manager.tokenOfOwnerByIndex(wallet, index), 7000, "Uniswap V3 token id");
      const position = await withTimeout(manager.positions(tokenId), 7000, "Uniswap V3 position");
      const token0 = String(position.token0 ?? position[2]);
      const token1 = String(position.token1 ?? position[3]);
      const fee = Number(position.fee ?? position[4]);
      const liquidity = BigInt((position.liquidity ?? position[7]).toString());
      const tickLower = Number(position.tickLower ?? position[5]);
      const tickUpper = Number(position.tickUpper ?? position[6]);
      const [info0, info1] = await Promise.all([getTokenInfo(token0), getTokenInfo(token1)]);
      let fee0 = BigInt((position.tokensOwed0 ?? position[10]).toString());
      let fee1 = BigInt((position.tokensOwed1 ?? position[11]).toString());
      try {
        const collectable = await withTimeout(manager.callStatic.collect({
          tokenId,
          recipient: wallet,
          amount0Max: MAX_UINT128,
          amount1Max: MAX_UINT128
        }, { from: wallet }), 7000, "Uniswap V3 fees");
        fee0 = BigInt((collectable.amount0 ?? collectable[0]).toString());
        fee1 = BigInt((collectable.amount1 ?? collectable[1]).toString());
      } catch { /* recorded owed fees remain the fallback */ }

      let poolAddress = null;
      let currentTick = null;
      let principal = { amount0: 0n, amount1: 0n };
      if (liquidity > 0n) {
        try {
          const poolState = await getPoolState(token0, token1, fee);
          if (poolState) {
            poolAddress = poolState.address;
            currentTick = Number(poolState.slot0.tick ?? poolState.slot0[1]);
            principal = amountsForLiquidity(
              BigInt((poolState.slot0.sqrtPriceX96 ?? poolState.slot0[0]).toString()),
              sqrtRatioAtTick(tickLower),
              sqrtRatioAtTick(tickUpper),
              liquidity
            );
          }
        } catch (error) {
          console.warn(`Uniswap V3 pool state unavailable for position ${tokenId.toString()}`, error);
        }
      }
      const amount0 = normalizeRaw(principal.amount0.toString(), info0.decimals);
      const amount1 = normalizeRaw(principal.amount1.toString(), info1.decimals);
      const fees0 = normalizeRaw(fee0.toString(), info0.decimals);
      const fees1 = normalizeRaw(fee1.toString(), info1.decimals);
      const priced = info0.price > 0 && info1.price > 0;
      const active = liquidity > 0n;
      positions.push({
        id: `univ3:${tokenId.toString()}`,
        address: CONFIG.protocol.uniswapV3PositionManager,
        name: `${info0.symbol} / ${info1.symbol} Position #${tokenId.toString()}`,
        symbol: `${info0.symbol}/${info1.symbol}`,
        type: "Uniswap V3 LP",
        amount: 1,
        valueUsd: priced ? (amount0 + fees0) * info0.price + (amount1 + fees1) * info1.price : 0,
        priced,
        tokenId: tokenId.toString(),
        poolAddress,
        feeTier: fee,
        liquidityRaw: liquidity.toString(),
        active,
        status: active ? "active" : "closed",
        inRange: currentTick === null ? undefined : currentTick >= tickLower && currentTick < tickUpper,
        underlyings: [
          { symbol: info0.symbol, amount: amount0 + fees0, valueUsd: info0.price > 0 ? (amount0 + fees0) * info0.price : 0 },
          { symbol: info1.symbol, amount: amount1 + fees1, valueUsd: info1.price > 0 ? (amount1 + fees1) * info1.price : 0 }
        ]
      });
    } catch (error) {
      console.warn(`Uniswap V3 position ${index} unavailable for ${wallet}`, error);
    }
  }
  return positions;
}

async function fetchLmWallet(wallet, provider, market) {
  const indexedPromise = fetchJson(`${CONFIG.network.blockscout}/api/v2/addresses/${wallet.address}/token-balances`)
    .then((rows) => (Array.isArray(rows) ? rows.map((entry) => indexedAsset(entry, market)).filter(Boolean) : []))
    .catch((error) => {
      console.warn(`Indexed assets unavailable for ${wallet.address}`, error);
      return [];
    });
  const nativePromise = provider
    ? withTimeout(provider.getBalance(wallet.address), 7000, "LM ETH balance")
      .then((raw) => {
        const amount = Number(ethers.utils.formatEther(raw));
        return amount > 0 ? {
          id: "native:eth",
          address: null,
          name: "Ether",
          symbol: "ETH",
          type: "Native",
          amount,
          valueUsd: amount * market.ethUsd,
          unitUsd: market.ethUsd,
          priced: market.ethUsd > 0
        } : null;
      }).catch(() => null)
    : Promise.resolve(null);
  const positionsPromise = fetchV3Positions(provider, wallet.address, market).catch((error) => {
    console.warn(`LP positions unavailable for ${wallet.address}`, error);
    return [];
  });
  const [indexed, native, positions] = await Promise.all([indexedPromise, nativePromise, positionsPromise]);
  const assets = [...indexed, ...(native ? [native] : []), ...positions].sort((a, b) => b.valueUsd - a.valueUsd);
  return {
    ...wallet,
    assets,
    valueUsd: assets.reduce((sum, asset) => sum + (asset.valueUsd || 0), 0),
    pricedAssets: assets.filter((asset) => asset.priced).length,
    positionCount: positions.length,
    activePositionCount: positions.filter((position) => position.active).length
  };
}

function specialBalanceRows(cultRows, dcultRows) {
  const cult = new Map(cultRows.map((row) => [row.address.toLowerCase(), row]));
  const dcult = new Map(dcultRows.map((row) => [row.address.toLowerCase(), row]));
  const addresses = [CONFIG.protocol.treasury, ...CONFIG.protocol.burns, CONFIG.protocol.cultWethPair];
  return addresses.map((address) => {
    const key = address.toLowerCase();
    const identity = KNOWN_IDENTITIES.get(key);
    return {
      address,
      label: identity?.label || shortAddress(address),
      role: identity?.role || "protocol",
      cult: cult.get(key)?.amount || 0,
      dcult: dcult.get(key)?.amount || 0,
      cultRaw: cult.get(key)?.balanceRaw || "0",
      dcultRaw: dcult.get(key)?.balanceRaw || "0"
    };
  });
}

async function ensureSpecialBalances(provider, token, rows, blockTag) {
  const protocolAddresses = [CONFIG.protocol.treasury, ...CONFIG.protocol.burns, CONFIG.protocol.cultWethPair];
  const addresses = token.symbol === "CULT" ? [...protocolAddresses, ...UNICRYPT_WALLETS] : protocolAddresses;
  const existing = new Map(rows.map((row) => [row.address.toLowerCase(), row]));
  if (!provider) return rows;
  try {
    const balances = await readBalancesMulticall(provider, token.address, addresses, blockTag);
    addresses.forEach((address) => {
      const balance = balances.get(address.toLowerCase());
      if (!balance) return;
      if (balance.isZero()) {
        existing.delete(address.toLowerCase());
        return;
      }
      const raw = balance.toString();
      const identity = KNOWN_IDENTITIES.get(address.toLowerCase());
      existing.set(address.toLowerCase(), {
        address: ethers.utils.getAddress(address),
        label: identity?.label || shortAddress(address),
        balanceRaw: raw,
        amount: normalizeRaw(raw, token.decimals),
        isContract: Boolean(identity?.isContract || identity?.role === "pool"),
        verified: true
      });
    });
  } catch (error) {
    console.warn(`${token.symbol} special balances unavailable`, error);
  }
  return uniqueSortedHolders([...existing.values()]);
}

function upsertVerifiedVestingBalance(rows, token, unclaimableState) {
  if (!unclaimableState.verified || !positiveRawBalance(unclaimableState.vestingBalanceRaw)) return rows;
  const address = ethers.utils.getAddress(CONFIG.protocol.uncxVesting);
  return uniqueSortedHolders([
    ...rows,
    {
      address,
      label: "UNCX Vesting Contract",
      balanceRaw: unclaimableState.vestingBalanceRaw,
      amount: normalizeRaw(unclaimableState.vestingBalanceRaw, token.decimals),
      isContract: true,
      verified: true
    }
  ]);
}

function buildWalletRows(cultRows, dcultRows, market) {
  const rows = new Map();
  const append = (kind, item) => {
    const key = item.address.toLowerCase();
    const current = rows.get(key) || {
      address: item.address,
      label: item.label || shortAddress(item.address),
      isContract: item.isContract,
      cult: 0,
      dcult: 0,
      cultRaw: "0",
      dcultRaw: "0",
      verified: true
    };
    current[kind] = item.amount;
    current[`${kind}Raw`] = item.balanceRaw;
    current.verified = current.verified && item.verified;
    current.isContract = current.isContract || item.isContract;
    if (item.label && item.label !== shortAddress(item.address)) current.label = item.label;
    rows.set(key, current);
  };
  cultRows.forEach((row) => append("cult", row));
  dcultRows.forEach((row) => append("dcult", row));
  const specialAddresses = new Set([
    CONFIG.tokens.dcult.address,
    CONFIG.protocol.treasury,
    ...CONFIG.protocol.burns,
    CONFIG.protocol.cultWethPair
  ].map((address) => address.toLowerCase()));
  return [...rows.values()]
    .filter((row) => !specialAddresses.has(row.address.toLowerCase()))
    .map((row) => ({
      ...row,
      unicrypt: UNICRYPT_SET.has(row.address.toLowerCase()),
      category: row.cult > 0 && row.dcult > 0 ? "shared" : row.dcult > 0 ? "dcult" : "cult",
      valueUsd: (row.cult + row.dcult) * market.cultUsd
    }));
}

export async function loadUniverseData({ onProgress } = {}) {
  const warnings = [];
  onProgress?.("Connecting to Ethereum and market prices");

  const providerResult = await getReadProvider().catch((error) => {
    warnings.push(`RPC: ${error.message}`);
    return null;
  });
  const marketResult = await fetchMarketPrices().catch((error) => {
    warnings.push(`Prices: ${error.message}`);
    return { ethUsd: 0, cultUsdIndexed: 0, cultEthIndexed: 0, enaUsd: 0, source: "unavailable" };
  });
  const blockTag = providerResult ? Math.max(0, (await providerResult.getBlockNumber()) - 2) : undefined;

  onProgress?.("Loading token data and holders");
  const [cultInfoResult, dcultInfoResult] = await Promise.allSettled([
    fetchTokenInfo(CONFIG.tokens.cult),
    fetchTokenInfo(CONFIG.tokens.dcult)
  ]);
  const cultInfo = cultInfoResult.status === "fulfilled" ? cultInfoResult.value : { ...CONFIG.tokens.cult, decimals: 18, totalSupplyRaw: "0", holderCount: 0, indexedUsd: 0 };
  const dcultInfo = dcultInfoResult.status === "fulfilled" ? dcultInfoResult.value : { ...CONFIG.tokens.dcult, decimals: 18, totalSupplyRaw: "0", holderCount: 0, indexedUsd: 0 };
  if (cultInfoResult.status === "rejected") warnings.push(`CULT info: ${cultInfoResult.reason.message}`);
  if (dcultInfoResult.status === "rejected") warnings.push(`dCULT info: ${dcultInfoResult.reason.message}`);
  const uncxUnclaimablePromise = readUnclaimableState(providerResult, blockTag, cultInfo.decimals);

  const holderProgress = ({ token, source, page, loaded, total }) => {
    const count = total > 0
      ? `${loaded.toLocaleString("en-CH")} / ${total.toLocaleString("en-CH")}`
      : loaded.toLocaleString("en-CH");
    const pageLabel = page > 0 ? ` · Page ${page}` : "";
    onProgress?.(`${token}: ${count} holders · ${source}${pageLabel}`);
  };
  const [cultCandidatesResult, dcultCandidatesResult] = await Promise.allSettled([
    fetchHolderCandidates(cultInfo, holderProgress),
    fetchHolderCandidates(dcultInfo, holderProgress)
  ]);
  const uncxUnclaimable = await uncxUnclaimablePromise;
  if (uncxUnclaimable.warning) warnings.push(uncxUnclaimable.warning);
  const emptyHolderFetch = (token) => ({
    rows: [],
    source: "unavailable",
    sourceId: "unavailable",
    complete: false,
    expected: token.holderCount || 0,
    pages: 0,
    fallbackReason: null
  });
  const cultHolderFetch = cultCandidatesResult.status === "fulfilled" ? cultCandidatesResult.value : emptyHolderFetch(cultInfo);
  const dcultHolderFetch = dcultCandidatesResult.status === "fulfilled" ? dcultCandidatesResult.value : emptyHolderFetch(dcultInfo);
  let cultRows = cultHolderFetch.rows;
  let dcultRows = dcultHolderFetch.rows;
  if (cultCandidatesResult.status === "rejected") warnings.push(`CULT holders: ${cultCandidatesResult.reason.message}`);
  if (dcultCandidatesResult.status === "rejected") warnings.push(`dCULT holders: ${dcultCandidatesResult.reason.message}`);

  onProgress?.(`Verifying top ${CONFIG.loading.onChainHolderSampleSize} holders at the finalized block`);
  const [cultVerification, dcultVerification] = await Promise.all([
    verifyHolders(providerResult, cultInfo, cultRows, blockTag),
    verifyHolders(providerResult, dcultInfo, dcultRows, blockTag)
  ]);
  cultRows = cultVerification.rows;
  dcultRows = dcultVerification.rows;
  [cultRows, dcultRows] = await Promise.all([
    ensureSpecialBalances(providerResult, cultInfo, cultRows, blockTag),
    ensureSpecialBalances(providerResult, dcultInfo, dcultRows, blockTag)
  ]);
  cultRows = upsertVerifiedVestingBalance(cultRows, cultInfo, uncxUnclaimable);

  onProgress?.("Checking Guardians and voting readiness");
  const governance = await readGovernanceState(providerResult, dcultRows, blockTag, onProgress).catch((error) => {
    warnings.push(`Governance filters: ${error.message}`);
    return emptyGovernanceState(blockTag, error.message);
  });
  if (governance.reason && governance.available) warnings.push(`Governance filters: ${governance.reason}`);

  const pool = await fetchPoolState(providerResult, marketResult).catch((error) => {
    warnings.push(`CULT/WETH pool: ${error.message}`);
    return null;
  });
  const cultUsd = pool?.cultUsd || marketResult.cultUsdIndexed || cultInfo.indexedUsd || 0;
  const market = {
    ...marketResult,
    cultUsd,
    cultEth: pool?.cultEth || marketResult.cultEthIndexed || (cultUsd > 0 && marketResult.ethUsd > 0 ? cultUsd / marketResult.ethUsd : 0)
  };

  onProgress?.("Reading LM wallets and positions");
  const lmSettled = await Promise.allSettled(CONFIG.lmWallets.map((wallet) => fetchLmWallet(wallet, providerResult, market)));
  const lmWallets = lmSettled.map((result, index) => {
    if (result.status === "fulfilled") return result.value;
    warnings.push(`${CONFIG.lmWallets[index].label}: ${result.reason.message}`);
    return { ...CONFIG.lmWallets[index], assets: [], valueUsd: 0, pricedAssets: 0, positionCount: 0, activePositionCount: 0 };
  });

  const wallets = buildWalletRows(cultRows, dcultRows, market);
  const specials = specialBalanceRows(cultRows, dcultRows).map((row) => ({
    ...row,
    valueUsd: (row.cult + row.dcult) * market.cultUsd
  }));
  const totalCult = normalizeRaw(cultInfo.totalSupplyRaw, cultInfo.decimals);
  const totalDcult = normalizeRaw(dcultInfo.totalSupplyRaw, dcultInfo.decimals);
  const dcultBackingRow = cultRows.find((row) => (
    row.address.toLowerCase() === CONFIG.tokens.dcult.address.toLowerCase()
  ));
  const dcultBackingCultRaw = dcultBackingRow?.balanceRaw || dcultInfo.totalSupplyRaw;
  const dcultBackingCult = normalizeRaw(dcultBackingCultRaw, cultInfo.decimals) || totalDcult;
  const directBurnedCult = specials.filter((row) => row.role === "burn").reduce((sum, row) => sum + row.cult, 0);
  const unicryptUnclaimableCult = uncxUnclaimable.unclaimableSupply;
  const inactiveCult = directBurnedCult + unicryptUnclaimableCult;
  const activeCult = Math.max(0, totalCult - inactiveCult);
  const unicryptWallets = wallets.filter((wallet) => wallet.unicrypt && wallet.cult > 0);

  return {
    loadedAt: new Date(),
    blockTag,
    providerAvailable: Boolean(providerResult),
    warnings,
    market,
    tokens: {
      cult: {
        ...cultInfo,
        totalSupply: totalCult,
        activeSupply: activeCult,
        burnedSupply: directBurnedCult,
        directBurnedSupply: directBurnedCult,
        unicryptUnclaimableSupply: unicryptUnclaimableCult,
        inactiveSupply: inactiveCult,
        valueUsd: activeCult * market.cultUsd,
        loadedHolders: cultRows.length,
        holderSource: cultHolderFetch.source,
        holderPagesComplete: cultHolderFetch.complete
      },
      dcult: {
        ...dcultInfo,
        totalSupply: totalDcult,
        backingCult: dcultBackingCult,
        backingCultRaw: dcultBackingCultRaw,
        valueUsd: totalDcult * market.cultUsd,
        loadedHolders: dcultRows.length,
        holderSource: dcultHolderFetch.source,
        holderPagesComplete: dcultHolderFetch.complete
      }
    },
    wallets,
    specials,
    pool,
    lm: {
      wallets: lmWallets,
      valueUsd: lmWallets.reduce((sum, wallet) => sum + wallet.valueUsd, 0)
    },
    unicrypt: {
      wallets: unicryptWallets,
      valueUsd: unicryptWallets.reduce((sum, wallet) => sum + wallet.valueUsd, 0),
      curatedCount: UNICRYPT_WALLETS.length,
      vestingContract: uncxUnclaimable.vestingContract,
      custodyAddress: uncxUnclaimable.vestingContract,
      vestingBalance: uncxUnclaimable.vestingBalance,
      vestingBalanceRaw: uncxUnclaimable.vestingBalanceRaw,
      unclaimableLocks: uncxUnclaimable.unclaimableLocks,
      unclaimableSupply: uncxUnclaimable.unclaimableSupply,
      unclaimableRaw: uncxUnclaimable.unclaimableRaw,
      verified: uncxUnclaimable.verified,
      verificationStatus: uncxUnclaimable.verificationStatus,
      verification: uncxUnclaimable.verification
    },
    governance,
    completeness: {
      cult: {
        loaded: cultRows.length,
        total: cultInfo.holderCount,
        allPagesLoaded: cultHolderFetch.complete,
        source: cultHolderFetch.source,
        sourceId: cultHolderFetch.sourceId,
        pages: cultHolderFetch.pages,
        fallbackReason: cultHolderFetch.fallbackReason,
        sampledOnChain: cultVerification.sampled,
        verifiedOnChain: cultVerification.verified,
        zeroBalancesRemoved: cultVerification.zeroRemoved
      },
      dcult: {
        loaded: dcultRows.length,
        total: dcultInfo.holderCount,
        allPagesLoaded: dcultHolderFetch.complete,
        source: dcultHolderFetch.source,
        sourceId: dcultHolderFetch.sourceId,
        pages: dcultHolderFetch.pages,
        fallbackReason: dcultHolderFetch.fallbackReason,
        sampledOnChain: dcultVerification.sampled,
        verifiedOnChain: dcultVerification.verified,
        zeroBalancesRemoved: dcultVerification.zeroRemoved
      },
      verified: [...cultRows, ...dcultRows].filter((row) => row.verified).length,
      verificationPolicy: `Top ${CONFIG.loading.onChainHolderSampleSize} per token plus protocol and UNCX special addresses verified on-chain; remaining holders from the complete Blockscout index.`
    }
  };
}

export function fallbackUniverseData() {
  const uncxUnclaimable = fallbackUnclaimableState(18);
  return {
    loadedAt: new Date(),
    blockTag: null,
    providerAvailable: false,
    warnings: ["Live data is currently unavailable", uncxUnclaimable.warning],
    market: { ethUsd: 0, cultUsd: 0, cultEth: 0, enaUsd: 0, source: "Fallback model" },
    tokens: {
      cult: { ...CONFIG.tokens.cult, decimals: 18, totalSupply: 0, activeSupply: 0, burnedSupply: 0, directBurnedSupply: 0, unicryptUnclaimableSupply: 0, inactiveSupply: 0, valueUsd: 0, holderCount: 0, loadedHolders: 0, holderSource: "unavailable", holderPagesComplete: false },
      dcult: { ...CONFIG.tokens.dcult, decimals: 18, totalSupply: 0, backingCult: 0, backingCultRaw: "0", valueUsd: 0, holderCount: 0, loadedHolders: 0, holderSource: "unavailable", holderPagesComplete: false }
    },
    wallets: [],
    specials: [
      { address: CONFIG.protocol.treasury, label: "Treasury", role: "treasury", cult: 0, dcult: 0, valueUsd: 0 },
      ...CONFIG.protocol.burns.map((address, index) => ({ address, label: `Burn Wallet 0${index + 1}`, role: "burn", cult: 0, dcult: 0, valueUsd: 0 }))
    ],
    pool: { address: CONFIG.protocol.cultWethPair, label: "CULT / WETH Uniswap V2", cultAmount: 0, wethAmount: 0, valueUsd: 0 },
    lm: { wallets: CONFIG.lmWallets.map((wallet) => ({ ...wallet, assets: [], valueUsd: 0, pricedAssets: 0, positionCount: 0, activePositionCount: 0 })), valueUsd: 0 },
    unicrypt: {
      wallets: [],
      valueUsd: 0,
      curatedCount: UNICRYPT_WALLETS.length,
      vestingContract: uncxUnclaimable.vestingContract,
      custodyAddress: uncxUnclaimable.vestingContract,
      vestingBalance: uncxUnclaimable.vestingBalance,
      vestingBalanceRaw: uncxUnclaimable.vestingBalanceRaw,
      unclaimableLocks: [],
      unclaimableSupply: 0,
      unclaimableRaw: "0",
      verified: uncxUnclaimable.verified,
      verificationStatus: uncxUnclaimable.verificationStatus,
      verification: uncxUnclaimable.verification
    },
    governance: emptyGovernanceState(null, "Live governance data is unavailable"),
    completeness: {
      cult: { loaded: 0, total: 0, allPagesLoaded: false, source: "unavailable", sourceId: "unavailable", pages: 0, fallbackReason: null, sampledOnChain: 0, verifiedOnChain: 0, zeroBalancesRemoved: 0 },
      dcult: { loaded: 0, total: 0, allPagesLoaded: false, source: "unavailable", sourceId: "unavailable", pages: 0, fallbackReason: null, sampledOnChain: 0, verifiedOnChain: 0, zeroBalancesRemoved: 0 },
      verified: 0,
      verificationPolicy: `Top ${CONFIG.loading.onChainHolderSampleSize} per token plus protocol and UNCX special addresses verified on-chain; remaining holders from the complete Blockscout index.`
    }
  };
}
