import * as THREE from "three";
import { CONFIG } from "./config.js?v=20261127-v3-curved-flows";
import { packZkfolWallets } from "./v3-packing.js?v=20261127-v3-curved-flows";
import { validateSpherePacking, createSphereCollisionQuery } from "./supply-packing.js?v=20261127-v3-curved-flows";
import { addressKey, buildZkfolSupply, bridgePlacement, approachSharedHolder, fitNativeEnvelope, dockOutsideCommunity, walletDefinition, excludesCultTestBalance, poolReservePlacement, zkfolEnvelopeItems, placeSharedOnBoundary } from "./v3-model.js?v=20261127-v3-curved-flows";

const VIOLET = 0xa28aff;
const ASH = 0xa7adb0;
const WETH = 0xa8c7ff;
const OUTFLOW = 0xdba46c;
const SHIMMER = 0xffe4b8;
const detachedMargin = (shellRadius) => Math.max(1.1, shellRadius * .18);
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const vector = (position) => new THREE.Vector3(position.x, position.y, position.z);
const material = (color, opacity = 0.9, glow = 0.1) => new THREE.MeshStandardMaterial({
  color, emissive: color, emissiveIntensity: glow, roughness: 0.38,
  metalness: 0.12, transparent: opacity < 1, opacity, depthWrite: opacity > 0.55
});

function addSphere(view, group, position, radius, color, selection, focusGroups, detail = 20) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, detail, Math.max(10, detail / 2)), material(color));
  mesh.position.copy(position);
  mesh.scale.setScalar(radius);
  mesh.userData.selection = selection;
  mesh.userData.selectionColor = color;
  mesh.userData.focusGroups = focusGroups;
  mesh.userData.disableFastFocus = true;
  view.interactive.push(mesh);
  group.add(mesh);
  return mesh;
}

function addFlowConnection(group, start, end, {
  origin, boundsCenter = origin, groups, selections = [], kind = "outflow", valueUsd = null, maximumValueUsd = 0
}) {
  const delta = end.clone().sub(start);
  const direction = delta.clone().normalize();
  const middle = start.clone().lerp(end, .5);
  const bend = middle.clone().sub(origin);
  bend.addScaledVector(direction, -bend.dot(direction));
  if (bend.lengthSq() < 1e-8) {
    bend.crossVectors(direction, Math.abs(direction.y) < .85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0));
  }
  bend.normalize().multiplyScalar(Math.min(2.6, Math.max(.35, delta.length() * .24)));
  const curve = new THREE.CubicBezierCurve3(start,
    start.clone().addScaledVector(delta, .28).add(bend),
    start.clone().addScaledVector(delta, .72).add(bend), end);
  // Width follows the square root of each route's share, with a readable
  // minimum. A source-only tax annotation has no invented historical value.
  const share = valueUsd > 0 && maximumValueUsd > 0 ? Math.min(1, valueUsd / maximumValueUsd) : 0;
  const width = .024 + .036 * Math.sqrt(share);
  for (const [scale, opacity] of [[1, .3], [2.5, .045], [4, .012]]) {
    const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, width * scale, 6, false),
      new THREE.MeshBasicMaterial({ color: OUTFLOW, transparent: true, opacity, depthWrite: false }));
    line.userData.focusGroups = groups;
    line.userData.keepTransparency = true;
    line.userData.flowLine = true;
    line.userData.connectionKind = kind;
    line.userData.connectionSelections = selections;
    line.userData.independentRoleReference = kind === "lp-tax";
    line.userData.flowValueUsd = valueUsd;
    group.add(line);
  }
  return curve.getPoints(64).reduce((extent, point) => Math.max(extent, point.distanceTo(boundsCenter) + width * 4), 0);
}

function addShimmer(view, group, position, radius, focusGroups) {
  const key=[position.x,position.y,position.z,radius].map(value=>value.toFixed(7)).join(":");
  const existing=(group.userData.roleShimmers ||= new Map()).get(key);
  if(existing){
    existing.forEach(rim=>{rim.userData.focusGroups=[...new Set([...rim.userData.focusGroups,...focusGroups])];});
    return;
  }
  const rims=[];
  for(const [scale,opacity]of[[1.005,.12],[1.025,.025]]){
    const rim=view.addShell({center:position,radius:radius*scale,color:0xffffff,opacity,parent:group});
    rim.material.depthTest=false;
    rim.material.side=THREE.FrontSide;
    rim.material.uniforms.shellFill.value=0;
    rim.material.uniforms.shellRimPower.value=5.5;
    rim.renderOrder=4;
    rim.userData.focusGroups=[...focusGroups];
    rim.userData.roleShimmer=true;
    rim.userData.keepTransparency=true;
    rims.push(rim);
  }
  group.userData.roleShimmers.set(key,rims);
}

function registerGroups(view, groups, position) {
  for (const key of groups) {
    view.focusGroupCounts.set(key, (view.focusGroupCounts.get(key) || 0) + 1);
    if (!view.groupFocusAnchors.has(key)) view.groupFocusAnchors.set(key, position.clone());
  }
}

function cultHolderHit(view, address, atomId = null) {
  const key = addressKey(address);
  for (const object of view.interactive) {
    if (object.parent !== view.supplyGroup) continue;
    if (object.isInstancedMesh) {
      const instanceId = (object.userData.instanceSelections || []).findIndex((selection,index) => addressKey(selection.address) === key
        && (!atomId||object.userData.instanceAtomIds?.[index]===atomId));
      if (instanceId >= 0) return { object, instanceId };
    } else if (addressKey(object.userData.selection?.address) === key
      && (!atomId||object.userData.supplyAtomId===atomId)) return { object };
  }
  return null;
}

function cultVisualForHit(hit) {
  return Number.isInteger(hit.instanceId) ? hit.object.userData.instanceVisuals[hit.instanceId]
    : { position: hit.object.position.clone(), radius: hit.object.scale.x,
      color: hit.object.userData.selectionColor };
}

function moveCultHolder(row, hit, position) {
  row.position={x:position.x,y:position.y,z:position.z};
  if(Number.isInteger(hit.instanceId)){
    hit.object.userData.instanceVisuals[hit.instanceId].position.copy(position);
    const matrix=new THREE.Matrix4().compose(vector(position),new THREE.Quaternion(),new THREE.Vector3().setScalar(row.radius));
    hit.object.setMatrixAt(hit.instanceId,matrix);
    hit.object.instanceMatrix.needsUpdate=true;
    hit.object.computeBoundingSphere();
  }else hit.object.position.copy(position);
}

