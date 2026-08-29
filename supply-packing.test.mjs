import assert from "node:assert/strict";
import fs from "node:fs/promises";

// This directory intentionally has no package.json. Import the browser ES
// module through a data URL so `node supply-packing.test.mjs` works unchanged.
const moduleSource = await fs.readFile(new URL("./supply-packing.js", import.meta.url), "utf8");
const packingModule = await import(`data:text/javascript;base64,${Buffer.from(`${moduleSource}\n//# sourceURL=supply-packing.js`).toString("base64")}`);
const { packSpheres, validateSpherePacking, analyzeCategoryPacking } = packingModule;
const modelSource = await fs.readFile(new URL("./supply-model.js", import.meta.url), "utf8");
const modelModule = await import(`data:text/javascript;base64,${Buffer.from(`${modelSource}\n//# sourceURL=supply-model.js`).toString("base64")}`);
const { buildSupplyAtoms, buildSupplyPackingAtoms } = modelModule;

function pointDistance(firstPoint, secondPoint) {
  return Math.hypot(
    firstPoint.x - secondPoint.x,
    firstPoint.y - secondPoint.y,
    firstPoint.z - secondPoint.z
  );
}

function facingInterface(firstItem, secondItem) {
  const centerDistance = pointDistance(firstItem.position, secondItem.position);
  const direction = {
    x: (secondItem.position.x - firstItem.position.x) / centerDistance,
    y: (secondItem.position.y - firstItem.position.y) / centerDistance,
    z: (secondItem.position.z - firstItem.position.z) / centerDistance
  };
  const firstFace = {
    x: firstItem.position.x + direction.x * firstItem.radius,
    y: firstItem.position.y + direction.y * firstItem.radius,
    z: firstItem.position.z + direction.z * firstItem.radius
  };
  const secondFace = {
    x: secondItem.position.x - direction.x * secondItem.radius,
    y: secondItem.position.y - direction.y * secondItem.radius,
    z: secondItem.position.z - direction.z * secondItem.radius
  };
  return {
    center: {
      x: (firstFace.x + secondFace.x) * 0.5,
      y: (firstFace.y + secondFace.y) * 0.5,
      z: (firstFace.z + secondFace.z) * 0.5
    },
    faceDistance: pointDistance(firstFace, secondFace),
    surfaceGap: centerDistance - firstItem.radius - secondItem.radius
  };
}

function phaseHemisphereMetrics(packing, burnId, poolId) {
  const burn = packing.items.find((item) => item.id === burnId);
  const pool = packing.items.find((item) => item.id === poolId);
  assert.ok(burn && pool, "hemisphere metrics require the fixed Burn/Pool landmarks");
  const axisLength = pointDistance(burn.position, pool.position);
  const axis = {
    x: (pool.position.x - burn.position.x) / axisLength,
    y: (pool.position.y - burn.position.y) / axisLength,
    z: (pool.position.z - burn.position.z) / axisLength
  };
  const origin = packing.gravityCenter;
  const byCategory = new Map();
  for (const [category, preferredSign] of [["cult", 1], ["dcult", -1]]) {
    const members = packing.items.filter((item) => (
      item.category === category
      && item.requiredShellContact !== true
      && !(item.surfacePriority > 0)
    ));
    assert.ok(members.length > 0, `${category} hemisphere is empty`);
    const axialDistances = members.map((item) => (
      (item.position.x - origin.x) * axis.x
      + (item.position.y - origin.y) * axis.y
      + (item.position.z - origin.z) * axis.z
    ) / packing.radius);
    const alignments = axialDistances.map((distance) => preferredSign * distance);
    const volumes = members.map((item) => item.radius ** 3);
    const totalVolume = volumes.reduce((sum, volume) => sum + volume, 0);
    byCategory.set(category, {
      count: members.length,
      satisfiedRatio: alignments.filter((alignment) => alignment >= 0).length / members.length,
      meanAlignment: alignments.reduce((sum, alignment) => sum + alignment, 0) / alignments.length,
      meanAbsoluteEquatorDistance: axialDistances.reduce((sum, distance) => (
        sum + Math.abs(distance)
      ), 0) / axialDistances.length,
      volumeWeightedAlignment: alignments.reduce((sum, alignment, index) => (
        sum + alignment * volumes[index]
      ), 0) / totalVolume
    });
  }
  return {
    axis,
    byCategory,
    meanAlignment: [...byCategory.values()].reduce((sum, row) => sum + row.meanAlignment, 0)
      / byCategory.size,
    meanAbsoluteEquatorDistance: [...byCategory.values()].reduce((sum, row) => (
      sum + row.meanAbsoluteEquatorDistance
    ), 0) / byCategory.size,
    satisfiedRatio: [...byCategory.values()].reduce((sum, row) => sum + row.satisfiedRatio, 0)
      / byCategory.size
  };
}

function tangentCategorySet(packing, target, tolerance = 1e-7) {
  const categories = new Set();
  for (const item of packing.items) {
    if (item === target) continue;
    const gap = pointDistance(item.position, target.position) - item.radius - target.radius;
    if (Math.abs(gap) <= tolerance) categories.add(item.category);
  }
  return categories;
}

function normalizedEquatorDistance(packing, item, axis) {
  return Math.abs(
    (item.position.x - packing.gravityCenter.x) * axis.x
    + (item.position.y - packing.gravityCenter.y) * axis.y
    + (item.position.z - packing.gravityCenter.z) * axis.z
  ) / packing.radius;
}

const rawCult = (amount) => String(BigInt(amount) * 10n ** 18n);
const custodyAddress = "0xdba68f07d1b7ca219f78ae8582c213d975c25caf";
const ledgerModel = buildSupplyAtoms({
  tokens: {
    cult: { totalSupplyRaw: rawCult(1000) },
    dcult: {
      address: "0x2d77b594b9bbaed03221f7c63af8c4307432daf1",
      totalSupplyRaw: "0",
      backingCultRaw: "0"
    }
  },
  wallets: [
    {
      address: custodyAddress,
      label: "UNCX token vesting",
      cultRaw: rawCult(300),
      verified: true,
      unicrypt: true
    },
    {
      address: "0x1111111111111111111111111111111111111111",
      label: "Ordinary holder",
      cultRaw: rawCult(400),
      verified: true
    }
  ],
  specials: [
    {
      address: "0x000000000000000000000000000000000000dead",
      label: "Burn Wallet 01",
      role: "burn",
      cultRaw: rawCult(200)
    },
    {
      address: "0xdead000000000000000042069420694206942069",
      label: "Burn Wallet 02",
      role: "burn",
      cultRaw: rawCult(100)
    }
  ]
});
const ledgerAtomsBeforeProjection = structuredClone(ledgerModel.atoms);
const packingModel = buildSupplyPackingAtoms(ledgerModel, {
  unicrypt: {
    custodyAddress,
    allocationVerified: true,
    allocations: [
      {
        owner: "0x2222222222222222222222222222222222222222",
        lockCount: 2,
        remainingRaw: rawCult(200),
        remaining: 200,
        withdrawableRaw: rawCult(200),
        withdrawable: 200
      },
      {
        owner: "0x3333333333333333333333333333333333333333",
        lockCount: 1,
        remainingRaw: rawCult(30),
        remaining: 30,
        withdrawableRaw: "0",
        withdrawable: 0
      }
    ],
    unclaimableLocks: [
      {
        lockId: "1420",
        ownerAddress: "0xf0f9d895aca5c8678f706fb8216fa22957685a13",
        custodyAddress,
        label: "CULT token contract lock",
        remainingRaw: rawCult(50),
        reason: "Renounced token contract",
        verified: true
      },
      {
        lockId: "1505",
        ownerAddress: "0xdead000000000000000042069420694206942069",
        custodyAddress,
        label: "Dead-owner lock",
        remainingRaw: rawCult(20),
        reason: "Non-signable burn address",
        verified: true
      }
    ]
  }
});
assert.deepEqual(ledgerModel.atoms, ledgerAtomsBeforeProjection, "packing projection must not mutate the address ledger");
assert.equal(packingModel.atoms.filter((atom) => atom.role === "burn").length, 1);
assert.equal(
  packingModel.atoms.filter((atom) => atom.role === "unicrypt-burn").length,
  0,
  "UNCX lock breakdown spheres must not remain top-level packing atoms"
);
const projectedBurn = packingModel.atoms.find((atom) => atom.role === "burn");
assert.equal(projectedBurn.id, "burn:aggregate");
assert.equal(projectedBurn.components.length, 4);
const directBurnComponents = projectedBurn.components.filter((atom) => atom.role === "burn");
const unclaimableLockComponents = projectedBurn.components.filter((atom) => atom.role === "unicrypt-burn");
assert.equal(directBurnComponents.length, 2, "both direct burn addresses must remain itemized");
assert.equal(unclaimableLockComponents.length, 2, "both UNCX locks must remain itemized inside the aggregate");
assert.deepEqual(
  unclaimableLockComponents.map((atom) => String(atom.lockId)).sort(),
  ["1420", "1505"],
  "the aggregate must retain the two configured UNCX lock identities"
);
assert.equal(
  projectedBurn.components.reduce((sum, atom) => sum + BigInt(atom.amountRaw), 0n),
  BigInt(projectedBurn.amountRaw),
  "the aggregate raw balance must equal both direct burns plus both UNCX locks"
);
assert.equal(
  directBurnComponents.reduce((sum, atom) => sum + BigInt(atom.amountRaw), 0n),
  BigInt(rawCult(300))
);
assert.equal(
  unclaimableLockComponents.reduce((sum, atom) => sum + BigInt(atom.amountRaw), 0n),
  BigInt(rawCult(70))
);
assert.equal(BigInt(projectedBurn.amountRaw), BigInt(rawCult(370)));
const projectedCustody = packingModel.atoms.find((atom) => (
  atom.address?.toLowerCase() === custodyAddress
));
assert.equal(projectedCustody, undefined, "claim bubbles must replace the claimable UNCX custody remainder");
const projectedClaims = packingModel.atoms.filter((atom) => atom.role === "unicrypt-claim");
assert.equal(projectedClaims.length, 2, "every active claim owner must receive one physical claim atom");
assert.deepEqual(
  projectedClaims.map((atom) => atom.address.toLowerCase()).sort(),
  [
    "0x2222222222222222222222222222222222222222",
    "0x3333333333333333333333333333333333333333"
  ],
  "claim bubbles must retain beneficiary identity"
);
assert.equal(
  projectedClaims.reduce((sum, atom) => sum + BigInt(atom.amountRaw), 0n),
  BigInt(rawCult(230)),
  "claim bubbles must exactly equal the custody remainder after unclaimable locks"
);
assert.ok(projectedClaims.every((atom) => atom.unicryptActive), "all claim bubbles must enter the Unicrypt filter");
assert.equal(
  packingModel.atoms.reduce((sum, atom) => sum + BigInt(atom.amountRaw), 0n),
  BigInt(ledgerModel.totalRaw),
  "aggregation and UNCX attribution must conserve the exact maximum supply"
);
assert.equal(packingModel.totalAtomRaw, ledgerModel.totalRaw);
assert.equal(packingModel.differenceRaw, "0");
assert.equal(packingModel.stats.conserved, true);
assert.equal(packingModel.stats.directBurnSourceCount, 2);
assert.equal(packingModel.stats.unclaimableLockSourceCount, 2);
assert.equal(packingModel.stats.unclaimableLockAtomCount, 0);
assert.equal(packingModel.stats.unicryptClaimAtomCount, 2);
assert.equal(packingModel.stats.unicryptClaimProjectedRaw, rawCult(230));
assert.equal(packingModel.stats.unicryptCustodyRemainderCount, 0);

const sample = Array.from({ length: 480 }, (_, index) => ({
  id: `wallet-${String(index).padStart(4, "0")}`,
  radius: 0.055 + 0.7 / Math.cbrt(index + 2),
  surfacePriority: 0,
  payload: index
}));

const baseline = packSpheres(sample.map(({ surfacePriority: _priority, ...item }) => item), {
  seed: "cult-supply",
  gap: 0.002
});
const first = packSpheres(sample, { seed: "cult-supply", gap: 0.002, verify: true });
const second = packSpheres([...sample].reverse(), { seed: "cult-supply", gap: 0.002, verify: true });
assert.deepEqual(first.items, second.items, "packing must be independent of input order");
assert.equal(first.radius, baseline.radius, "surface priority must not enlarge the enclosing sphere");
assert.equal(first.stats.surfaceEnclosingRadiusBefore, first.stats.surfaceEnclosingRadiusAfter);
assert.equal(first.stats.surfacePriorityCount, 0);
assert.equal(first.stats.surfacePrioritySatisfied, 0);
assert.equal(first.stats.valid, true);
assert.equal(first.items[0].id, "wallet-0000", "largest sphere must be placed first");
assert.ok(first.stats.interiorPlacements > 0, "smaller spheres should reuse interior gaps");
assert.ok(first.stats.growthPlacements > 0, "the envelope should grow when no inner gap fits");

const validation = validateSpherePacking(first, { gap: 0.002, tolerance: 1e-8 });
assert.equal(validation.valid, true);
assert.ok(validation.maxOverlap <= 1e-8);
assert.ok(validation.maxEnclosingExcess <= 1e-8);

const hardSurface = packSpheres([
  { id: "constraint-anchor", category: "landmark", radius: 4.9, requiredShellContact: true },
  {
    id: "constraint-follower",
    category: "landmark",
    radius: 1.98,
    surfacePriority: 70,
    requiredShellContact: true,
    requiredContactIds: ["constraint-anchor"]
  }
], {
  seed: "hard-landmark-pair",
  categoryClustering: true,
  verify: true
});
const hardBurnOne = hardSurface.items.find((item) => item.id === "constraint-anchor");
const hardBurnTwo = hardSurface.items.find((item) => item.id === "constraint-follower");
const hardBurnTangentError = Math.abs(
  Math.hypot(
    hardBurnOne.position.x - hardBurnTwo.position.x,
    hardBurnOne.position.y - hardBurnTwo.position.y,
    hardBurnOne.position.z - hardBurnTwo.position.z
  ) - hardBurnOne.radius - hardBurnTwo.radius
);
const hardBurnShellError = Math.abs(hardSurface.radius - (
  Math.hypot(
    hardBurnTwo.position.x - hardSurface.center.x,
    hardBurnTwo.position.y - hardSurface.center.y,
    hardBurnTwo.position.z - hardSurface.center.z
  ) + hardBurnTwo.radius
));
assert.ok(hardBurnTangentError <= 1e-7, "an exact-id contact is a hard placement constraint");
assert.ok(hardBurnShellError <= 1e-7, "requiredShellContact is an exact final-shell constraint");
assert.equal(hardSurface.stats.requiredContactRules, 2);
assert.equal(hardSurface.stats.requiredContactRulesSatisfied, 2);
assert.equal(hardSurface.stats.requiredContactIdRulesSatisfied, 1);
assert.equal(hardSurface.stats.requiredShellContactRulesSatisfied, 2);
assert.equal(hardSurface.stats.surfacePriorityLateMoves, 0, "hard landmarks are never relocated late");

const directBurnComponentRadii = [4.9, 1.98];
const cultSupplyRadius = 7.6;
const cultMaximumSupply = 6_666_666_666_666;
const unclaimableLockComponentRadii = [52_083_733_333.30676, 15_680_000_000.004].map((amount) => (
  cultSupplyRadius * Math.cbrt(amount / cultMaximumSupply)
));
const aggregateBurnComponentRadii = [
  ...directBurnComponentRadii,
  ...unclaimableLockComponentRadii
];
const aggregateBurnRadius = Math.cbrt(
  aggregateBurnComponentRadii.reduce((sum, radius) => sum + radius ** 3, 0)
);
assert.ok(
  Math.abs(
    aggregateBurnRadius ** 3
      - aggregateBurnComponentRadii.reduce((sum, radius) => sum + radius ** 3, 0)
  ) <= 1e-10,
  "the burn aggregate radius must conserve both direct burns and both inner UNCX lock volumes"
);
const growingShellRows = [
  {
    id: "growing-burn-aggregate",
    category: "burn",
    radius: aggregateBurnRadius,
    components: aggregateBurnComponentRadii.map((radius, index) => ({
      id: `growing-burn-component-${index}`,
      radius
    })),
    requiredShellContact: true
  },
  {
    id: "growing-pool",
    category: "cult",
    radius: 4.05,
    surfacePriority: 100,
    surfaceAperture: 0.12,
    requiredShellContact: true,
    requiredContactIds: ["growing-burn-aggregate"],
    requiredOppositeShellContactId: "growing-burn-aggregate"
  },
  {
    id: "growing-treasury",
    category: "treasury",
    radius: 0.74,
    outerSeamContact: true,
    requiredShellContact: true,
    requiredContactClusters: ["cult", "dcult"]
  },
  ...Array.from({ length: 300 }, (_, index) => ({
    id: `growing-holder-${index}`,
    category: index % 2 ? "cult" : "dcult",
    radius: 0.12
  }))
];
const growingShell = packSpheres(growingShellRows, {
  seed: "shell-grows-after-burn-aggregate",
  categoryClustering: true,
  candidateBudget: 80,
  categoryCandidateBudget: 48,
  gravityCenter: "opposite-shell-interface"
});
const growingBurnOne = growingShell.items.find((item) => item.id === "growing-burn-aggregate");
const growingPool = growingShell.items.find((item) => item.id === "growing-pool");
assert.equal(
  growingShell.items.filter((item) => item.category === "burn").length,
  1,
  "inner burn-breakdown spheres must not be counted as additional packed volume"
);
assert.equal(growingBurnOne.components.length, 4);
const growingInterface = facingInterface(growingBurnOne, growingPool);
assert.ok(
  pointDistance(growingShell.gravityCenter, growingInterface.center) <= 1e-7,
  "packing gravity must use the midpoint between the inward burn-aggregate/Pool faces"
);
assert.ok(growingInterface.faceDistance <= 1e-7, "the Burn aggregate and Pool must be exactly tangent");
assert.ok(
  Math.abs(growingShell.stats.gravitySurfaceGap - growingInterface.surfaceGap) <= 1e-7,
  "the reported gravity gap must match the final landmark geometry"
);
assert.equal(growingShell.stats.gravityCenterMode, "opposite-shell-interface");
assert.ok(
  Math.abs(growingShell.stats.fixedShellProbeRadius - (aggregateBurnRadius + 4.05)) <= 1e-7,
  "the quantitative shell must preserve the exact tangent Burn/Pool lower bound"
);
assert.equal(growingShell.stats.fixedShellAttempts, 1, "the compact probe radius should fit on first replay");
assert.equal(growingShell.stats.fixedShellTargetRadius, growingShell.stats.fixedShellProbeRadius);
const growingPoolContactPoint = {
  x: growingPool.position.x + growingPool.apertureDirection.x * growingPool.radius,
  y: growingPool.position.y + growingPool.apertureDirection.y * growingPool.radius,
  z: growingPool.position.z + growingPool.apertureDirection.z * growingPool.radius
};
assert.ok(
  Math.abs(Math.hypot(
    growingPoolContactPoint.x - growingShell.center.x,
    growingPoolContactPoint.y - growingShell.center.y,
    growingPoolContactPoint.z - growingShell.center.z
  ) - growingShell.radius) <= 1e-7,
  "the exact Pool/WETH tangent point must lie on the invariant final supply shell"
);
const growingBurnDirection = {
  x: growingBurnOne.position.x - growingShell.center.x,
  y: growingBurnOne.position.y - growingShell.center.y,
  z: growingBurnOne.position.z - growingShell.center.z
};
const growingPoolDirection = {
  x: growingPool.position.x - growingShell.center.x,
  y: growingPool.position.y - growingShell.center.y,
  z: growingPool.position.z - growingShell.center.z
};
const growingOppositeCosine = (
  growingBurnDirection.x * growingPoolDirection.x
  + growingBurnDirection.y * growingPoolDirection.y
  + growingBurnDirection.z * growingPoolDirection.z
) / (
  Math.hypot(growingBurnDirection.x, growingBurnDirection.y, growingBurnDirection.z)
  * Math.hypot(growingPoolDirection.x, growingPoolDirection.y, growingPoolDirection.z)
);
assert.ok(growingOppositeCosine <= -1 + 1e-8, "Pool and the direct-burn aggregate must occupy opposite shell poles");
assert.equal(
  growingShell.stats.fixedShellTargetRadius,
  growingShell.stats.fixedShellProbeRadius,
  "semantic Pool placement must never enlarge the quantitative probe radius"
);
assert.equal(growingShell.stats.requiredContactRules, 5);
assert.equal(growingShell.stats.requiredContactRulesSatisfied, 5);
assert.equal(growingShell.stats.requiredOppositeShellRulesSatisfied, 1);
assert.equal(growingShell.stats.surfacePriorityLateMoves, 0);

// A real holder distribution can make the unconstrained greedy probe slightly
// larger than the two axial landmarks. That probe cannot be replayed while the
// same landmarks are simultaneously on-shell, antipodal and tangent. The hard
// axis therefore defines the smaller analytical target instead of crashing the
// complete view into its zero-data fallback.
const axialProbeRows = [
  { id: "axial-burn", category: "burn", radius: 5, requiredShellContact: true },
  {
    id: "axial-pool",
    category: "cult",
    radius: 4,
    requiredShellContact: true,
    requiredContactIds: ["axial-burn"],
    requiredOppositeShellContactId: "axial-burn"
  },
  ...Array.from({ length: 12 }, (_, index) => ({
    id: `axial-holder-${index}`,
    category: index % 2 ? "cult" : "dcult",
    radius: 2
  }))
];
const axialProbePacking = packSpheres(axialProbeRows, {
  seed: "axis-probe-regression",
  categoryClustering: true,
  gravityCenter: "opposite-shell-interface"
});
const axialBurn = axialProbePacking.items.find((item) => item.id === "axial-burn");
const axialPool = axialProbePacking.items.find((item) => item.id === "axial-pool");
assert.ok(
  axialProbePacking.stats.fixedShellProbeRadius > 9 + 1e-6,
  "the regression fixture must reproduce an unconstrained probe larger than the hard axis"
);
assert.equal(axialProbePacking.radius, 9);
assert.equal(axialProbePacking.stats.fixedShellTargetRadius, 9);
assert.equal(axialProbePacking.stats.fixedShellAxisContactRadius, 9);
assert.equal(axialProbePacking.stats.fixedShellTargetMode, "opposite-shell-tangent-axis");
assert.ok(facingInterface(axialBurn, axialPool).faceDistance <= 1e-7);
assert.equal(
  axialProbePacking.stats.requiredContactRulesSatisfied,
  axialProbePacking.stats.requiredContactRules
);
assert.equal(axialProbePacking.stats.surfacePriorityLateMoves, 0);

const radialPhaseRows = [
  {
    id: "radial-burn-aggregate",
    category: "burn",
    radius: aggregateBurnRadius,
    components: aggregateBurnComponentRadii.map((radius, index) => ({
      id: `radial-burn-component-${index}`,
      radius
    })),
    requiredShellContact: true
  },
  {
    id: "radial-pool",
    category: "cult",
    radius: 4.05,
    surfacePriority: 100,
    requiredShellContact: true,
    requiredContactIds: ["radial-burn-aggregate"],
    requiredOppositeShellContactId: "radial-burn-aggregate"
  },
  ...[1.2, 1.0, 0.82, 0.64, 0.46, 0.3].map((radius, index) => ({
    id: `radial-cult-${index}`,
    category: "cult",
    radius
  })),
  ...[1.1, 0.92, 0.76, 0.5, 0.18, 0.1].map((radius, index) => ({
    id: `radial-dcult-${index}`,
    category: "dcult",
    radius
  })),
  {
    id: "radial-treasury",
    category: "treasury",
    radius: 0.42,
    hemispherePreference: 0,
    outerSeamContact: true,
    requiredShellContact: true,
    requiredContactClusters: ["cult", "dcult"]
  },
  ...[0.9, 0.68, 0.5, 0.34].map((radius, index) => ({
    id: `radial-unicrypt-${index}`,
    category: "unicrypt",
    radius,
    outerClusterBias: index === 0,
    requiredShellContact: index === 0,
    hemispherePreference: index === 0 ? 0 : undefined
  }))
];
const radialPhases = packSpheres(radialPhaseRows, {
  seed: "radial-phase-brazil-nut",
  categoryClustering: true,
  radialSizeBias: true,
  radialSizeBiasMinRatio: 0.2,
  categoryHemispherePreferences: { cult: 1, dcult: -1 },
  hemispherePreferenceBandRatio: 1,
  gravityCenter: "opposite-shell-interface"
});
const radialEquatorControl = packSpheres(radialPhaseRows.map((item) => ({
  ...item,
  hemispherePreference: undefined
})), {
  seed: "radial-phase-brazil-nut",
  categoryClustering: true,
  radialSizeBias: true,
  radialSizeBiasMinRatio: 0.2,
  categoryHemispherePreferences: { cult: 1, dcult: -1 },
  hemispherePreferenceBandRatio: 1,
  gravityCenter: "opposite-shell-interface"
});
const radialHemisphereControl = packSpheres(radialPhaseRows, {
  seed: "radial-phase-brazil-nut",
  categoryClustering: true,
  radialSizeBias: true,
  radialSizeBiasMinRatio: 0.2,
  gravityCenter: "opposite-shell-interface"
});
const radialControl = packSpheres(radialPhaseRows, {
  seed: "radial-phase-brazil-nut",
  categoryClustering: true,
  gravityCenter: "opposite-shell-interface"
});
const radialNoSizeBias = packSpheres(radialPhaseRows, {
  seed: "radial-phase-brazil-nut",
  categoryClustering: true,
  categoryHemispherePreferences: { cult: 1, dcult: -1 },
  hemispherePreferenceBandRatio: 1,
  gravityCenter: "opposite-shell-interface"
});
const radialBurnOne = radialPhases.items.find((item) => item.id === "radial-burn-aggregate");
const radialPool = radialPhases.items.find((item) => item.id === "radial-pool");
const radialInterface = facingInterface(radialBurnOne, radialPool);
assert.ok(radialInterface.faceDistance <= 1e-7, "the radial fixture must have a real burn-aggregate/Pool tangent");
assert.ok(
  pointDistance(radialPhases.gravityCenter, radialInterface.center) <= 1e-7,
  "Brazil-nut gravity must originate at the burn-aggregate/Pool contact point"
);
assert.ok(
  pointDistance(radialPhases.gravityCenter, radialPhases.center) > 0.5,
  "the gravity-origin regression fixture must distinguish contact and shell centers"
);
assert.equal(radialPhases.stats.gravityCenterMode, "opposite-shell-interface");
assert.equal(
  radialPhases.radius,
  radialControl.radius,
  "radial presentation bias must not enlarge the quantitative shell"
);
assert.equal(
  radialPhases.radius,
  radialHemisphereControl.radius,
  "soft phase orientation must not enlarge the quantitative shell"
);
assert.equal(
  radialPhases.stats.fixedShellTargetRadius,
  radialPhases.stats.fixedShellProbeRadius,
  "hemisphere preference must replay inside the quantitative fixed shell"
);
const radialHemisphere = phaseHemisphereMetrics(
  radialPhases,
  "radial-burn-aggregate",
  "radial-pool"
);
const radialHemisphereBaseline = phaseHemisphereMetrics(
  radialHemisphereControl,
  "radial-burn-aggregate",
  "radial-pool"
);
assert.ok(
  radialHemisphere.satisfiedRatio >= radialHemisphereBaseline.satisfiedRatio,
  `phase orientation worsened preferred-side occupancy (${radialHemisphereBaseline.satisfiedRatio} -> ${radialHemisphere.satisfiedRatio})`
);
assert.ok(
  radialHemisphere.meanAbsoluteEquatorDistance
    <= radialHemisphereBaseline.meanAbsoluteEquatorDistance + 0.01,
  `phase orientation pulled the already-equatorial small fixture away from the contact plane (${radialHemisphereBaseline.meanAbsoluteEquatorDistance} -> ${radialHemisphere.meanAbsoluteEquatorDistance})`
);
assert.equal(radialPhases.stats.hemispherePreferenceEnabled, true);
assert.equal(radialPhases.stats.hemispherePreferenceItemCount, 14);
assert.equal(radialPhases.stats.hemispherePreferenceDirectionalItemCount, 12);
assert.equal(radialPhases.stats.hemispherePreferenceEquatorItemCount, 2);
assert.ok(
  pointDistance(radialPhases.stats.hemispherePreferenceOrigin, radialPhases.gravityCenter) <= 1e-7,
  "the hemisphere plane must originate at the inward Burn/Pool contact point"
);
assert.ok(Number.isFinite(radialPhases.stats.hemispherePreferenceMeanNormalizedEquatorDistance));
assert.ok(radialPhases.stats.hemispherePreferenceMeanNormalizedEquatorDistance >= 0);
assert.equal(radialPhases.stats.hemispherePreferenceAnchorId, "radial-burn-aggregate");
assert.equal(radialPhases.stats.hemispherePreferenceOppositeId, "radial-pool");
assert.ok(
  pointDistance(radialPhases.stats.hemispherePreferenceAxis, radialHemisphere.axis) <= 1e-7,
  "hemisphere stats must use the fixed Burn-to-Pool axis"
);
const radialPreferenceItems = radialPhases.items.filter((item) => (
  item.id !== "radial-burn-aggregate"
  && item.id !== "radial-pool"
  && (item.category === "cult" || item.category === "dcult" || item.hemispherePreference === 0)
));
const radialMeanAbsoluteEquatorDistance = radialPreferenceItems.reduce((sum, item) => (
  sum + normalizedEquatorDistance(radialPhases, item, radialHemisphere.axis) * radialPhases.radius
), 0) / radialPreferenceItems.length;
assert.ok(
  Math.abs(
    radialPhases.stats.hemispherePreferenceMeanAbsoluteEquatorDistance
      - radialMeanAbsoluteEquatorDistance
  ) <= 1e-7,
  "hemisphere stats must measure absolute distance from the contact-point equator"
);
assert.equal(radialPhases.stats.surfacePriorityPrepackMoves, 0);
assert.equal(radialPhases.stats.surfacePriorityLateMoves, 0);
assert.equal(radialPhases.stats.requiredContactRulesSatisfied, radialPhases.stats.requiredContactRules);
assert.equal(radialPhases.stats.outerClusterBiasClusterCount, 1);
assert.equal(radialPhases.stats.outerClusterBiasItemCount, 1, "only the largest Unicrypt wallet is outward-biased");
assert.equal(radialPhases.stats.outerClusterShellPlacements, 1);
assert.ok(
  radialPhases.stats.outerClusterBiasMaxAnchorBoundaryDistance <= 1e-7,
  `the largest Unicrypt wallet must anchor its distinct cluster at the outer border; gap ${radialPhases.stats.outerClusterBiasMaxAnchorBoundaryDistance}, candidates ${radialPhases.stats.outerClusterShellCandidates}, placements ${radialPhases.stats.outerClusterShellPlacements}`
);
const radialAnalysis = analyzeCategoryPacking(radialPhases, {
  categoryClustering: true,
  categoryContactGap: 0,
  categoryInterClusterGap: 0
});
const unicryptPhase = radialAnalysis.categories.find((category) => category.key === "unicrypt");
assert.equal(unicryptPhase.componentCount, 1, "Unicrypt wallets must remain one touching filterable cluster");
const unicryptItems = radialPhases.items
  .filter((item) => item.category === "unicrypt")
  .sort((firstItem, secondItem) => secondItem.radius - firstItem.radius);
for (const follower of unicryptItems.slice(1)) {
  assert.ok(
    unicryptItems.some((other) => other !== follower && Math.abs(
      Math.hypot(
        follower.position.x - other.position.x,
        follower.position.y - other.position.y,
        follower.position.z - other.position.z
      ) - follower.radius - other.radius
    ) <= 1e-7),
    `${follower.id} must fill a touching same-category gap around the Unicrypt anchor`
  );
}
const unicryptAnchor = unicryptItems[0];
assert.equal(
  unicryptItems.filter((item) => (
    radialPhases.radius - pointDistance(item.position, radialPhases.center) - item.radius <= 1e-7
  )).length,
  1,
  "only the Unicrypt anchor may touch the immutable outer shell"
);
const radialTreasury = radialPhases.items.find((item) => item.id === "radial-treasury");
const treasuryContacts = tangentCategorySet(radialPhases, radialTreasury);
assert.ok(treasuryContacts.has("cult"), "Treasury must touch the CULT side of the red/cyan boundary");
assert.ok(treasuryContacts.has("dcult"), "Treasury must touch the dCULT side of the red/cyan boundary");
assert.equal(radialPhases.stats.outerSeamContactCount, 1);
assert.equal(radialPhases.stats.outerSeamShellPlacements, 1);
assert.ok(radialPhases.stats.outerSeamMaxBoundaryDistance <= 1e-7);
assert.ok(Number.isFinite(radialPhases.stats.outerSeamMaxBoundaryDistance));
const radialEquatorControlMetrics = phaseHemisphereMetrics(
  radialEquatorControl,
  "radial-burn-aggregate",
  "radial-pool"
);
for (const [label, boundaryItem, controlItem] of [
  ["Treasury", radialTreasury, radialEquatorControl.items.find((item) => item.id === "radial-treasury")],
  ["Unicrypt anchor", unicryptAnchor, radialEquatorControl.items.find((item) => item.id === "radial-unicrypt-0")]
]) {
  const equatorDistance = normalizedEquatorDistance(radialPhases, boundaryItem, radialHemisphere.axis);
  const controlDistance = normalizedEquatorDistance(
    radialEquatorControl,
    controlItem,
    radialEquatorControlMetrics.axis
  );
  assert.ok(
    equatorDistance <= controlDistance + 1e-7,
    `${label} equator preference worsened its latitude after hard contacts (${controlDistance} -> ${equatorDistance})`
  );
}
assert.equal(
  radialPhases.stats.requiredContactClusterRulesSatisfied,
  radialPhases.stats.requiredContactClusterRules,
  "Treasury's two-colour boundary contact must remain a hard constraint"
);
assert.equal(radialPhases.stats.requiredContactClusterRules, 1);
const radialControlAnalysis = analyzeCategoryPacking(radialHemisphereControl, {
  categoryClustering: true,
  categoryContactGap: 0,
  categoryInterClusterGap: 0
});
assert.equal(radialAnalysis.contactedItemRatio, radialControlAnalysis.contactedItemRatio);
assert.equal(
  radialAnalysis.sameCategoryContacts + radialAnalysis.crossCategoryContacts,
  radialControlAnalysis.sameCategoryContacts + radialControlAnalysis.crossCategoryContacts,
  "soft phase orientation must not trade away physical contacts"
);
assert.equal(
  radialAnalysis.componentCount,
  radialControlAnalysis.componentCount,
  "soft phase orientation must not split a colour phase"
);
assert.equal(radialAnalysis.connectedCategoryCount, radialControlAnalysis.connectedCategoryCount);
assert.equal(radialAnalysis.categoryAggregateConnected, radialControlAnalysis.categoryAggregateConnected);
const unicryptMaximumAnchorDistance = Math.max(...unicryptItems.slice(1).map((item) => Math.hypot(
  item.position.x - unicryptAnchor.position.x,
  item.position.y - unicryptAnchor.position.y,
  item.position.z - unicryptAnchor.position.z
)));
assert.ok(
  unicryptMaximumAnchorDistance
    <= 2 * (unicryptItems[0].radius + unicryptItems[1].radius) + 1e-7,
  "the Unicrypt phase must stay compact around its single outward anchor, not form a tendril"
);
const phaseCenterDistance = (item) => Math.hypot(
  item.position.x - radialPhases.center.x,
  item.position.y - radialPhases.center.y,
  item.position.z - radialPhases.center.z
);
const median = (values) => {
  const ordered = [...values].sort((firstValue, secondValue) => firstValue - secondValue);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2
    ? ordered[middle]
    : (ordered[middle - 1] + ordered[middle]) * 0.5;
};
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const normalizedShellExtent = (packing, item) => (
  pointDistance(item.position, packing.center) + item.radius
) / packing.radius;
for (const category of ["cult", "dcult"]) {
  const members = radialPhases.items
    .filter((item) => item.category === category)
    .sort((firstItem, secondItem) => secondItem.radius - firstItem.radius);
  const controlMembers = new Map(radialNoSizeBias.items
    .filter((item) => item.category === category)
    .map((item) => [item.id, item]));
  const ordinaryMembers = members.filter((item) => !(item.surfacePriority > 0));
  const maximumRadius = Math.max(...members.map((item) => item.radius));
  const minimumRadius = Math.min(...members.map((item) => item.radius));
  const largeMembers = ordinaryMembers.filter((item) => (
    item.radius > minimumRadius + 1e-12
    && item.radius >= maximumRadius * 0.2
  ));
  const smallMembers = ordinaryMembers.filter((item) => !largeMembers.includes(item));
  const biasedSmallMean = mean(smallMembers.map((item) => normalizedShellExtent(radialPhases, item)));
  const controlSmallMean = mean(smallMembers.map((item) => (
    normalizedShellExtent(radialNoSizeBias, controlMembers.get(item.id))
  )));
  assert.ok(
    biasedSmallMean <= controlSmallMean + 0.01 + 1e-7,
    `${category} small wallets moved outward on average (${controlSmallMean} -> ${biasedSmallMean})`
  );
  if (largeMembers.length) {
    const biasedLargeMean = mean(largeMembers.map((item) => normalizedShellExtent(radialPhases, item)));
    const controlLargeMean = mean(largeMembers.map((item) => (
      normalizedShellExtent(radialNoSizeBias, controlMembers.get(item.id))
    )));
    assert.ok(
      biasedLargeMean - controlLargeMean <= 0.1 + 1e-7,
      `${category} large-wallet bias is not gentle (${controlLargeMean} -> ${biasedLargeMean})`
    );
    for (const item of largeMembers) {
      const individualShift = normalizedShellExtent(radialPhases, item)
        - normalizedShellExtent(radialNoSizeBias, controlMembers.get(item.id));
      assert.ok(
        individualShift <= 0.1 + 1e-7,
        `${item.id} received an excessive individual outward shift (${individualShift})`
      );
    }
  }
  const phaseEnvelope = (packing, phaseMembers) => {
    const centroid = phaseMembers.reduce((center, item) => ({
      x: center.x + item.position.x / phaseMembers.length,
      y: center.y + item.position.y / phaseMembers.length,
      z: center.z + item.position.z / phaseMembers.length
    }), { x: 0, y: 0, z: 0 });
    return Math.max(...phaseMembers.map((item) => (
      pointDistance(item.position, centroid) + item.radius
    ))) / packing.radius;
  };
  const controlOrdinaryMembers = ordinaryMembers.map((item) => controlMembers.get(item.id));
  assert.ok(
    phaseEnvelope(radialPhases, ordinaryMembers)
      <= phaseEnvelope(radialNoSizeBias, controlOrdinaryMembers) + 0.1 + 1e-7,
    `${category} Brazil-nut ordering loosened the phase envelope excessively`
  );
  const split = Math.max(1, Math.floor(members.length / 2));
  const largeMedianExtent = median(members.slice(0, split).map((item) => (
    phaseCenterDistance(item) + item.radius
  )));
  const smallMedianExtent = median(members.slice(-split).map((item) => (
    phaseCenterDistance(item) + item.radius
  )));
  assert.ok(
    largeMedianExtent > smallMedianExtent,
    `${category} phase large-wallet median extent must exceed its small-wallet median extent`
  );
}

const equalSizePhaseRows = [
  {
    id: "equal-burn-aggregate",
    category: "burn",
    radius: aggregateBurnRadius,
    components: aggregateBurnComponentRadii.map((radius, index) => ({
      id: `equal-burn-component-${index}`,
      radius
    })),
    requiredShellContact: true
  },
  {
    id: "equal-pool",
    category: "cult",
    radius: 4.05,
    surfacePriority: 100,
    requiredShellContact: true,
    requiredContactIds: ["equal-burn-aggregate"],
    requiredOppositeShellContactId: "equal-burn-aggregate"
  },
  ...Array.from({ length: 72 }, (_, index) => ({
    id: `equal-dcult-${index}`,
    category: "dcult",
    radius: 0.18
  }))
];
const equalSizeBiased = packSpheres(equalSizePhaseRows, {
  seed: "equal-size-phase",
  categoryClustering: true,
  radialSizeBias: true,
  radialSizeBiasMinRatio: 0.2,
  gravityCenter: "opposite-shell-interface"
});
const equalSizeControl = packSpheres(equalSizePhaseRows, {
  seed: "equal-size-phase",
  categoryClustering: true,
  gravityCenter: "opposite-shell-interface"
});
assert.deepEqual(
  equalSizeBiased.items,
  equalSizeControl.items,
  "Brazil-nut ordering must have no effect inside an equal-radius phase"
);
assert.equal(equalSizeBiased.stats.radialSizeBiasEligibleCount, 0);
assert.equal(equalSizeBiased.stats.radialSizeBiasInwardCount, 0);
const underflowBias = packSpheres(radialPhaseRows, {
  seed: "radial-phase-brazil-nut",
  categoryClustering: true,
  radialSizeBias: Number.MIN_VALUE,
  radialSizeBiasMinRatio: 0.2,
  categoryHemispherePreferences: { cult: 1, dcult: -1 },
  hemispherePreferenceBandRatio: 1,
  gravityCenter: "opposite-shell-interface"
});
assert.deepEqual(
  underflowBias.items,
  radialNoSizeBias.items,
  "an underflowed compactness band must disable radial ordering instead of removing its cap"
);
assert.equal(underflowBias.stats.radialSizeBiasEligibleCount, 0);
assert.equal(underflowBias.stats.radialSizeBiasInwardCount, 0);
const underflowOnlyRows = Array.from({ length: 60 }, (_, index) => ({
  id: `underflow-only-${index}`,
  category: "cult",
  radius: 0.08 + ((index * 17) % 23) * 0.01
}));
const underflowOnlyBias = packSpheres(underflowOnlyRows, {
  seed: "underflow-only-bias",
  categoryClustering: true,
  radialSizeBias: Number.MIN_VALUE
});
const underflowOnlyControl = packSpheres(underflowOnlyRows, {
  seed: "underflow-only-bias",
  categoryClustering: true
});
assert.deepEqual(
  underflowOnlyBias.items,
  underflowOnlyControl.items,
  "an ineffective tiny bias alone must not force a fixed-shell replay"
);
assert.equal(underflowOnlyBias.stats.radialSizeBiasEligibleCount, 0);
assert.equal(underflowOnlyBias.stats.radialSizeBiasInwardCount, 0);
assert.throws(
  () => packSpheres([
    { id: "larger-dependent", radius: 2, requiredContactIds: ["smaller-future-anchor"] },
    { id: "smaller-future-anchor", radius: 1 }
  ]),
  /must be placed earlier/,
  "a forward id reference must fail instead of silently weakening the constraint"
);

const hardSeam = packSpheres([
  { id: "seam-burn-pole", category: "burn", radius: 3, requiredShellContact: true },
  {
    id: "seam-pool-pole",
    category: "cult",
    radius: 2,
    requiredShellContact: true,
    requiredContactIds: ["seam-burn-pole"],
    requiredOppositeShellContactId: "seam-burn-pole"
  },
  { id: "cult-seed", category: "cult", radius: 1.2 },
  { id: "dcult-seed", category: "dcult", radius: 1.1 },
  {
    id: "treasury-seam",
    category: "treasury",
    radius: 0.55,
    outerSeamContact: true,
    requiredShellContact: true,
    requiredContactClusters: ["cult", "dcult"]
  }
], {
  seed: "hard-outer-seam",
  categoryClustering: true,
  verify: true
});
const hardTreasury = hardSeam.items.find((item) => item.id === "treasury-seam");
const hardSeamContacts = hardSeam.items.filter((item) => (
  item !== hardTreasury
  && Math.abs(
    Math.hypot(
      item.position.x - hardTreasury.position.x,
      item.position.y - hardTreasury.position.y,
      item.position.z - hardTreasury.position.z
    ) - item.radius - hardTreasury.radius
  ) <= 1e-7
));
assert.deepEqual(
  new Set(hardSeamContacts.map((item) => item.category)),
  new Set(["cult", "dcult"]),
  "Treasury must be exactly embedded between the red and cyan regions"
);
assert.equal(hardSeamContacts.length, 2, "the exposed seam candidate should avoid an unnecessary third contact");
assert.equal(hardSeam.stats.requiredContactClusterRules, 1);
assert.equal(hardSeam.stats.requiredContactClusterRulesSatisfied, 1);
assert.equal(hardSeam.stats.requiredShellContactRules, 3, "Treasury must join both fixed poles on the final outer shell");
assert.equal(hardSeam.stats.requiredShellContactRulesSatisfied, 3);
assert.equal(hardSeam.stats.requiredContactExtraContacts, 0);
assert.ok(Number.isFinite(hardSeam.stats.requiredContactMeanBoundaryDistance));
assert.equal(hardSeam.stats.requiredContactRules, hardSeam.stats.requiredContactRulesSatisfied);

const colourRows = Array.from({ length: 900 }, (_, index) => {
  const categoryIndex = index % 6;
  const category = ["red", "cyan", "violet", "orange", "yellow", "pool"][categoryIndex];
  const featuredOrange = category === "orange" && (index === 3 || index === 9);
  const poolPriority = index === 887 ? 90 : 0;
  return {
    id: `colour-${String(index).padStart(4, "0")}`,
    category,
    role: featuredOrange ? "featured-orange" : "holder",
    radius: 0.034 + 0.31 / Math.cbrt(index + 2),
    surfacePriority: poolPriority
  };
});
const unclusteredColours = packSpheres(colourRows, { seed: "six-colours", gap: 0.003 });
const unclusteredAnalysis = analyzeCategoryPacking(unclusteredColours, { gap: 0.003 });
const untightenedClusteredColours = packSpheres(colourRows, {
  seed: "six-colours",
  gap: 0.003,
  categoryClustering: "strong",
  enclosureTightening: false
});
const clusteredColours = packSpheres(colourRows, {
  seed: "six-colours",
  gap: 0.003,
  categoryClustering: "strong",
  verify: true
});
const clusteredValidation = validateSpherePacking(clusteredColours, {
  gap: 0.003,
  tolerance: 1e-8,
  categoryClustering: true,
  categoryContactGap: 0,
  categoryInterClusterGap: 0
});
const clusteredAnalysis = analyzeCategoryPacking(clusteredColours, {
  gap: 0.003,
  categoryClustering: true,
  categoryContactGap: 0,
  categoryInterClusterGap: 0
});
assert.equal(clusteredValidation.valid, true);
assert.equal(clusteredAnalysis.componentCount, 6, "each colour must form exactly one contact component");
assert.equal(clusteredAnalysis.connectedCategoryCount, 6);
assert.equal(clusteredAnalysis.categoryAggregateConnected, true, "colour regions must touch as one aggregate");
assert.equal(clusteredAnalysis.allMultiItemCategoriesDocked, true, "every colour region must dock to another colour");
assert.equal(clusteredAnalysis.contactedItemRatio, 1, "every wallet after packing must have a tangent contact");
assert.ok(clusteredAnalysis.multiContactItemRatio > 0.9, "the contact-tier policy should strongly favour 2+ contacts");
assert.ok(
  clusteredAnalysis.categories.every((category) => category.itemCount <= 1 || category.crossCategoryContacts > 0),
  "no multi-wallet colour region may float as an isolated island"
);
assert.ok(clusteredAnalysis.locality > unclusteredAnalysis.locality + 0.5, "same-colour contact locality must improve materially");
assert.ok(clusteredAnalysis.sameCategoryContactedItemRatio > 0.99, "scattered colour singletons are not allowed");
assert.equal(clusteredColours.stats.surfacePriorityPrepackMoves, 0);
assert.equal(clusteredColours.stats.surfacePriorityLateMoves, 0);
assert.ok(
  clusteredColours.stats.surfacePrioritySatisfied <= clusteredColours.stats.surfacePriorityCount,
  "visibility is measured, but may not reopen a finished packing"
);
assert.equal(clusteredColours.stats.surfaceEnclosingRadiusBefore, clusteredColours.stats.surfaceEnclosingRadiusAfter);
assert.equal(clusteredColours.stats.surfaceEnclosingRadiusBefore, clusteredColours.stats.enclosingRadiusAfterTightening);
assert.ok(
  clusteredColours.stats.enclosingRadiusAfterTightening
    <= clusteredColours.stats.enclosingRadiusBeforeTightening,
  "tightening must never enlarge the pre-surface enclosure"
);
assert.ok(clusteredColours.stats.enclosureTighteningImprovement > 0, "the test packing must produce a smaller shell");
assert.ok(
  clusteredColours.radius <= untightenedClusteredColours.radius,
  "the tightened fixed shell must be no larger than the untightened shell"
);
assert.ok(clusteredColours.radius <= unclusteredColours.radius * 1.8, "strong clustering may grow moderately, not without bound");

const featuredOrangeItems = clusteredColours.items.filter((item) => item.role === "featured-orange");
assert.equal(featuredOrangeItems.length, 2);
assert.ok(
  Math.abs(
    Math.hypot(
      featuredOrangeItems[0].position.x - featuredOrangeItems[1].position.x,
      featuredOrangeItems[0].position.y - featuredOrangeItems[1].position.y,
      featuredOrangeItems[0].position.z - featuredOrangeItems[1].position.z
    ) - featuredOrangeItems[0].radius - featuredOrangeItems[1].radius
  ) <= 1e-7,
  "the two featured non-surface-priority items must touch within their colour phase"
);
const orangeCategory = clusteredAnalysis.categories.find((category) => category.key === "orange");
assert.ok(orangeCategory.crossCategoryContacts > 0, "the orange region must visibly dock to the aggregate");

const requestedStressCount = Number(process.env.PACKING_STRESS || 0);
if (requestedStressCount > 0) {
  const stressGap = process.env.PACKING_GAP == null ? 0 : Number(process.env.PACKING_GAP);
  const stressUnicryptRadii = [0.9, 0.46, 0.34, 0.26, 0.2];
  const stress = Array.from({ length: requestedStressCount }, (_, index) => {
    let category = index < 14500 ? "cult" : "dcult";
    let radius = Math.max(0.02, 4 / ((index + 1) ** 0.68));
    let surfacePriority = 0;
    let surfaceAperture = 0;
    let outerClusterBias = 0;
    let outerSeamContact = false;
    let requiredContactClusters = [];
    let hemispherePreference;
    if (index === 0) {
      category = "burn";
      radius = aggregateBurnRadius;
    } else if (index === 1) {
      radius = 4.05;
      surfacePriority = 100;
      surfaceAperture = 0.12;
    } else if (index === 2) {
      category = "treasury";
      radius = 0.34;
      hemispherePreference = 0;
      outerSeamContact = true;
      requiredContactClusters = ["cult", "dcult"];
    } else if (index >= 3 && index < 3 + stressUnicryptRadii.length) {
      category = "unicrypt";
      radius = stressUnicryptRadii[index - 3];
      outerClusterBias = index === 3 ? 1 : 0;
      hemispherePreference = index === 3 ? 0 : undefined;
    }
    return {
      id: `stress-${index}`,
      radius,
      category,
      components: index === 0
        ? aggregateBurnComponentRadii.map((componentRadius, componentIndex) => ({
          id: `stress-burn-component-${componentIndex}`,
          radius: componentRadius
        }))
        : undefined,
      surfacePriority,
      surfaceAperture,
      surfaceApertureSoft: index === 1,
      outerClusterBias,
      outerSeamContact,
      hemispherePreference,
      requiredShellContact: index === 0 || index === 1 || index === 2 || index === 3,
      requiredContactIds: index === 1 ? ["stress-0"] : [],
      requiredOppositeShellContactId: index === 1 ? "stress-0" : null,
      requiredContactClusters
    };
  });
  const stressPackingOptions = {
    seed: 6666,
    gap: stressGap,
    candidateBudget: 80,
    interiorSamples: 14,
    categoryClustering: true,
    radialSizeBias: true,
    radialSizeBiasMinRatio: 0.2,
    hemispherePreferenceBandRatio: 1,
    gravityCenter: "opposite-shell-interface",
    categoryCandidateBudget: 48,
    categoryAnchorCount: 10,
    categoryAnchorDirections: 4
  };
  const stressControl = packSpheres(stress, stressPackingOptions);
  const started = performance.now();
  const packed = packSpheres(stress, {
    ...stressPackingOptions,
    categoryHemispherePreferences: { cult: 1, dcult: -1 }
  });
  const elapsed = performance.now() - started;
  const checked = validateSpherePacking(packed, {
    gap: stressGap,
    tolerance: 1e-8,
    categoryClustering: true,
    categoryContactGap: 0,
    categoryInterClusterGap: 0
  });
  const stressAnalysis = analyzeCategoryPacking(packed, {
    gap: stressGap,
    categoryClustering: true,
    categoryContactGap: 0,
    categoryInterClusterGap: 0
  });
  const stressControlAnalysis = analyzeCategoryPacking(stressControl, {
    gap: stressGap,
    categoryClustering: true,
    categoryContactGap: 0,
    categoryInterClusterGap: 0
  });
  const radialOccupancyFor = (sourcePacking) => ["cult", "dcult"].map((category) => {
    const extents = sourcePacking.items
      .filter((item) => (
        item.category === category
        && !(item.surfacePriority > 0)
        && item.requiredShellContact !== true
      ))
      .map((item) => normalizedShellExtent(sourcePacking, item))
      .sort((firstValue, secondValue) => firstValue - secondValue);
    const percentile = (ratio) => extents[Math.min(
      extents.length - 1,
      Math.floor((extents.length - 1) * ratio)
    )];
    return {
      category,
      count: extents.length,
      outer5Ratio: extents.filter((extent) => extent >= 0.95).length / extents.length,
      p10: percentile(0.1),
      p50: percentile(0.5),
      p90: percentile(0.9)
    };
  });
  const radialOccupancy = radialOccupancyFor(packed);
  const radialControlOccupancy = new Map(radialOccupancyFor(stressControl).map((row) => (
    [row.category, row]
  )));
  for (const occupancy of radialOccupancy) {
    const controlOccupancy = radialControlOccupancy.get(occupancy.category);
    assert.ok(occupancy.count > 0, `${occupancy.category} stress phase is empty`);
    assert.ok(
      occupancy.outer5Ratio < 0.5,
      `${occupancy.category} became an outer shell skin: ${JSON.stringify(occupancy)}`
    );
    assert.ok(
      occupancy.p50 < 0.9 && occupancy.p90 < 0.95,
      `${occupancy.category} radial distribution drifted outward: ${JSON.stringify(occupancy)}`
    );
    assert.ok(
      occupancy.outer5Ratio <= controlOccupancy.outer5Ratio + 0.02
        && occupancy.p50 <= controlOccupancy.p50 + 0.02
        && occupancy.p90 <= controlOccupancy.p90 + 0.02,
      `${occupancy.category} orientation pushed the phase outward vs control: ${JSON.stringify({ occupancy, controlOccupancy })}`
    );
  }
  assert.equal(checked.valid, true);
  const stressCategoryComponents = stressAnalysis.categories.map((category) => ({
    key: category.key,
    components: category.componentCount,
    items: category.itemCount,
    breakdown: category.components
  }));
  assert.equal(
    packed.stats.categoryComponentCount,
    5,
    `stress category components: ${JSON.stringify(stressCategoryComponents)}`
  );
  assert.equal(
    packed.stats.categoryConnectedCategoryCount,
    5,
    `stress connected categories: ${JSON.stringify(stressCategoryComponents)}`
  );
  assert.equal(packed.stats.categoryAggregateConnected, true);
  assert.equal(packed.stats.categoryAllMultiItemDocked, true);
  assert.equal(stressAnalysis.contactedItemRatio, 1, "no wallet may become a free-floating singleton");
  assert.ok(stressAnalysis.multiContactItemRatio > 0.99, "the polydisperse packing should overwhelmingly use 2+ contacts");
  assert.ok(
    stressAnalysis.categories.find((category) => category.key === "treasury").crossCategoryContacts > 0,
    "the Treasury singleton must dock to the aggregate"
  );
  const burnOne = packed.items.find((item) => item.id === "stress-0");
  const pool = packed.items.find((item) => item.id === "stress-1");
  const stressTreasury = packed.items.find((item) => item.id === "stress-2");
  const stressUnicryptAnchor = packed.items.find((item) => item.id === "stress-3");
  assert.equal(
    packed.items.filter((item) => item.category === "burn").length,
    1,
    "stress packing must count the burn aggregate once, not its four visual components"
  );
  assert.equal(burnOne.components.length, 4);
  const stressInterface = facingInterface(burnOne, pool);
  assert.ok(stressInterface.faceDistance <= 1e-7, "the stress landmarks must be exactly tangent");
  assert.ok(
    pointDistance(packed.gravityCenter, stressInterface.center) <= 1e-7,
    "the stress packing must use the burn-aggregate/Pool tangent as its gravity center"
  );
  const stressHemispheres = phaseHemisphereMetrics(packed, "stress-0", "stress-1");
  const stressControlHemispheres = phaseHemisphereMetrics(stressControl, "stress-0", "stress-1");
  assert.equal(
    packed.radius,
    stressControl.radius,
    "phase orientation must not enlarge the 22.1k quantitative shell"
  );
  assert.ok(
    stressHemispheres.satisfiedRatio >= stressControlHemispheres.satisfiedRatio,
    `stress phase orientation worsened preferred-side occupancy (${stressControlHemispheres.satisfiedRatio} -> ${stressHemispheres.satisfiedRatio})`
  );
  assert.ok(
    stressHemispheres.meanAbsoluteEquatorDistance
      < stressControlHemispheres.meanAbsoluteEquatorDistance - 1e-6,
    `stress phases were not pulled toward the contact-point equator (${stressControlHemispheres.meanAbsoluteEquatorDistance} -> ${stressHemispheres.meanAbsoluteEquatorDistance})`
  );
  const stressContactCount = stressAnalysis.sameCategoryContacts
    + stressAnalysis.crossCategoryContacts;
  const stressControlContactCount = stressControlAnalysis.sameCategoryContacts
    + stressControlAnalysis.crossCategoryContacts;
  assert.ok(
    stressContactCount >= stressControlContactCount * 0.99,
    `stress phase orientation lost too many greedy contact edges (${stressControlContactCount} -> ${stressContactCount})`
  );
  assert.equal(stressControlAnalysis.contactedItemRatio, 1);
  assert.ok(
    stressAnalysis.multiContactItemRatio >= stressControlAnalysis.multiContactItemRatio - 0.005,
    `stress phase orientation materially reduced multi-contact coverage (${stressControlAnalysis.multiContactItemRatio} -> ${stressAnalysis.multiContactItemRatio})`
  );
  assert.equal(stressAnalysis.componentCount, stressControlAnalysis.componentCount);
  assert.equal(stressAnalysis.connectedCategoryCount, stressControlAnalysis.connectedCategoryCount);
  for (const category of ["cult", "dcult"]) {
    const occupancy = stressHemispheres.byCategory.get(category);
    const controlOccupancy = stressControlHemispheres.byCategory.get(category);
    assert.ok(
      occupancy.satisfiedRatio >= 0.52,
      `${category} does not realistically favour its requested hemisphere: ${JSON.stringify(occupancy)}`
    );
    assert.ok(
      occupancy.meanAbsoluteEquatorDistance
        < controlOccupancy.meanAbsoluteEquatorDistance - 1e-6,
      `${category} was not pulled toward the contact-point equator: ${JSON.stringify({ occupancy, controlOccupancy })}`
    );
  }
  assert.equal(packed.stats.hemispherePreferenceEnabled, true);
  assert.equal(packed.stats.hemispherePreferenceEquatorItemCount, 2);
  assert.ok(packed.stats.hemispherePreferenceDirectionalItemCount > requestedStressCount * 0.99);
  assert.ok(packed.stats.hemispherePreferenceSatisfiedRatio >= 0.52);
  assert.ok(pool.apertureDirection, "the Pool must expose a stable outward aperture direction");
  const apertureCenter = {
    x: pool.position.x + pool.apertureDirection.x * pool.radius,
    y: pool.position.y + pool.apertureDirection.y * pool.radius,
    z: pool.position.z + pool.apertureDirection.z * pool.radius
  };
  const apertureRadius = pool.radius * pool.surfaceAperture;
  assert.ok(
    Math.abs(Math.hypot(
      apertureCenter.x - packed.center.x,
      apertureCenter.y - packed.center.y,
      apertureCenter.z - packed.center.z
    ) - packed.radius) <= 1e-7,
    "the Pool/WETH tangent point must be exactly on the fixed supply shell"
  );
  const wethRadius = 1.6;
  const weth = {
    radius: wethRadius,
    position: {
      x: apertureCenter.x + pool.apertureDirection.x * wethRadius,
      y: apertureCenter.y + pool.apertureDirection.y * wethRadius,
      z: apertureCenter.z + pool.apertureDirection.z * wethRadius
    }
  };
  assert.ok(
    Math.abs(pointDistance(pool.position, weth.position) - pool.radius - weth.radius) <= 1e-7,
    "the external WETH sphere must touch the CULT Pool exactly"
  );
  assert.ok(
    Math.abs(
      pointDistance(weth.position, packed.center) - weth.radius - packed.radius
    ) <= 1e-7,
    "WETH must remain outside the supply shell with its inward face at the Pool aperture"
  );
  for (const item of packed.items) {
    if (item === pool) continue;
    const apertureDistance = Math.hypot(
      item.position.x - apertureCenter.x,
      item.position.y - apertureCenter.y,
      item.position.z - apertureCenter.z
    );
    assert.ok(
      apertureDistance + 1e-7 >= apertureRadius + item.radius,
      `Pool aperture overlaps ${item.id}`
    );
  }
  const tangentError = (firstItem, secondItem) => Math.abs(
    Math.hypot(
      firstItem.position.x - secondItem.position.x,
      firstItem.position.y - secondItem.position.y,
      firstItem.position.z - secondItem.position.z
    ) - firstItem.radius - secondItem.radius
  );
  const burnOneBoundaryGap = packed.radius - (
    Math.hypot(
      burnOne.position.x - packed.center.x,
      burnOne.position.y - packed.center.y,
      burnOne.position.z - packed.center.z
    ) + burnOne.radius
  );
  assert.ok(Math.abs(burnOneBoundaryGap) <= 1e-7, "the direct-burn aggregate must touch the opposite fixed shell pole");
  const burnDirection = {
    x: burnOne.position.x - packed.center.x,
    y: burnOne.position.y - packed.center.y,
    z: burnOne.position.z - packed.center.z
  };
  const poolDirection = {
    x: pool.position.x - packed.center.x,
    y: pool.position.y - packed.center.y,
    z: pool.position.z - packed.center.z
  };
  const poolBurnCosine = (
    burnDirection.x * poolDirection.x
    + burnDirection.y * poolDirection.y
    + burnDirection.z * poolDirection.z
  ) / (
    Math.hypot(burnDirection.x, burnDirection.y, burnDirection.z)
    * Math.hypot(poolDirection.x, poolDirection.y, poolDirection.z)
  );
  assert.ok(poolBurnCosine <= -1 + 1e-8, "Pool and the direct-burn aggregate must be antipodal on the shell");
  const treasury = stressTreasury;
  const treasuryContactClusters = new Set();
  for (const item of packed.items) {
    if (item === treasury) continue;
    if (tangentError(treasury, item) <= 1e-7) treasuryContactClusters.add(item.category);
  }
  assert.ok(treasuryContactClusters.has("cult"), "Treasury must touch the red CULT region");
  assert.ok(treasuryContactClusters.has("dcult"), "Treasury must touch the cyan dCULT region");
  assert.equal(packed.stats.outerSeamContactCount, 1);
  assert.equal(packed.stats.outerSeamShellPlacements, 1);
  assert.ok(packed.stats.outerSeamMaxBoundaryDistance <= 1e-7);
  assert.ok(Number.isFinite(packed.stats.outerSeamMaxBoundaryDistance));
  const stressControlUnicryptAnchor = stressControl.items.find((item) => item.id === "stress-3");
  const unicryptEquatorDistance = normalizedEquatorDistance(
    packed,
    stressUnicryptAnchor,
    stressHemispheres.axis
  );
  const controlUnicryptEquatorDistance = normalizedEquatorDistance(
    stressControl,
    stressControlUnicryptAnchor,
    stressControlHemispheres.axis
  );
  assert.ok(
    unicryptEquatorDistance <= controlUnicryptEquatorDistance + 1e-7,
    `the Unicrypt equator preference worsened its latitude after hard shell/contact priorities (${controlUnicryptEquatorDistance} -> ${unicryptEquatorDistance})`
  );
  const stressUnicryptCategory = stressAnalysis.categories.find((category) => category.key === "unicrypt");
  assert.equal(stressUnicryptCategory.componentCount, 1, "Unicrypt followers must stay connected to their one anchor");
  const stressUnicryptShellItems = packed.items.filter((item) => (
    item.category === "unicrypt"
    && packed.radius - pointDistance(item.position, packed.center) - item.radius <= 1e-7
  ));
  assert.deepEqual(
    stressUnicryptShellItems.map((item) => item.id),
    ["stress-3"],
    "only the declared Unicrypt anchor may touch the immutable outer shell"
  );
  assert.equal(packed.stats.outerClusterBiasItemCount, 1, "only one Unicrypt item may request the outer boundary");
  assert.equal(packed.stats.outerClusterBiasClusterCount, 1);
  assert.equal(packed.stats.outerClusterShellPlacements, 1);
  assert.equal(packed.stats.requiredContactRules, 6);
  assert.equal(packed.stats.requiredContactRulesSatisfied, 6);
  assert.equal(packed.stats.requiredContactIdRules, 3);
  assert.equal(packed.stats.requiredContactIdRulesSatisfied, 3);
  assert.equal(packed.stats.requiredContactClusterRules, 1);
  assert.equal(packed.stats.requiredContactClusterRulesSatisfied, 1);
  assert.equal(packed.stats.requiredShellContactRules, 4);
  assert.equal(packed.stats.requiredShellContactRulesSatisfied, 4);
  assert.equal(packed.stats.requiredOppositeShellRules, 1);
  assert.equal(packed.stats.requiredOppositeShellRulesSatisfied, 1);
  assert.ok(
    packed.stats.fallbackPlacements <= Math.max(4, requestedStressCount * 0.001),
    `too many wallets required the bounded tangent fallback (${packed.stats.fallbackPlacements})`
  );
  assert.ok(
    packed.radius + 1e-7 >= aggregateBurnRadius + pool.radius,
    "the aggregate/Pool axis must respect the geometric two-sphere lower bound"
  );
  assert.equal(
    packed.stats.fixedShellTargetRadius,
    packed.stats.fixedShellProbeRadius,
    "hard Pool/Burn shell geometry must never enlarge the quantitative sizing probe"
  );
  assert.ok(
    packed.stats.enclosingRadiusAfterTightening <= packed.stats.enclosingRadiusBeforeTightening,
    `tightening grew ${packed.stats.enclosingRadiusBeforeTightening} to ${packed.stats.enclosingRadiusAfterTightening}`
  );
  assert.equal(packed.stats.surfaceEnclosingRadiusBefore, packed.stats.enclosingRadiusAfterTightening);
  assert.equal(packed.stats.surfaceEnclosingRadiusBefore, packed.stats.surfaceEnclosingRadiusAfter);
  assert.equal(packed.stats.surfacePriorityCount, 1, "only the Pool requests presentation priority; the burn aggregate is a hard pole");
  assert.equal(packed.stats.surfacePrioritySatisfied, 1, "the Pool must remain visible at the fixed shell");
  assert.equal(
    packed.stats.surfacePriorityPrepackMoves,
    0,
    "an orientation-only landmark must not move unless it becomes strictly closer to the shell"
  );
  assert.equal(
    packed.stats.surfacePriorityLateMoves,
    0,
    "the finished packing must not be reopened by a late cosmetic move"
  );
  assert.equal(
    packed.stats.surfaceSoftAperturePlacements,
    0,
    "the Pool sightline should remain intact when the minimal radius already fits"
  );
  assert.ok(elapsed < 18000, `two-pass fixed-shell packing exceeded 18 s (${Math.round(elapsed)} ms)`);
  console.log(
    `Polydisperse stress: ${requestedStressCount} spheres in ${Math.round(elapsed)} ms, `
      + `radius ${packed.radius.toFixed(4)}, contacts ${stressAnalysis.contactedItemRatio.toFixed(4)}, `
      + `locality ${stressAnalysis.locality.toFixed(4)}, `
      + `outer5 ${radialOccupancy.map((row) => `${row.category}:${row.outer5Ratio.toFixed(4)}`).join("/")}, `
      + `hemisphere ${stressHemispheres.satisfiedRatio.toFixed(4)}, `
      + `equator ${stressControlHemispheres.meanAbsoluteEquatorDistance.toFixed(4)}->${stressHemispheres.meanAbsoluteEquatorDistance.toFixed(4)}, `
      + `surface ${packed.stats.surfacePrioritySatisfied}/${packed.stats.surfacePriorityCount}, `
      + `pre/late ${packed.stats.surfacePriorityPrepackMoves}/${packed.stats.surfacePriorityLateMoves}, `
      + `max-gap ${packed.stats.surfacePriorityMaxDistanceToBoundary.toFixed(4)}`
  );
}

console.log(`Sphere packing checks passed (${first.items.length} spheres, radius ${first.radius.toFixed(4)}).`);
