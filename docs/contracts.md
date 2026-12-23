# The current Aero contracts

Checked on 23 December 2026 against [app.aero.xyz/docs/security](https://app.aero.xyz/docs/security/), `dromos-labs/metadex-public` 2ce1816, `dromos-labs/metadex-slipstream-public` f99f209 and the live contracts on Base. Those sources use the Dromos Restricted Use License, so this repository calls the deployed contracts and copies no code from them.

## What changed on 22 October 2026

- One set of contracts on Base (the root), Ethereum, OP, Arbitrum, Ink, Robinhood Chain, Arc and Elysium. Aerodrome's and Velodrome's pools, gauges, voter and router are separate contracts that still work but earn nothing.
- There is no Sugar contract. Pools are listed by three factories, and Base has 1,242 (867 concentrated, 345 volatile, 30 stable).
- There are no weekly epochs. AERO rewards stream to a pool while stakers allocate to it. An allocation can change every 47 hours.
- veAERO became sAERO: up to 208 weeks, or permanent. A one-week stake works too.
- A gauge exists for a pool only after it's created, and pays only when activated. Leaving a gauge too early forfeits part of the rewards.
- Two tokens on Base are called AERO. The current one is `0x3f5b...a4Ee`; `0x9401...8631` is the old one and converts 1:1.

## Same address on every chain

| Contract | Address |
|---|---|
| Metarouter | `0x0fEf9e88A7b76BCDBF451780C6774FE32965Ee98` |
| Metaquoter | `0x1dDfeC5058180C207F55BB77D95AcDd0d8227868` |
| NonfungiblePositionManager | `0x4857DB576eE0e45F10525eC59527BfD10beeC60b` |
| StablePoolFactory | `0x78589E876edcEbdce72ee3436ab3c9AD3a7cEF2D` |
| VolatilePoolFactory | `0x8E6a9FCd1d638CC760Ffba397605Fe3355dE76D2` |
| LeafVoter | `0x382409fad8503FbCdbB27A4211551fa03e884078` |
| CLPoolTape | `0x27D5EB73e7406675F6B0CbD037490ec3dba935a4` |
| PoolTape | `0x34bdD64B19D8631F936c2D07F19AAa6B83515992` |
| TokenRegistry | `0x564665E023390097f46EA9662a6061a5d700A7E1` |
| CLGaugeFactory | `0xf437f62053ACB121665b8fDBfeA8F214FB8E589d` |
| LpMigrator | `0x293Ba185d875B5c562B552082cfef630dab57baD` |

## Per chain

| Chain | Id | FactoryRegistry | CLFactory | AERO or xAERO |
|---|---|---|---|---|
| Base | 8453 | `0x7b2A2c12dC5Ea2a31455952a05031C3E4BB28F3E` | `0x9CB220581b91b0C83223012FE69688b92aD07a76` | `0x3f5bF3EdAc59d650D8fDf9657a71F2f904A3a4Ee` |
| Optimism | 10 | `0xb6F9705A631CC1C0E8570FFde48882C95E2Df408` | `0xfeaB42D90055db3a0616249f76B6002D72266778` | `0xbdEaeA5205d16f34Cb40038052d91235D87B4C54` |
| Arbitrum | 42161 | `0x9E635b2c689fC52201DF7eF1C9FA607c2F58f666` | `0x88a60ee77392577c355C0acb2A8d476D5a4EC03a` | `0x436a085B2751cB87db270FFa66f8d698F87bEC82` |
| Ethereum | 1 | `0xdd1705e23762F4D6e44D8C31BD8Ea80c54612239` | `0xF4Fd2E6c5B60c5b365cd1B96DD6245E6D60414c2` | `0x9e148C5716b5aAdCFD3B71cEAE9EE7a9e22C29E2` |
| Ink | 57073 | `0xdd1705e23762F4D6e44D8C31BD8Ea80c54612239` | `0x7660BF2aDefC687C22906112ca323d60A00358cF` | `0x9e148C5716b5aAdCFD3B71cEAE9EE7a9e22C29E2` |
| Robinhood | 4663 | `0xdd1705e23762F4D6e44D8C31BD8Ea80c54612239` | `0xc63d7338c178e805c544B8f897066bD3BBcBE136` | `0x9e148C5716b5aAdCFD3B71cEAE9EE7a9e22C29E2` |
| Elysium | check | `0xdd1705e23762F4D6e44D8C31BD8Ea80c54612239` | `0xEfd7A089D3057F05189B05f74Ffcf30610c42891` | `0x9e148C5716b5aAdCFD3B71cEAE9EE7a9e22C29E2` |
| Arc | check | `0xCe44907DC45D3BFa3f5f6035B0e6E8B22D780A42` | `0x7F83235643181E440433400a027618Cd50879751` | `0x20077cC0d5E385A0Fe9C91bbC7DC744f51559307` |

Only on Base: Voter `0x49d7d4f17Ec56Ef8fA04E464AF5D1A4942CC31e6`, VotingEscrow `0xBF7977E1521e9a3032bf7243Ee4712f311f13915`, Minter `0x59268A34ba897e82368feE39839FFC661D4f9C97`, AerodromeMigration `0x22a2F7340a3fB4C7C389D91eE954766B12476721`.

## Reading

| Need | Call |
|---|---|
| Pools of a factory | `poolsIndexLength()`, `poolsIndexPaginated(uint256,uint256)` returns `(address pool,uint48 created)[]`; pools of one token: `poolByTokenIndexLength(address)`, `poolByTokenIndexPaginated` |
| Basic pool | `metadata()` returns dec0, dec1, r0, r1, t0, t1; `totalSupply()`, `pendingFees(address)`; factory `getFee` |
| Concentrated pool | `token0()`, `token1()`, `tickSpacing()`, `slot0()`, `liquidity()`, `stakedLiquidity()`, `fee()`, `gauge()` (0.0001% units) |
| Gauge of any pool | FactoryRegistry `targetToGauge(address)`, `emissionCap(address)`; LeafVoter `isActivated(address)`, `gaugeStates(address)` |
| Volume and fees over time | `CLPoolTape.observe(address,uint48[])`, `PoolTape.observe(address,uint48[])`, cumulative values |
| Listed token | TokenRegistry `isListed(address)` |
| Quote a route | Metaquoter `quoteExactInput(address[] pools,address tokenIn,uint256 amountIn)`; mixes both pool kinds |
| Quote liquidity | `quoteAddLiquidityV2`, `quoteRemoveLiquidityV2`, `quoteAddClLiquidityV3`, `quoteRemoveClLiquidityV3` |
| Positions in the wallet | the position manager is enumerable: `balanceOf`, `tokenOfOwnerByIndex`, `positions(uint256)` |
| Staked positions | each CL gauge `stakedValues(address)`; basic gauges `balanceOf(address)` |
| Rewards | gauge `earned(address)`; CL also `earned(address,uint256[])`; `isPenaltyActive(address)`, `depositBlock` |
| sAERO | VotingEscrow is enumerable; `staked(uint256)` returns amount, end, isPermanent; `balanceOfNFT(uint256)`; LeafVoter `allocatedGauges(uint256)`, `allocations(uint256,address)`, `tokenStates(uint256)` |

## Writing

Everything goes through `Metarouter.execute(bytes commands,bytes[] inputs,uint256 deadline)`. One byte per command. The router returns leftovers to the caller. A spend is `(uint8 mode,uint256 value)`: mode 0 is an exact amount, mode 1 is millionths of the router's balance.

| Byte | Command | Input |
|---|---|---|
| 00 / 08 | swap exact in, concentrated / basic | `(address[] pools,address tokenIn,spend,bool payerIsUser,uint256 minOut,address recipient)`; a route that mixes kinds is several commands |
| 04 | sweep | `(address token,address recipient,uint256 min)` |
| 0b / 0c | wrap / unwrap | `spend` / `(address recipient,spend)` |
| 0f | pull a token | `(address token,spend)` |
| 22 | add basic liquidity | `(factory,tokenA,tokenB,bool create,spendA,spendB,bool payerA,bool payerB,minA,minB,recipient,uint256 minLp)` |
| 23 | remove basic liquidity | `(pool,spend lp,bool payerIsUser,min0,min1,recipient)` |
| 24 | mint concentrated | `(factory,token0,token1,int24 spacing,int24 lower,int24 upper,spend0,spend1,bool payer0,bool payer1,min0,min1,recipient,uint160 sqrtPriceX96,uint256 deadline)` |
| 25 | add to a position | `(factory,uint256 id,spend0,spend1,bool payer0,bool payer1,min0,min1,uint256 deadline)` |
| 26 | take from a position | `(factory,(uint256 id,uint128 liquidity,min0,min1,deadline),bool all)` |
| 27 | collect fees | `(factory,(uint256 id,address recipient,uint128 max0,uint128 max1))` |
| 28 | burn an empty position | `(factory,uint256 id)` |
| 29 | stake in a gauge | `(gauge,bytes)`; the bytes hold `(uint256 id)` or `(spend,bool payerIsUser)` |
| 2a | unstake | `(gauge,bytes,bool allowPenalty)`; the bytes hold the id or the amount. Needs the gauge's approval |
| 2d | claim AERO | `(gauge,address recipient,uint256[] ids,bool allowPenalty)`. Needs `approveForClaim` |
| 2f | claim basic pool fees | `(pool,address recipient,bool routerFees)`. Needs `approveForClaim` on the pool |
| 30 | stake AERO | `(spend,bool payerIsUser,uint48 weeks,bool permanent,address recipient)` |

`tokenId` 0 means the position this batch just made, so minting to the router and then staking is one transaction. Direct calls avoid the extra approvals: `gauge.withdraw`, `gauge.claimEmissions(account,recipient)`, `positionManager.multicall`, `votingEscrow.createStake(uint128,uint48,bool)`.

Allocating (Base): `Voter.allocate(uint256 id,(uint256 chainId,uint128 delta,uint256 gas,uint256 value)[] chains,(uint256 chainId,uint256 gas,uint256 value,(address gauge,uint128 amount,bytes data)[] gauges)[],address refund)`. Claims: `Voter.claimRewards(uint256,(uint256 chainId,uint256 gas,uint256 value,address recipient,(address manager,uint256 max)[] fees,(address manager,uint256 program,uint256 max)[] incentives)[],address refund)`.

Upgrading old AERO: `AerodromeMigration.depositLiquid(uint256 amount,address recipient)`.