export function zkfolOverview(data, model = null) {
  const info = data.zkfol;
  if (!info?.available) return {
    space: "zkfol", kind: "cluster", kicker: "zkFOL SPACE · V3", title: "zkFOL",
    description: "zkFOL data is currently unavailable. Refresh to retry.",
    metrics: [["Data", "Unavailable"]]
  };
  const supply = model || buildZkfolSupply(info, CONFIG.v3);
  const migrationCult = CONFIG.v3.wallets.filter((wallet) => wallet.migration || wallet.migrationRecipient)
    .reduce((sum, wallet) => sum + Number((data.wallets || []).find((row) => addressKey(row.address) === wallet.address)?.cult
      || (data.specials || []).find((row) => addressKey(row.address) === wallet.address)?.cult || 0), 0);
  return {
    space: "zkfol", kind: "cluster", kicker: "MAXIMUM SUPPLY · V3", title: "zkFOL",
    description: "The complete zkFOL supply, valued at the current pool price. CULT held by migration/team wallets and historical outflows are excluded. Their future use is not assumed.",
    address: info.token.address, tokenAmount: supply.total, tokenSymbol: "zkFOL",
    valueUsd: supply.total * (info.unitUsd || 0),
    metrics: [
      ["Burned", { amount: supply.burned, symbol: "zkFOL" }],
      ["WETH currently in pool", { amount: info.pool?.wethAmount || 0, symbol: "WETH" }],
      ...(migrationCult > 0 ? [["Linked CULT · excluded", { amount: migrationCult, symbol: "CULT" }]] : []),
      ["Holder data", info.completeness.complete ? "Complete index" : "Partial index"],
      ["Size scale", info.unitUsd > 0 && data.market.cultUsd > 0 ? "Common USD volume" : "Within each token supply"],
      ...(supply.reserveRaw !== "0" ? [["Unindexed supply", { amount: Number(supply.reserveRaw) / 10 ** info.token.decimals, symbol: "zkFOL" }]] : [])
    ]
  };
}

