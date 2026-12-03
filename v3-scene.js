import * as THREE from "three";
import { CONFIG } from "./config.js?v=20261129-space-provenance";
import { packZkfolWallets } from "./v3-packing.js?v=20261129-space-provenance";
import { planFlowCircle, flowCirclePoint, flowCircleTangent, visibleFlowRanges } from "./flow-routing.js?v=20261129-space-provenance";
import { createSphereCollisionQuery } from "./supply-packing.js?v=20261129-space-provenance";
import { addressKey, buildZkfolSupply, fitNativeEnvelope, dockOutsideCommunity, walletDefinition, excludesCultTestBalance, poolReservePlacement, dockReferenceToHolder, isMigrationCultAnchor } from "./v3-model.js?v=20261201-separate-supplies";

const VIOLET = 0xa28aff;
const ASH = 0xa7adb0;
const WETH = 0xa8c7ff;
const OUTFLOW = 0xdba46c;
const SHIMMER = 0xffe4b8;
const detachedMargin = (shellRadius) => Math.max(4, shellRadius * .65);
const detachedPairGap = (shellRadius) => Math.max(3.5, shellRadius * .5);
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
const vector = (position) => new THREE.Vector3(position.x, position.y, position.z);
function placeOnOuterPole(center, direction, minimumDistance, radius, obstacles, preferred = direction) {
  const across=new THREE.Vector3().crossVectors(direction,Math.abs(direction.y)<.85?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0)).normalize();
  const up=new THREE.Vector3().crossVectors(across,direction),directions=[preferred,direction];
  for(const degrees of [15,25,35,45,55])for(let index=0;index<32;index++){
    const angle=degrees*Math.PI/180,phase=index*Math.PI*2/32;
    directions.push(direction.clone().multiplyScalar(Math.cos(angle))
      .addScaledVector(across,Math.sin(angle)*Math.cos(phase)).addScaledVector(up,Math.sin(angle)*Math.sin(phase)));
  }
  // Keep the reference at the same detached level as the tax wallet, within
  // the outer polar cap. Only increase distance when that cap has no room.
  for(let step=0;step<=16;step++)for(const candidate of directions){
    const point=center.clone().addScaledVector(candidate,minimumDistance+step*Math.max(.2,radius*.15));
    if(obstacles.every(obstacle=>point.distanceTo(vector(obstacle.position))>=radius+obstacle.radius+.025))return point;
  }
  const blocked = obstacles.flatMap(obstacle => {
    const delta=vector(obstacle.position).sub(center),along=delta.dot(direction);
    const perpendicular=Math.max(0,delta.lengthSq()-along*along),reach=radius+obstacle.radius+.025;
    if(perpendicular>=reach*reach)return [];
    const half=Math.sqrt(reach*reach-perpendicular);
    return [[along-half,along+half]];
  }).sort((a,b)=>a[0]-b[0]);
  let distance=minimumDistance;
  for(const [start,end] of blocked)if(distance>=start&&distance<=end)distance=end+.025;
  return center.clone().addScaledVector(direction,distance);
}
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

function pulseTexture(view) {
  if (view.flowPulseTexture) return view.flowPulseTexture;
  const size = 32, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot((x + .5) / size * 2 - 1, (y + .5) / size * 2 - 1);
    const index = (y * size + x) * 4;
    pixels[index] = pixels[index + 1] = pixels[index + 2] = 255;
    pixels[index + 3] = Math.round(255 * Math.exp(-r * r * 8) * Math.max(0, 1 - r));
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  view.flowPulseTexture = texture;
  return texture;
}

class RoutedFlowCircle extends THREE.Curve {
  constructor(options) {
    super();
    this.type = "RoutedFlowCircle";
    this.plan = planFlowCircle(options);
  }

  getPoint(t, target = new THREE.Vector3()) {
    return target.copy(flowCirclePoint(this.plan, t));
  }

  getTangent(t, target = new THREE.Vector3()) {
    return target.copy(flowCircleTangent(this.plan, t));
  }
}

class VisibleFlowSection extends THREE.Curve {
  constructor(logicalCurve,start,end){
    super();this.logicalCurve=logicalCurve;this.plan=logicalCurve.plan;this.start=start;this.end=end;
  }
  getPoint(t,target=new THREE.Vector3()){return this.logicalCurve.getPoint(this.start+(this.end-this.start)*t,target);}
  getTangent(t,target=new THREE.Vector3()){return this.logicalCurve.getTangent(this.start+(this.end-this.start)*t,target);}
}

function clipFlowMaterial(material,sourceHull,targetHull){
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{
      flowSourceCentre:{value:vector(sourceHull.position)},flowSourceRadius:{value:sourceHull.radius},
      flowTargetCentre:{value:vector(targetHull.position)},flowTargetRadius:{value:targetHull.radius}
    });
    shader.vertexShader=shader.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vFlowPosition;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvFlowPosition=position;");
    shader.fragmentShader=shader.fragmentShader.replace("#include <common>",`#include <common>
      varying vec3 vFlowPosition;uniform vec3 flowSourceCentre;uniform float flowSourceRadius;
      uniform vec3 flowTargetCentre;uniform float flowTargetRadius;`)
      .replace("#include <clipping_planes_fragment>",`#include <clipping_planes_fragment>
        if(distance(vFlowPosition,flowSourceCentre)<flowSourceRadius
          ||distance(vFlowPosition,flowTargetCentre)<flowTargetRadius)discard;`);
  };
  return material;
}

