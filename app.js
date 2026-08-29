import { CONFIG } from "./config.js?v=20260829-burn-arrows-total";
import { fallbackUniverseData, loadUniverseData } from "./data-service.js?v=20260829-burn-arrows-total";
import { UniverseScene } from "./scene.js?v=20260829-burn-arrows-total";

const dom = {
  status: document.getElementById("data-status"),
  refresh: document.getElementById("refresh-data"),
  loading: document.getElementById("loading-screen"),
  walletSearch: document.getElementById("wallet-search"),
  walletSearchInput: document.getElementById("wallet-search-input"),
  walletSearchFeedback: document.getElementById("wallet-search-feedback"),
  detailPanel: document.getElementById("detail-panel"),
  detailKicker: document.getElementById("detail-kicker"),
  detailTitle: document.getElementById("detail-title"),
  detailDescription: document.getElementById("detail-description"),
  detailMetrics: document.getElementById("detail-metrics"),
  detailLink: document.getElementById("detail-link"),
  detailClose: document.getElementById("detail-close"),
  brandSupplyTotal: document.getElementById("brand-supply-total"),
  showAll: document.getElementById("show-all"),
  showXray: document.getElementById("show-xray"),
  groupButtons: [...document.querySelectorAll("[data-focus-group]")],
  governanceButtons: [...document.querySelectorAll("[data-governance-filter]")],
  curatedButtons: [...document.querySelectorAll("[data-curated-filter]")],
  labels: [...document.querySelectorAll("[data-label]")],
  viewButtons: [...document.querySelectorAll("[data-view]")],
  quoteButtons: [...document.querySelectorAll("[data-quote]")]
};

let walletSearchFeedbackTimer = null;

const state = {
  data: fallbackUniverseData(),
  quote: "usd",
  view: "dao",
  visualMode: "all",
  focusGroup: null,
  selection: null,
  loading: false
};

const scene = new UniverseScene(document.getElementById("universe-canvas"), {
  onSelect: (selection) => {
    state.selection = selection;
    setVisualModeActive(state.visualMode === "group"
      ? "group"
      : selection ? "xray" : state.visualMode);
    renderSelection(selection || undefined);
  },
  onLabels: updateLabels
});

scene.build(state.data);
updateCuratedFilters();

function setWalletSearchFeedback(message = "", tone = "") {
  if (walletSearchFeedbackTimer) {
    window.clearTimeout(walletSearchFeedbackTimer);
    walletSearchFeedbackTimer = null;
  }
  dom.walletSearchFeedback.textContent = message;
  dom.walletSearch.classList.toggle("is-error", tone === "error");
  dom.walletSearch.classList.toggle("is-success", tone === "success");
  dom.walletSearchInput.setAttribute("aria-invalid", String(tone === "error"));
  if (tone === "success") {
    walletSearchFeedbackTimer = window.setTimeout(() => {
      walletSearchFeedbackTimer = null;
      setWalletSearchFeedback();
    }, 1800);
  }
}

function findWalletAddress() {
  const candidate = dom.walletSearchInput.value.trim();
  if (!window.ethers?.utils?.isAddress(candidate)) {
    setWalletSearchFeedback("Enter a valid Ethereum address.", "error");
    dom.walletSearchInput.focus();
    return;
  }
  const address = window.ethers.utils.getAddress(candidate);
  const selection = scene.selectAddress(address);
  if (!selection) {
    setWalletSearchFeedback("Address not found in the loaded map.", "error");
    dom.walletSearchInput.focus();
    return;
  }
  dom.walletSearchInput.value = address;
  setWalletSearchFeedback("Wallet highlighted.", "success");
}