export function addV3Space(view, data, cultLayout) {
  if (!data.zkfol?.available) return null;
  const info = data.zkfol;
  const model = buildZkfolSupply(info, CONFIG.v3);
  if (!(model.total > 0)) return null;
  const cultByAddress = new Map([...(data.specials || []), ...(data.wallets || [])]
    .map((row) => [addressKey(row.address), row]));
  const zkByAddress = new Map(model.atoms.filter((row) => row.address).map((row) => [addressKey(row.address), row]));
  const balancesAt = (address) => {
    const key = addressKey(address);
    const cult = cultByAddress.get(key);
    return { cult: excludesCultTestBalance(key, CONFIG.v3) ? 0 : Number(cult?.cult || 0),
      dcult: Number(cult?.dcult || 0), zkfol: zkByAddress.get(key)?.amount || 0 };
  };
  const sharedAddresses = new Set([...zkByAddress.keys()].filter((key) => {
    const balances = balancesAt(key);
    return balances.cult > 0 || balances.dcult > 0;
  }));
  const group = new THREE.Group();
  group.name = "zkfol-space";
  view.supplyGroup.add(group);
  const cultValue = Number(data.tokens.cult.totalSupply || 0) * Number(data.market.cultUsd || 0);
  const valueScale = cultValue > 0 && info.unitUsd > 0;
  const radiusFor = (amount) => 7.6 * Math.cbrt(Math.max(0, valueScale
    ? amount * info.unitUsd / cultValue : amount / model.total));
  const migration = model.atoms.find((row) => row.role === "migration");
  const rows = model.atoms.map((atom) => {
    const recipient = walletDefinition(atom.address, CONFIG.v3.wallets)?.migrationRecipient && sharedAddresses.has(addressKey(atom.address));
    return { ...atom, dock: atom.dock && !sharedAddresses.has(addressKey(atom.address)),
      radius: radiusFor(atom.amount), category: atom.role === "burn" ? "burn" : "zkfol",
      surfacePriority: atom.role === "migration" ? 120 : atom.role === "pool" ? 110 : recipient ? 105 : atom.role === "burn" ? 100 : 0,
      requiredShellContact: atom.role === "migration" || atom.role === "pool" || Boolean(recipient),
      requiredContactIds: recipient && migration && migration.amount > atom.amount ? [migration.id] : [] };
  });
  const singleShared = new Map();
  for (const row of rows) {
    if(row.role!=="holder"||!sharedAddresses.has(addressKey(row.address))
      ||walletDefinition(row.address,CONFIG.v3.wallets)?.migrationRecipient)continue;
    const cultRow=view.supplyPacking.items.find(item=>addressKey(item.address)===addressKey(row.address)&&item.sharedZkfol>0);
    const hit=cultRow?cultHolderHit(view,row.address,cultRow.id):null;
    if(hit&&cultRow)singleShared.set(addressKey(row.address),{row,hit,cultRow});
  }
  const internal = rows.filter((row) => !row.dock&&!singleShared.has(addressKey(row.address)));
  if (!internal.length) return null;
  const packing = packZkfolWallets(internal, { seed: `zkfol:${data.blockTag || "index"}` });
  const cultMigration = view.supplyPacking.items.find((row) => addressKey(row.address) === CONFIG.v3.migration);
  const localCenter = vector(packing.center);
  let shellRadius = packing.radius;
  const migrationRow = packing.items.find((row) => row.role === "migration");
  let rotation = new THREE.Quaternion();
  let translation;
  if (cultMigration && migrationRow) {
    const bridge = bridgePlacement({
      cultCenter: cultLayout.center, cultAnchor: cultMigration.position,
      zkCenter: packing.center, zkAnchor: migrationRow.position,
      cultRadius: cultMigration.radius, zkRadius: migrationRow.radius
    });
    const outward = vector(bridge.direction);
    const from = vector(migrationRow.position).sub(localCenter).normalize();
    if (from.lengthSq() > 0) rotation.setFromUnitVectors(from, outward.clone().negate());
    const target = vector(cultMigration.position).addScaledVector(outward, cultMigration.radius + migrationRow.radius);
    translation = target.sub(vector(migrationRow.position).sub(localCenter).applyQuaternion(rotation));
  } else {
    translation = cultLayout.center.clone().add(new THREE.Vector3(cultLayout.shellRadius + shellRadius + 0.8, 0, 0));
  }
  const transformed = (position) => vector(position).sub(localCenter).applyQuaternion(rotation).add(translation);
  packing.items.forEach((row) => { row.position = transformed(row.position); });
  // Keep the migration touching point fixed while choosing a compact native
  // pose. CULT-side linked balances never enter the violet hull calculation.
  if(migrationRow&&cultMigration){
    const pivot=migrationRow.position.clone();
    const forward=translation.clone().sub(pivot).normalize();
    const source=packing.items.map(row=>({...row,position:row.position.clone()}));
    const sourceCore=source.filter(row=>row.role!=="pool");
    let best={radius:fitNativeEnvelope(sourceCore,translation,{fast:true}).radius,
      quaternion:new THREE.Quaternion(),valid:validateSpherePacking([...view.supplyPacking.items,...sourceCore],{tolerance:1e-7}).valid};
    for(let index=0;index<80;index++){
      const y=1-2*(index+.5)/80;const radial=Math.sqrt(1-y*y);
      const direction=new THREE.Vector3(Math.cos(index*2.399963229728653)*radial,y,Math.sin(index*2.399963229728653)*radial);
      if(direction.dot(forward)<-.1)continue;
      const quaternion=new THREE.Quaternion().setFromUnitVectors(forward,direction);
      const trial=source.map(row=>({...row,position:row.position.clone().sub(pivot).applyQuaternion(quaternion).add(pivot)}));
      const core=trial.filter(row=>row.role!=="pool");
      const centre=translation.clone().sub(pivot).applyQuaternion(quaternion).add(pivot);
      const radius=fitNativeEnvelope(core,centre,{fast:true}).radius;
      if(best.valid&&radius>=best.radius-1e-7)continue;
      if(!validateSpherePacking([...view.supplyPacking.items,...core],{tolerance:1e-7}).valid)continue;
      best={radius,quaternion,valid:true};
    }
    packing.items.forEach(row=>row.position.sub(pivot).applyQuaternion(best.quaternion).add(pivot));
    translation.sub(pivot).applyQuaternion(best.quaternion).add(pivot);
    packing.stats.overlapPoseOptimized=true;
  }
  const positioningRows=[...packing.items,...[...singleShared.values()].map(({row})=>({...row,
    position:migrationRow?.position||translation,radius:migrationRow?.radius||0}))];
  for (const zkRow of positioningRows) {
    if (zkRow.role !== "holder" || !sharedAddresses.has(addressKey(zkRow.address))) continue;
    const single=singleShared.get(addressKey(zkRow.address));
    const hit = single?.hit||cultHolderHit(view, zkRow.address);
    const cultRow = single?.cultRow||view.supplyPacking.items.find((row) => addressKey(row.address) === addressKey(zkRow.address));
    const recipient = walletDefinition(zkRow.address, CONFIG.v3.wallets)?.migrationRecipient;
    if (!hit || !cultRow || (cultRow.requiredShellContact && !recipient)
      || ["burn", "pool", "treasury", "unicrypt-claim"].includes(cultRow.role)) continue;
    const position = vector(cultRow.requiredShellContact ? cultRow.position : approachSharedHolder(cultRow, view.supplyPacking.items, {
      center: cultLayout.center, radius: cultLayout.shellRadius, target: zkRow,
      obstacles: packing.items.filter((row) => row.role !== "reserve")
    }));
    cultRow.sharedApproachBefore = { ...cultRow.position };
    moveCultHolder(cultRow,hit,position);
    if (recipient) {
      const directions = [translation.clone().sub(position).normalize(), position.clone().sub(cultLayout.center).normalize()];
      for (let index = 0; index < 256; index += 1) {
        const y = 1 - 2 * (index + 0.5) / 256;
        const radial = Math.sqrt(1 - y * y);
        directions.push(new THREE.Vector3(Math.cos(index * 2.399963229728653) * radial, y,
          Math.sin(index * 2.399963229728653) * radial));
      }
      const obstacles = [...view.supplyPacking.items.filter((row) => row !== cultRow),
        ...packing.items.filter((row) => row !== zkRow && row.role !== "reserve")];
      const touching = directions.map((direction) => position.clone().addScaledVector(direction, cultRow.radius + zkRow.radius))
        .find((candidate) => obstacles.every((row) => candidate.distanceTo(vector(row.position)) >= zkRow.radius + row.radius - 1e-7));
      if (touching) {
        zkRow.position.copy(touching);
        zkRow.requiredShellContact = false;
      }
    }
  }
  // Fit native zkFOL and shared holders. The two CULT-side migration links
  // remain visually linked, but do not enlarge the violet supply envelope.
  const pool = packing.items.find((row) => row.role === "pool");
  const poolWethRadius = info.pool?.wethAmount > 0
    ? valueScale && data.market.ethUsd > 0
      ? 7.6 * Math.cbrt(info.pool.wethAmount * data.market.ethUsd / cultValue)
      : radiusFor(info.pool.tokenAmount)
    : 0;
  const nativeCore = packing.items.filter((row) => row !== pool);
  const recipientAddress = CONFIG.v3.wallets.find((wallet) => wallet.migrationRecipient)?.address;
  const recipientCult = view.supplyPacking.items.find((row) => addressKey(row.address) === recipientAddress);
  const cultLinks = [cultMigration, recipientCult].filter(Boolean);
  const mergedReferences=[...singleShared.values()].map(({cultRow})=>cultRow);
  let boundaryEnclosure=null;
  // Fit the native body first. Shared holders must find free boundary slots
  // inside both communities, rather than dictate an oversized violet hull.
  if (mergedReferences.length) {
    const fallback=fitNativeEnvelope([...nativeCore,...mergedReferences],translation);
    const nativeEnvelope=fitNativeEnvelope(packing.items,translation);
    const sharedIds=new Set(mergedReferences.map(row=>row.id));
    const cultCollides=createSphereCollisionQuery(view.supplyPacking.items.filter(row=>!sharedIds.has(row.id)),1e-7);
    const pivot = migrationRow?.position.clone()||vector(nativeEnvelope.center);
    const recipientZk = nativeCore.find(row => walletDefinition(row.address, CONFIG.v3.wallets)?.migrationRecipient);
    const moving = packing.items.filter(row => row !== recipientZk);
    const forward=vector(nativeEnvelope.center).sub(pivot);
    if(forward.lengthSq()<1e-12)forward.set(1,0,0);
    forward.normalize();
    const rotations=[new THREE.Quaternion()];
    const directionCount=Math.max(48,Math.min(512,Math.floor(200000/Math.max(1,nativeCore.length))));
    for (let index = 0; index < directionCount; index += 1) {
      const y = 1 - 2 * (index + .5) / directionCount;
      const radial = Math.sqrt(1 - y * y);
      const direction = new THREE.Vector3(Math.cos(index * 2.399963229728653) * radial, y,
        Math.sin(index * 2.399963229728653) * radial);
      const turn=new THREE.Quaternion().setFromUnitVectors(forward,direction);
      // The roll also matters: it lets the large native holders pass around
      // CULT-side obstacles while the migration contact stays fixed.
      for(let roll=0;roll<8;roll++)rotations.push(new THREE.Quaternion()
        .setFromAxisAngle(direction,roll*Math.PI/4).multiply(turn));
    }
    let best=null;
    const search={tried:0,clear:0,intersecting:0};
    const fallbackPoses=[];
    const makeTrial=quaternion=>moving.map(row=>({...row,
      position:row.position.clone().sub(pivot).applyQuaternion(quaternion).add(pivot)}));
    const largestShared=Math.max(...mergedReferences.map(row=>row.radius));
    const makePlan=(nativeTrial,enclosure)=>{
      const nativeCollides=createSphereCollisionQuery(nativeTrial,1e-7);
      return placeSharedOnBoundary(mergedReferences,{
        cult:{center:cultLayout.center,radius:cultLayout.shellRadius},zkfol:enclosure,
        isClear:(position,r)=>!cultCollides(position,r)&&!nativeCollides(position,r)
      });
    };
    for(const quaternion of rotations){
      search.tried+=1;
      const trial=makeTrial(quaternion);
      const nativeTrial=[...trial,...(recipientZk?[recipientZk]:[])];
      const center=vector(nativeEnvelope.center).sub(pivot).applyQuaternion(quaternion).add(pivot);
      const fitted=recipientZk?fitNativeEnvelope(nativeTrial,center):{center,radius:nativeEnvelope.radius};
      const radius=Math.max(fitted.radius,largestShared);
      if(radius>fallback.radius+1e-7)continue;
      const between=vector(fitted.center).distanceTo(cultLayout.center);
      if(between>cultLayout.shellRadius+fallback.radius-2*largestShared+1e-7)continue;
      fallbackPoses.push({quaternion,enclosure:{center:fitted.center,radius},between});
      if(between>cultLayout.shellRadius+radius-2*largestShared+1e-7)continue;
      search.intersecting+=1;
      if(nativeTrial.some(row=>cultCollides(row.position,row.radius)))continue;
      if(recipientZk&&!validateSpherePacking(nativeTrial,{tolerance:1e-7}).valid)continue;
      const trialPool=nativeTrial.find(row=>row.role==="pool");
      if(trialPool&&poolWethRadius>0&&!poolReservePlacement({center:fitted.center,token:trialPool,
        reserveRadius:poolWethRadius,otherReserve:cultLayout.poolExterior}).clear)continue;
      search.clear+=1;
      const enclosure={center:fitted.center,radius};
      const plan=makePlan(nativeTrial,enclosure);
      if(plan){best={trial,plan,enclosure};break;}
    }
    // If the native radius has no valid joint slots, contract the previously
    // valid envelope toward it. Never enlarge beyond the existing layout.
    if(!best)for(const pose of fallbackPoses.sort((a,b)=>a.between-b.between).slice(0,32)){
      const trial=makeTrial(pose.quaternion);
      const nativeTrial=[...trial,...(recipientZk?[recipientZk]:[])];
      if(nativeTrial.some(row=>cultCollides(row.position,row.radius)))continue;
      if(recipientZk&&!validateSpherePacking(nativeTrial,{tolerance:1e-7}).valid)continue;
      let upper=best?.enclosure.radius??fallback.radius;
      let lower=pose.enclosure.radius;
      let plan=makePlan(nativeTrial,{center:pose.enclosure.center,radius:upper});
      if(!plan)continue;
      for(let iteration=0;iteration<12&&upper-lower>1e-5;iteration++){
        const radius=(lower+upper)*.5;
        const candidate=makePlan(nativeTrial,{center:pose.enclosure.center,radius});
        if(candidate){upper=radius;plan=candidate;}else lower=radius;
      }
      best={trial,plan,enclosure:{center:pose.enclosure.center,radius:upper}};
    }
    if(best){
      const nativePositions=new Map(best.trial.map(row=>[row.id,row.position]));
      moving.forEach(row=>row.position.copy(nativePositions.get(row.id)));
      const sharedPositions=new Map(best.plan.map(row=>[row.id,row.position]));
      for(const {cultRow,hit}of singleShared.values())moveCultHolder(cultRow,hit,sharedPositions.get(cultRow.id));
      boundaryEnclosure=best.enclosure;
    }
    packing.stats.overlapEnvelopeBeforeRefine=fallback.radius;
    packing.stats.overlapEnvelopeAfterRefine=best?.enclosure.radius??fallback.radius;
    packing.stats.sharedBoundaryCompactUsed=Boolean(best);
    packing.stats.sharedBoundarySearch=search;
    packing.stats.nativeCoreRadiusWithoutShared=nativeEnvelope.radius;
  }
  const envelopeCore = zkfolEnvelopeItems(nativeCore.length ? nativeCore : packing.items, mergedReferences, cultLinks);
  const enclosure = boundaryEnclosure||fitNativeEnvelope(envelopeCore, translation);
  translation = vector(enclosure.center);
  shellRadius = Math.max(enclosure.radius, pool?.radius || 0);
  const compactCoreRadius = shellRadius;
  if (pool && nativeCore.length) {
      const preferred = pool.position.clone().sub(translation).normalize();
      const directions = [preferred];
      for (let index = 0; index < 256; index += 1) {
        const y = 1 - 2 * (index + 0.5) / 256;
        const radial = Math.sqrt(1 - y * y);
        directions.push(new THREE.Vector3(Math.cos(index * 2.399963229728653) * radial, y,
          Math.sin(index * 2.399963229728653) * radial));
      }
      let candidate;
      let previousTrialRadius = compactCoreRadius;
      const poolObstacles = [...envelopeCore, ...view.supplyPacking.items].sort((a,b) => b.radius-a.radius);
      const reserveAt = (position) => poolReservePlacement({ center:translation,
        token:{position,radius:pool.radius}, reserveRadius:poolWethRadius, otherReserve:cultLayout.poolExterior });
      const slotAt = (radius) => directions.map((direction) => translation.clone().addScaledVector(direction, radius - pool.radius))
        .find((position) => (!(poolWethRadius > 0) || reserveAt(position).clear)
          && poolObstacles.every((row) => position.distanceTo(vector(row.position)) >= pool.radius + row.radius - 1e-7));
      // At most two pool radii beyond the fitted core always leaves a free
      // boundary slot. Usually the native core already has enough room.
      for (let step = 0; step <= 32 && !candidate; step += 1) {
        const trialRadius = compactCoreRadius + step * pool.radius / 16;
        candidate = slotAt(trialRadius);
        if (candidate) {
          shellRadius = trialRadius;
          // The coarse scan only brackets a feasible boundary. Contract away
          // its step-size padding while preserving a verified tangent slot.
          let lower = previousTrialRadius;
          for (let iteration = 0; iteration < 20 && shellRadius - lower > 1e-7; iteration += 1) {
            const middle = (lower + shellRadius) * .5;
            const tighter = slotAt(middle);
            if (tighter) { shellRadius = middle; candidate = tighter; }
            else lower = middle;
          }
        } else previousTrialRadius = trialRadius;
      }
      if (!candidate) throw new Error("No clear zkFOL pool boundary position");
      pool.position.copy(candidate);
  }
  if (migrationRow) migrationRow.requiredShellContact = false;
  if(boundaryEnclosure&&mergedReferences.length&&shellRadius>boundaryEnclosure.radius+1e-6){
    const ids=new Set(mergedReferences.map(row=>row.id));
    const cultCollides=createSphereCollisionQuery(view.supplyPacking.items.filter(row=>!ids.has(row.id)),1e-7);
    const nativeCollides=createSphereCollisionQuery(packing.items,1e-7);
    const plan=placeSharedOnBoundary(mergedReferences,{cult:{center:cultLayout.center,radius:cultLayout.shellRadius},
      zkfol:{center:translation,radius:shellRadius},isClear:(p,r)=>!cultCollides(p,r)&&!nativeCollides(p,r)});
    if(plan){const positions=new Map(plan.map(row=>[row.id,row.position]));
      for(const {cultRow,hit}of singleShared.values())moveCultHolder(cultRow,hit,positions.get(cultRow.id));}
  }
  packing.stats.nativeEnvelopeOnly = true;
  packing.stats.nativeEnvelopeCount = packing.items.length;
  packing.stats.migrationBridgeReferenceCount = 0;
  packing.stats.migrationCultLinkCount = cultLinks.length;
  packing.stats.envelopeContributorIds = zkfolEnvelopeItems(packing.items, mergedReferences, cultLinks).map(item=>item.id);
  packing.stats.mergedHolderCount = mergedReferences.length;
  packing.stats.sharedBoundaryTargetCount=mergedReferences.length;
  packing.stats.sharedBoundaryDockedCount=mergedReferences.filter(row=>Math.abs(vector(row.position).distanceTo(translation)+row.radius-shellRadius)<1e-5).length;
  packing.stats.nativeCoreRadius = compactCoreRadius;
  packing.stats.poolHullPadding = shellRadius-compactCoreRadius;
  packing.stats.enclosureContractionPolicy = "cult-shared";
  packing.stats.nativeShellRadiusBeforeFit = packing.radius;
  packing.center = { x: translation.x, y: translation.y, z: translation.z };
  packing.radius = shellRadius;
  const shell = view.addShell({
    id: "zkfol-supply", center: translation, radius: shellRadius, color: VIOLET,
    opacity: 0.13, selection: zkfolOverview(data, model), parent: group
  });
  shell.userData.focusGroups = ["zkfol"];
  const shared = new Map([...singleShared].map(([key,{hit}])=>[key,{...cultVisualForHit(hit),single:true}]));
  const referenceBalances = (address) => info.wallets.find((row) => addressKey(row.address) === addressKey(address));
  const selectionFor = (atom) => {
    const balances = balancesAt(atom.address);
    const tracked = atom.address ? referenceBalances(atom.address) : null;
    return {
      space: "zkfol", kind: atom.role === "reserve" ? "cluster" : "wallet", kicker: atom.role === "burn" ? "zkFOL BURN" : atom.role === "reserve" ? "UNINDEXED SUPPLY" : "zkFOL HOLDER",
      title: atom.label, address: atom.address || undefined,
      description: atom.role === "reserve"
        ? "The difference between the verified supply and loaded balances. This is not an identified wallet."
        : atom.dock ? "This wallet is docked outside the zkFOL shell. Its zkFOL balance is included once in the total supply."
          : "A zkFOL holder inside the conserved token supply.",
      tokenAmount: atom.amount, tokenSymbol: "zkFOL", valueUsd: atom.amount * info.unitUsd,
      metrics: [
        ...(atom.roles.length ? [["Wallet roles", atom.roles.join(" · ")]] : []),
        ...(excludesCultTestBalance(atom.address, CONFIG.v3) ? [["CULT test balance", "Excluded"]] : []),
        ...(balances.cult > 0 ? [["Also holds CULT", { amount: balances.cult, symbol: "CULT" }]] : []),
        ...(balances.dcult > 0 ? [["Also holds dCULT", { amount: balances.dcult, symbol: "dCULT" }]] : []),
        ...(tracked?.assets || []).filter((asset) => !["CULT", "zkFOL"].includes(asset.symbol))
          .map((asset) => [asset.symbol, { amount: asset.amount, symbol: asset.symbol }]),
        ["Accounting", atom.verified ? "On-chain / conserved" : "Indexed / conserved"],
        ...(tracked && !tracked.assetsComplete ? [["Other balances", "Partially available"]] : [])
      ]
    };
  };
  const visuals = new Map();
  const selections = new Map();
  const batches = new Map();
  const addRow = (row, position) => {
    const selection = selectionFor(row);
    const groups = ["zkfol", ...(row.role === "burn" ? ["zkfol-burn"] : []),
      ...(row.role === "pool" ? ["zkfol-pool"] : []),
      ...(row.role === "migration" || walletDefinition(row.address, CONFIG.v3.wallets)?.migrationRecipient ? ["migration"] : []),
      ...(row.roles.length && row.role !== "migration" ? ["team"] : [])];
    const color = row.role === "burn" ? ASH : VIOLET;
    const visual = { position: position.clone(), radius: row.radius, color };
    visuals.set(addressKey(row.address) || row.id, visual);
    selections.set(addressKey(row.address) || row.id, selection);
    registerGroups(view, groups, position);
    if (row.surfacePriority > 0 || row.role === "reserve" || row.dock || row.radius >= shellRadius * 0.047 || row.roles.length) {
      const mesh = addSphere(view, group, position, row.radius, color, selection, groups, 28);
      if (row.role === "burn") {
        mesh.material.opacity = 0.34;
        mesh.material.transparent = true;
        mesh.material.depthWrite = false;
        mesh.material.emissiveIntensity = 0.045;
        mesh.renderOrder = 2;
        mesh.userData.keepTransparency = true;
        const rim = view.addShell({ center: position, radius: row.radius * 1.002,
          color: ASH, opacity: 0.58, parent: group });
        rim.userData.focusGroups = groups;
        rim.userData.keepTransparency = true;
      }
      if (row.role === "reserve") {
        mesh.material.opacity = 0.06;
        mesh.material.transparent = true;
        mesh.material.depthWrite = false;
        mesh.material.emissiveIntensity = 0.025;
        mesh.userData.keepTransparency = true;
      }
      if (row.roles.length) addShimmer(view, group, position, row.radius, groups);
      visual.mesh = mesh;
    } else {
      const key = groups.slice().sort().join(":");
      if (!batches.has(key)) batches.set(key, { groups, color, rows: [] });
      batches.get(key).rows.push({ row, position, selection });
    }
    if (row.address && !["burn", "pool"].includes(row.role) && sharedAddresses.has(addressKey(row.address))) shared.set(addressKey(row.address), visual);
    return visual;
  };
  packing.items.forEach((row) => addRow(row, row.position));
  let externalExtent = shellRadius;
  const docked = rows.filter((row) => row.dock&&!singleShared.has(addressKey(row.address)));
  const dockedRows = [];
  const poolRow = packing.items.find((row) => row.role === "pool");
  let poolExterior = null;
  if (poolRow && info.pool?.wethAmount > 0) {
    const reserve = poolReservePlacement({ center:translation, token:poolRow,
      reserveRadius:poolWethRadius, otherReserve:cultLayout.poolExterior });
    if (!reserve.clear) throw new Error("LP ETH reserves must keep a positive surface gap");
    poolExterior = { position:vector(reserve.position), radius:reserve.radius };
    packing.stats.poolWethSurfaceGap = reserve.surfaceGap;
    packing.stats.poolWethMinimumGap = reserve.minimumGap;
  }
  const dockPosition = (radius, detached = false) => vector(dockOutsideCommunity({
    center: translation, shellRadius: shellRadius + (detached ? detachedMargin(shellRadius) : 0), radius, awayFrom: cultLayout.center,
    obstacles: [
      { position: cultLayout.center, radius: cultLayout.shellRadius },
      ...(poolExterior ? [poolExterior] : []), ...dockedRows
    ]
  }).position);
  const referenceRows = info.wallets.filter((wallet) => walletDefinition(wallet.address, CONFIG.v3.wallets)?.externalReference
    && !cultHolderHit(view, wallet.address)
    && !visuals.has(addressKey(wallet.address))
    && !docked.some((row) => addressKey(row.address) === addressKey(wallet.address)))
    .map((wallet) => {
      const assets = (wallet.assets || []).filter((asset) => asset.symbol !== "CULT"
        || !excludesCultTestBalance(wallet.address, CONFIG.v3));
      const valueUsd = assets.reduce((sum, asset) => sum + Number(asset.valueUsd || 0), 0);
      return { wallet, assets, valueUsd, radius: valueScale && valueUsd > 0 ? 7.6 * Math.cbrt(valueUsd / cultValue) : 0.12 };
    });
  const dockPositions = new Map();
  const exteriorRows = [
    ...docked.map((row) => ({ address: row.address, radius: row.radius })),
    ...referenceRows.map((row) => ({ address: row.wallet.address, radius: row.radius,
      detached: Boolean(walletDefinition(row.wallet.address, CONFIG.v3.wallets)?.taxRecipient) }))
  ].sort((first, second) => second.radius - first.radius || addressKey(first.address).localeCompare(addressKey(second.address)));
  for (const row of exteriorRows) {
    const position = dockPosition(row.radius, row.detached);
    dockPositions.set(addressKey(row.address), position);
    dockedRows.push({ position, radius: row.radius });
  }
  docked.forEach((row) => {
    const position = dockPositions.get(addressKey(row.address));
    addRow(row, position);
    externalExtent = Math.max(externalExtent, position.distanceTo(translation) + row.radius);
  });
  for (const { groups, color, rows: batch } of batches.values()) {
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), material(color), batch.length);
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    batch.forEach(({ row, position }, index) => {
      matrix.compose(position, new THREE.Quaternion(), scale.setScalar(row.radius));
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.userData.instanceSelections = batch.map((row) => row.selection);
    mesh.userData.instanceVisuals = batch.map(({ row, position }) => ({ position: position.clone(), radius: row.radius }));
    mesh.userData.instanceColor = color;
    mesh.userData.focusGroups = groups;
    mesh.userData.disableFastFocus = true;
    view.interactive.push(mesh);
    view.instancePickTargets.push(mesh);
    group.add(mesh);
  }
  if (poolRow && poolExterior) {
    const tokenVisual = visuals.get(CONFIG.v3.pool);
    const wethRadius = poolExterior.radius;
    const position = poolExterior.position;
    const poolSelection = {
      space: "zkfol", kind: "wallet", kicker: "UNISWAP V2 POOL", title: "zkFOL / WETH", address: CONFIG.v3.pool,
      description: "The zkFOL reserve is included inside the zkFOL supply; the WETH reserve is outside. Both halves are selected together.",
      valueUsd: info.pool.tokenAmount * info.unitUsd + info.pool.wethAmount * data.market.ethUsd,
      metrics: [["zkFOL reserve", { amount: info.pool.tokenAmount, symbol: "zkFOL" }], ["WETH reserve", { amount: info.pool.wethAmount, symbol: "WETH" }]]
    };
    const wethMesh = addSphere(view, group, position, wethRadius, WETH, poolSelection, ["zkfol", "zkfol-pool"], 32);
    const pair = [tokenVisual, { position, radius: wethRadius, color: WETH }];
    tokenVisual.mesh.userData.selection = poolSelection;
    tokenVisual.mesh.userData.selectionGroupVisuals = pair;
    wethMesh.userData.selectionGroupVisuals = pair;
    externalExtent = Math.max(externalExtent, position.distanceTo(translation) + wethRadius);
  }
  // Team assets other than zkFOL are references. CULT stays in its original
  // ledger and never becomes a second counted amount in these external balls.
  for (const { wallet, assets, valueUsd, radius } of referenceRows) {
    const position = dockPositions.get(addressKey(wallet.address));
    const taxRecipient = Boolean(walletDefinition(wallet.address, CONFIG.v3.wallets)?.taxRecipient);
    const groups = taxRecipient ? ["team", "tax-recipient"] : ["zkfol", "team"];
    const selection = {
      space: "zkfol", kind: taxRecipient ? "tax-reference" : "role-reference",
      kicker: taxRecipient ? "TEAM WALLET · LP TAX RECIPIENT" : "TEAM WALLET", title: wallet.label,
      address: wallet.address, valueUsd,
      description: taxRecipient
        ? "Recipient of the 4% tax from the zkFOL / WETH pool. These current wallet balances are outside the zkFOL sphere and excluded from its total value. They are shown separately from cumulative migration outflows."
        : excludesCultTestBalance(wallet.address, CONFIG.v3)
        ? "An external reference to this tracked wallet. Its CULT test balance is excluded from the map and valuation."
        : "An external reference to this tracked wallet. CULT held here remains counted only inside the CULT sphere.",
      metrics: [["Wallet roles", wallet.roles.join(" · ")],
        ...(excludesCultTestBalance(wallet.address, CONFIG.v3) ? [["CULT test balance", "Excluded"]] : []),
        ...assets.map((asset) => [asset.symbol, { amount: asset.amount, symbol: asset.symbol }]),
        ...(!assets.length ? [["Current tracked assets", wallet.assetsComplete ? "No positive balance" : "Unavailable"]] : []),
        ["Accounting", taxRecipient ? "External · excluded from zkFOL value" : "Reference · no added token supply"],
        ...(valueUsd <= 0 ? [["Display", "Role marker · not value-scaled"]] : []),
        ...(!wallet.assetsComplete ? [["Balances", "Partially available"]] : []),
        ...(wallet.roles.includes("Outflow tracking") ? [["Historical outflow", "Analysis pending"]] : [])]
    };
    const referenceMesh = addSphere(view, group, position, radius, taxRecipient ? OUTFLOW : VIOLET, selection, groups);
    referenceMesh.userData.independentRoleReference = taxRecipient;
    if (!(valueUsd > 0)) { referenceMesh.material.wireframe = true; referenceMesh.material.opacity = 0.55; referenceMesh.material.transparent = true; }
    if (!taxRecipient) addShimmer(view, group, position, radius, groups);
    if (taxRecipient) {
      const source = visuals.get(CONFIG.v3.pool);
      if (source) {
        const direction = position.clone().sub(source.position).normalize();
        externalExtent = Math.max(externalExtent, addFlowConnection(group,
          source.position.clone().addScaledVector(direction, source.radius),
          position.clone().addScaledVector(direction, -radius), {
            origin: translation, groups, selections: [selection], kind: "lp-tax"
          }));
      }
    }
    registerGroups(view, ["team"], position);
    externalExtent = Math.max(externalExtent, position.distanceTo(translation) + radius);
  }
  // A target is a map annotation, not a valuation of an unrelated wallet.
  if (CONFIG.v3.flowTarget && !data.outflow) {
    const radius = Math.min(0.16, Math.max(0.08, shellRadius * 0.025));
    const position = dockPosition(radius);
    const selection = { space: "zkfol", kind: "flow-target", kicker: "FLOW-TRACING TARGET",
      title: "Migration flow target", address: CONFIG.v3.flowTarget,
      description: "Address retained for later migration-flow tracing. This marker has no value-scaled volume.",
      metrics: [["Migration outflow", "Not yet attributed"], ["Display", "Target marker only"]] };
    const marker = addSphere(view, group, position, radius, SHIMMER, selection, ["zkfol", "flow-target"], 12);
    marker.material.wireframe = true;
    marker.material.transparent = true;
    marker.material.opacity = 0.65;
    marker.userData.markerOnly = true;
    marker.userData.keepTransparency = true;
    externalExtent = Math.max(externalExtent, position.distanceTo(translation) + radius);
  }
  // Associate the two physical token amounts of one address with one card.
  for (const [key, zkVisual] of shared) {
    const cultHit = singleShared.get(key)?.hit||cultHolderHit(view, key);
    if (!cultHit) continue;
    const cultVisual = cultVisualForHit(cultHit);
    const balances = balancesAt(key);
    const definition = walletDefinition(key, CONFIG.v3.wallets);
    const trackedWallet = referenceBalances(key);
    const otherAssets = (trackedWallet?.assets || []).filter((asset) => !["CULT", "zkFOL"].includes(asset.symbol));
    const migration = key === CONFIG.v3.migration;
    const migrationRecipient = Boolean(definition?.migrationRecipient);
    const oldSelection = view.selectionForHit(cultHit);
    const selection = {
      ...oldSelection, space: migration ? "migration" : "cult", kind: "wallet", address: key,
      title: definition?.label || oldSelection.title,
      kicker: migration ? "MIGRATION · CULT × zkFOL" : migrationRecipient ? "MIGRATION RECIPIENT · CULT × zkFOL" : "SHARED HOLDER · CULT × zkFOL",
      description: migration ? "Two connected token bubbles for one migration contract. Each balance is included once in its own token supply."
        : migrationRecipient ? "The receiving wallet's CULT and zkFOL remain separate token bubbles. Its full CULT balance stays on the CULT side, separately visible from zkFOL."
          : "One shared wallet in the overlap between CULT and zkFOL. Its size follows the combined token value; its colour follows the higher-value asset.",
      tokenAmount: undefined,
      valueUsd: (balances.cult + balances.dcult) * data.market.cultUsd + balances.zkfol * info.unitUsd,
      metrics: [
        ["CULT", { amount: balances.cult, symbol: "CULT" }],
        ...(balances.dcult > 0 ? [["dCULT", { amount: balances.dcult, symbol: "dCULT" }]] : []),
        ["zkFOL", { amount: balances.zkfol, symbol: "zkFOL" }],
        ...(zkVisual.single ? [["Primary asset",singleShared.get(key).cultRow.sharedPrimary==="zkfol"?"zkFOL":singleShared.get(key).cultRow.sharedPrimary==="dcult"?"dCULT":"CULT"]] : []),
        ...(definition?.roles.length ? [["Wallet roles", definition.roles.join(" · ")]] : []),
        ...otherAssets.map((asset) => [asset.symbol, { amount: asset.amount, symbol: asset.symbol }]),
        ...(trackedWallet && !trackedWallet.assetsComplete ? [["Other balances", "Partially available"]] : []),
        ...oldSelection.metrics.filter(([label]) => ["Filter labels", "UNCX status", "Remaining in UNCX", "Withdrawable now"].includes(label)),
        ["Accounting", "One balance per token supply"]
      ]
    };
    const cultColor = cultHit.object.userData.selectionColor || cultHit.object.userData.instanceColor || cultVisual.color || 0xff5252;
    const pair = [{ ...cultVisual, color: cultColor }, ...(zkVisual.single?[]:[zkVisual])];
    if(zkVisual.single)(view.mergedWalletHits ||= new Map()).set(key,cultHit);
    const linkedGroups = migration || migrationRecipient ? ["migration", ...(migrationRecipient ? ["team"] : [])]
      : ["shared-v3", ...(definition ? ["team"] : [])];
    if (Number.isInteger(cultHit.instanceId)) {
      cultHit.object.userData.instanceSelections[cultHit.instanceId] = selection;
      (cultHit.object.userData.instanceGroupVisuals ||= {})[cultHit.instanceId] = pair;
    } else {
      cultHit.object.userData.selection = selection;
      cultHit.object.userData.selectionGroupVisuals = pair;
      cultHit.object.userData.focusGroups.push(...linkedGroups);
      cultHit.object.userData.disableFastFocus = true;
    }
    if (!zkVisual.single&&zkVisual.mesh) {
      zkVisual.mesh.userData.selection = selection;
      zkVisual.mesh.userData.selectionGroupVisuals = pair;
      zkVisual.mesh.userData.focusGroups.push(...linkedGroups);
    } else if (!zkVisual.single) {
      for (const batch of group.children.filter((child) => child.isInstancedMesh)) {
        const index = batch.userData.instanceSelections.findIndex((entry) => addressKey(entry.address) === key);
        if (index < 0) continue;
        batch.userData.instanceSelections[index] = selection;
        (batch.userData.instanceGroupVisuals ||= {})[index] = pair;
      }
    }
    if (migration || migrationRecipient) {
      addShimmer(view, view.supplyGroup, cultVisual.position, cultVisual.radius, ["migration", "cult-space"]);
      view.groupFocusAnchors.set("migration", cultVisual.position.clone().lerp(zkVisual.position, 0.5));
    } else if (definition?.roles.length) {
      addShimmer(view, view.supplyGroup, cultVisual.position, cultVisual.radius, linkedGroups);
      registerGroups(view, ["shared-v3"], cultVisual.position);
    }
  }
  for (const definition of CONFIG.v3.wallets.filter((wallet) => !wallet.migration)) {
    const hit = cultHolderHit(view, definition.address);
    if (!hit) continue;
    const visual = Number.isInteger(hit.instanceId) ? hit.object.userData.instanceVisuals[hit.instanceId]
      : { position: hit.object.position, radius: hit.object.scale.x };
    addShimmer(view, view.supplyGroup, visual.position, visual.radius, ["cult-space", "team"]);
  }
  const devAllocations=new Set(CONFIG.holderFilters.devAllocation.addresses.map(addressKey));
  for(const object of view.interactive){
    if(object.parent!==view.supplyGroup)continue;
    if(object.isInstancedMesh){
      (object.userData.instanceSelections||[]).forEach((selection,index)=>{
        if(!devAllocations.has(addressKey(selection.address)))return;
        const visual=object.userData.instanceVisuals[index];
        addShimmer(view,view.supplyGroup,visual.position,visual.radius,["cult-space","devAllocation"]);
      });
    }else if(devAllocations.has(addressKey(object.userData.selection?.address))){
      addShimmer(view,view.supplyGroup,object.position,object.scale.x,["cult-space","devAllocation"]);
    }
  }
  if(data.outflow){
    const flowLayout=addMigrationOutflow(view,data,{group,center:translation,shellRadius,cultLayout,
      obstacles:[...(poolExterior?[poolExterior]:[]),...(cultLayout.poolExterior?[cultLayout.poolExterior]:[]),...dockedRows]});
    externalExtent=Math.max(externalExtent,flowLayout.extent);
  }
  const offset = translation.clone().sub(cultLayout.center);
  const distance = offset.length();
  const combinedRadius = Math.max(cultLayout.radius, externalExtent, (distance + cultLayout.radius + externalExtent) / 2);
  const combinedCenter = cultLayout.center.clone();
  if (distance > 1e-9) combinedCenter.addScaledVector(offset, (combinedRadius - cultLayout.radius) / distance);
  view.groupFocusAnchors.set("zkfol", translation.clone());
  view.zkfolModel = model;
  view.zkfolPacking = packing;
  return { center: combinedCenter, radius: combinedRadius + 0.25, shellCenter: translation, shellRadius };
}