function addFlowConnection(group, {
  view, sourceSphere, targetSphere, sourceEnvelope, envelopes, obstacles,
  boundsCenter, groups, selections = [], connectedSelections = [], connectedVisuals = [], route = null,
  kind = "outflow", valueUsd = null, maximumValueUsd = 0, color = OUTFLOW, compact = false, targetHull = targetSphere
}) {
  const reservedRoutes=(view.flowRoutes ||= []);
  const sphereKey=sphere=>[sphere.position.x,sphere.position.y,sphere.position.z,sphere.radius].map(value=>value.toFixed(7)).join(":");
  const sourceKey=sphereKey(sourceSphere),targetKey=sphereKey(targetSphere);
  const bundles=(view.flowBundles ||= new Map()),bundleKey=`${sourceKey}>${targetKey}`;
  const bundle=kind!=="lp-funding"?bundles.get(bundleKey):null;
  const curve = new RoutedFlowCircle({ source: sourceSphere, target: targetSphere,
    sourceEnvelope, routingEnvelope: envelopes.find(row=>row.name==="zkFOL"),
    avoidEnvelope: envelopes.find(row=>row.name==="CULT"), envelopes, obstacles, reservedRoutes, compact,
    bundleRoute:bundle?.route,bundleLane:bundle?.count||0,bundleKey });
  if(kind!=="lp-funding"){
    if(bundle)bundle.count++;else bundles.set(bundleKey,{route:curve.plan,count:1});
  }
  reservedRoutes.push(curve.plan);
  const visibleRanges=visibleFlowRanges(curve.plan,[sourceSphere,targetHull]);
  if(!visibleRanges.length)return 0;
  const visibleCurve=new THREE.CurvePath();
  visibleCurve.logicalCurve=curve;visibleCurve.plan=curve.plan;
  for(const [start,end] of visibleRanges)visibleCurve.add(new VisibleFlowSection(curve,start,end));
  // Width follows the square root of each route's share, with a readable
  // minimum. A source-only tax annotation has no invented historical value.
  const share = valueUsd > 0 && maximumValueUsd > 0 ? Math.min(1, valueUsd / maximumValueUsd) : 0;
  const width = sourceEnvelope.name === "Outflow cluster" && kind !== "exchange-return"
    ? Math.min(.015,Math.max(.005,Math.min(sourceSphere.radius,targetSphere.radius)*.18))
    : .04 + .05 * Math.sqrt(share);
  const routeSelection = route ? { space: "zkfol", kind: "flow-connection", ...route } : null;
  const relatedSelections = [...new Set([...selections, ...connectedSelections,
    ...(routeSelection ? [routeSelection] : [])].filter(Boolean))];
  const decorate = (line) => {
    line.userData.focusGroups = groups;
    line.userData.keepTransparency = true;
    line.userData.flowLine = true;
    line.userData.connectionKind = kind;
    line.userData.connectionSelections = relatedSelections;
    line.userData.independentRoleReference = true;
    line.userData.flowValueUsd = valueUsd;
    return line;
  };
  let coreLine = null;
  for (const [scale, opacity] of [[1, .45], [2.5, .075], [4, .02]]) {
    const line = new THREE.Mesh(new THREE.TubeGeometry(visibleCurve, 96, width * scale, 8, false),
      clipFlowMaterial(new THREE.MeshBasicMaterial({ color, transparent: true,
        opacity, depthWrite: false }),sourceSphere,targetHull));
    group.add(decorate(line));
    if (scale === 1) coreLine = line;
  }
  if (sourceEnvelope) {
    const otherEnvelope = envelopes.find(row => row.name === "zkFOL" && row !== sourceEnvelope)
      || envelopes.find(row => row.name === "CULT") || sourceEnvelope;
    const interior = new THREE.Mesh(new THREE.TubeGeometry(visibleCurve, 96, width, 8, false), new THREE.ShaderMaterial({
      uniforms: { shellOpacity: { value: .18 }, lineColor: { value: new THREE.Color(color) },
        envelopeCenter: { value: vector(sourceEnvelope.center) }, envelopeRadius: { value: sourceEnvelope.radius },
        otherCenter: { value: vector(otherEnvelope.center) }, otherRadius: { value: otherEnvelope.radius },
        sourceCentre:{value:vector(sourceSphere.position)},sourceRadius:{value:sourceSphere.radius},
        targetCentre:{value:vector(targetHull.position)},targetRadius:{value:targetHull.radius} },
      vertexShader: `varying vec3 vLinePosition;
        void main(){vLinePosition=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `uniform float shellOpacity;uniform vec3 lineColor;uniform vec3 envelopeCenter;
        uniform float envelopeRadius;uniform vec3 otherCenter;uniform float otherRadius;
        uniform vec3 sourceCentre;uniform float sourceRadius;uniform vec3 targetCentre;uniform float targetRadius;varying vec3 vLinePosition;
        void main(){if(distance(vLinePosition,sourceCentre)<sourceRadius||distance(vLinePosition,targetCentre)<targetRadius)discard;
          float inside=max(1.0-smoothstep(envelopeRadius-.12,envelopeRadius+.06,distance(vLinePosition,envelopeCenter)),
          1.0-smoothstep(otherRadius-.12,otherRadius+.06,distance(vLinePosition,otherCenter)));
          if(inside<.01)discard;gl_FragColor=vec4(lineColor,shellOpacity*inside);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthTest: false, depthWrite: false
    }));
    interior.renderOrder = 3;
    decorate(interior).userData.flowInterior = true;
    group.add(interior);
  }
  if (routeSelection && view) {
    const picker = decorate(new THREE.Mesh(new THREE.TubeGeometry(visibleCurve, 96, Math.max(.09, width * 2), 8, false),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, colorWrite: false, depthWrite: false })));
    picker.userData.selection = routeSelection;
    picker.userData.flowPickTarget = true;
    picker.userData.flowCoreMesh = coreLine;
    picker.userData.disableFastFocus = true;
    picker.userData.connectedSelections = connectedSelections.filter(Boolean);
    picker.userData.connectedVisuals = connectedVisuals;
    picker.userData.flowEndpointBodies = [sourceSphere,targetSphere];
    picker.userData.flowVisibleHulls = [sourceSphere,targetHull];
    view.interactive.push(picker);
    group.add(picker);
    const pulseColor = kind === "lp-funding" ? 0xd9dfe3 : 0xffd7a0;
    const pulse = new THREE.Sprite(new THREE.SpriteMaterial({ map: pulseTexture(view), color: pulseColor,
      transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    pulse.scale.setScalar(sourceEnvelope.name === "Outflow cluster" ? .12 : .5);
    pulse.renderOrder = 9;
    pulse.userData.flowPulse = true;
    pulse.userData.focusGroups = groups;
    pulse.userData.connectionSelections = relatedSelections;
    pulse.userData.focusAttenuation = 1;
    group.add(pulse);
    if (kind === "lp-tax") view.taxFlowConnection = { curve, source: sourceSphere, target: targetSphere };
    const pulses = (view.flowPulses ||= []);
    pulses.push({ sprite:pulse,curve,visibleRanges,period:8,travel:5.5,delay:pulses.length*.2,
      startedAt:view.clock?.getElapsedTime?.()||0,maxCycles:kind==="lp-funding"?10:Infinity });
  }
  return curve.getPoints(96).reduce((extent, point) => Math.max(extent, point.distanceTo(boundsCenter) + width * 4), 0);
}

function addShimmer(view, group, position, radius, focusGroups, strength = 1) {
  const key=[position.x,position.y,position.z,radius].map(value=>value.toFixed(7)).join(":");
  const existing=(group.userData.roleShimmers ||= new Map()).get(key);
  if(existing){
    existing.forEach(rim=>{rim.userData.focusGroups=[...new Set([...rim.userData.focusGroups,...focusGroups])];});
    return;
  }
  const rims=[];
  for(const [scale,opacity]of[[1.012,.32],[1.045,.075]]){
    const rim=view.addShell({center:position,radius:radius*scale,color:0xffffff,opacity:opacity*strength,parent:group});
    rim.material.depthTest=false;
    rim.material.side=THREE.FrontSide;
    rim.material.uniforms.shellFill.value=0;
    rim.material.uniforms.shellRimPower.value=3.2;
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

function separateSupplyShells(native, center, radius, cultLayout, pool, poolWethRadius) {
  const gap = Math.max(1.6, Math.min(radius, cultLayout.shellRadius) * 0.44);
  const target = cultLayout.center.clone().add(new THREE.Vector3(cultLayout.shellRadius + radius + gap, 0, 0));
  const offset = target.clone().sub(center);
  const cultShell = { position: cultLayout.center, radius: cultLayout.shellRadius };
  const cultReserve = cultLayout.poolExterior;
  const clearancePairs = [[{ position: target, radius }, cultReserve, 0.1]];

  if (pool && poolWethRadius > 0) {
    const reserve = poolReservePlacement({ center: target,
      token: { ...pool, position: pool.position.clone().add(offset) },
      reserveRadius: poolWethRadius, otherReserve: cultReserve });
    const exterior = { position: vector(reserve.position), radius: reserve.radius };
    clearancePairs.push([exterior, cultShell, 0.1], [exterior, cultReserve, reserve.minimumGap]);
  }

  let extra = 0;
  for (const [moving, obstacle, clearance] of clearancePairs) {
    if (!obstacle) continue;
    const delta = moving.position.clone().sub(vector(obstacle.position));
    const reach = moving.radius + obstacle.radius + clearance;
    const transverse = delta.y * delta.y + delta.z * delta.z;
    if (transverse < reach * reach) {
      extra = Math.max(extra, Math.sqrt(reach * reach - transverse) - delta.x + 1e-6);
    }
  }
  offset.x += extra;
  native.forEach((row) => row.position.add(offset));
  target.x += extra;
  return target;
}

function placeTeamPair({ token, outerRadius, center, radius, native, cultLayout, cultRows, poolExterior }) {
  if (!token || !(outerRadius > 0)) return null;
  const exteriorObstacles = [poolExterior, cultLayout.poolExterior].filter(Boolean);
  const innerCollides = createSphereCollisionQuery([...native.filter((row) => row !== token),
    ...cultRows, ...exteriorObstacles], 1e-7);
  const outerCollides = createSphereCollisionQuery([...exteriorObstacles,
    { position: cultLayout.center, radius: cultLayout.shellRadius }], 1e-7);
  const directions = [token.position.clone().sub(center).normalize(), center.clone().sub(cultLayout.center).normalize()];
  for (let index = 0; index < 1024; index += 1) {
    const y = 1 - 2 * (index + 0.5) / 1024;
    const radial = Math.sqrt(1 - y * y);
    directions.push(new THREE.Vector3(Math.cos(index * 2.399963229728653) * radial, y,
      Math.sin(index * 2.399963229728653) * radial));
  }
  for (const direction of directions) {
    if (direction.lengthSq() === 0) continue;
    const inner = center.clone().addScaledVector(direction, radius - token.radius);
    const outer = center.clone().addScaledVector(direction, radius + outerRadius);
    if (!innerCollides(inner, token.radius) && !outerCollides(outer, outerRadius)) {
      return { inner, outer };
    }
  }
  return null;
}

export function zkfolOverview(data, model = null) {
  const info = data.zkfol;
  if (!info?.available) return {
    space: "zkfol", kind: "cluster", kicker: "zkFOL SPACE", title: "zkFOL",
    description: "zkFOL data is currently unavailable. Refresh to retry.",
    metrics: [["Data", "Unavailable"]]
  };
  const supply = model || buildZkfolSupply(info, CONFIG.v3);
  const migrationCult = CONFIG.v3.wallets.filter((wallet) => wallet.migration || wallet.migrationRecipient)
    .reduce((sum, wallet) => sum + Number((data.wallets || []).find((row) => addressKey(row.address) === wallet.address)?.cult
      || (data.specials || []).find((row) => addressKey(row.address) === wallet.address)?.cult || 0), 0);
  return {
    space: "zkfol", kind: "cluster", kicker: "MAXIMUM SUPPLY", title: "zkFOL",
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
  const recipientAddress = CONFIG.v3.wallets.find((wallet) => wallet.migrationRecipient)?.address;
  const cultLinks = [CONFIG.v3.migration, recipientAddress].map((address) => (
    view.supplyPacking.items.find((row) => addressKey(row.address) === address)
  )).filter(isMigrationCultAnchor);
  const balancesAt = (address) => {
    const key = addressKey(address);
    const cult = cultByAddress.get(key);
    return { cult: excludesCultTestBalance(key, CONFIG.v3) ? 0 : Number(cult?.cult || 0),
      dcult: Number(cult?.dcult || 0) };
  };
  const group = new THREE.Group();
  group.name = "zkfol-space";
  view.supplyGroup.add(group);
  const cultValue = Number(data.tokens.cult.totalSupply || 0) * Number(data.market.cultUsd || 0);
  const valueScale = cultValue > 0 && info.unitUsd > 0;
  const taxAddress = CONFIG.v3.wallets.find((wallet) => wallet.taxRecipient)?.address;
  const taxWallet = info.wallets.find((wallet) => addressKey(wallet.address) === taxAddress);
  const taxCult = view.supplyDisplayProjection?.taxRecipientCult;
  const taxAssets = (taxWallet?.assets || []).filter((asset) => !["CULT", "zkFOL"].includes(asset.symbol));
  const taxValueUsd = taxAssets.reduce((sum, asset) => sum + Number(asset.valueUsd || 0), 0)
    + Number(taxCult?.amount || 0) * Number(data.market.cultUsd || 0);
  const taxRadius = cultValue > 0 && taxValueUsd > 0 ? 7.6 * Math.cbrt(taxValueUsd / cultValue) : 0.12;
  const radiusFor = (amount) => 7.6 * Math.cbrt(Math.max(0, valueScale
    ? amount * info.unitUsd / cultValue : amount / model.total));
  const migration = model.atoms.find((row) => row.role === "migration");
  const rows = model.atoms.map((atom) => {
    const recipient = Boolean(walletDefinition(atom.address, CONFIG.v3.wallets)?.migrationRecipient);
    return { ...atom,
      radius: radiusFor(atom.amount), category: atom.role === "burn" ? "burn" : "zkfol",
      surfacePriority: atom.role === "migration" ? 120 : atom.role === "pool" ? 110 : recipient ? 105 : atom.role === "burn" ? 100 : 0,
      requiredShellContact: atom.role === "migration" || atom.role === "pool" || Boolean(recipient),
      requiredContactIds: recipient && migration && migration.amount > atom.amount ? [migration.id] : [] };
  });
  const internal = rows.filter((row) => !row.dock);
  if (!internal.length) return null;
  const packing = packZkfolWallets(internal, { seed: `zkfol:${data.blockTag || "index"}` });
  const localCenter = vector(packing.center);
  let shellRadius = packing.radius;
  let translation = cultLayout.center.clone().add(new THREE.Vector3(cultLayout.shellRadius + shellRadius + 0.8, 0, 0));
  packing.items.forEach((row) => { row.position = vector(row.position).sub(localCenter).add(translation); });

  const pool = packing.items.find((row) => row.role === "pool");
  const poolWethRadius = info.pool?.wethAmount > 0
    ? valueScale && data.market.ethUsd > 0
      ? 7.6 * Math.cbrt(info.pool.wethAmount * data.market.ethUsd / cultValue)
      : radiusFor(info.pool.tokenAmount)
    : 0;
  const nativeCore = packing.items.filter((row) => row !== pool);
  const envelopeCore = nativeCore.length ? nativeCore : packing.items;
  const enclosure = fitNativeEnvelope(envelopeCore, translation);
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
  translation = separateSupplyShells(packing.items, translation, shellRadius, cultLayout, pool, poolWethRadius);
  const poolRow = pool;
  let poolExterior = null;
  if (poolRow && poolWethRadius > 0) {
    const reserve = poolReservePlacement({ center: translation, token: poolRow,
      reserveRadius: poolWethRadius, otherReserve: cultLayout.poolExterior });
    if (!reserve.clear) throw new Error("LP ETH reserves must keep a positive surface gap");
    poolExterior = { position: vector(reserve.position), radius: reserve.radius };
    packing.stats.poolWethSurfaceGap = reserve.surfaceGap;
    packing.stats.poolWethMinimumGap = reserve.minimumGap;
  }
  const teamToken = taxWallet ? packing.items.find((row) => addressKey(row.address) === taxAddress) : null;
  const teamPair = placeTeamPair({ token: teamToken, outerRadius: taxRadius, center: translation, radius: shellRadius,
    native: packing.items, cultLayout, cultRows: view.supplyPacking.items, poolExterior });
  if (teamPair) teamToken.position.copy(teamPair.inner);
  packing.stats.nativeEnvelopeOnly = true;
  packing.stats.nativeEnvelopeCount = packing.items.length;
  packing.stats.supplyShellGap = translation.distanceTo(cultLayout.center) - cultLayout.shellRadius - shellRadius;
  packing.stats.nativeCoreRadius = compactCoreRadius;
  packing.stats.poolHullPadding = shellRadius-compactCoreRadius;
  packing.stats.enclosureContractionPolicy = "native-only";
  packing.stats.nativeShellRadiusBeforeFit = packing.radius;
  packing.center = { x: translation.x, y: translation.y, z: translation.z };
  packing.radius = shellRadius;
  const shell = view.addShell({
    id: "zkfol-supply", center: translation, radius: shellRadius, color: VIOLET,
    opacity: 0.13, selection: zkfolOverview(data, model), parent: group
  });
  shell.userData.focusGroups = ["zkfol"];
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
  const batches = new Map();
  const cultHolders = new Map(view.supplyPacking.items
    .filter((row) => row.role === "holder" && row.address)
    .map((row) => [addressKey(row.address), row]));
  const addRow = (row, position) => {
    let selection = selectionFor(row);
    const address = addressKey(row.address);
    const groups = ["zkfol", ...(row.role === "burn" ? ["zkfol-burn"] : []),
      ...(row.role === "pool" ? ["zkfol-pool"] : []),
      ...(row.role === "migration" || walletDefinition(row.address, CONFIG.v3.wallets)?.migrationRecipient ? ["migration"] : []),
      ...(row.roles.length ? ["team"] : [])];
    const color = row.role === "burn" ? ASH : VIOLET;
    const visual = { position: position.clone(), radius: row.radius, color };
    visuals.set(address || row.id, visual);
    let pair = null;
    const cultHolder = row.role === "holder" || row.role === "migration" ? cultHolders.get(address) : null;
    if (cultHolder && address !== taxAddress) {
      const cultHit = cultHolderHit(view, address, cultHolder.id);
      if (cultHit) {
        const cultSelection = view.selectionForHit(cultHit);
        const definition = walletDefinition(address, CONFIG.v3.wallets);
        selection = {
          ...cultSelection,
          kicker: definition?.migration ? "MIGRATION · CULT × zkFOL"
            : definition?.migrationRecipient ? "MIGRATION RECIPIENT · CULT × zkFOL" : "SHARED HOLDER · CULT × zkFOL",
          description: "This address has a bubble in each supply. Each bubble is sized by the balance it represents.",
          tokenAmount: undefined,
          valueUsd: Number(cultSelection.valueUsd || 0) + Number(selection.valueUsd || 0),
          metrics: [
            ...cultSelection.metrics.filter(([label]) => label !== "Accounting"),
            ["zkFOL", { amount: row.amount, symbol: "zkFOL" }],
            ...selection.metrics.filter(([label]) => !["Wallet roles", "Also holds CULT", "Also holds dCULT", "Accounting"].includes(label)),
            ["Accounting", "Each balance counted in its own supply"]
          ]
        };
        const cultVisual = cultVisualForHit(cultHit);
        const cultObject = cultHit.object;
        pair = [{ ...cultVisual, color: cultObject.userData.selectionColor ?? cultObject.userData.instanceColor }, visual];
        if (Number.isInteger(cultHit.instanceId)) {
          cultObject.userData.instanceSelections[cultHit.instanceId] = selection;
          (cultObject.userData.instanceGroupVisuals ||= {})[cultHit.instanceId] = pair;
        } else {
          cultObject.userData.selection = selection;
          cultObject.userData.selectionGroupVisuals = pair;
        }
        (view.sharedWalletHits ||= new Map()).set(address, cultHit);
        if (definition?.migration) {
          addShimmer(view, view.supplyGroup, cultVisual.position, cultVisual.radius, ["migration", "team", "cult-space"]);
        }
      }
    }
    registerGroups(view, groups, position);
    if (row.surfacePriority > 0 || row.role === "reserve" || row.dock || row.radius >= shellRadius * 0.047 || row.roles.length) {
      const mesh = addSphere(view, group, position, row.radius, color, selection, groups, 28);
      if (row.role === "burn") {
        const cultBurn=view.interactive.find(object=>object.userData.nestedPickContainer&&object.material?.isMeshStandardMaterial);
        if(cultBurn){
          mesh.material.dispose();mesh.material=cultBurn.material.clone();
          mesh.geometry.dispose();mesh.geometry=cultBurn.geometry.clone();
        }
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
        rim.renderOrder = 5;
      }
      if (row.role === "reserve") {
        mesh.material.opacity = 0.06;
        mesh.material.transparent = true;
        mesh.material.depthWrite = false;
        mesh.material.emissiveIntensity = 0.025;
        mesh.userData.keepTransparency = true;
      }
      if (row.roles.length) addShimmer(view, group, position, row.radius, groups);
      if (pair) mesh.userData.selectionGroupVisuals = pair;
      visual.mesh = mesh;
    } else {
      const key = groups.slice().sort().join(":");
      if (!batches.has(key)) batches.set(key, { groups, color, rows: [] });
      batches.get(key).rows.push({ row, position, selection, pair });
    }
    return visual;
  };
  packing.items.forEach((row) => addRow(row, row.position));
  let externalExtent = shellRadius;
  const docked = rows.filter((row) => row.dock);
  const dockedRows = [];
  const dockPosition = (radius, detached = false) => vector(dockOutsideCommunity({
    center: translation, shellRadius: shellRadius + (detached ? detachedMargin(shellRadius) : 0), radius, awayFrom: cultLayout.center,
    obstacles: [
      { position: cultLayout.center, radius: cultLayout.shellRadius },
      ...(poolExterior ? [poolExterior] : []), ...(cultLayout.poolExterior ? [cultLayout.poolExterior] : []), ...dockedRows
    ].map(obstacle => detached ? { ...obstacle, radius: obstacle.radius + detachedPairGap(shellRadius) } : obstacle)
  }).position);
  const monetaryRecipient = (wallet) => !cultLinks.length && addressKey(wallet.address) === recipientAddress;
  const teamZkfol = visuals.get(taxAddress);
  const referenceRows = info.wallets.filter((wallet) => {
    const definition = walletDefinition(wallet.address, CONFIG.v3.wallets);
    if (definition?.taxRecipient) return true;
    return definition?.externalReference
      && (monetaryRecipient(wallet) || (!cultHolderHit(view, wallet.address) && !visuals.has(addressKey(wallet.address))))
      && !docked.some((row) => addressKey(row.address) === addressKey(wallet.address));
  })
    .map((wallet) => {
      const definition = walletDefinition(wallet.address, CONFIG.v3.wallets);
      const taxRecipient = Boolean(definition?.taxRecipient);
      const assets = taxRecipient ? taxAssets : (wallet.assets || []).filter((asset) => {
        if (asset.symbol === "CULT" && excludesCultTestBalance(wallet.address, CONFIG.v3)) return false;
        return !monetaryRecipient(wallet) || !["CULT", "zkFOL"].includes(asset.symbol);
      });
      const valueUsd = taxRecipient ? taxValueUsd : assets.reduce((sum, asset) => sum + Number(asset.valueUsd || 0), 0);
      const partner=monetaryRecipient(wallet)?visuals.get(addressKey(wallet.address))||visuals.get(CONFIG.v3.migration):null;
      const deployer = Boolean(definition?.roles?.includes("Deployer"));
      const radius = taxRecipient ? taxRadius : valueScale && valueUsd > 0 ? 7.6 * Math.cbrt(valueUsd / cultValue)
        : monetaryRecipient(wallet) ? .025 : 0.12;
      return { wallet, assets, taxRecipient, taxCult: taxRecipient ? taxCult : null, valueUsd, partner, deployer, radius };
    }).filter(row=>row.taxRecipient||!visuals.has(addressKey(row.wallet.address))||row.valueUsd>0);
  const dockPositions = new Map();
  const recipientReference = referenceRows.find((row) => addressKey(row.wallet.address) === recipientAddress);
  const exteriorRows = [
    ...docked.map((row) => ({ address: row.address, radius: row.radius })),
    ...referenceRows.map((row) => ({ address: row.wallet.address, radius: row.radius,
      detached: true, partner: row.partner, deployer: row.deployer,
      fixedPosition: row.taxRecipient ? teamPair?.outer : null }))
  ].sort((first, second) => Number(Boolean(second.fixedPosition)) - Number(Boolean(first.fixedPosition))
    || Number(Boolean(first.deployer)) - Number(Boolean(second.deployer))
    || second.radius - first.radius || addressKey(first.address).localeCompare(addressKey(second.address)));
  for (const row of exteriorRows) {
    const recipientPosition = row.deployer ? dockPositions.get(recipientAddress) : null;
    const recipientAnchor = recipientPosition && recipientReference
      ? { position: recipientPosition, radius: recipientReference.radius + 0.06 } : null;
    const anchors = row.deployer ? [recipientAnchor, teamZkfol] : [row.partner];
    let placement = null;
    for (const anchor of anchors.filter(Boolean)) {
      const obstacles = [...packing.items, ...dockedRows,
        ...(poolExterior ? [poolExterior] : []), ...(cultLayout.poolExterior ? [cultLayout.poolExterior] : [])]
        .filter((item) => vector(item.position).distanceTo(anchor.position) > 1e-7);
      placement = dockReferenceToHolder(anchor, row.radius,
        { center: translation, radius: shellRadius }, { center: cultLayout.center, radius: cultLayout.shellRadius }, obstacles);
      if (placement) break;
    }
    const position = row.fixedPosition || (placement ? vector(placement) : dockPosition(row.radius, row.detached));
    dockPositions.set(addressKey(row.address), position);
    dockedRows.push({ position, radius: row.radius, detached: Boolean(row.detached) });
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
    batch.forEach(({ pair }, index) => {
      if (pair) (mesh.userData.instanceGroupVisuals ||= {})[index] = pair;
    });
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
      description: "Team-owned liquidity. The zkFOL reserve is included inside the zkFOL supply; the WETH reserve is outside. Both halves are selected together.",
      valueUsd: info.pool.tokenAmount * info.unitUsd + info.pool.wethAmount * data.market.ethUsd,
      metrics: [["LP ownership", "Team"], ["zkFOL reserve", { amount: info.pool.tokenAmount, symbol: "zkFOL" }], ["WETH reserve", { amount: info.pool.wethAmount, symbol: "WETH" }]]
    };
    const wethMesh = addSphere(view, group, position, wethRadius, WETH, poolSelection, ["zkfol", "zkfol-pool", "team"], 32);
    const pair = [tokenVisual, { position, radius: wethRadius, color: WETH }];
    tokenVisual.mesh.userData.selection = poolSelection;
    tokenVisual.mesh.userData.focusGroups.push("team");
    tokenVisual.mesh.userData.teamPool = wethMesh.userData.teamPool = true;
    tokenVisual.mesh.userData.selectionGroupVisuals = pair;
    wethMesh.userData.selectionGroupVisuals = pair;
    addShimmer(view,group,tokenVisual.position,tokenVisual.radius,["zkfol","zkfol-pool","team"],.45);
    addShimmer(view,group,position,wethRadius,["zkfol","zkfol-pool","team"],.45);
    registerGroups(view,["team"],tokenVisual.position);
    externalExtent = Math.max(externalExtent, position.distanceTo(translation) + wethRadius);
  }
  const envelopes = [{ center: cultLayout.center, radius: cultLayout.shellRadius, name: "CULT" },
    { center: translation, radius: shellRadius, name: "zkFOL" }];
  view.supplyGroup.updateWorldMatrix(true, true);
  const portfolioObstacles=(view.portfolioOrbit?.rows||[]).map(row=>({radius:row.radius,
    position:view.supplyGroup.worldToLocal(row.mesh.getWorldPosition(new THREE.Vector3()))}));
  const routingObstacles = [...view.supplyPacking.items, ...packing.items, ...dockedRows,
    ...portfolioObstacles,
    ...(poolExterior ? [poolExterior] : []), ...(cultLayout.poolExterior ? [cultLayout.poolExterior] : [])];
  // Team assets other than zkFOL are references. CULT stays in its original
  // ledger and never becomes a second counted amount in these external balls.
  for (const { wallet, assets, taxRecipient, taxCult, valueUsd, radius } of referenceRows) {
    const position = dockPositions.get(addressKey(wallet.address));
    const definition = walletDefinition(wallet.address, CONFIG.v3.wallets);
    const migrationRecipient = Boolean(definition?.migrationRecipient);
    const groups = taxRecipient ? ["team", "tax-recipient"] : migrationRecipient ? ["migration", "team", "outflow"] : ["zkfol", "team"];
    const selection = {
      space: "zkfol", kind: taxRecipient ? "tax-reference" : "role-reference",
      kicker: taxRecipient ? "TEAM WALLET · LP TAX RECIPIENT" : "TEAM WALLET", title: wallet.label,
      address: wallet.address, valueUsd: valueUsd + (taxRecipient ? Number(teamToken?.amount || 0) * (info.unitUsd || 0) : 0),
      description: taxRecipient
        ? teamPair
          ? "The violet half holds the Safe’s zkFOL. The amber half holds its other tracked assets, including tax proceeds and any CULT. The CULT balance remains in the CULT supply total."
          : "This multisig receives the 4% tax from the zkFOL / WETH pool. Its tracked assets include any CULT held here, which remains part of the CULT supply total."
        : migrationRecipient
        ? "The migration recipient's remaining assets, outside both token supply spheres. Confirmed CULT-pool sale proceeds are connected to their source; current balances and cumulative external outflows remain separate."
        : excludesCultTestBalance(wallet.address, CONFIG.v3)
        ? "An external reference to this tracked wallet. Its CULT test balance is excluded from the map and valuation."
        : "An external reference to this tracked wallet. CULT held here remains counted only inside the CULT sphere.",
      metrics: [["Wallet roles", wallet.roles.join(" · ")],
        ...(taxRecipient && teamToken ? [["zkFOL", { amount: teamToken.amount, symbol: "zkFOL" }]] : []),
        ...(excludesCultTestBalance(wallet.address, CONFIG.v3) ? [["CULT test balance", "Excluded"]] : []),
        ...assets.map((asset) => [asset.symbol, { amount: asset.amount, symbol: asset.symbol }]),
        ...(taxCult?.cult > 0 ? [["CULT", { amount: taxCult.cult, symbol: "CULT" }]] : []),
        ...(taxCult?.dcultClaim > 0 ? [["dCULT-backed CULT", { amount: taxCult.dcultClaim, symbol: "CULT" }]] : []),
        ...(!assets.length && !taxCult ? [["Current tracked assets", wallet.assetsComplete ? "No positive balance" : "Unavailable"]] : []),
        ["Accounting", taxRecipient ? "zkFOL and CULT each counted in their own supply" : "Reference · no added token supply"],
        ...(valueUsd <= 0 ? [["Display", "Role marker · not value-scaled"]] : []),
        ...(!wallet.assetsComplete ? [["Balances", "Partially available"]] : []),
        ...(wallet.roles.includes("Outflow tracking") ? [["Historical outflow", "Analysis pending"]] : [])]
    };
    const referenceMesh = addSphere(view, group, position, radius, taxRecipient || migrationRecipient ? OUTFLOW : VIOLET, selection, groups);
    referenceMesh.userData.primaryWalletReference = taxRecipient || monetaryRecipient(wallet);
    if (taxRecipient && teamZkfol?.mesh) {
      const pair = [teamZkfol, { position, radius, color: OUTFLOW }];
      teamZkfol.mesh.userData.selection = selection;
      teamZkfol.mesh.userData.selectionGroupVisuals = pair;
      referenceMesh.userData.selectionGroupVisuals = pair;
    }
    const partner=referenceRows.find(row=>row.wallet===wallet)?.partner;
    if(partner&&Math.abs(position.distanceTo(partner.position)-radius-partner.radius)<1e-6){
      const pair=[partner,{position,radius,color:OUTFLOW}];
      referenceMesh.userData.selectionGroupVisuals=pair;
      partner.mesh.userData.selectionGroupVisuals ||= pair;
      referenceMesh.userData.connectedSelections=[partner.mesh.userData.selection];
      partner.mesh.userData.connectedSelections=[selection];
      selection.metrics.push(["Docked token wallet",partner.mesh.userData.selection.address],
        ["Docking accounting","External monetary half · excluded from token supply"]);
      packing.stats.recipientMonetaryDocked=true;
    }
    if (!(valueUsd > 0)) {
      referenceMesh.material.wireframe = !migrationRecipient;
      referenceMesh.material.opacity = 0.55; referenceMesh.material.transparent = true;
      referenceMesh.userData.markerOnly = true;
    }
    addShimmer(view, group, position, radius, groups);
    if (taxRecipient) {
      const tokenSource = visuals.get(CONFIG.v3.pool);
      if (tokenSource) {
        const source = poolExterior || tokenSource;
        externalExtent = Math.max(externalExtent, addFlowConnection(group, {
            view, boundsCenter: translation, sourceSphere: source, targetSphere: { position, radius },
            sourceEnvelope: envelopes[1], envelopes, obstacles: routingObstacles,
            groups, selections: [selection], kind: "lp-tax",
            connectedSelections: [tokenSource.mesh?.userData.selection, selection],
            connectedVisuals: [tokenSource, ...(poolExterior ? [poolExterior] : []),
              ...(teamZkfol ? [teamZkfol] : []), { position, radius }],
            route: { kicker: "LP TAX CONNECTION", title: "zkFOL pool → Team tax recipient",
              description: "This line identifies the source of the 4% LP tax. The amber half shows the Safe’s balances other than zkFOL.",
              metrics: [["Source", "zkFOL / WETH pool"], ["Pool address", CONFIG.v3.pool],
                ["Recipient", wallet.address], ["Tax", "4%"]],
              explorerUrl: `${CONFIG.network.explorer}${wallet.address}` }
          }));
      }
    }
    registerGroups(view, groups, position);
    externalExtent = Math.max(externalExtent, position.distanceTo(translation) + radius);
  }
  // Fully emptied contracts remain only as tiny endpoints when real history
  // still refers to them. These annotations have no token or monetary volume.
  const historicalAddresses=new Set([
    ...(data.outflow?.internalTransfers||[]).flatMap(row=>[addressKey(row.from),addressKey(row.to)]),
    ...(data.outflow?.poolRealizations||[]).flatMap(row=>[...(row.sellers||[]).map(addressKey),addressKey(row.to)])
  ]);
  for(const definition of CONFIG.v3.wallets.filter(wallet=>wallet.migration||wallet.migrationRecipient)){
    if(!historicalAddresses.has(definition.address)||cultHolderHit(view,definition.address)
      ||view.interactive.some(object=>addressKey(object.userData.selection?.address)===definition.address))continue;
    const radius=.025,position=dockPosition(radius,true);
    const selection={space:"zkfol",kind:"historical-endpoint",kicker:"MIGRATION · HISTORICAL ENDPOINT",
      title:definition.label,address:definition.address,
      description:"A tiny endpoint for observed historical transfers. No current token supply or monetary value is added by this marker.",
      metrics:[["Wallet roles",definition.roles.join(" · ")],["Display","Historical endpoint · no added volume"]]};
    const marker=addSphere(view,group,position,radius,OUTFLOW,selection,["migration","team","outflow"],12);
    marker.userData.markerOnly=true;marker.userData.keepTransparency=true;
    registerGroups(view,["migration","team","outflow"],position);
    dockedRows.push({position,radius});routingObstacles.push({position,radius});
    externalExtent=Math.max(externalExtent,position.distanceTo(translation)+radius);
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
      envelopes,routingObstacles,poolVisual:visuals.get(CONFIG.v3.pool),poolExterior,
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

function addMigrationOutflow(view,data,{group,center,shellRadius,cultLayout,envelopes,routingObstacles,obstacles,poolVisual,poolExterior}){
  const flow=data.outflow,color=OUTFLOW;
  const cultValue=Number(data.tokens.cult.totalSupply)*Number(data.market.cultUsd);
  const scaled=flow.valueUsd>0&&cultValue>0;
  const radius=scaled?7.6*Math.cbrt(flow.valueUsd/cultValue):.13;
  const margin=detachedMargin(shellRadius);
  const taxLane=view.taxFlowConnection;
  const laneObstacles=[];
  if(taxLane){
    const laneRadius=Math.max(.8,shellRadius*.12);
    for(let index=0;index<=32;index++){
      laneObstacles.push({position:taxLane.source.position.clone().lerp(taxLane.target.position,index/32),radius:laneRadius});
      laneObstacles.push({position:taxLane.curve.getPoint(index/32),radius:laneRadius});
    }
  }
  const pole=center.clone().sub(cultLayout.center).normalize();
  const preferred=pole.clone();
  if(taxLane){
    const side=taxLane.target.position.clone().sub(center).projectOnPlane(pole);
    if(side.lengthSq()<1e-8)side.copy(taxLane.source.position).sub(center).projectOnPlane(pole);
    if(side.lengthSq()<1e-8)side.crossVectors(pole,new THREE.Vector3(0,1,0));
    if(side.lengthSq()<1e-8)side.crossVectors(pole,new THREE.Vector3(1,0,0));
    if(side.lengthSq()>1e-8)preferred.multiplyScalar(Math.cos(Math.PI/4)).addScaledVector(side.normalize(),-Math.sin(Math.PI/4));
  }
  const position=placeOnOuterPole(center,pole,shellRadius+margin+radius,radius,
    [{position:cultLayout.center,radius:cultLayout.shellRadius+detachedPairGap(shellRadius)},
      ...obstacles.map(obstacle=>({...obstacle,radius:obstacle.radius+detachedPairGap(shellRadius)})),...laneObstacles],preferred);
  const groups=["outflow"],metrics=[
    ...flow.totals.map(asset=>[`Net ${asset.symbol}`,{amount:asset.amount,symbol:asset.symbol}]),
    ...(flow.returnTotals?.length ? [
      ...(flow.grossTotals || []).map(asset=>[`Gross ${asset.symbol}`,{amount:asset.amount,symbol:asset.symbol}]),
      ...flow.returnTotals.map(asset=>[`Returned ${asset.symbol}`,{amount:asset.amount,symbol:asset.symbol}])
    ] : []),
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
  const selection={space:"zkfol",kind:"outflow-aggregate",kicker:"NET EXTERNAL OUTFLOW",title:"Migration / team outflow",
    description:"Historical migration-derived exits less matched returns from the same exchange wallet. Each exchange deduction is capped at the prior outstanding exit of that asset. Exchange account ownership is unverified.",
    ...(flow.available?{valueUsd:flow.valueUsd}:{}),metrics,
    flowTransactions:flow.transactions,flowReturns:flow.returns,flowReview:flow.review||[],flowWarnings:flow.warnings||[],
    flowRecipients:flow.recipients,explorerUrl:`${CONFIG.network.explorer}${CONFIG.v3.migration}`};
  const aggregateGroups=[...groups,"team"];
  const mesh=addSphere(view,group,position,radius,color,selection,aggregateGroups,32);
  mesh.material.opacity=scaled?.24:.5;mesh.material.transparent=true;mesh.material.depthWrite=false;
  mesh.material.wireframe=!scaled;mesh.userData.keepTransparency=true;mesh.userData.markerOnly=!scaled;
  mesh.userData.flowAggregateContainer=true;
  registerGroups(view,aggregateGroups,position);
  const rim=view.addShell({center:position,radius:radius*1.008,color,opacity:scaled?.23:.08,parent:group});
  rim.userData.focusGroups=aggregateGroups;rim.userData.keepTransparency=true;
  addShimmer(view,group,position,radius,aggregateGroups);
  const outward=position.clone().sub(center).normalize();
  const across=new THREE.Vector3().crossVectors(outward,Math.abs(outward.y)<.9?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0)).normalize();
  const up=new THREE.Vector3().crossVectors(across,outward);
  const clusterRadius=Math.min(radius*.28,.32);
  const markerRadius=Math.min(.055,radius*.075,radius*.3/Math.sqrt(Math.max(1,flow.recipients.length)));
  const targets=[];
  flow.recipients.forEach((recipient,index)=>{
    const axial=1-2*(index+.5)/Math.max(1,flow.recipients.length);
    const radial=Math.sqrt(Math.max(0,1-axial*axial)),angle=index*2.399963229728653;
    const target=position.clone().addScaledVector(outward,axial*clusterRadius)
      .addScaledVector(across,Math.cos(angle)*radial*clusterRadius)
      .addScaledVector(up,Math.sin(angle)*radial*clusterRadius);
    const exchange=addressKey(recipient.address)===CONFIG.v3.flowTarget;
    const targetSelection={space:"zkfol",kind:"flow-recipient",kicker:"OUTFLOW · FIRST EXTERNAL RECIPIENT",
      title:exchange?"Bitget hot wallet":short(recipient.address),address:recipient.address,valueUsd:recipient.valueUsd,
      description:"Migration-derived payments received at the first exit from the known migration/team wallets. The displayed value deducts matched exchange returns. This address is represented within the outer aggregate.",
      metrics:[...recipient.totals.map(asset=>[`Net ${asset.symbol}`,{amount:asset.amount,symbol:asset.symbol}]),
        ...(recipient.returnTotals || []).map(asset=>[`Returned ${asset.symbol}`,{amount:asset.amount,symbol:asset.symbol}]),
        ["Team relationship","Not verified"]],flowTransactions:recipient.transactions,flowReturns:recipient.returns};
    const marker=addSphere(view,group,target,markerRadius,0xf3c98a,targetSelection,groups,20);
    marker.material.opacity=.78;marker.material.transparent=true;marker.material.depthWrite=false;
    marker.material.emissiveIntensity=.28;marker.renderOrder=2;
    marker.userData.markerOnly=true;marker.userData.keepTransparency=true;
    marker.userData.flowRecipientContainer=mesh;
    targets.push(marker);
  });
  const targetMarkers=new Map(targets.map(marker=>[addressKey(marker.userData.selection.address),marker]));
  const aggregateObstacle={position,radius};
  const clusterEnvelope={center:position,radius,name:"Outflow cluster"};
  const flowEnvelopes=[...envelopes,clusterEnvelope];
  const connectionObstacles=[...routingObstacles,aggregateObstacle,...targets.map(marker=>({position:marker.position,radius:marker.scale.x,clusterMarker:true}))];
  const unitValues=new Map((flow.grossTotals||flow.totals).map(asset=>[asset.id,asset.amount>0?asset.valueUsd/asset.amount:0]));
  const sourceValues=new Map();
  for(const transaction of flow.transactions){
    const address=addressKey(transaction.from);
    const valueUsd=Number(transaction.raw)/10**transaction.decimals*(unitValues.get(transaction.asset)||0);
    sourceValues.set(address,(sourceValues.get(address)||0)+valueUsd);
  }
  const maximumValueUsd=Math.max(0,...sourceValues.values(),...flow.recipients.map(recipient=>recipient.valueUsd));
  let extent=center.distanceTo(position)+radius;
  const walletHit = (address) => {
    const key = addressKey(address);
    const matchesWallet = (object) => object.parent === group && addressKey(object.userData.selection?.address) === key;
    const reference = view.interactive.find((object) => object.userData.primaryWalletReference && matchesWallet(object));
    if (reference) return { object: reference };
    const cultHit = cultHolderHit(view, address);
    if (cultHit && (key !== CONFIG.v3.migration
      || view.supplyPacking.items.some((row) => addressKey(row.address) === key && isMigrationCultAnchor(row)))) {
      return cultHit;
    }
    const zkfol = view.interactive.find(matchesWallet);
    return zkfol ? { object: zkfol } : cultHit;
  };
  const transitTargets=[];
  for(const definition of CONFIG.v3.wallets.filter(wallet=>wallet.flowTransit)){
    const hit=walletHit(definition.address);
    if(!hit||hit.object.parent!==group||!hit.object.userData.selection?.kind.endsWith("reference"))continue;
    const marker=hit.object,previous=marker.position.clone(),oldRadius=marker.scale.x;
    marker.position.copy(position);marker.scale.setScalar(markerRadius);
    marker.userData.flowTransit=true;marker.userData.flowRecipientContainer=mesh;
    marker.userData.markerOnly=true;marker.userData.keepTransparency=true;
    marker.userData.focusGroups=["outflow","team"];
    marker.material.color.setHex(0xf3c98a);marker.material.emissive.setHex(0xf3c98a);
    marker.userData.selectionColor=0xf3c98a;marker.material.opacity=.78;marker.material.wireframe=false;
    marker.material.depthWrite=false;marker.renderOrder=2;
    group.children.filter(child=>child.userData.roleShimmer&&child.position.distanceTo(previous)<1e-6)
      .forEach(child=>{child.position.copy(position);child.scale.multiplyScalar(markerRadius/oldRadius);});
    for(const obstacle of routingObstacles)if(vector(obstacle.position).distanceTo(previous)<1e-6&&Math.abs(obstacle.radius-oldRadius)<1e-6){
      obstacle.position=marker.position;obstacle.radius=markerRadius;obstacle.clusterMarker=true;
    }
    Object.assign(marker.userData.selection,{kind:"flow-transit",kicker:"TEAM · TRANSFER WALLET",
      valueUsd:sourceValues.get(definition.address)||0,
      description:"A known team-transfer wallet shown as a small marker inside the historical outflow cluster. Its outgoing payments are represented by the outer aggregate. This internal forwarding marker adds no value to that total."});
    marker.userData.selection.metrics.push(["Accounting","Internal forwarding marker · no added volume"]);
    transitTargets.push(marker);
  }
  const envelopeFor=hit=>hit.object.userData.flowRecipientContainer?clusterEnvelope
    :hit.object.parent===view.supplyGroup?envelopes[0]:envelopes[1];
  const clusterCentre={position,radius:0};
  const routeObstacles=(sourceHit,targetHit,grouped=false)=>sourceHit.object.userData.flowRecipientContainer||targetHit?.object.userData.flowRecipientContainer
    ?connectionObstacles.filter(obstacle=>obstacle!==aggregateObstacle&&(!grouped||!obstacle.clusterMarker)):connectionObstacles;
  const returnRoutes = new Map();
  for (const transfer of flow.returns || []) {
    const id = `${addressKey(transfer.from)}:${addressKey(transfer.to)}`;
    if (!returnRoutes.has(id)) returnRoutes.set(id, []);
    returnRoutes.get(id).push(transfer);
  }
  for (const transfers of returnRoutes.values()) {
    const source = targetMarkers.get(addressKey(transfers[0].from));
    const targetHit = walletHit(transfers[0].to);
    if (!source || !targetHit) continue;
    const sourceSelection = source.userData.selection;
    const targetSelection = view.selectionForHit(targetHit);
    const target = cultVisualForHit(targetHit);
    const deducted = new Map();
    for (const transfer of transfers) {
      if (!deducted.has(transfer.asset)) deducted.set(transfer.asset, { ...transfer, raw: 0n, received: 0n });
      const total = deducted.get(transfer.asset);
      total.raw += BigInt(transfer.raw);
      total.received += BigInt(transfer.grossRaw || transfer.raw);
    }
    const amounts = [...deducted.values()];
    const valueUsd = amounts.reduce((sum, row) => sum + Number(row.raw) / 10**row.decimals * (unitValues.get(row.asset) || 0), 0);
    targetSelection.flowReturns = [...(targetSelection.flowReturns || []), ...transfers];
    extent = Math.max(extent, addFlowConnection(group, {
      view, boundsCenter: center, sourceSphere: aggregateObstacle, targetSphere: target, sourceEnvelope: clusterEnvelope,
      envelopes: flowEnvelopes, obstacles: routeObstacles({ object: source }, targetHit, true), groups: ["outflow", "team"],
      selections: [selection], kind: "exchange-return", color: 0x9bdce6, valueUsd, maximumValueUsd,
      connectedSelections: [sourceSelection, targetSelection],
      connectedVisuals: [{ position: source.position, radius: source.scale.x },
        ...(targetHit.object.userData.selectionGroupVisuals || [target])],
      route: { kicker: "EXCHANGE RETURN", title: `${sourceSelection.title} → ${targetSelection.title}`,
        description: "The same exchange address received earlier migration outflows. The deduction is limited to the outstanding amount of the same asset. The exchange’s internal account transfers are unverified.",
        valueUsd, metrics: [["Source wallet", sourceSelection.address], ["Recipient wallet", targetSelection.address],
          ...amounts.flatMap((row) => [
            [`Received ${row.symbol}`, { amount: Number(row.received) / 10**row.decimals, symbol: row.symbol }],
            [`Outflow deduction · ${row.symbol}`, { amount: Number(row.raw) / 10**row.decimals, symbol: row.symbol }]
          ])], flowReturns: transfers }
    }));
  }
  const paymentRoutes=new Map();
  for(const payment of flow.transactions){
    const id=`${addressKey(payment.from)}:${addressKey(payment.to)}`;
    if(!paymentRoutes.has(id))paymentRoutes.set(id,[]);
    paymentRoutes.get(id).push(payment);
  }
  for(const transactions of paymentRoutes.values()){
    const sourceHit=walletHit(transactions[0].from),target=targetMarkers.get(addressKey(transactions[0].to));
    if(!sourceHit||!target)continue;
    const sourceVisual=cultVisualForHit(sourceHit);
    const grouped=!sourceHit.object.userData.flowRecipientContainer;
    const targetVisual=grouped?clusterCentre:{position:target.position,radius:target.scale.x};
    const sourceSelection=view.selectionForHit(sourceHit),targetSelection=target.userData.selection;
    const valueUsd=transactions.reduce((sum,tx)=>sum+Number(tx.raw)/10**tx.decimals*(unitValues.get(tx.asset)||0),0);
    const sourceEnvelope=envelopeFor(sourceHit);
    extent=Math.max(extent,addFlowConnection(group,{
      view,boundsCenter:center,sourceSphere:sourceVisual,targetSphere:targetVisual,
      targetHull:grouped?aggregateObstacle:targetVisual,
      sourceEnvelope,envelopes:flowEnvelopes,obstacles:routeObstacles(sourceHit,{object:target},grouped),groups,
      selections:[selection],valueUsd,maximumValueUsd,kind:"outflow",
      connectedSelections:[selection,sourceSelection,targetSelection],connectedVisuals:[sourceVisual,targetVisual],
      route:{kicker:"MIGRATION OUTFLOW CONNECTION",title:`${sourceSelection.title} → ${targetSelection.title}`,
        description:"Cumulative realised payments between these wallets. External routes meet at the centre of the combined outflow sphere; the individual recipient remains selectable inside it. Each payment is counted only once in the outer aggregate.",
        valueUsd,metrics:[["From",sourceSelection.title],["Source wallet",sourceSelection.address],
          ["Source sphere",sourceEnvelope.name],["To",targetSelection.title],["Recipient wallet",targetSelection.address],
          ["Payments",transactions.length],["Valuation","Cumulative amounts × current prices"]],
        explorerUrl:`${CONFIG.network.explorer}${sourceSelection.address}`,flowTransactions:transactions}
    }));
  }
  const internalRoutes=new Map();
  for(const transfer of flow.internalTransfers||[]){
    const id=`${addressKey(transfer.from)}:${addressKey(transfer.to)}`;
    if(!internalRoutes.has(id))internalRoutes.set(id,[]);
    internalRoutes.get(id).push(transfer);
  }
  const assetPrices=new Map([["eth",data.market.ethUsd],[addressKey(CONFIG.tokens.cult.address),data.market.cultUsd],
    ...CONFIG.v3.balanceTokens.map(asset=>[addressKey(asset.address),data.market[asset.priceKey]])]);
  for(const transfers of internalRoutes.values()){
    const from=transfers[0].from,to=transfers[0].to,sourceHit=walletHit(from),targetHit=walletHit(to);
    if(!sourceHit||!targetHit)continue;
    const sourceVisual=cultVisualForHit(sourceHit);
    const grouped=Boolean(targetHit.object.userData.flowRecipientContainer)&&!sourceHit.object.userData.flowRecipientContainer;
    const targetVisual=grouped?clusterCentre:cultVisualForHit(targetHit);
    const sourceSelection=view.selectionForHit(sourceHit),targetSelection=view.selectionForHit(targetHit);
    const totals=new Map();
    for(const transfer of transfers){
      if(!totals.has(transfer.asset))totals.set(transfer.asset,{symbol:transfer.symbol,decimals:transfer.decimals,raw:0n});
      totals.get(transfer.asset).raw+=BigInt(transfer.raw);
    }
    const assets=[...totals].map(([id,asset])=>({...asset,id,amount:Number(asset.raw)/10**asset.decimals}));
    const valueUsd=assets.reduce((sum,asset)=>sum+asset.amount*Number(assetPrices.get(asset.id)||0),0);
    const sourceEnvelope=envelopeFor(sourceHit);
    extent=Math.max(extent,addFlowConnection(group,{view,boundsCenter:center,sourceSphere:sourceVisual,targetSphere:targetVisual,
      targetHull:grouped?aggregateObstacle:targetVisual,
      sourceEnvelope,envelopes:flowEnvelopes,
      obstacles:routeObstacles(sourceHit,targetHit,grouped),groups:["outflow","migration","team"],
      kind:"internal-transfer",compact:addressKey(from)===CONFIG.v3.migration
        &&Boolean(walletDefinition(to,CONFIG.v3.wallets)?.migrationRecipient),
      valueUsd,maximumValueUsd:Math.max(maximumValueUsd,valueUsd),
      connectedSelections:[sourceSelection,targetSelection,...(targetHit.object.userData.flowRecipientContainer?[selection]:[])],connectedVisuals:[sourceVisual,targetVisual],
      route:{kicker:"INTERNAL TRANSFER · NOT ADDED TO OUTFLOW",title:`${sourceSelection.title} → ${targetSelection.title}`,
        description:"Observed transfers between the tracked migration/team wallets before external payments or LP funding. These show the preceding wallet steps; the amounts are not added to the cumulative outflow. Different asset steps do not imply a one-to-one allocation of mixed funds.",
        valueUsd,metrics:[["From",sourceSelection.title],["Source wallet",from],["To",targetSelection.title],["Recipient wallet",to],
          ...assets.map(asset=>[asset.symbol,{amount:asset.amount,symbol:asset.symbol}]),
          ["Transfers",transfers.length],["Outflow accounting","Internal · excluded"]],
        explorerUrl:`${CONFIG.network.explorer}${from}`,flowTransactions:transfers}
    }));
  }
  const fundingRoutes=new Map();
  for(const deposit of flow.liquidityDeposits||[]){
    if(!deposit.pools?.includes(CONFIG.v3.pool))continue;
    if(!fundingRoutes.has(deposit.from))fundingRoutes.set(deposit.from,[]);
    fundingRoutes.get(deposit.from).push(deposit);
  }
  for(const [from,records]of fundingRoutes){
    const sourceHit=walletHit(from);
    if(!sourceHit||!poolVisual)continue;
    const sourceVisual=cultVisualForHit(sourceHit),sourceSelection=view.selectionForHit(sourceHit);
    const deposits=new Map();
    for(const record of records)for(const deposit of record.poolFunding||[]){
      if(deposit.pool===CONFIG.v3.pool)deposits.set(`${record.hash}:${deposit.logIndex}:${deposit.asset}`,deposit);
    }
    const totals=new Map();
    for(const deposit of deposits.values()){
      if(!totals.has(deposit.asset))totals.set(deposit.asset,{symbol:deposit.symbol,decimals:deposit.decimals,raw:0n});
      totals.get(deposit.asset).raw+=BigInt(deposit.raw);
    }
    const assets=[...totals].map(([id,asset])=>({...asset,id,amount:Number(asset.raw)/10**asset.decimals}));
    const valueUsd=assets.reduce((sum,asset)=>sum+asset.amount*Number(assetPrices.get(asset.id)||0),0);
    const target=poolExterior||poolVisual;
    extent=Math.max(extent,addFlowConnection(group,{view,boundsCenter:center,sourceSphere:sourceVisual,targetSphere:target,
      sourceEnvelope:sourceHit.object.parent===view.supplyGroup?envelopes[0]:envelopes[1],envelopes,obstacles:connectionObstacles,
      groups:["migration","zkfol-pool","team"],kind:"lp-funding",color:ASH,valueUsd,maximumValueUsd:Math.max(maximumValueUsd,valueUsd),
      connectedSelections:[sourceSelection,poolVisual.mesh.userData.selection],
      connectedVisuals:[sourceVisual,poolVisual,...(poolExterior?[poolExterior]:[])],
      route:{kicker:"LP CREATION / FUNDING",title:`${sourceSelection.title} → zkFOL / WETH pool`,
        description:"A confirmed liquidity-mint transaction for the zkFOL pool. Where canonical receipt data is available, amounts show assets actually transferred into the pool. This retained liquidity is excluded from cumulative external outflows.",
        ...(assets.length?{valueUsd}:{}),metrics:[["From",sourceSelection.title],["Source wallet",from],
          ["To","zkFOL / WETH pool"],["Pool address",CONFIG.v3.pool],
          ...assets.map(asset=>[`${asset.symbol} into pool`,{amount:asset.amount,symbol:asset.symbol}]),
          ...(!assets.length?[["Pool transfer amounts","Unavailable"]]:[]),["Outflow accounting","LP funding · excluded"],
          ["Animation","10 pulse passes · historical funding"]],
        flowTransactions:records,explorerUrl:`${CONFIG.network.explorer}${CONFIG.v3.pool}`}
    }));
  }
  const cultPoolHit=walletHit(CONFIG.protocol.cultWethPair);
  const realizationRoutes=new Map();
  for(const record of flow.poolRealizations||[]){
    if(addressKey(record.pool)!==addressKey(CONFIG.protocol.cultWethPair))continue;
    const recipient=addressKey(record.to);
    if(!realizationRoutes.has(recipient))realizationRoutes.set(recipient,[]);
    realizationRoutes.get(recipient).push(record);
  }
  for(const [recipient,records]of realizationRoutes){
    const targetHit=walletHit(recipient);
    if(!cultPoolHit||!targetHit)continue;
    const tokenVisual=cultVisualForHit(cultPoolHit);
    const sourceVisual=cultLayout.poolExterior||tokenVisual;
    const targetVisual=cultVisualForHit(targetHit);
    const sourceSelection=view.selectionForHit(cultPoolHit),targetSelection=view.selectionForHit(targetHit);
    const totals=new Map(),swaps=new Map();
    for(const record of records){
      if(!totals.has(record.asset))totals.set(record.asset,{symbol:record.symbol,decimals:record.decimals,raw:0n});
      totals.get(record.asset).raw+=BigInt(record.raw);
      swaps.set(record.hash,record);
    }
    const assets=[...totals].map(([id,asset])=>({...asset,id,amount:Number(asset.raw)/10**asset.decimals}));
    const valueUsd=assets.reduce((sum,asset)=>sum+asset.amount*Number(assetPrices.get(asset.id)||0),0);
    const cultIn=[...swaps.values()].reduce((sum,record)=>sum+BigInt(record.cultInRaw),0n);
    const wethOut=[...swaps.values()].reduce((sum,record)=>sum+BigInt(record.poolWethOutRaw),0n);
    extent=Math.max(extent,addFlowConnection(group,{view,boundsCenter:center,
      sourceSphere:sourceVisual,targetSphere:targetVisual,sourceEnvelope:envelopes[0],
      envelopes:flowEnvelopes,obstacles:connectionObstacles,groups:["pool","migration","team","outflow"],
      kind:"cult-realization",valueUsd,maximumValueUsd:Math.max(maximumValueUsd,valueUsd),
      connectedSelections:[sourceSelection,targetSelection],
      connectedVisuals:[tokenVisual,sourceVisual,targetVisual],
      route:{kicker:"CULT POOL · REALISED SALE PROCEEDS",title:`CULT / WETH pool → ${targetSelection.title}`,
        description:"Receipt-confirmed CULT sales released WETH from the CULT pool and delivered these migration-derived monetary proceeds to this wallet. This conversion is shown as provenance; it adds no volume to the cumulative external-outflow bubble. Payments to third parties are counted separately when they leave the tracked wallets.",
        valueUsd,metrics:[["Source","CULT / WETH pool"],["Pool address",CONFIG.protocol.cultWethPair],
          ["Recipient wallet",recipient],["Confirmed sale transactions",swaps.size],
          ["Migration CULT into pool",{amount:Number(cultIn)/1e18,symbol:"CULT"}],
          ["Pool WETH released · gross",{amount:Number(wethOut)/1e18,symbol:"WETH"}],
          ...assets.map(asset=>[`${asset.symbol} received · attributed`,{amount:asset.amount,symbol:asset.symbol}]),
          ["Accounting","Conversion · excluded from external outflow"]],
        flowTransactions:records,explorerUrl:`${CONFIG.network.explorer}${recipient}`}
    }));
  }
  view.groupFocusAnchors.set("outflow",position.clone());
  view.outflowVisual={mesh,radius,position,selection,targets,transitTargets,recipientCluster:{center:position.clone(),radius:clusterRadius}};
  return{extent:extent+.1};
}

