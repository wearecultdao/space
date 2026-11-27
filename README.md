# CULT Space

An interactive 3D map of CULT, dCULT-backed holdings, zkFOL and community assets.

[Open CULT Space](https://wearecultdao.github.io/space/)

## Explore

- **Red:** direct CULT holdings.
- **Cyan:** CULT backing dCULT holders.
- **Violet:** zkFOL holdings.
- **Grey:** burn and unclaimable allocations.
- **Yellow:** CULT Treasury.
- **Green:** external proposal and community asset references.
- **Orange:** migration outflows and the separate team LP-tax recipient.

Search for a loaded wallet address, select a sphere to inspect its balances, or use the category and Guardian/allocation filters. **All** restores full colour; **X-Ray** reveals the internal structure.

Drag to orbit, Shift-drag to rotate the model around the viewing axis, and scroll to zoom. Left/right arrow keys move through external investments or the selected Burn aggregate and its components. Escape clears the selection.

## CULT × zkFOL

The CULT ledger accounts for a maximum supply of **6,666,666,666,666 CULT**. dCULT backing is represented by its holders rather than counted twice. Direct burn balances and unclaimable UNCX allocations form an inactive aggregate with a selectable breakdown.

CULT and zkFOL have separate supply spheres, overview panels and legends. When both prices are available, bubble volumes share a common USD scale. Each overview values its token supply at the current market price; this is distinct from the WETH reserves held in its pool.

Ordinary wallets holding both assets appear once in the overlap, coloured by their highest-value holding. The migration contract and migration recipient retain separate token bubbles. Their CULT balances remain in the CULT ledger and do not enlarge the violet envelope or increase the zkFOL overview value. The deployer's direct CULT test balance is explicitly excluded from the map.

Every loaded positive holder remains represented, including dust. Missing holder data is shown as unindexed supply rather than invented wallets.

## Community assets and outflows

External investment bubbles combine the configured assets for each proposal, including positions spread across wallets or networks. CULT already represented inside its supply remains a non-additive reference outside it.

The detached migration-outflow sphere represents cumulative realised ETH, WETH and stablecoin payments to third parties. Internal transfers, swaps, LP deposits and gas are excluded. Attribution follows migration-derived proceeds, treating unrelated funding as spent first when balances mix. Small markers identify the first external recipient addresses; forwarding onward does not add to the total. Connection widths follow each route's relative value.

Outflow valuation uses cumulative token quantities at current prices. It is a historical reference, separate from both token supply spheres and from current recipient balances.

The **Team · 4% LP tax recipient** wallet is shown separately in orange, with a curved connection identifying the zkFOL/WETH pool as its tax source. Its current wallet assets do not increase the zkFOL overview value. This source connection does not assert a cumulative tax amount.

## Data

Balances, holder lists and transaction history use public Blockscout, Routescan and Ethereum RPC endpoints. Prices use CoinGecko, pool reserves and DEX Screener. Community references also include configured assets on Base and Polygon and the IDRISS Sablier allocation.

The status indicator reports incomplete data, unavailable prices and source warnings. Public endpoints can rate-limit or become temporarily unavailable; partial data is identified explicitly. No wallet connection is required to explore the map.
