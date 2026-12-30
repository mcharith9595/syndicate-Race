import { useMemo, useState } from 'react';
import { Copy, Check, Download, Search, FileCode2 } from 'lucide-react';
import { WORKSPACE_FILES, type BlueprintFile } from '../data/phase1Files';
import { tokenizeLine, tokenClass } from '../utils/syntaxHighlight';

const GROUPS: ('All' | BlueprintFile['crateGroup'])[] = [
  'All',
  'Workspace',
  'engine_render',
  'engine_culling',
  'engine_physics',
  'engine_terrain',
  'engine_ai',
  'engine_pursuit',
  'game_career',
  'game_core',
  'assets_ron',
  'blender_gen',
  'ci_android',
  'web_wasm',
];

function downloadSingleFile(file: BlueprintFile) {
  const filename = file.path.split('/').pop() || 'file.txt';
  const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function CodeExplorer() {
  const [selectedPath, setSelectedPath] = useState('crates/engine_render/src/sgsr2.rs');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<'All' | BlueprintFile['crateGroup']>('All');
  const [copied, setCopied] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return WORKSPACE_FILES.filter((f) => {
      if (group !== 'All' && f.crateGroup !== group) return false;
      if (!q) return true;
      return f.path.toLowerCase().includes(q) || f.summary.toLowerCase().includes(q);
    });
  }, [query, group]);

  const activeFile =
    WORKSPACE_FILES.find((f) => f.path === selectedPath) || filtered[0] || WORKSPACE_FILES[0];

  const lines = useMemo(() => activeFile.content.split('\n'), [activeFile]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f2937] pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
            Phase 1–6 Complete Repository Files
          </h2>
          <p className="mt-1 text-sm text-[#93a0b0]">
            {WORKSPACE_FILES.length} files · 8 Rust crates, GitHub Actions CI (Desktop + Pad 7 APK + GitHub Pages WebGPU preview), Android Gradle wrapper, Trunk/WASM canvas shell, SGSR 2.0, AFME 2.0 &amp; Rapier3D.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-[#111720] border border-[#1f2937]">
          {GROUPS.map((g) => (
            <button
              key={g}
              onClick={() => setGroup(g)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                group === g
                  ? 'bg-[#e59a24] text-[#0b0f14]'
                  : 'text-[#93a0b0] hover:text-[#e6edf3]'
              }`}
            >
              {g === 'blender_gen' ? 'blender_gen (bpy)' : g === 'ci_android' ? 'CI / Android' : g === 'web_wasm' ? 'Web / WASM' : g}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-4 items-stretch">
        {/* Sidebar Tree */}
        <aside className="rounded-lg border border-[#1f2937] bg-[#111720] flex flex-col max-h-[680px]">
          <div className="p-3 border-b border-[#1f2937]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#687689] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter files..."
                aria-label="Filter workspace files"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#0b0f14] border border-[#1f2937] text-[#e6edf3] placeholder:text-[#687689] focus:border-[#e59a24] focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-y-auto flex-1 divide-y divide-[#1f2937]/50">
            {filtered.length === 0 ? (
              <div className="p-5 text-center space-y-2">
                <p className="text-xs text-[#93a0b0]">No matching workspace files.</p>
                <button
                  onClick={() => {
                    setQuery('');
                    setGroup('All');
                  }}
                  className="text-xs text-[#e59a24] hover:underline"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              filtered.map((file) => {
                const isActive = file.path === activeFile.path;
                return (
                  <button
                    key={file.path}
                    onClick={() => setSelectedPath(file.path)}
                    className={`w-full text-left px-3 py-2.5 transition-colors flex flex-col gap-0.5 ${
                      isActive
                        ? 'bg-[#e59a24]/12 text-[#f0a837]'
                        : 'text-[#e6edf3] hover:bg-[#161e29]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="font-mono text-xs truncate">{file.path}</span>
                    </div>
                    <span className="pl-5 text-[11px] text-[#93a0b0] truncate">
                      {file.crateGroup} · {file.lang.toUpperCase()}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Editor Viewport */}
        <section className="rounded-lg border border-[#1f2937] bg-[#090d12] flex flex-col min-w-0 max-h-[680px]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#1f2937] bg-[#111720] rounded-t-lg">
            <div className="min-w-0">
              <div className="font-mono text-xs font-medium text-[#e6edf3] truncate">
                {activeFile.path}
              </div>
              <p className="text-xs text-[#93a0b0] mt-0.5">{activeFile.summary}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2d3b4e] bg-[#161e29] text-[#e6edf3] hover:bg-[#1f2a38] transition-colors whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#22c55e]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                onClick={() => downloadSingleFile(activeFile)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2d3b4e] bg-[#161e29] text-[#e6edf3] hover:bg-[#1f2a38] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Save File
              </button>
            </div>
          </div>

          <div className="overflow-auto flex-1 p-4 font-mono text-[12.5px] leading-relaxed">
            <table className="w-full border-collapse">
              <tbody>
                {lines.map((line, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.025]">
                    <td className="select-none pr-4 text-right text-[#4b5868] tabular-nums align-top w-10">
                      {idx + 1}
                    </td>
                    <td className="whitespace-pre text-[#e6edf3]">
                      {line.length === 0 ? ' ' : tokenizeLine(line, activeFile.lang).map((tok, tIdx) => (
                        <span key={tIdx} className={tokenClass(tok.kind)}>
                          {tok.text}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