function compactNumber(value, maximumFractionDigits = 2) {
  if (!Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  if (Math.abs(number) >= 1e12) return `${(number / 1e12).toLocaleString("en-CH", { maximumFractionDigits })} T`;
  if (Math.abs(number) >= 1e9) return `${(number / 1e9).toLocaleString("en-CH", { maximumFractionDigits })} B`;
  if (Math.abs(number) >= 1e6) return `${(number / 1e6).toLocaleString("en-CH", { maximumFractionDigits })} M`;
  if (Math.abs(number) >= 1e3) return `${(number / 1e3).toLocaleString("en-CH", { maximumFractionDigits })} K`;
  return number.toLocaleString("en-CH", { maximumFractionDigits: Math.abs(number) < 1 ? 6 : maximumFractionDigits });
}

function quoteValue(valueUsd) {
  const value = Number(valueUsd || 0);
  if (!(value > 0)) return "—";
  if (state.quote === "eth") {
    const ethUsd = state.data.market.ethUsd;
    return ethUsd > 0 ? `${compactNumber(value / ethUsd, 4)} ETH` : "— ETH";
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 100 ? 2 : 0
  }).format(value);
}

function formatMetric(value) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString("en-CH") : "—";
  if (value.amount !== undefined) return `${compactNumber(value.amount)} ${value.symbol || ""}`.trim();
  if (value.kind === "price") {
    if (state.quote === "eth") return `${compactNumber(value.valueEth, 8)} ETH`;
    return value.valueUsd > 0 ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 5 }).format(value.valueUsd) : "—";
  }
  return String(value);
}

function defaultSelection() {
  const data = state.data;
  const totalSupply = data.tokens.cult.totalSupply || 0;
  const directBurned = data.tokens.cult.directBurnedSupply
    ?? data.tokens.cult.burnedSupply
    ?? 0;
  const unicryptUnclaimable = data.tokens.cult.unicryptUnclaimableSupply || 0;
  const inactive = data.tokens.cult.inactiveSupply
    ?? directBurned + unicryptUnclaimable;
  const backing = data.tokens.dcult.backingCult || data.tokens.dcult.totalSupply || 0;
  const liquid = Math.max(0, totalSupply - inactive - backing);
  return {
    kicker: "MAXIMUM SUPPLY",
    title: "CULT",
    description: "The complete maximum supply, with every unit of CULT represented exactly once.",
    valueUsd: totalSupply * (data.market.cultUsd || 0),
    tokenAmount: totalSupply,
    tokenSymbol: "CULT",
    metrics: [
      ["Liquid CULT", { amount: liquid, symbol: "CULT" }],
      ["dCULT-backed CULT", { amount: backing, symbol: "CULT" }],
      ["Inactive CULT", { amount: inactive, symbol: "CULT" }]
    ]
  };
}

function selectionForView(view) {
  const data = state.data;
  if (view === "lm") {
    return {
      kicker: "LIQUIDITY MANAGER",
      title: "LM Cluster",
      description: "A dedicated transparent space for the two current LM wallets and their live-discovered assets and positions.",
      valueUsd: data.lm.valueUsd,
      metrics: [
        ["Wallets", data.lm.wallets.length],
        ["Assets", data.lm.wallets.reduce((sum, wallet) => sum + wallet.assets.length, 0)],
        ["V3-Positions-NFTs", data.lm.wallets.reduce((sum, wallet) => sum + wallet.positionCount, 0)],
        ["Active", data.lm.wallets.reduce((sum, wallet) => sum + (wallet.activePositionCount || 0), 0)]
      ]
    };
  }
  if (view === "tokens") {
    return {
      kicker: "RELATIONSHIP VIEW",
      title: "CULT × dCULT",
      description: "Overlapping shells show wallets holding both tokens as a spatial intersection. Direct burn addresses and unclaimable UNCX locks are excluded from active CULT.",
      metrics: [
        ["Active CULT", `${compactNumber(data.tokens.cult.activeSupply)} CULT`],
        ["Inactive excluded", `${compactNumber(data.tokens.cult.inactiveSupply ?? data.tokens.cult.burnedSupply)} CULT`],
        ["dCULT", `${compactNumber(data.tokens.dcult.totalSupply)} dCULT`],
        ["Mixed wallets", data.wallets.filter((wallet) => wallet.category === "shared").length],
        ["Unicrypt / UNCX", data.unicrypt?.wallets?.length || 0]
      ]
    };
  }
  return defaultSelection();
}

