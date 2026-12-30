import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { CAREER_STAGES, GLOBAL_MAPS, VEHICLE_ROSTER } from '../data/architectureData';

type SubTab = 'career' | 'maps' | 'vehicles';

export function CareerAndRoster() {
  const [tab, setTab] = useState<SubTab>('vehicles');
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'All' | 'D' | 'C' | 'B' | 'A' | 'S'>('All');

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return VEHICLE_ROSTER.map((group) => {
      const models = group.models.filter((m) => {
        if (!q) return true;
        return (
          m.toLowerCase().includes(q) ||
          group.brand.toLowerCase().includes(q) ||
          group.origin.toLowerCase().includes(q) ||
          group.category.toLowerCase().includes(q)
        );
      });
      return { ...group, models };
    }).filter((g) => {
      if (g.models.length === 0) return false;
      if (tierFilter === 'All') return true;
      if (tierFilter === 'S') return g.tierSpan.includes('S');
      if (tierFilter === 'D') return g.tierSpan.includes('D');
      if (tierFilter === 'C') return g.tierSpan.includes('C') || g.tierSpan === 'D – S';
      if (tierFilter === 'B') return g.tierSpan.includes('B') || g.tierSpan === 'D – S' || g.tierSpan === 'C – S';
      if (tierFilter === 'A') return g.tierSpan.includes('B – S') || g.tierSpan.includes('C – S') || g.tierSpan === 'D – S';
      return true;
    });
  }, [search, tierFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f2937] pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
            Career, Global Maps & Vehicle Database
          </h2>
          <p className="mt-1 text-sm text-[#93a0b0]">
            Asphalt Legends-style 10-stage progression, real-world GIS/CDLOD biome roster, and RON-backed blueprint templates used identically by player and AI.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-md bg-[#111720] border border-[#1f2937]">
          <button
            onClick={() => setTab('vehicles')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'vehicles' ? 'bg-[#e59a24] text-[#0b0f14]' : 'text-[#93a0b0] hover:text-[#e6edf3]'
            }`}
          >
            Vehicle Roster
          </button>
          <button
            onClick={() => setTab('career')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'career' ? 'bg-[#e59a24] text-[#0b0f14]' : 'text-[#93a0b0] hover:text-[#e6edf3]'
            }`}
          >
            10-Stage Career
          </button>
          <button
            onClick={() => setTab('maps')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              tab === 'maps' ? 'bg-[#e59a24] text-[#0b0f14]' : 'text-[#93a0b0] hover:text-[#e6edf3]'
            }`}
          >
            Global Maps
          </button>
        </div>
      </div>

      {tab === 'vehicles' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-[#687689] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search brand, model, or region..."
                aria-label="Search vehicle roster"
                className="w-full pl-8 pr-3 py-2 text-xs rounded-md bg-[#111720] border border-[#1f2937] text-[#e6edf3] placeholder:text-[#687689] focus:border-[#e59a24] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 p-1 rounded-md bg-[#111720] border border-[#1f2937]">
              {(['All', 'D', 'C', 'B', 'A', 'S'] as const).map((tier) => (
                <button
                  key={tier}
                  onClick={() => setTierFilter(tier)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    tierFilter === tier ? 'bg-[#1f2937] text-[#e59a24]' : 'text-[#93a0b0] hover:text-[#e6edf3]'
                  }`}
                >
                  {tier === 'All' ? 'All Tiers' : `Class ${tier}`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredVehicles.length === 0 ? (
              <div className="col-span-full rounded-lg border border-[#1f2937] bg-[#111720] p-8 text-center space-y-2">
                <p className="text-sm text-[#93a0b0]">No vehicles match your search or tier filter.</p>
                <button
                  onClick={() => {
                    setSearch('');
                    setTierFilter('All');
                  }}
                  className="text-xs text-[#e59a24] hover:underline"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              filteredVehicles.map((group) => (
                <div key={group.brand} className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 space-y-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#e6edf3]">{group.brand}</h3>
                    <span className="font-mono text-[11px] text-[#e59a24]">Class {group.tierSpan}</span>
                  </div>
                  <div className="text-[11px] text-[#93a0b0]">
                    {group.origin} · {group.category}
                  </div>
                  <p className="text-xs text-[#cbd5e1] leading-relaxed border-t border-[#1f2937] pt-3">
                    {group.models.join(' · ')}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'career' && (
        <div className="rounded-lg border border-[#1f2937] bg-[#111720] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1f2937] text-[#93a0b0]">
              <tr>
                <th className="py-3 px-4 font-medium">Stage</th>
                <th className="py-3 px-4 font-medium">Chapter & Track</th>
                <th className="py-3 px-4 font-medium">Mode</th>
                <th className="py-3 px-4 font-medium">Weather</th>
                <th className="py-3 px-4 font-medium">Class / PI Gate</th>
                <th className="py-3 px-4 font-medium">Police Heat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1f2937]/70">
              {CAREER_STAGES.map((s) => (
                <tr key={s.stage} className="hover:bg-[#161e29]">
                  <td className="py-3 px-4 font-mono tabular-nums text-[#e59a24] whitespace-nowrap">
                    Stage {s.stage}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-[#e6edf3]">{s.title}</div>
                    <div className="text-[#93a0b0]">{s.region} · {s.map}</div>
                  </td>
                  <td className="py-3 px-4 text-[#e6edf3] whitespace-nowrap">{s.mode}</td>
                  <td className="py-3 px-4 text-[#93a0b0] whitespace-nowrap">{s.weather}</td>
                  <td className="py-3 px-4 font-mono text-[#93a0b0] whitespace-nowrap">{s.tierGate}</td>
                  <td className="py-3 px-4 whitespace-nowrap font-medium text-[#e6edf3]">
                    <span className={s.heat.includes('6') || s.heat.includes('5') ? 'text-[#ef4444]' : s.heat === 'None' ? 'text-[#687689]' : 'text-[#f59e0b]'}>
                      {s.heat}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'maps' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {GLOBAL_MAPS.map((region) => (
            <div key={region.region} className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#e6edf3]">{region.region}</h3>
                <span className="font-mono text-[11px] text-[#60a5fa]">{region.count}</span>
              </div>
              <p className="text-xs text-[#cbd5e1] leading-relaxed">{region.tracks}</p>
              <div className="pt-2 border-t border-[#1f2937] text-[11px] text-[#93a0b0]">
                Biomes: {region.biomes}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
