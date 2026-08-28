# CULT Space

An interactive 3D map of the complete CULT maximum supply and its on-chain distribution.

[Open CULT Space](https://wearecultdao.github.io/space/)

## CULT Max Supply

The current space represents exactly **6,666,666,666,666 CULT**. Every unit appears once across liquid CULT, dCULT-backed holdings, inactive burn mass, Unicrypt allocations, Treasury and the CULT/WETH liquidity pool.

- Red CULT and cyan dCULT form compact, connected and non-mixing phases.
- The dCULT contract balance is not duplicated. It is replaced by the underlying cyan holder distribution and its backing reserve.
- Direct burn balances and two fully vested but unclaimable UNCX allocations form one volume-accurate inactive mass.
- Burn Wallet 02 and both unclaimable UNCX allocations remain individually visible and selectable inside that mass without adding duplicate volume.
- Total Burn, the CULT Pool and WETH share one axis and touch at exact points. WETH remains outside the CULT supply shell.
- Treasury sits on the outer red/cyan seam and touches both phases.
- Unicrypt wallets form a compact outer sub-cluster without an additional display hull.
- The complete supply geometry remains fixed when categories or individual wallets are selected.

## Explore

- **All** restores every category to full colour.
- **X-Ray** reveals the internal structure through transparency.
- CULT, dCULT, Unicrypt, Burn, Treasury and WETH can be focused directly from the legend.
- Guardian, eligible and voting-ready filters highlight matching wallets without regrouping or repacking them.
- Selecting a wallet highlights it while dimming the remaining supply. Selecting empty space, selecting it again, closing the detail panel or pressing Escape restores the previous overview.
- Selecting WETH or the CULT Pool keeps the touching pair visible together.
- Drag to orbit, Shift-drag to spin the complete packed model around the viewing axis and scroll to zoom.
- Unless reduced motion is enabled, the camera moves slowly around the supply.

## Geometry

Wallet spheres are scaled by token volume and packed largest-first. Shell size, contact count and compactness take priority; a gentle Brazil-nut preference lets larger wallets move slightly outward only when equivalent placements remain available, while small wallets fill internal gaps.

The immutable supply shell keeps a fixed centre. Total Burn and the CULT Pool are antipodal shell landmarks, and the red/cyan packing equator passes through their contact point. The Pool never enlarges the supply shell, and no wallet is moved after packing is complete.

## Data

Complete CULT and dCULT holder lists are loaded from Blockscout. Protocol identities, curated Unicrypt addresses and a bounded sample of the largest holders are additionally checked on-chain through Multicall3 when a public Ethereum RPC is available.

The two unclaimable UNCX locks and their custody balance are read at the same finalized Ethereum block. Verified immutable lock amounts remain available as a fallback. Public market data is used only for optional valuation display and does not affect supply geometry.

## Run locally

Serve the directory over HTTP:

```bash
python3 -m http.server 8003
```

Open [http://localhost:8003/](http://localhost:8003/). Do not open the page through `file://`.

## Verify

```bash
node check.mjs
node supply-packing.test.mjs
PACKING_STRESS=22100 node supply-packing.test.mjs
```

Public Blockscout, CoinGecko and Ethereum RPC endpoints can rate-limit or become temporarily unavailable. When complete live data cannot be verified, the interface reports a partial state instead of presenting incomplete results as complete.
