import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { PAD7_SPECS, TOOLCHAIN_CHECKLIST } from '../data/architectureData';

const STORAGE_KEY = 'apexrust_pad7_checklist_v2';

interface BudgetPreset {
  label: string;
  texturesMb: number;
  geometryMb: number;
  physicsMb: number;
  targetsMb: number;
  osEngineMb: number;
}

const PRESETS: BudgetPreset[] = [
  { label: 'Minimal (2.0 GB)', texturesMb: 860, geometryMb: 380, physicsMb: 96, targetsMb: 120, osEngineMb: 590 },
  { label: 'Balanced Tablet (3.1 GB)', texturesMb: 1520, geometryMb: 640, physicsMb: 140, targetsMb: 180, osEngineMb: 680 },
  { label: 'High Detail (4.5 GB)', texturesMb: 2350, geometryMb: 980, physicsMb: 196, targetsMb: 260, osEngineMb: 780 },
];

export function BudgetPlanner() {
  const [texturesMb, setTexturesMb] = useState(1520);
  const [geometryMb, setGeometryMb] = useState(640);
  const [physicsMb, setPhysicsMb] = useState(140);
  const [targetsMb, setTargetsMb] = useState(180);
  const [osEngineMb, setOsEngineMb] = useState(680);
  const [sgsrScale, setSgsrScale] = useState(72);
  const [sgsrMode, setSgsrMode] = useState<'SGSR 1.0' | 'SGSR 2.0' | 'Native'>('SGSR 1.0');
  const [afmeEnabled, setAfmeEnabled] = useState(true);

  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(checked));
    } catch {
      // Ignore storage errors
    }
  }, [checked]);

  const totalMb = texturesMb + geometryMb + physicsMb + targetsMb + osEngineMb;
  const totalGb = totalMb / 1024;
  const hardCapMb = 5120;
  const minTargetMb = 2048;

  // Xiaomi Pad 7 3.2K panel (3200 x 2136)
  const displayW = 3200;
  const displayH = 2136;
  const effectiveScale = sgsrMode === 'Native' ? 1.0 : sgsrScale / 100;
  const internalW = Math.round(displayW * effectiveScale) & ~1;
  const internalH = Math.round(displayH * effectiveScale) & ~1;
  const pixelRatioPct = Math.round(((internalW * internalH) / (displayW * displayH)) * 100);
  const bandwidthSavedPct = 100 - pixelRatioPct;

  const statusLabel =
    totalMb > hardCapMb
      ? 'Exceeds 5 GB cap'
      : totalMb < minTargetMb
        ? 'Under 2 GB floor (ultra lean)'
        : 'Within 2–5 GB target';
  const statusColor =
    totalMb > hardCapMb ? 'text-[#ef4444]' : totalMb < minTargetMb ? 'text-[#60a5fa]' : 'text-[#22c55e]';

  const segments = [
    { label: 'ASTC / KTX2 Textures', value: texturesMb, color: '#e59a24' },
    { label: 'CDLOD Terrain & GLBs', value: geometryMb, color: '#60a5fa' },
    { label: 'Rapier3D Physics', value: physicsMb, color: '#22c55e' },
    { label: 'Forward + Hi-Z + Rain', value: targetsMb, color: '#a78bfa' },
    { label: 'HyperOS + Engine Host', value: osEngineMb, color: '#64748b' },
  ];

  const applyPreset = (p: BudgetPreset) => {
    setTexturesMb(p.texturesMb);
    setGeometryMb(p.geometryMb);
    setPhysicsMb(p.physicsMb);
    setTargetsMb(p.targetsMb);
    setOsEngineMb(p.osEngineMb);
  };

  const copyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1400);
    } catch {
      setCopiedId(null);
    }
  };

  const completedCount = TOOLCHAIN_CHECKLIST.filter((i) => checked[i.id]).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f2937] pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
            Xiaomi Pad 7 Memory, SGSR & Vulkan Budget
          </h2>
          <p className="mt-1 text-sm text-[#93a0b0]">
            Sized for Snapdragon 7+ Gen 3 / Adreno GPU with SGSR 1.0/2.0 dynamic scaling and AFME 2.0 frame-motion fallback on 12 GB LPDDR5X.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 rounded-md bg-[#111720] border border-[#1f2937]">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => applyPreset(p)}
              className="px-3 py-1.5 text-xs font-medium rounded text-[#e6edf3] hover:bg-[#1f2937] transition-colors whitespace-nowrap"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Hardware Spec Strip */}
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4 rounded-lg border border-[#1f2937] bg-[#111720] p-5">
        {PAD7_SPECS.map((spec) => (
          <div key={spec.label} className="space-y-0.5">
            <dt className="text-xs text-[#93a0b0]">{spec.label}</dt>
            <dd className="text-sm font-medium text-[#e6edf3] font-mono">{spec.value}</dd>
          </div>
        ))}
      </dl>

      {/* SGSR 1.0/2.0 & AFME 2.0 Upscaling Calculator */}
      <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-6 items-center">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#e6edf3]">SGSR Upscaler & Frame-Pacing Scaling</h3>
              <p className="text-xs text-[#93a0b0]">Target panel: 3200 × 2136 (Xiaomi Pad 7 3.2K high-refresh display)</p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-md bg-[#0b0f14] border border-[#1f2937]">
              {(['SGSR 1.0', 'SGSR 2.0', 'Native'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setSgsrMode(m)}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    sgsrMode === m ? 'bg-[#e59a24] text-[#0b0f14]' : 'text-[#93a0b0] hover:text-[#e6edf3]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-[#93a0b0]">Internal Render Scale</span>
              <span className="font-mono tabular-nums text-[#e59a24]">
                {sgsrMode === 'Native' ? '100% (Native)' : `${sgsrScale}%`}
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={90}
              value={sgsrScale}
              disabled={sgsrMode === 'Native'}
              onChange={(e) => setSgsrScale(Number(e.target.value))}
              className="w-full accent-[#e59a24] disabled:opacity-40"
            />
          </label>

          <label className="flex items-center gap-2.5 text-xs text-[#e6edf3] cursor-pointer">
            <input
              type="checkbox"
              checked={afmeEnabled}
              onChange={() => setAfmeEnabled((v) => !v)}
              className="accent-[#e59a24]"
            />
            Prefer Adreno Frame Motion Engine 2.0 when Vulkan extension is exposed (fallback: SGSR adaptive pacing)
          </label>
        </div>

        <dl className="grid grid-cols-2 gap-4 border-t lg:border-t-0 lg:border-l border-[#1f2937] pt-4 lg:pt-0 lg:pl-6 text-xs">
          <div>
            <dt className="text-[#93a0b0]">Internal Resolution</dt>
            <dd className="font-mono tabular-nums text-base font-medium text-[#e6edf3]">
              {internalW}×{internalH}
            </dd>
          </div>
          <div>
            <dt className="text-[#93a0b0]">Fragment Load Saved</dt>
            <dd className="font-mono tabular-nums text-base font-medium text-[#22c55e]">
              {bandwidthSavedPct}%
            </dd>
          </div>
          <div>
            <dt className="text-[#93a0b0]">Active Pacing Mode</dt>
            <dd className="font-mono text-[#e59a24]">
              {afmeEnabled ? 'AFME 2.0 -> Fallback' : 'Direct Present'}
            </dd>
          </div>
          <div>
            <dt className="text-[#93a0b0]">Shaded Pixels</dt>
            <dd className="font-mono tabular-nums text-[#e6edf3]">{pixelRatioPct}% of 3.2K</dd>
          </div>
        </dl>
      </div>

      {/* Budget Interactive Allocation */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
        <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-xs text-[#93a0b0]">Projected Runtime Footprint</div>
              <div className="mt-1 flex items-baseline gap-3">
                <span className="font-mono tabular-nums text-3xl font-semibold text-[#e6edf3]">
                  {totalGb.toFixed(2)} GB
                </span>
                <span className="font-mono tabular-nums text-xs text-[#93a0b0]">
                  ({totalMb.toLocaleString()} MB / 5,120 MB cap)
                </span>
              </div>
            </div>
            <span className={`text-xs font-medium ${statusColor}`}>{statusLabel}</span>
          </div>

          <div className="space-y-2">
            <div className="relative h-5 w-full rounded bg-[#0b0f14] border border-[#1f2937] overflow-hidden flex">
              {segments.map((seg) => (
                <div
                  key={seg.label}
                  style={{ width: `${(seg.value / 6144) * 100}%`, backgroundColor: seg.color }}
                  className="h-full transition-[width] duration-150"
                  title={`${seg.label}: ${seg.value} MB`}
                />
              ))}
              <div
                style={{ left: `${(hardCapMb / 6144) * 100}%` }}
                className="absolute top-0 bottom-0 w-px bg-[#ef4444]"
              />
            </div>
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#687689]">
              <span>0 GB</span>
              <span>2.0 GB min</span>
              <span className="text-[#ef4444]">5.0 GB ceiling</span>
              <span>6.0 GB</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 pt-2 border-t border-[#1f2937]">
            <SliderRow label="ASTC / KTX2 Texture Cache" value={texturesMb} min={512} max={3200} step={32} color="#e59a24" onChange={setTexturesMb} />
            <SliderRow label="CDLOD Terrain & GLBs" value={geometryMb} min={200} max={1400} step={20} color="#60a5fa" onChange={setGeometryMb} />
            <SliderRow label="Rapier3D Physics Arena" value={physicsMb} min={64} max={384} step={8} color="#22c55e" onChange={setPhysicsMb} />
            <SliderRow label="Forward + Hi-Z + Rain Targets" value={targetsMb} min={96} max={512} step={16} color="#a78bfa" onChange={setTargetsMb} />
            <SliderRow label="HyperOS & Engine Overhead" value={osEngineMb} min={480} max={1024} step={16} color="#64748b" onChange={setOsEngineMb} />
          </div>
        </div>

        <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#e6edf3]">Pad 7 Toolchain Checklist</h3>
            <span className="font-mono tabular-nums text-xs text-[#93a0b0]">
              {completedCount}/{TOOLCHAIN_CHECKLIST.length}
            </span>
          </div>
          <div className="space-y-3">
            {TOOLCHAIN_CHECKLIST.map((item) => {
              const isDone = !!checked[item.id];
              return (
                <div key={item.id} className="rounded-md border border-[#1f2937] bg-[#0b0f14] p-3 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isDone}
                      onChange={() => setChecked((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                      className="mt-0.5 accent-[#e59a24]"
                    />
                    <span className={`text-xs leading-snug ${isDone ? 'text-[#687689] line-through' : 'text-[#e6edf3]'}`}>
                      {item.title}
                    </span>
                  </label>
                  <div className="flex items-center justify-between gap-2 rounded bg-[#111720] px-2.5 py-1.5">
                    <code className="text-[11px] font-mono text-[#93a0b0] truncate">{item.command}</code>
                    <button
                      onClick={() => copyCommand(item.id, item.command)}
                      className="text-[#93a0b0] hover:text-[#e6edf3] shrink-0"
                      title="Copy command"
                    >
                      {copiedId === item.id ? <Check className="w-3.5 h-3.5 text-[#22c55e]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  color,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  color: string;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-[#93a0b0] flex items-center gap-2">
          <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: color }} />
          {label}
        </span>
        <span className="font-mono tabular-nums text-[#e6edf3]">{value} MB</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#e59a24]"
      />
    </label>
  );
}
