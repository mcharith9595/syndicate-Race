/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { ArchitectureView } from './components/ArchitectureView';
import { CodeExplorer } from './components/CodeExplorer';
import { CareerAndRoster } from './components/CareerAndRoster';
import { ConfinementSimulator } from './components/ConfinementSimulator';
import { BudgetPlanner } from './components/BudgetPlanner';
import { buildBootstrapScript } from './data/phase1Files';

type TabKey = 'architecture' | 'files' | 'roster' | 'simulator' | 'budget';

const NAV_ITEMS: { key: TabKey; label: string }[] = [
  { key: 'architecture', label: 'Architecture' },
  { key: 'files', label: 'Workspace Files' },
  { key: 'roster', label: 'Career & Roster' },
  { key: 'simulator', label: 'Simulation Bubble' },
  { key: 'budget', label: 'Pad 7 Budget' },
];

const PHASE2_PROMPT =
  'Phase 1 approved. Proceed to Phase 2: implement Rapier3D chained revolute wheel joints (gavlig-style suspension), surface-aware raycast curb/ramp detection, Pacejka Magic Formula tire solver, RPM torque curve & LSD drivetrain, and live wgpu Vulkan swapchain rendering.';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('architecture');
  const [showSignOff, setShowSignOff] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [downloadFeedback, setDownloadFeedback] = useState(false);

  const handleDownloadScaffold = () => {
    const script = buildBootstrapScript();
    const blob = new Blob([script], { type: 'text/x-shellscript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bootstrap_apexrust_phase1.sh';
    a.click();
    URL.revokeObjectURL(url);
    setDownloadFeedback(true);
    setTimeout(() => setDownloadFeedback(false), 2200);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(PHASE2_PROMPT);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      setCopiedPrompt(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0f14] text-[#e6edf3]">
      <header className="sticky top-0 z-30 border-b border-[#1f2937] bg-[#0b0f14]/95 backdrop-blur-sm">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            onClick={() => setActiveTab('architecture')}
            className="text-base font-semibold tracking-tight text-[#e6edf3] whitespace-nowrap shrink-0"
          >
            ApexRust Engine
          </button>

          <nav
            aria-label="Primary workspace sections"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveTab(item.key)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#e59a24] text-[#e6edf3]'
                      : 'border-transparent text-[#93a0b0] hover:text-[#e6edf3]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              onClick={handleDownloadScaffold}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-[#e59a24] text-[#0b0f14] hover:bg-[#f0a837] transition-colors whitespace-nowrap shrink-0"
            >
              {downloadFeedback ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              {downloadFeedback ? 'Script Saved' : 'Export Phase 1'}
            </button>
          </div>
        </div>

        <nav
          aria-label="Mobile workspace sections"
          className="md:hidden flex items-center gap-1 overflow-x-auto px-4 pb-2 border-t border-[#1f2937]/60 pt-2"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setActiveTab(item.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
                  active ? 'bg-[#e59a24]/15 text-[#f0a837]' : 'text-[#93a0b0] hover:text-[#e6edf3]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-8">
        {activeTab === 'architecture' && (
          <ArchitectureView
            onNavigate={setActiveTab}
            onDownloadScaffold={handleDownloadScaffold}
            onOpenConfirm={() => setShowSignOff(true)}
          />
        )}
        {activeTab === 'files' && <CodeExplorer />}
        {activeTab === 'roster' && <CareerAndRoster />}
        {activeTab === 'simulator' && <ConfinementSimulator />}
        {activeTab === 'budget' && <BudgetPlanner />}
      </main>

      <footer className="border-t border-[#1f2937] bg-[#0b0f14]">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#687689]">
          <span>Phase 1 Workspace Blueprint · Target: Xiaomi Pad 7 (Snapdragon 7+ Gen 3 / Adreno Vulkan)</span>
          <button
            onClick={() => setShowSignOff(true)}
            className="text-[#93a0b0] hover:text-[#e59a24] transition-colors whitespace-nowrap"
          >
            Phase 1 Sign-Off
          </button>
        </div>
      </footer>

      {showSignOff && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="signoff-title"
        >
          <div className="w-full max-w-lg rounded-lg border border-[#2d3b4e] bg-[#111720] p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="signoff-title" className="text-base font-semibold text-[#e6edf3]">
                  Confirm Phase 1 to Advance to Phase 2
                </h2>
                <p className="mt-1 text-xs text-[#93a0b0]">
                  Copy the note below into the chat whenever you are ready to build the Pacejka tire solver and chained-joint Rapier3D suspension.
                </p>
              </div>
              <button
                onClick={() => setShowSignOff(false)}
                className="text-[#93a0b0] hover:text-[#e6edf3] p-1"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-md border border-[#1f2937] bg-[#0b0f14] p-3 font-mono text-xs text-[#e6edf3] leading-relaxed">
              {PHASE2_PROMPT}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setShowSignOff(false)}
                className="px-4 py-2 text-xs font-medium rounded-md border border-[#2d3b4e] text-[#e6edf3] hover:bg-[#161e29]"
              >
                Close
              </button>
              <button
                onClick={handleCopyPrompt}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[#e59a24] text-[#0b0f14] hover:bg-[#f0a837]"
              >
                {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPrompt ? 'Copied Confirmation' : 'Copy Phase 2 Prompt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