function addMigrationOutflow(view,data,{group,center,shellRadius,cultLayout,obstacles}){
  const flow=data.outflow,color=OUTFLOW;
  const cultValue=Number(data.tokens.cult.totalSupply)*Number(data.market.cultUsd);
  const scaled=flow.valueUsd>0&&cultValue>0;
  const radius=scaled?7.6*Math.cbrt(flow.valueUsd/cultValue):.13;
  const margin=detachedMargin(shellRadius);
  const position=vector(dockOutsideCommunity({center,shellRadius:shellRadius+margin,radius,awayFrom:cultLayout.center,
    obstacles:[{position:cultLayout.center,radius:cultLayout.shellRadius},...obstacles]}).position);
  const groups=["outflow"],metrics=[
    ...flow.totals.map(asset=>[asset.symbol,{amount:asset.amount,symbol:asset.symbol}]),
    ["History",!flow.available?"Unavailable":flow.retainedHistory?"Previous history retained":flow.complete?"Complete indexed history":"Partial history"],
    ["Scope","Realised ETH / WETH / stablecoin proceeds"],
    ["Internal transfers","Excluded"],
    ["LP deposits / swaps","Excluded from outflow"],
    ["Gas","Excluded from outflow"],
    ["Mixed funds","Unrelated funding spent first"],
    ["Valuation","Cumulative amounts × current prices"],
    ...(flow.review?.length?[["Awaiting classification",flow.review.length]]:[]),
    ...(!flow.valuationComplete&&flow.totals.length?[["Prices","Some assets unpriced"]]:[]),
    ["Recipients",flow.recipients.length],
    ["Through block",flow.blockTag||"Unavailable"]
  ];
  const selection={space:"zkfol",kind:"outflow-aggregate",kicker:"CUMULATIVE EXTERNAL OUTFLOW",title:"Migration / team outflow",
    description:"Historical payments to third parties from migration-derived proceeds. Forwarding after the first exit never adds volume. This is a history reference, excluded from both supply spheres; it does not show current recipient balances or assume future team decisions.",
    ...(flow.available?{valueUsd:flow.valueUsd}:{}),metrics,
    flowTransactions:flow.transactions,flowReview:flow.review||[],flowWarnings:flow.warnings||[],
    flowRecipients:flow.recipients,explorerUrl:`${CONFIG.network.explorer}${CONFIG.v3.migration}`};
  const mesh=addSphere(view,group,position,radius,color,selection,groups,32);
  mesh.material.opacity=scaled?.48:.5;mesh.material.transparent=true;mesh.material.depthWrite=false;
  mesh.material.wireframe=!scaled;mesh.userData.keepTransparency=true;mesh.userData.markerOnly=!scaled;
  registerGroups(view,groups,position);
  const rim=view.addShell({center:position,radius:radius*1.008,color,opacity:scaled?.23:.08,parent:group});
  rim.userData.focusGroups=groups;rim.userData.keepTransparency=true;
  const unitValues=new Map(flow.totals.map(asset=>[asset.id,asset.amount>0?asset.valueUsd/asset.amount:0]));
  const sourceValues=new Map();
  for(const transaction of flow.transactions){
    const address=addressKey(transaction.from);
    const valueUsd=Number(transaction.raw)/10**transaction.decimals*(unitValues.get(transaction.asset)||0);
    sourceValues.set(address,(sourceValues.get(address)||0)+valueUsd);
  }
  const maximumValueUsd=Math.max(0,...sourceValues.values(),...flow.recipients.map(recipient=>recipient.valueUsd));
  let extent=center.distanceTo(position)+radius;
  const link=(start,end,valueUsd,recipientSelection=null)=>{
    extent=Math.max(extent,addFlowConnection(group,start,end,{
      origin:recipientSelection?position:center,boundsCenter:center,groups,
      selections:recipientSelection?[selection,recipientSelection]:[selection],valueUsd,maximumValueUsd
    }));
  };
  for(const [address,valueUsd]of sourceValues){
    const hit=cultHolderHit(view,address)||view.interactive.map(object=>({object}))
      .find(hit=>addressKey(hit.object.userData.selection?.address)===addressKey(address)&&hit.object.parent===group);
    if(!hit)continue;
    const source=cultVisualForHit(hit);
    const direction=position.clone().sub(source.position).normalize();
    link(source.position.clone().addScaledVector(direction,source.radius),position.clone().addScaledVector(direction,-radius),valueUsd);
  }
  const outward=position.clone().sub(center).normalize();
  const across=new THREE.Vector3().crossVectors(outward,Math.abs(outward.y)<.9?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0)).normalize();
  const up=new THREE.Vector3().crossVectors(across,outward);
  const targetDistance=radius+Math.max(.8,radius*.38);
  const targets=[];
  flow.recipients.forEach((recipient,index)=>{
    const angle=2*Math.PI*index/Math.max(1,flow.recipients.length);
    const direction=outward.clone().multiplyScalar(.5).addScaledVector(across,Math.cos(angle)*.75)
      .addScaledVector(up,Math.sin(angle)*.75).normalize();
    const target=position.clone().addScaledVector(direction,targetDistance);
    const targetSelection={space:"zkfol",kind:"flow-recipient",kicker:"OUTFLOW · FIRST EXTERNAL RECIPIENT",
      title:short(recipient.address),address:recipient.address,valueUsd:recipient.valueUsd,
      description:"Cumulative migration-derived payments received at the first exit from the tracked team area. The marker has fixed size; the total is represented only by the detached outflow bubble. Later forwarding does not change it.",
      metrics:recipient.totals.map(asset=>[asset.symbol,{amount:asset.amount,symbol:asset.symbol}]),flowTransactions:recipient.transactions};
    const marker=addSphere(view,group,target,.085,color,targetSelection,groups,12);
    marker.material.wireframe=true;marker.material.opacity=.48;marker.material.transparent=true;
    marker.userData.markerOnly=true;marker.userData.keepTransparency=true;
    targets.push(marker);
    link(position.clone().addScaledVector(direction,radius),target,recipient.valueUsd,targetSelection);
  });
  view.groupFocusAnchors.set("outflow",position.clone());
  view.outflowVisual={mesh,radius,position,selection,targets};
  return{extent:Math.max(extent,center.distanceTo(position)+targetDistance+.1)};
}

