import { useState } from 'react';
import { ArrowRight, Check, Copy, Download, GitBranch, Globe, Smartphone } from 'lucide-react';
import { CRATE_GRAPH, PHASE_ROADMAP } from '../data/architectureData';

import { WORKSPACE_FILES } from '../data/phase1Files';

const CI_PUSH_COMMAND =
  'bash bootstrap_apexrust_full.sh && cd apexrust_game && git init -b main && git add . && git commit -m "Initial ApexRust Phase 6 repo" && git push -u origin main';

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
  const [copiedCi, setCopiedCi] = useState(false);

  const handleCopyCi = async () => {
    try {
      await navigator.clipboard.writeText(CI_PUSH_COMMAND);
      setCopiedCi(true);
      setTimeout(() => setCopiedCi(false), 1800);
    } catch {
      setCopiedCi(false);
    }
  };

  return (
    <div className="space-y-10">
      {/* Opening Hero Brief */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-8 items-start border-b border-[#1f2937] pb-8">
        <div className="space-y-4">
          <p className="text-xs font-medium text-[#34d399]">
            Phases 1–5 Signed Off · Phase 6 Delivered · Automated Cloud Build Ready
          </p>
          <h1
            className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#e6edf3] max-w-2xl"
            style={{ textWrap: 'balance' }}
          >
            Syndicate Race — Pure-Rust Open-World &amp; Pursuit Engine
          </h1>
          <p className="text-sm sm:text-base text-[#93a0b0] max-w-[65ch] leading-relaxed">
            Complete 8-crate Cargo workspace with GitHub Actions CI, Android Gradle wrapper (Vulkan 1.1+ &amp; 144 Hz ApexNativeActivity), Rapier3D physics, AgX/ACES weather &amp; CDLOD terrain, AI &amp; Heat 1–6 no-EMP pursuits, SGSR 2.0 + AFME 2.0, and Syndicate Race Career UI in egui 0.31.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={onDownloadScaffold}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md bg-[#e59a24] text-[#0b0f14] hover:bg-[#f0a837] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              Download Full Repo Script (.sh)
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
          <h2 className="text-sm font-semibold text-[#e6edf3]">Phase 6 Packaging Guarantees</h2>
          <ul className="space-y-2.5 text-xs text-[#93a0b0] leading-relaxed">
            <li>
              <span className="text-[#e6edf3] font-medium">Push-to-build GitHub CI.</span> Every push to <span className="font-mono text-[#e6edf3]">main</span> runs <span className="font-mono text-[#cbd5e1]">desktop-check</span> and <span className="font-mono text-[#cbd5e1]">android-pad7-apk</span>.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">16 KB page-aligned .so.</span> Compiles <span className="font-mono text-[#cbd5e1]">libgame_core.so</span> (<span className="font-mono text-[#cbd5e1]">arm64-v8a</span>) via cargo-ndk with uncompressed Gradle packaging.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">144 Hz Vulkan NativeActivity.</span> Pure-Java <span className="font-mono text-[#cbd5e1]">ApexNativeActivity</span> requests peak Pad 7 refresh mode and immersive cutout fullscreen.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">Dedicated Android cdylib glue.</span> Clean <span className="font-mono text-[#cbd5e1]">android_entry.rs</span> wires <span className="font-mono text-[#cbd5e1]">android_logger</span> + <span className="font-mono text-[#cbd5e1]">winit 0.30</span> with zero duplicate symbols.
            </li>
            <li>
              <span className="text-[#e6edf3] font-medium">Strict wgpu 24.0 alignment.</span> All pipelines preserve <span className="font-mono text-[#cbd5e1]">InstanceDescriptor</span>, <span className="font-mono text-[#cbd5e1]">wgpu::rwh</span>, <span className="font-mono text-[#cbd5e1]">Option&lt;&amp;str&gt;</span>, and <span className="font-mono text-[#cbd5e1]">cache: None</span>.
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
              All 6 phases are delivered and aligned to wgpu 24.0 + egui 0.31. Export the full repository script and push to GitHub main to trigger automated cloud builds.
            </p>
          </div>
          <button
            onClick={onOpenConfirm}
            className="text-xs font-medium text-[#e59a24] hover:underline whitespace-nowrap"
          >
            View Build &amp; Verification Steps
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
                <tr key={item.phase} className={item.phase === 6 ? 'bg-[#34d399]/[0.06]' : ''}>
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

      {/* Build & Deploy — Automated Cloud APK Card */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
              03. Build &amp; Deploy — Pad 7 Cloud APK &amp; WebGPU Preview
            </h2>
            <p className="mt-1 text-sm text-[#93a0b0]">
              Zero local Android or Trunk SDK required. Push the unpacked repository to GitHub <span className="font-mono text-[#e6edf3]">main</span> to check all 8 crates, download the <span className="font-mono text-[#e6edf3]">arm64-v8a</span> APK, and deploy a playable browser preview to GitHub Pages.
            </p>
          </div>
          <button
            onClick={() => onNavigate('files')}
            className="text-xs font-medium text-[#e59a24] hover:underline whitespace-nowrap"
          >
            Inspect .github/workflows/apexrust_ci.yml
          </button>
        </div>

        <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-md border border-[#1f2937] bg-[#0b0f14] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#e6edf3]">
                  <GitBranch className="w-4 h-4 text-[#e59a24]" />
                  Job 1 · desktop-check
                </div>
                <span className="font-mono text-[11px] text-[#34d399]">ubuntu-latest</span>
              </div>
              <p className="text-xs text-[#93a0b0] leading-relaxed">
                Installs Rust stable + Vulkan headers, runs <span className="font-mono text-[#cbd5e1]">cargo check --workspace --all-targets</span> across all 8 crates, and executes deterministic simulation unit tests.
              </p>
            </div>

            <div className="rounded-md border border-[#1f2937] bg-[#0b0f14] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#e6edf3]">
                  <Smartphone className="w-4 h-4 text-[#60a5fa]" />
                  Job 2 · android-pad7-apk
                </div>
                <span className="font-mono text-[11px] text-[#e59a24]">arm64-v8a · API 34</span>
              </div>
              <p className="text-xs text-[#93a0b0] leading-relaxed">
                Installs <span className="font-mono text-[#cbd5e1]">aarch64-linux-android</span>, <span className="font-mono text-[#cbd5e1]">cargo-ndk</span>, NDK r26d &amp; Gradle 8.7, compiles <span className="font-mono text-[#cbd5e1]">libgame_core.so</span>, and uploads <span className="font-mono text-[#cbd5e1]">apexrust-pad7-arm64-apk</span> (30-day retention).
              </p>
            </div>

            <div className="rounded-md border border-[#1f2937] bg-[#0b0f14] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#e6edf3]">
                  <Globe className="w-4 h-4 text-[#34d399]" />
                  Job 3 · web-wasm-preview
                </div>
                <span className="font-mono text-[11px] text-[#60a5fa]">GitHub Pages</span>
              </div>
              <p className="text-xs text-[#93a0b0] leading-relaxed">
                Installs <span className="font-mono text-[#cbd5e1]">wasm32-unknown-unknown</span> + <span className="font-mono text-[#cbd5e1]">trunk</span>, builds the WebGPU/WebGL2 browser bundle (<span className="font-mono text-[#cbd5e1]">dist/</span>), and deploys via <span className="font-mono text-[#cbd5e1]">actions/deploy-pages@v4</span>.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 border-t border-[#1f2937] pt-5 text-xs">
            <div className="space-y-1">
              <div className="font-mono text-[11px] tabular-nums text-[#e59a24]">Step 1 · Export &amp; Push</div>
              <p className="text-[#93a0b0] leading-relaxed">
                Download <span className="font-mono text-[#e6edf3]">bootstrap_apexrust_full.sh</span>, unpack it, and push to your GitHub repository’s <span className="font-mono text-[#e6edf3]">main</span> branch.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-[11px] tabular-nums text-[#e59a24]">Step 2 · Download Artifact</div>
              <p className="text-[#93a0b0] leading-relaxed">
                Open your repo’s <span className="text-[#e6edf3] font-medium">Actions</span> tab, select the latest <span className="text-[#e6edf3] font-medium">ApexRust CI &amp; Xiaomi Pad 7 APK</span> run, and download <span className="font-mono text-[#e6edf3]">apexrust-pad7-arm64-apk</span>.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-mono text-[11px] tabular-nums text-[#e59a24]">Step 3 · Install on Pad 7</div>
              <p className="text-[#93a0b0] leading-relaxed">
                Unzip the artifact, transfer <span className="font-mono text-[#e6edf3]">app-debug.apk</span> to your Xiaomi Pad 7 (HyperOS) or run <span className="font-mono text-[#cbd5e1]">adb install -r app-debug.apk</span>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1f2937] bg-[#0b0f14] px-3.5 py-2.5">
            <code className="font-mono text-[11.5px] text-[#cbd5e1] break-all">
              {CI_PUSH_COMMAND}
            </code>
            <button
              onClick={handleCopyCi}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2d3b4e] bg-[#161e29] text-[#e6edf3] hover:bg-[#1f2a38] transition-colors whitespace-nowrap shrink-0"
            >
              {copiedCi ? <Check className="w-3.5 h-3.5 text-[#34d399]" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCi ? 'Copied' : 'Copy Push Command'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
