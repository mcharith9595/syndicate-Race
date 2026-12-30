import { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Gamepad2, CloudRain } from 'lucide-react';

interface Vec2 {
  x: number;
  y: number;
}

interface TrackSample {
  x: number;
  y: number;
  tx: number;
  ty: number;
  curvature: number;
  isRamp?: boolean;
}

interface Occluder {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

interface PropBox {
  id: number;
  x: number;
  y: number;
  tier: 'zone0' | 'zone1' | 'hibernated';
  cull: 'rendered' | 'frustum' | 'hiz';
}

interface RainDrop {
  x: number;
  y: number;
  r: number;
  vy: number;
  trail: number;
}

interface CarState {
  id: number;
  name: string;
  role: 'player' | 'racer' | 'police';
  x: number;
  y: number;
  angle: number;
  speed: number;
  steer: number;
  throttle: number;
  brake: number;
  trackIdx: number;
  laneOffset: number;
  brakingConfidence: number;
  massKg: number;
  peakForceN: number;
  maxBrakeN: number;
  topSpeedMps: number;
  tireMu: number;
  downforceClA: number;
  dragCdA: number;
  zone: 'zone0' | 'zone1' | 'spline';
  cull: 'rendered' | 'frustum' | 'hiz';
  color: string;
}

interface LiveStats {
  zone0Count: number;
  zone1Count: number;
  splineCount: number;
  hibernatedCount: number;
  drawnCount: number;
  hizCulled: number;
  frustumCulled: number;
  playerSpeedKmh: number;
  playerSurface: string;
  physicsEstUs: number;
  roster: { name: string; role: string; speedKmh: number; zone: string; cull: string }[];
}

const WORLD_W = 1000;
const WORLD_H = 660;

const CONTROL_POINTS: Vec2[] = [
  { x: 185, y: 158 },
  { x: 465, y: 108 },
  { x: 760, y: 138 },
  { x: 855, y: 292 },
  { x: 760, y: 478 },
  { x: 565, y: 540 },
  { x: 455, y: 422 },
  { x: 350, y: 522 },
  { x: 170, y: 472 },
  { x: 118, y: 312 },
];

// Branching NFS-style Quarry Dirt Shortcut bypassing the lower hairpin chicane
const SHORTCUT_PATH: Vec2[] = [
  { x: 758, y: 468 },
  { x: 645, y: 430 },
  { x: 505, y: 386 },
  { x: 332, y: 446 },
  { x: 192, y: 472 },
];

const OCCLUDERS: Occluder[] = [
  { x: 255, y: 215, w: 120, h: 66, label: 'Tower Block' },
  { x: 515, y: 215, w: 114, h: 70, label: 'Control Complex' },
  { x: 645, y: 325, w: 86, h: 68, label: 'Warehouse' },
];

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function buildTrack(): TrackSample[] {
  const raw: Vec2[] = [];
  const n = CONTROL_POINTS.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL_POINTS[(i - 1 + n) % n];
    const p1 = CONTROL_POINTS[i];
    const p2 = CONTROL_POINTS[(i + 1) % n];
    const p3 = CONTROL_POINTS[(i + 2) % n];
    for (let s = 0; s < 18; s++) raw.push(catmullRom(p0, p1, p2, p3, s / 18));
  }
  return raw.map((p, i) => {
    const prev = raw[(i - 1 + raw.length) % raw.length];
    const next = raw[(i + 1) % raw.length];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const a1 = Math.atan2(p.y - prev.y, p.x - prev.x);
    const a2 = Math.atan2(next.y - p.y, next.x - p.x);
    let dA = a2 - a1;
    while (dA > Math.PI) dA -= Math.PI * 2;
    while (dA < -Math.PI) dA += Math.PI * 2;
    const segLen = (Math.hypot(p.x - prev.x, p.y - prev.y) + Math.hypot(next.x - p.x, next.y - p.y)) * 0.5;
    return {
      x: p.x,
      y: p.y,
      tx: dx / len,
      ty: dy / len,
      curvature: Math.abs(dA) / Math.max(segLen, 1),
      isRamp: i >= 30 && i <= 33,
    };
  });
}

function buildProps(track: TrackSample[]): PropBox[] {
  const out: PropBox[] = [];
  for (let i = 0; i < track.length; i += 4) {
    const t = track[i];
    const nx = -t.ty;
    const ny = t.tx;
    const side = i % 8 === 0 ? 1 : -1;
    out.push({
      id: 100 + i,
      x: t.x + nx * side * 36,
      y: t.y + ny * side * 36,
      tier: 'hibernated',
      cull: 'frustum',
    });
  }
  return out;
}