function renderSelection(selection = defaultSelection()) {
  dom.detailPanel.hidden = false;
  dom.detailKicker.textContent = selection.kicker || "DETAIL";
  dom.detailTitle.textContent = selection.title || "Selection";
  dom.detailDescription.textContent = selection.description || "";
  const metrics = [];
  if (selection.valueUsd !== undefined) metrics.push(["Value", quoteValue(selection.valueUsd)]);
  if (selection.tokenAmount !== undefined) metrics.push(["Balance", `${compactNumber(selection.tokenAmount)} ${selection.tokenSymbol || ""}`.trim()]);
  metrics.push(...(selection.metrics || []));
  dom.detailMetrics.replaceChildren(...metrics.map(([label, value]) => {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = formatMetric(value);
    row.append(term, detail);
    return row;
  }));
  const explorerUrl = selection.explorerUrl
    || (selection.address && window.ethers?.utils?.isAddress(selection.address)
      ? `${CONFIG.network.explorer}${selection.address}`
      : null);
  if (explorerUrl) {
    dom.detailLink.href = explorerUrl;
    dom.detailLink.textContent = selection.linkLabel || "Open source ↗";
    dom.detailLink.hidden = false;
  } else {
    dom.detailLink.hidden = true;
    dom.detailLink.removeAttribute("href");
  }
}

function setVisualModeActive(mode) {
  dom.showAll.setAttribute("aria-pressed", String(mode === "all"));
  dom.showXray.setAttribute("aria-pressed", String(mode === "xray"));
  dom.groupButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(mode === "group" && button.dataset.focusGroup === state.focusGroup));
  });
}

function showFullColorView() {
  state.visualMode = "all";
  state.focusGroup = null;
  scene.setXrayMode(false);
  state.selection = null;
  setVisualModeActive("all");
  renderSelection();
}

function showXrayView() {
  state.visualMode = "xray";
  state.focusGroup = null;
  scene.setXrayMode(true);
  state.selection = null;
  setVisualModeActive("xray");
  renderSelection();
}

function showGroupFocus(group) {
  if (state.visualMode === "group" && state.focusGroup === group) {
    showFullColorView();
    return;
  }
  state.visualMode = "group";
  state.focusGroup = group;
  scene.setGroupFocus(group);
  state.selection = null;
  setVisualModeActive("group");
  renderSelection();
}

function applySceneVisualMode() {
  if (state.visualMode === "group" && state.focusGroup) scene.setGroupFocus(state.focusGroup);
  else scene.setXrayMode(state.visualMode === "xray");
}

function updateLabels(positions) {
  dom.labels.forEach((label) => {
    const position = positions[label.dataset.label];
    if (!position) {
      label.style.opacity = "0";
      return;
    }
    label.style.left = `${position.x}px`;
    label.style.top = `${position.y}px`;
    label.style.opacity = position.visible ? "1" : "0";
  });
}

function updateStatus(data) {
  dom.status.classList.remove("is-live", "is-partial");
  const complete = data.completeness.complete
    ?? (Boolean(data.completeness.cult.allPagesLoaded) && Boolean(data.completeness.dcult.allPagesLoaded));
  if (data.warnings.length || !complete) {
    dom.status.classList.add("is-partial");
    const label = complete ? "Live data with warnings" : "Partial data";
    dom.status.setAttribute("aria-label", label);
    dom.status.title = label;
  } else {
    dom.status.classList.add("is-live");
    dom.status.setAttribute("aria-label", "Live data");
    dom.status.title = "Live data";
  }
}

