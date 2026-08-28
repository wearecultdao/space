export const CONFIG = Object.freeze({
  network: Object.freeze({
    chainId: 1,
    name: "Ethereum Mainnet",
    blockscout: "https://eth.blockscout.com",
    explorer: "https://etherscan.io/address/",
    rpc: Object.freeze([
      "https://ethereum.publicnode.com",
      "https://cloudflare-eth.com",
      "https://eth.drpc.org",
      "https://1rpc.io/eth"
    ])
  }),
  tokens: Object.freeze({
    cult: Object.freeze({
      address: "0xf0f9d895aca5c8678f706fb8216fa22957685a13",
      symbol: "CULT",
      coingeckoId: "cult-dao"
    }),
    dcult: Object.freeze({
      address: "0x2d77b594b9bbaed03221f7c63af8c4307432daf1",
      symbol: "dCULT"
    }),
    weth: Object.freeze({
      address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      symbol: "WETH",
      coingeckoId: "ethereum"
    }),
    ena: Object.freeze({
      address: "0x57e114B691Db790C35207b2e685D4A43181e6061",
      symbol: "ENA",
      coingeckoId: "ethena"
    })
  }),
  protocol: Object.freeze({
    treasury: "0x55ac81186e1a8454c79ad78c615c43f54f87403b",
    burns: Object.freeze([
      "0x000000000000000000000000000000000000dEaD",
      "0xdEAD000000000000000042069420694206942069"
    ]),
    cultWethPair: "0x5281e311734869c64ca60ef047fd87759397efe6",
    uncxVesting: "0xdba68f07d1b7ca219f78ae8582c213d975c25caf",
    uncxUnclaimableLocks: Object.freeze([
      Object.freeze({
        lockId: 1420,
        owner: "0xf0f9d895aca5c8678f706fb8216fa22957685a13",
        label: "UNCX Lock 1420 · CULT token contract",
        reason: "Lock owner is the renounced CULT token contract",
        fallbackRaw: "52083733333306760000000000014"
      }),
      Object.freeze({
        lockId: 1505,
        owner: "0xdead000000000000000042069420694206942069",
        label: "UNCX Lock 1505 · dead owner",
        reason: "Lock owner is a non-signable dead address",
        fallbackRaw: "15680000000004000000000000002"
      })
    ]),
    uncxUnclaimableLastVerifiedBlock: 25819724,
    multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
    uniswapV3PositionManager: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88",
    uniswapV3Factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984"
  }),
  lmWallets: Object.freeze([
    Object.freeze({ address: "0x1F9d87D431B9584Dc201430cDc0b709449fAF183", label: "LM Wallet 01" }),
    Object.freeze({ address: "0x0AE1235455F92B9784d95b98d5667835098Ee0B1", label: "LM Wallet 02" })
  ]),
  loading: Object.freeze({
    legacyHolderPageSize: 10000,
    holderRequestTimeoutMs: 30000,
    onChainHolderSampleSize: 200,
    onChainChunkSize: 50,
    maxUniswapV3Positions: 24,
    requestTimeoutMs: 9000,
    retryCount: 2
  })
});

export const ERC20_ABI = Object.freeze([
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
]);

export const DCULT_GOVERNANCE_ABI = Object.freeze([
  "function delegates(address account) view returns (address)",
  "function checkHighestStaker(uint256 poolId,address account) view returns (bool)"
]);

export const UNCX_VESTING_ABI = Object.freeze([
  "function getLock(uint256 lockId) view returns (uint256 returnedLockId,address token,uint256 tokensDeposited,uint256 tokensWithdrawn,uint256 sharesDeposited,uint256 sharesWithdrawn,uint256 startEmission,uint256 endEmission,address owner,address condition)",
  "function getWithdrawableTokens(uint256 lockId) view returns (uint256)"
]);

export const UNISWAP_V2_PAIR_ABI = Object.freeze([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)",
  "function totalSupply() view returns (uint256)"
]);

export const MULTICALL3_ABI = Object.freeze([
  "function tryAggregate(bool requireSuccess, tuple(address target, bytes callData)[] calls) payable returns (tuple(bool success, bytes returnData)[] returnData)"
]);

export const POSITION_MANAGER_ABI = Object.freeze([
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenOfOwnerByIndex(address owner,uint256 index) view returns (uint256)",
  "function positions(uint256 tokenId) view returns (uint96 nonce,address operator,address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256 feeGrowthInside0LastX128,uint256 feeGrowthInside1LastX128,uint128 tokensOwed0,uint128 tokensOwed1)",
  "function collect(tuple(uint256 tokenId,address recipient,uint128 amount0Max,uint128 amount1Max) params) payable returns (uint256 amount0,uint256 amount1)"
]);

export const UNISWAP_V3_FACTORY_ABI = Object.freeze([
  "function getPool(address tokenA,address tokenB,uint24 fee) view returns (address pool)"
]);

export const UNISWAP_V3_POOL_ABI = Object.freeze([
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 observationIndex,uint16 observationCardinality,uint16 observationCardinalityNext,uint8 feeProtocol,bool unlocked)"
]);