function buildInitialCars(track: TrackSample[]): CarState[] {
  // Identical SportCoupe envelope for player and AI racers; heavier Interceptor for Police
  const coupe = {
    massKg: 1420,
    peakForceN: 8900,
    maxBrakeN: 16500,
    topSpeedMps: 78,
    tireMu: 1.18,
    downforceClA: 0.42,
    dragCdA: 0.66,
  };
  const interceptor = {
    massKg: 1620,
    peakForceN: 9800,
    maxBrakeN: 18400,
    topSpeedMps: 81,
    tireMu: 1.21,
    downforceClA: 0.50,
    dragCdA: 0.70,
  };

  const roster: { name: string; role: 'player' | 'racer' | 'police'; idx: number; lane: number; conf: number; color: string; spec: typeof coupe }[] = [
    { name: 'Player', role: 'player', idx: 0, lane: -6, conf: 0.96, color: '#e59a24', spec: coupe },
    { name: 'AI-01', role: 'racer', idx: 4, lane: 6, conf: 0.97, color: '#60a5fa', spec: coupe },
    { name: 'AI-02', role: 'racer', idx: 18, lane: -5, conf: 0.94, color: '#94a3b8', spec: coupe },
    { name: 'AI-03', role: 'racer', idx: 56, lane: 4, conf: 0.95, color: '#94a3b8', spec: coupe },
    { name: 'AI-04', role: 'racer', idx: 108, lane: -4, conf: 0.92, color: '#94a3b8', spec: coupe },
    { name: 'PD-Unit 7', role: 'police', idx: 168, lane: 5, conf: 0.96, color: '#ef4444', spec: interceptor },
  ];

  return roster.map((r, i) => {
    const t = track[r.idx % track.length];
    return {
      id: i,
      name: r.name,
      role: r.role,
      x: t.x + -t.ty * r.lane,
      y: t.y + t.tx * r.lane,
      angle: Math.atan2(t.ty, t.tx),
      speed: 26,
      steer: 0,
      throttle: 0,
      brake: 0,
      trackIdx: r.idx % track.length,
      laneOffset: r.lane,
      brakingConfidence: r.conf,
      ...r.spec,
      zone: 'zone0',
      cull: 'rendered',
      color: r.color,
    };
  });
}

function buildRainDrops(): RainDrop[] {
  return Array.from({ length: 28 }, (_, i) => ({
    x: ((i * 97) % WORLD_W),
    y: ((i * 157) % WORLD_H),
    r: 2.2 + (i % 4) * 1.1,
    vy: 28 + (i % 5) * 14,
    trail: 14 + (i % 4) * 10,
  }));
}

function segmentIntersectsRect(x1: number, y1: number, x2: number, y2: number, r: Occluder): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks: [number, number][] = [
    [-dx, x1 - r.x],
    [dx, r.x + r.w - x1],
    [-dy, y1 - r.y],
    [dy, r.y + r.h - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-6) {
      if (q < 0) return false;
    } else {
      const k = q / p;
      if (p < 0) {
        if (k > t1) return false;
        if (k > t0) t0 = k;
      } else {
        if (k < t0) return false;
        if (k < t1) t1 = k;
      }
    }
  }
  return t0 < t1;
}

function isOnShortcut(x: number, y: number): boolean {
  for (let i = 0; i < SHORTCUT_PATH.length - 1; i++) {
    const a = SHORTCUT_PATH[i];
    const b = SHORTCUT_PATH[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lenSq));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    if (Math.hypot(x - px, y - py) < 16) return true;
  }
  return false;
}