function updateGovernanceFilters(data) {
  const governance = data.governance || {};
  dom.governanceButtons.forEach((button) => {
    const countKey = button.dataset.governanceFilter;
    const count = Number(governance.counts?.[countKey] || 0);
    const available = Boolean(governance.available && count > 0);
    button.disabled = !available;
    const label = button.textContent.trim();
    button.title = available
      ? `${label}: ${count.toLocaleString("en-CH")} wallets · block ${Number(governance.blockTag || 0).toLocaleString("en-CH")}`
      : `${label}: ${governance.reason || "live governance status unavailable"}`;
  });
}

function updateCuratedFilters() {
  dom.curatedButtons.forEach((button) => {
    const filterKey = button.dataset.curatedFilter;
    const definition = CONFIG.holderFilters?.[filterKey];
    const count = scene.focusGroupCount(button.dataset.focusGroup);
    const total = Number(definition?.addresses?.length || 0);
    button.disabled = count <= 0;
    button.title = count > 0
      ? `${definition.label}: ${count.toLocaleString("en-CH")} currently represented of ${total.toLocaleString("en-CH")} curated addresses`
      : `${definition?.label || button.textContent.trim()}: no wallet currently represented`;
  });
}

function updateBrandSupply(data) {
  const trillions = Math.floor(Number(data.tokens.cult.totalSupply || 0) / 1e9) / 1000;
  dom.brandSupplyTotal.textContent = `${trillions.toLocaleString("en-CH", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3
  })} T`;
}

async function refresh() {
  if (state.loading) return;
  state.loading = true;
  dom.refresh.disabled = true;
  dom.loading.classList.remove("is-hidden");
  dom.status.classList.remove("is-live", "is-partial");
  try {
    const data = await loadUniverseData();
    state.data = data;
    scene.build(data);
    updateCuratedFilters();
    updateBrandSupply(data);
    updateGovernanceFilters(data);
    scene.focus(state.view, true);
    applySceneVisualMode();
    updateStatus(data);
  } catch (error) {
    console.error("Universe data load failed", error);
    state.data = fallbackUniverseData();
    state.data.warnings = [error.message || "Live data could not be loaded"];
    scene.build(state.data);
    updateCuratedFilters();
    updateBrandSupply(state.data);
    updateGovernanceFilters(state.data);
    applySceneVisualMode();
    updateStatus(state.data);
  } finally {
    state.selection = null;
    renderSelection();
    state.loading = false;
    dom.refresh.disabled = false;
    dom.loading.classList.add("is-hidden");
  }
}

dom.viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    dom.viewButtons.forEach((candidate) => candidate.setAttribute("aria-pressed", String(candidate === button)));
    scene.focus(state.view);
    scene.clearSelection();
    state.selection = selectionForView(state.view);
    renderSelection(state.selection);
  });
});

dom.quoteButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.quote = button.dataset.quote;
    dom.quoteButtons.forEach((candidate) => candidate.setAttribute("aria-pressed", String(candidate === button)));
    renderSelection(state.selection || defaultSelection());
  });
});

dom.showAll.addEventListener("click", showFullColorView);
dom.showXray.addEventListener("click", showXrayView);
dom.groupButtons.forEach((button) => {
  button.addEventListener("click", () => showGroupFocus(button.dataset.focusGroup));
});

dom.refresh.addEventListener("click", refresh);
dom.walletSearch.addEventListener("submit", (event) => {
  event.preventDefault();
  findWalletAddress();
});
dom.walletSearchInput.addEventListener("input", () => setWalletSearchFeedback());
dom.detailClose.addEventListener("click", () => {
  scene.clearSelection();
  state.selection = null;
  setVisualModeActive(state.visualMode);
  dom.detailPanel.hidden = true;
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    scene.clearSelection();
    state.selection = null;
    setVisualModeActive(state.visualMode);
    renderSelection();
    return;
  }
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const target = event.target;
  if (target instanceof HTMLElement && (
    target.isContentEditable
    || target.matches("input, textarea, select")
  )) return;
  const selection = scene.navigateSelection(event.key === "ArrowLeft" ? -1 : 1);
  if (selection) event.preventDefault();
});

refresh();
