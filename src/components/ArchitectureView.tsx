import { ArrowRight, Download } from 'lucide-react';
import { CRATE_GRAPH, PHASE_ROADMAP } from '../data/architectureData';

import { WORKSPACE_FILES } from '../data/phase1Files';

interface ArchitectureViewProps {
  onNavigate: (tab: 'architecture' | 'files' | 'roster' | 'simulator' | 'budget') => void;
  onDownloadScaffold: () => void;
  onOpenConfirm: () => void;
}

export function ArchitectureView({
  onNavigate,
  onDownloadScaffold,
  onOpenConfirm,
}: ArchitectureViewProps) {
  return (
    <div className="space-y-10">
      {/* Opening Hero Brief */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-8 items-start border-b border-[#1f2937] pb-8">
        <div className="space-y-4">
          <p className="text-xs font-medium text-[#e59a24]">
            Phase 1 Signed Off · Phase 2 Delivered · Awaiting Confirmation for Phase 3
          </p>
          <h1
            className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#e6edf3] max-w-2xl"
            style={{ textWrap: 'balance' }}
          >
            Hyper-Realistic Open-World & Pursuit Engine in Pure Rust
          </h1>
          <p className="text-sm sm:text-base text-[#93a0b0] max-w-[65ch] leading-relaxed">
            8-crate Cargo workspace plus offline Blender Python (bpy) pipeline, now featuring Rapier3D chained revolute wheel joints, surface-aware curb/ramp raycasts, Pacejka Magic Formula tires, RPM/LSD drivetrain, anti-roll weight transfer, and a live wgpu Vulkan swapchain for desktop and Android.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={onDownloadScaffold}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-[#e59a24] text-[#0b0f14] hover:bg-[#f0a837] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              Download Phase 2 Workspace
            </button>
            <button
              onClick={() => onNavigate('simulator')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md border border-[#2d3b4e] bg-[#111720] text-[#e6edf3] hover:bg-[#161e29] transition-colors whitespace-nowrap shrink-0"
            >
              Open Confinement Simulator
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Concise Operating Rules Summary */}
        <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#e6edf3]">Phase 2 Engine Guarantees</h2>
          <ul className="space-y-2.5 text-xs text-[#93a0b0] leading-relaxed">
            <li>
              <span className="text-[#e6edf3] font-medium">Chained-joint suspension.</span> Rapier3D revolute steering knuckles and axle hubs (gavlig-style) at 120 Hz.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">Pacejka &amp; LSD drivetrain.</span> Combined-slip friction ellipse, puncture grip drop, anti-roll bars, and torque curves.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">Live Vulkan swapchain.</span> Shared winit + wgpu 24 frame loop for desktop and Android arm64-v8a.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">Honest spline simulation.</span> Unseen rivals drop to 1D math ticks — zero rubber-banding.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">Phased delivery.</span> Phase 3 (Weather, Teardrop Lens &amp; CDLOD) waits for your confirmation.
            </li>
          </ul>
        </div>
      </section>

      {/* Cargo Crate Dependency Architecture */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
              01. Cargo Workspace Topology
            </h2>
            <p className="mt-1 text-sm text-[#93a0b0]">
              Clean separation lets deterministic physics and AI tests run natively on desktop while cross-compiling cleanly to Android.
            </p>
          </div>
          <button
            onClick={() => onNavigate('files')}
            className="text-xs font-medium text-[#e59a24] hover:underline whitespace-nowrap"
          >
            Inspect all {WORKSPACE_FILES.length} source files
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {CRATE_GRAPH.map((crate) => (
            <button
              key={crate.id}
              onClick={() => onNavigate('files')}
              className="text-left rounded-lg border border-[#1f2937] bg-[#111720] hover:border-[#2d3b4e] hover:bg-[#161e29] p-5 transition-colors space-y-2.5 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-[#e6edf3]">
                    {crate.name}
                  </span>
                  <span
                    className={`text-[11px] font-medium ${
                      crate.runtime === '100% Rust' ? 'text-[#e59a24]' : 'text-[#60a5fa]'
                    }`}
                  >
                    {crate.runtime}
                  </span>
                </div>
                <p className="text-xs text-[#93a0b0] leading-relaxed">{crate.role}</p>
              </div>

              <div className="pt-2 border-t border-[#1f2937] text-[11px] font-mono text-[#687689]">
                deps: {crate.deps.join(' · ')}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Phased Delivery Roadmap */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
              02. Phased Delivery Gate
            </h2>
            <p className="mt-1 text-sm text-[#93a0b0]">
              Each phase ships as a clean, compilable increment. Confirm Phase 2 when ready to unlock filmic weather shaders, teardrop lenses, and CDLOD terrain streaming.
            </p>
          </div>
          <button
            onClick={onOpenConfirm}
            className="text-xs font-medium text-[#e59a24] hover:underline whitespace-nowrap"
          >
            Review Phase 2 Sign-Off
          </button>
        </div>

        <div className="rounded-lg border border-[#1f2937] bg-[#111720] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1f2937] text-[#93a0b0]">
              <tr>
                <th className="py-3 px-4 font-medium whitespace-nowrap">Phase</th>
                <th className="py-3 px-4 font-medium">Milestone & Deliverables</th>
                <th className="py-3 px-4 font-medium whitespace-nowrap">Budget Impact</th>
                <th className="py-3 px-4 font-medium whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1f2937]/70">
              {PHASE_ROADMAP.map((item) => (
                <tr key={item.phase} className={item.phase === 2 ? 'bg-[#e59a24]/[0.05]' : ''}>
                  <td className="py-3.5 px-4 font-mono tabular-nums font-medium text-[#e6edf3] whitespace-nowrap">
                    Phase {item.phase}
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-[#e6edf3]">{item.title}</div>
                    <div className="text-[#93a0b0] mt-0.5 max-w-2xl leading-relaxed">
                      {item.deliverables}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-mono tabular-nums text-[#93a0b0] whitespace-nowrap">
                    {item.budgetImpact}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap font-medium">
                    <span
                      className={
                        item.status === 'Signed Off'
                          ? 'text-[#34d399]'
                          : item.status === 'Delivered'
                            ? 'text-[#22c55e]'
                            : item.status === 'Awaiting Confirmation'
                              ? 'text-[#e59a24]'
                              : 'text-[#687689]'
                      }
                    >
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