function findNearestIdx(track: TrackSample[], x: number, y: number, hint: number): number {
  let best = hint;
  let bestD = Infinity;
  const n = track.length;
  for (let o = -14; o <= 18; o++) {
    const i = (hint + o + n) % n;
    const d = (track[i].x - x) ** 2 + (track[i].y - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function ConfinementSimulator() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackRef = useRef<TrackSample[]>(buildTrack());
  const carsRef = useRef<CarState[]>(buildInitialCars(trackRef.current));
  const propsRef = useRef<PropBox[]>(buildProps(trackRef.current));
  const dropsRef = useRef<RainDrop[]>(buildRainDrops());
  const keysRef = useRef<Record<string, boolean>>({});

  const [paused, setPaused] = useState(false);
  const [manualDrive, setManualDrive] = useState(false);
  const [heavyRain, setHeavyRain] = useState(true);
  const [zone0Radius, setZone0Radius] = useState(140);
  const [zone1Radius, setZone1Radius] = useState(320);
  const [forwardSkew, setForwardSkew] = useState(68);
  const [cameraFov, setCameraFov] = useState(72);
  const [hizOn, setHizOn] = useState(true);

  const [stats, setStats] = useState<LiveStats>({
    zone0Count: 8,
    zone1Count: 14,
    splineCount: 2,
    hibernatedCount: 24,
    drawnCount: 9,
    hizCulled: 4,
    frustumCulled: 35,
    playerSpeedKmh: 94,
    playerSurface: 'Dry Asphalt',
    physicsEstUs: 380,
    roster: [],
  });

  const cfgRef = useRef({ paused, manualDrive, heavyRain, zone0Radius, zone1Radius, forwardSkew, cameraFov, hizOn });
  cfgRef.current = { paused, manualDrive, heavyRain, zone0Radius, zone1Radius, forwardSkew, cameraFov, hizOn };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && cfgRef.current.manualDrive) {
        e.preventDefault();
      }
      keysRef.current[e.key.toLowerCase()] = true;
    };
    const up = (e: KeyboardEvent) => {
      keysRef.current[e.key.toLowerCase()] = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let statsAccum = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const cfg = cfgRef.current;
      const track = trackRef.current;
      const cars = carsRef.current;
      const props = propsRef.current;
      const n = track.length;

      if (!cfg.paused) {
        for (const car of cars) {
          const onShortcut = isOnShortcut(car.x, car.y);
          const gripMult = onShortcut ? 0.58 : cfg.heavyRain ? 0.76 : 1.0;

          if (car.zone === 'spline' && car.role !== 'player') {
            // Pure 1D spline progress tick (zero rendering / rigid-body joint solve)
            const tNow = track[car.trackIdx];
            const cornerCap = tNow.curvature > 0.002 ? Math.min(car.topSpeedMps, Math.sqrt(car.tireMu * gripMult * 9.81 / tNow.curvature) * car.brakingConfidence) : car.topSpeedMps;
            const accel = 9.0 * (car.peakForceN / 8900) * (1 - 0.5 * (car.speed / car.topSpeedMps));
            car.speed = car.speed < cornerCap ? Math.min(cornerCap, car.speed + accel * dt) : Math.max(cornerCap, car.speed - 14 * dt);
            const adv = (car.speed * 1.65 * dt) / 12.0;
            car.trackIdx = (car.trackIdx + Math.max(0.25, adv) >= n ? Math.floor(car.trackIdx + adv) % n : Math.floor(car.trackIdx + (now % 3 === 0 ? 1 : 0))) % n;
            const tNew = track[car.trackIdx];
            car.x = tNew.x + -tNew.ty * car.laneOffset;
            car.y = tNew.y + tNew.tx * car.laneOffset;
            car.angle = Math.atan2(tNew.ty, tNew.tx);
            continue;
          }

          const nearIdx = findNearestIdx(track, car.x, car.y, car.trackIdx);
          car.trackIdx = nearIdx;

          if (car.role === 'player' && cfg.manualDrive) {
            const k = keysRef.current;
            car.throttle = k['w'] || k['arrowup'] ? 1 : 0;
            car.brake = k['s'] || k['arrowdown'] ? 1 : 0;
            car.steer = (k['d'] || k['arrowright'] ? 1 : 0) - (k['a'] || k['arrowleft'] ? 1 : 0);
          } else {
            const look = Math.min(52, Math.max(14, 14 + car.speed * 0.45));
            let tgt = nearIdx;
            let acc = 0;
            for (let s = 1; s < 28; s++) {
              const p0 = track[(nearIdx + s - 1) % n];
              const p1 = track[(nearIdx + s) % n];
              acc += Math.hypot(p1.x - p0.x, p1.y - p0.y);
              tgt = (nearIdx + s) % n;
              if (acc >= look) break;
            }
            const t = track[tgt];
            const des = Math.atan2(t.y + t.tx * car.laneOffset - car.y, t.x + -t.ty * car.laneOffset - car.x);
            let err = des - car.angle;
            while (err > Math.PI) err -= Math.PI * 2;
            while (err < -Math.PI) err += Math.PI * 2;
            car.steer = Math.max(-1, Math.min(1, err / 0.56));

            let req = car.topSpeedMps;
            let dAhead = 0;
            const decel = (car.maxBrakeN / car.massKg) * car.brakingConfidence;
            for (let s = 1; s < 24; s++) {
              const p0 = track[(nearIdx + s - 1) % n];
              const p1 = track[(nearIdx + s) % n];
              dAhead += Math.hypot(p1.x - p0.x, p1.y - p0.y);
              if (p1.curvature > 0.002) {
                const vCorner = Math.min(car.topSpeedMps, Math.sqrt((car.tireMu * gripMult * 9.81) / p1.curvature) * car.brakingConfidence);
                req = Math.min(req, Math.sqrt(vCorner * vCorner + 2 * decel * dAhead));
              }
            }
            const diff = req - car.speed;
            car.throttle = diff >= 1.5 ? Math.max(0.28, 1 - Math.abs(car.steer) * 0.4) : diff < -1 ? 0 : 0.35;
            car.brake = diff < -1 ? Math.min(1, -diff / 12) : 0;
          }

          const drag = 0.5 * 1.225 * car.dragCdA * car.speed * Math.abs(car.speed);
          const rolling = 0.015 * car.massKg * 9.81 * Math.sign(car.speed);
          const drive = car.throttle * car.peakForceN * (1 - 0.55 * (car.speed / car.topSpeedMps)) * (onShortcut ? 0.85 : 1);
          const brk = car.brake * car.maxBrakeN * gripMult * Math.sign(car.speed);
          car.speed = Math.max(0, Math.min(car.topSpeedMps, car.speed + ((drive - brk - drag - rolling) / car.massKg) * dt * 2.2));
          car.angle += car.steer * (car.speed / (car.speed * 0.032 + 12)) * 1.15 * dt;
          car.x = Math.max(32, Math.min(WORLD_W - 32, car.x + Math.cos(car.angle) * car.speed * 1.65 * dt));
          car.y = Math.max(32, Math.min(WORLD_H - 32, car.y + Math.sin(car.angle) * car.speed * 1.65 * dt));
        }
      }

      const player = cars[0];
      const fwdX = Math.cos(player.angle);
      const fwdY = Math.sin(player.angle);
      // Forward-skewed bubble anchor (Section 2 of spec)
      const bubbleX = player.x + fwdX * cfg.forwardSkew;
      const bubbleY = player.y + fwdY * cfg.forwardSkew;
      const camX = player.x - fwdX * 26;
      const camY = player.y - fwdY * 26;
      const halfFov = ((cfg.cameraFov * Math.PI) / 180) * 0.5;
      const frustumLen = Math.max(cfg.zone1Radius + 60, 380);

      let zone0Count = 0;
      let zone1Count = 0;
      let splineCount = 0;
      let hibernatedCount = 0;
      let drawnCount = 0;
      let hizCulled = 0;
      let frustumCulled = 0;

      const evalCull = (x: number, y: number, isPlayer: boolean): 'rendered' | 'frustum' | 'hiz' => {
        if (isPlayer) return 'rendered';
        const dx = x - camX;
        const dy = y - camY;
        if (Math.hypot(dx, dy) > frustumLen) return 'frustum';
        let diff = Math.atan2(dy, dx) - player.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > halfFov) return 'frustum';
        if (cfg.hizOn && OCCLUDERS.some((o) => segmentIntersectsRect(camX, camY, x, y, o))) return 'hiz';
        return 'rendered';
      };

      for (const car of cars) {
        if (car.role === 'player') {
          car.zone = 'zone0';
          car.cull = 'rendered';
          zone0Count++;
          drawnCount++;
          continue;
        }
        const dPlayer = Math.hypot(car.x - player.x, car.y - player.y) || 1;
        const fwdDot = ((car.x - player.x) / dPlayer) * fwdX + ((car.y - player.y) / dPlayer) * fwdY;
        const dBubble = Math.hypot(car.x - bubbleX, car.y - bubbleY);
        const closeRear = dPlayer < 36;

        car.cull = evalCull(car.x, car.y, false);
        if (fwdDot < -0.25 && !closeRear) {
          car.zone = 'spline';
        } else if (dBubble <= cfg.zone0Radius && (car.cull === 'rendered' || closeRear)) {
          car.zone = 'zone0';
        } else if (dBubble <= cfg.zone1Radius && car.cull !== 'frustum') {
          car.zone = 'zone1';
        } else {
          car.zone = 'spline';
        }

        if (car.zone === 'zone0') zone0Count++;
        else if (car.zone === 'zone1') zone1Count++;
        else splineCount++;

        if (car.cull === 'rendered') drawnCount++;
        else if (car.cull === 'hiz') hizCulled++;
        else frustumCulled++;
      }

      for (const p of props) {
        const dBubble = Math.hypot(p.x - bubbleX, p.y - bubbleY);
        p.cull = evalCull(p.x, p.y, false);
        if (p.cull === 'frustum') {
          p.tier = 'hibernated';
          hibernatedCount++;
          frustumCulled++;
        } else if (dBubble <= cfg.zone0Radius) {
          p.tier = 'zone0';
          zone0Count++;
          if (p.cull === 'hiz') hizCulled++;
          else drawnCount++;
        } else if (dBubble <= cfg.zone1Radius) {
          p.tier = 'zone1';
          zone1Count++;
          if (p.cull === 'hiz') hizCulled++;
          else drawnCount++;
        } else {
          p.tier = 'hibernated';
          hibernatedCount++;
          if (p.cull === 'hiz') hizCulled++;
          else drawnCount++;
        }
      }

      // Draw Canvas
      ctx.fillStyle = '#090d12';
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);

      // Grid
      ctx.strokeStyle = 'rgba(255,255,255,0.032)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < WORLD_W; gx += 40) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, WORLD_H); ctx.stroke();
      }
      for (let gy = 0; gy < WORLD_H; gy += 40) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(WORLD_W, gy); ctx.stroke();
      }

      // Skewed Confinement Zones
      ctx.save();
      ctx.beginPath();
      ctx.arc(bubbleX, bubbleY, cfg.zone1Radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(96, 165, 250, 0.045)';
      ctx.fill();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.45)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(bubbleX, bubbleY, cfg.zone0Radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(229, 154, 36, 0.08)';
      ctx.fill();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(229, 154, 36, 0.78)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Skew vector line
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(bubbleX, bubbleY);
      ctx.strokeStyle = 'rgba(229, 154, 36, 0.4)';
      ctx.stroke();
      ctx.restore();

      // Frustum wedge
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(camX, camY);
      ctx.arc(camX, camY, frustumLen, player.angle - halfFov, player.angle + halfFov);
      ctx.closePath();
      ctx.fillStyle = 'rgba(230, 237, 243, 0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(230, 237, 243, 0.28)';
      ctx.stroke();
      ctx.restore();

      // Branching NFS Quarry Dirt Shortcut
      ctx.save();
      ctx.beginPath();
      SHORTCUT_PATH.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.strokeStyle = '#57402a';
      ctx.lineWidth = 18;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.setLineDash([5, 7]);
      ctx.strokeStyle = 'rgba(229, 154, 36, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#d4a373';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('Dirt Shortcut (μ=0.58)', 568, 405);
      ctx.restore();

      // Main Track Asphalt
      ctx.save();
      ctx.beginPath();
      track.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.strokeStyle = cfg.heavyRain ? '#141e2b' : '#18212c';
      ctx.lineWidth = 38;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.setLineDash([8, 12]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Stunt Barrel-Roll Ramp marker
      const ramp = track[31];
      ctx.save();
      ctx.translate(ramp.x, ramp.y);
      ctx.rotate(Math.atan2(ramp.ty, ramp.tx));
      ctx.fillStyle = 'rgba(229, 154, 36, 0.35)';
      ctx.strokeStyle = '#e59a24';
      ctx.fillRect(-14, -14, 28, 28);
      ctx.strokeRect(-14, -14, 28, 28);
      ctx.restore();
      ctx.fillStyle = '#f0a837';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('Stunt Ramp', ramp.x, ramp.y - 24);

      // Hi-Z occlusion shadows
      if (cfg.hizOn) {
        ctx.save();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
        for (const occ of OCCLUDERS) {
          const cs = [
            { x: occ.x, y: occ.y },
            { x: occ.x + occ.w, y: occ.y },
            { x: occ.x + occ.w, y: occ.y + occ.h },
            { x: occ.x, y: occ.y + occ.h },
          ];
          for (let i = 0; i < 4; i++) {
            const c1 = cs[i];
            const c2 = cs[(i + 1) % 4];
            const a1 = Math.atan2(c1.y - camY, c1.x - camX);
            const a2 = Math.atan2(c2.y - camY, c2.x - camX);
            ctx.beginPath();
            ctx.moveTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y);
            ctx.lineTo(c2.x + Math.cos(a2) * 320, c2.y + Math.sin(a2) * 320);
            ctx.lineTo(c1.x + Math.cos(a1) * 320, c1.y + Math.sin(a1) * 320);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // Buildings
      for (const occ of OCCLUDERS) {
        ctx.fillStyle = '#1f2937';
        ctx.strokeStyle = '#3b4a5e';
        ctx.fillRect(occ.x, occ.y, occ.w, occ.h);
        ctx.strokeRect(occ.x, occ.y, occ.w, occ.h);
        ctx.fillStyle = '#93a0b0';
        ctx.font = '500 10.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(occ.label, occ.x + occ.w / 2, occ.y + occ.h / 2 + 4);
      }

      // Props
      for (const p of props) {
        if (p.cull === 'rendered') {
          ctx.fillStyle = p.tier === 'zone0' ? '#22c55e' : '#60a5fa';
          ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
        } else if (p.cull === 'hiz') {
          ctx.strokeStyle = '#ef4444';
          ctx.strokeRect(p.x - 3, p.y - 3, 6, 6);
        } else {
          ctx.fillStyle = '#334155';
          ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
        }
      }

      // Vehicles
      for (const car of cars) {
        ctx.save();
        ctx.translate(car.x, car.y);
        ctx.rotate(car.angle);
        if (car.zone === 'spline') {
          ctx.strokeStyle = car.role === 'police' ? '#ef4444' : '#64748b';
          ctx.setLineDash([2, 2]);
          ctx.strokeRect(-9, -5, 18, 10);
          ctx.setLineDash([]);
        } else if (car.cull === 'hiz') {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(-10, -5.5, 20, 11);
        } else {
          ctx.fillStyle = car.color;
          ctx.fillRect(-10, -5.5, 20, 11);
          ctx.fillStyle = '#0b0f14';
          ctx.fillRect(3, -4, 4, 8);
        }
        ctx.restore();

        ctx.fillStyle = car.role === 'player' ? '#f0a837' : car.zone === 'spline' ? '#64748b' : car.role === 'police' ? '#f87171' : '#cbd5e1';
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        const tag = car.zone === 'spline' ? ' [1D]' : car.cull === 'hiz' ? ' [Hi-Z]' : '';
        ctx.fillText(`${car.name}${tag}`, car.x, car.y - 10);
      }

      // Optional Rain & Lens Teardrop Preview Overlay
      if (cfg.heavyRain) {
        const shear = (player.speed / 78) * 18;
        ctx.save();
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 42; i++) {
          const rx = ((i * 73 + now * 0.45) % (WORLD_W + 60)) - 30;
          const ry = ((i * 119 + now * 0.9) % (WORLD_H + 60)) - 30;
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 3 - shear * 0.4, ry + 18 + shear * 0.3);
          ctx.stroke();
        }
        // Subtle sliding lens droplets
        for (const d of dropsRef.current) {
          d.y += (d.vy + player.speed * 0.35) * dt;
          d.x += (d.x < WORLD_W * 0.5 ? -1 : 1) * shear * dt * 1.4;
          if (d.y > WORLD_H + 20 || d.x < -20 || d.x > WORLD_W + 20) {
            d.y = -10;
            d.x = ((d.x + 317 + WORLD_W) % WORLD_W);
          }
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x, d.y - d.trail);
          ctx.strokeStyle = 'rgba(224, 242, 254, 0.14)';
          ctx.lineWidth = d.r * 0.65;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(224, 242, 254, 0.18)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Corner HUD legend
      ctx.textAlign = 'left';
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#e59a24';
      ctx.fillText(`Zone 0: ${cfg.zone0Radius}m (skew +${cfg.forwardSkew}m)`, 16, 22);
      ctx.fillStyle = '#60a5fa';
      ctx.fillText(`Zone 1: ${cfg.zone1Radius}m · ${cfg.hizOn ? 'Hi-Z On' : 'Frustum Only'}`, 16, 38);
      ctx.fillStyle = '#93a0b0';
      ctx.fillText(`Weather: ${cfg.heavyRain ? 'Heavy Rain (Wet μ×0.76)' : 'Clear (Dry μ×1.00)'}`, 16, 54);

      statsAccum += dt;
      if (statsAccum >= 0.15) {
        statsAccum = 0;
        const surf = isOnShortcut(player.x, player.y)
          ? 'Dirt Shortcut (μ×0.58)'
          : cfg.heavyRain
            ? 'Wet Asphalt (μ×0.76)'
            : 'Dry Asphalt (μ×1.00)';
        setStats({
          zone0Count,
          zone1Count,
          splineCount,
          hibernatedCount,
          drawnCount,
          hizCulled,
          frustumCulled,
          playerSpeedKmh: Math.round(player.speed * 3.6),
          playerSurface: surf,
          physicsEstUs: Math.round(zone0Count * 36 + zone1Count * 8 + splineCount * 1.5),
          roster: cars.map((c) => ({
            name: c.name,
            role: c.role === 'police' ? 'Pursuit Unit' : c.role === 'player' ? 'Player' : 'AI Racer',
            speedKmh: Math.round(c.speed * 3.6),
            zone: c.zone === 'zone0' ? 'Zone 0 (Full)' : c.zone === 'zone1' ? 'Zone 1 (LOD2–3)' : 'Out-of-Bubble (1D)',
            cull: c.cull === 'rendered' ? 'Drawn' : c.cull === 'hiz' ? 'Hi-Z Culled' : 'Frustum Culled',
          })),
        });
      }

      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f2937] pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
            Skewed Confinement Bubble, Shortcut & Weather Preview
          </h2>
          <p className="mt-1 text-sm text-[#93a0b0]">
            Rear entities instantly drop to 1D spline progress ticks or hibernate. Toggle rain to preview wet friction scaling and windshield teardrop streaks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setHeavyRain((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              heavyRain
                ? 'bg-[#60a5fa]/15 border-[#60a5fa] text-[#93c5fd]'
                : 'bg-[#111720] border-[#2d3b4e] text-[#93a0b0] hover:text-[#e6edf3]'
            }`}
          >
            <CloudRain className="w-3.5 h-3.5" />
            {heavyRain ? 'Rain & Teardrops' : 'Clear Weather'}
          </button>
          <button
            onClick={() => setManualDrive((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              manualDrive
                ? 'bg-[#e59a24]/15 border-[#e59a24] text-[#f0a837]'
                : 'bg-[#111720] border-[#2d3b4e] text-[#e6edf3] hover:bg-[#161e29]'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5" />
            {manualDrive ? 'Manual (WASD)' : 'Autopilot'}
          </button>
          <button
            onClick={() => setPaused((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#2d3b4e] bg-[#111720] text-[#e6edf3] hover:bg-[#161e29] whitespace-nowrap"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            onClick={() => { carsRef.current = buildInitialCars(trackRef.current); }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#2d3b4e] bg-[#111720] text-[#93a0b0] hover:text-[#e6edf3] whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
        <div className="rounded-lg border border-[#1f2937] bg-[#090d12] overflow-hidden">
          <canvas ref={canvasRef} width={WORLD_W} height={WORLD_H} className="w-full h-auto block" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#1f2937] bg-[#111720] px-4 py-2.5 text-xs text-[#93a0b0]">
            <span>Amber ring: Zone 0</span>
            <span aria-hidden="true">·</span>
            <span>Blue ring: Zone 1</span>
            <span aria-hidden="true">·</span>
            <span>Dashed box [1D]: Out-of-bubble spline tick</span>
            <span aria-hidden="true">·</span>
            <span>Red box [Hi-Z]: Occluded</span>
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-4 space-y-3.5">
            <h3 className="text-sm font-semibold text-[#e6edf3]">Zone & Culling Controls</h3>
            <ControlSlider label="Zone 0 Radius" value={zone0Radius} min={75} max={220} suffix=" m" accent="#e59a24" onChange={setZone0Radius} />
            <ControlSlider label="Zone 1 Radius" value={zone1Radius} min={Math.max(180, zone0Radius + 40)} max={440} suffix=" m" accent="#60a5fa" onChange={setZone1Radius} />
            <ControlSlider label="Forward Skew" value={forwardSkew} min={0} max={130} suffix=" m" accent="#e59a24" onChange={setForwardSkew} />
            <ControlSlider label="Camera FOV" value={cameraFov} min={45} max={100} suffix="°" accent="#93a0b0" onChange={setCameraFov} />

            <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-[#0b0f14] border border-[#1f2937]">
              <button
                onClick={() => setHizOn(false)}
                className={`py-1.5 text-xs font-medium rounded ${!hizOn ? 'bg-[#1f2937] text-[#e6edf3]' : 'text-[#93a0b0]'}`}
              >
                Frustum Only
              </button>
              <button
                onClick={() => setHizOn(true)}
                className={`py-1.5 text-xs font-medium rounded ${hizOn ? 'bg-[#e59a24] text-[#0b0f14]' : 'text-[#93a0b0]'}`}
              >
                Frustum + Hi-Z
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-4 space-y-3">
            <h3 className="text-sm font-semibold text-[#e6edf3]">Confinement Partition</h3>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div><dt className="text-[#93a0b0]">Zone 0 Active</dt><dd className="font-mono tabular-nums text-base text-[#e59a24]">{stats.zone0Count}</dd></div>
              <div><dt className="text-[#93a0b0]">Zone 1 Mid</dt><dd className="font-mono tabular-nums text-base text-[#60a5fa]">{stats.zone1Count}</dd></div>
              <div><dt className="text-[#93a0b0]">1D Spline Units</dt><dd className="font-mono tabular-nums text-base text-[#e6edf3]">{stats.splineCount}</dd></div>
              <div><dt className="text-[#93a0b0]">Hibernated Props</dt><dd className="font-mono tabular-nums text-base text-[#93a0b0]">{stats.hibernatedCount}</dd></div>
              <div><dt className="text-[#93a0b0]">Drawn Objects</dt><dd className="font-mono tabular-nums text-base text-[#22c55e]">{stats.drawnCount}</dd></div>
              <div><dt className="text-[#93a0b0]">Hi-Z / Frustum</dt><dd className="font-mono tabular-nums text-base text-[#e6edf3]">{stats.hizCulled} / {stats.frustumCulled}</dd></div>
            </dl>
            <div className="pt-2.5 border-t border-[#1f2937] text-xs space-y-1">
              <div className="flex justify-between"><span className="text-[#93a0b0]">Player Speed</span><span className="font-mono tabular-nums text-[#e6edf3]">{stats.playerSpeedKmh} km/h</span></div>
              <div className="flex justify-between"><span className="text-[#93a0b0]">Active Surface</span><span className="font-mono text-[#e59a24]">{stats.playerSurface}</span></div>
              <div className="flex justify-between"><span className="text-[#93a0b0]">Est. Tick Budget</span><span className="font-mono tabular-nums text-[#e6edf3]">{stats.physicsEstUs} µs</span></div>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-[#1f2937] bg-[#111720] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#1f2937] text-[#93a0b0]">
            <tr>
              <th className="py-2.5 px-4 font-medium">Unit</th>
              <th className="py-2.5 px-4 font-medium">Role</th>
              <th className="py-2.5 px-4 font-medium">Simulation Tier</th>
              <th className="py-2.5 px-4 font-medium">Visibility</th>
              <th className="py-2.5 px-4 font-medium text-right">Speed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1f2937]/70">
            {stats.roster.map((r) => (
              <tr key={r.name} className={r.role === 'Player' ? 'bg-[#e59a24]/[0.05]' : 'hover:bg-[#161e29]'}>
                <td className="py-2 px-4 font-mono text-[#e6edf3] font-medium">{r.name}</td>
                <td className="py-2 px-4 text-[#93a0b0]">{r.role}</td>
                <td className="py-2 px-4 text-[#e6edf3]">{r.zone}</td>
                <td className="py-2 px-4">
                  <span className={r.cull === 'Drawn' ? 'text-[#22c55e]' : r.cull === 'Hi-Z Culled' ? 'text-[#ef4444]' : 'text-[#93a0b0]'}>
                    {r.cull}
                  </span>
                </td>
                <td className="py-2 px-4 text-right font-mono tabular-nums text-[#e6edf3]">{r.speedKmh} km/h</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ControlSlider({
  label,
  value,
  min,
  max,
  suffix,
  accent,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  suffix: string;
  accent: string;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-[#93a0b0]">{label}</span>
        <span className="font-mono tabular-nums text-[#e6edf3]">{value}{suffix}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
        style={{ accentColor: accent }}
      />
    </label>
  );
}
