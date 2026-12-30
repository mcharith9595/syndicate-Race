import { useMemo, useState } from 'react';
import { Search, ShieldOff, Wrench, Car, MapPin } from 'lucide-react';
import { CAREER_STAGES, GLOBAL_MAPS, VEHICLE_ROSTER } from '../data/architectureData';
import {
  ECONOMY_AND_RULES,
  INR_PER_USD_DEFAULT,
  STAGE1_BOSS_CLIMAX,
  STAGE1_INDIA_LOCATIONS,
  STORY_CAST,
  type CastMember,
  formatInr,
  formatUsdFromInr,
} from '../data/syndicateStoryData';

import protagonistImg from '../assets/images/cast_protagonist_btech_1798656690982.jpg';
import bullyImg from '../assets/images/cast_childhood_bully_1798656691287.jpg';
import foreignFriendImg from '../assets/images/cast_foreign_friend_1798656692236.jpg';
import stage1BossImg from '../assets/images/cast_stage1_boss_1798656691979.jpg';
import japanPartnerImg from '../assets/images/cast_japan_partner_1798656691923.jpg';
import stage10BossImg from '../assets/images/cast_stage10_boss_1798656693765.jpg';

const PORTRAIT_ASSETS: Record<string, string> = {
  protagonist: protagonistImg,
  bully_rival: bullyImg,
  foreign_friend: foreignFriendImg,
  stage1_boss: stage1BossImg,
  japan_partner: japanPartnerImg,
  stage10_boss: stage10BossImg,
};

type SubTab = 'cast' | 'career' | 'vehicles' | 'maps';

function PortraitFrame({
  member,
  className = 'aspect-[3/4] w-full',
}: {
  member: CastMember;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = PORTRAIT_ASSETS[member.id] ?? member.portraitUrl;

  if (!src || failed) {
    return (
      <div
        className={`${className} flex flex-col items-center justify-center rounded-md border border-[#1f2937] bg-[#0b0f14] text-center select-none`}
      >
        <span
          className="font-mono text-3xl font-semibold tracking-wider"
          style={{ color: member.accentHex }}
        >
          {member.initials}
        </span>
        <span className="mt-2 text-[11px] uppercase tracking-widest text-[#687689]">
          {member.region}
        </span>
      </div>
    );
  }

  return (
    <div className={`${className} overflow-hidden rounded-md border border-[#1f2937] bg-[#0b0f14]`}>
      <img
        src={src}
        alt={`${member.name} — ${member.role}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover object-top"
      />
    </div>
  );
}

export function CareerAndRoster() {
  const [tab, setTab] = useState<SubTab>('cast');
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'All' | 'D' | 'C' | 'B' | 'A' | 'S'>('All');
  const [stageLockMode, setStageLockMode] = useState<'all' | 'stage1'>('all');

  // Interactive INR / USD & Paid Crash-Damage Repair estimator state
  const [selectedStage, setSelectedStage] = useState<number>(1);
  const [inrPerUsd, setInrPerUsd] = useState<number>(INR_PER_USD_DEFAULT);
  const [damagePct, setDamagePct] = useState<number>(38);
  const [walletInr, setWalletInr] = useState<number>(1_250_000);
  const [economyNotice, setEconomyNotice] = useState<string | null>(null);

  const protagonist = STORY_CAST[0];
  const keyPortraitCast = useMemo(
    () => STORY_CAST.slice(1).filter((m) => Boolean(PORTRAIT_ASSETS[m.id] || m.portraitUrl)),
    [],
  );
  const supportingCast = useMemo(
    () => STORY_CAST.filter((m) => !PORTRAIT_ASSETS[m.id] && !m.portraitUrl),
    [],
  );

  const repairCostInr = useMemo(
    () => ECONOMY_AND_RULES.repairFormula(damagePct, selectedStage),
    [damagePct, selectedStage],
  );
  const stagePayoutInr = ECONOMY_AND_RULES.stagePayoutInr[selectedStage - 1] ?? 250_000;

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return VEHICLE_ROSTER.filter((group) => {
      if (stageLockMode === 'stage1' && !group.origin.toLowerCase().includes('india')) {
        return false;
      }
      return true;
    })
      .map((group) => {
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
      })
      .filter((g) => {
        if (g.models.length === 0) return false;
        if (tierFilter === 'All') return true;
        if (tierFilter === 'S') return g.tierSpan.includes('S');
        if (tierFilter === 'D') return g.tierSpan.includes('D');
        if (tierFilter === 'C') return g.tierSpan.includes('C') || g.tierSpan === 'D – S';
        if (tierFilter === 'B')
          return g.tierSpan.includes('B') || g.tierSpan === 'D – S' || g.tierSpan === 'C – S';
        if (tierFilter === 'A')
          return g.tierSpan.includes('B – S') || g.tierSpan.includes('C – S') || g.tierSpan === 'D – S';
        return true;
      });
  }, [search, tierFilter, stageLockMode]);

  const handlePayRepair = () => {
    if (damagePct <= 0 || repairCostInr <= 0) {
      setEconomyNotice('Vehicle is already at 0% crash damage — no repair bill due.');
      return;
    }
    if (walletInr < repairCostInr) {
      setEconomyNotice(
        `Insufficient balance for ${formatInr(repairCostInr)} repair. Simulate a Stage ${selectedStage} win first.`,
      );
      return;
    }
    setWalletInr((prev) => prev - repairCostInr);
    setEconomyNotice(
      `Paid ${formatInr(repairCostInr)} (${formatUsdFromInr(repairCostInr, inrPerUsd)}) to repair ${damagePct}% crash damage.`,
    );
    setDamagePct(0);
  };

  const handleSimulateWin = () => {
    setWalletInr((prev) => prev + stagePayoutInr);
    setEconomyNotice(
      `Credited Stage ${selectedStage} race payout: +${formatInr(stagePayoutInr)} (${formatUsdFromInr(stagePayoutInr, inrPerUsd)}).`,
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f2937] pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
            Syndicate Race — Story, Cast & Vehicle Database
          </h2>
          <p className="mt-1 text-sm text-[#93a0b0]">
            Official 10-stage global campaign from India to New York, 2D manhwa cast profiles, INR/USD repair economy, and RON-backed roster locks.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-[#1f2937] bg-[#111720] p-1">
          {(
            [
              { id: 'cast', label: 'Cast & Story' },
              { id: 'career', label: '10-Stage Career' },
              { id: 'vehicles', label: 'Vehicle Roster' },
              { id: 'maps', label: 'Global Maps' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === item.id
                  ? 'bg-[#e59a24] text-[#0b0f14]'
                  : 'text-[#93a0b0] hover:text-[#e6edf3]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'cast' && (
        <div className="space-y-6">
          {/* Protagonist Hero Split + Core Design Rules */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 lg:col-span-8">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <PortraitFrame member={protagonist} className="aspect-[3/4] w-full" />
                </div>
                <div className="flex flex-col justify-between space-y-4 sm:col-span-8">
                  <div className="space-y-2">
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#e59a24]">
                      {protagonist.role} · {protagonist.stageTag} · {protagonist.region}
                    </div>
                    <h3 className="text-xl font-semibold tracking-tight text-[#e6edf3]">
                      {protagonist.name}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#cbd5e1]">{protagonist.bio}</p>
                  </div>

                  <div className="space-y-2 border-t border-[#1f2937] pt-3 text-xs">
                    <div>
                      <span className="text-[#687689]">Character Spec: </span>
                      <span className="text-[#cbd5e1]">{protagonist.appearance}</span>
                    </div>
                    <div>
                      <span className="text-[#687689]">Starting Ride: </span>
                      <span className="font-mono text-[#e59a24]">{protagonist.car}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-lg border border-[#1f2937] bg-[#111720] p-5 lg:col-span-4">
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-[#e6edf3]">
                  Core Campaign & Pursuit Rules
                </h3>

                <div className="space-y-3 text-xs leading-relaxed">
                  <div className="flex gap-2.5">
                    <Car className="mt-0.5 h-4 w-4 shrink-0 text-[#e59a24]" />
                    <div>
                      <div className="font-medium text-[#e6edf3]">Stage 1 India-Only Car Lock</div>
                      <p className="text-[#93a0b0]">{ECONOMY_AND_RULES.carLockRule}</p>
                    </div>
                  </div>

                  <div className="flex gap-2.5 border-t border-[#1f2937] pt-3">
                    <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-[#ef4444]" />
                    <div>
                      <div className="font-medium text-[#e6edf3]">Zero EMPs · Physical Wrecking</div>
                      <p className="text-[#93a0b0]">{ECONOMY_AND_RULES.policeRule}</p>
                    </div>
                  </div>

                  <div className="flex gap-2.5 border-t border-[#1f2937] pt-3">
                    <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-[#60a5fa]" />
                    <div>
                      <div className="font-medium text-[#e6edf3]">INR / USD Economy & Repairs</div>
                      <p className="text-[#93a0b0]">
                        {ECONOMY_AND_RULES.currencyLabel}. Crash damage generates paid garage repair bills between races.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 border-t border-[#1f2937] pt-3 font-mono text-[11px] text-[#687689]">
                emp_enabled = false · inr_per_usd = {INR_PER_USD_DEFAULT.toFixed(2)}
              </div>
            </div>
          </div>

          {/* 5 Key Manhwa Portrait Cards */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#e6edf3]">Key Story Cast</h3>
              <span className="text-xs text-[#687689]">
                2D manhwa visual style · Stage 1 rivals, Japan partner & New York mastermind
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {keyPortraitCast.map((member) => (
                <div
                  key={member.id}
                  className="flex flex-col rounded-lg border border-[#1f2937] bg-[#111720] p-3.5"
                >
                  <PortraitFrame member={member} className="aspect-[3/4] w-full" />
                  <div className="mt-3 flex flex-1 flex-col justify-between space-y-2">
                    <div className="space-y-1">
                      <div
                        className="font-mono text-[10px] uppercase tracking-wider"
                        style={{ color: member.accentHex }}
                      >
                        {member.stageTag}
                      </div>
                      <h4 className="text-sm font-semibold text-[#e6edf3]">{member.name}</h4>
                      <div className="text-[11px] text-[#93a0b0]">
                        {member.role} · {member.region}
                      </div>
                      <p className="pt-1 text-xs leading-relaxed text-[#cbd5e1]">{member.bio}</p>
                    </div>
                    <div className="border-t border-[#1f2937] pt-2 font-mono text-[10px] text-[#687689]">
                      {member.car}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Supporting Cast & Stages 3-9 Antagonists */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#e6edf3]">
              Indian Crew & Regional Antagonists (Stages 3–9)
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
              {supportingCast.map((member) => (
                <div
                  key={member.id}
                  className="rounded-lg border border-[#1f2937] bg-[#111720] p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[#1f2937] bg-[#0b0f14] font-mono text-xs font-semibold" style={{ color: member.accentHex }}>
                        {member.initials}
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-[#e6edf3]">{member.name}</div>
                        <div className="text-[11px] text-[#93a0b0]">{member.role}</div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-[#687689]">
                      {member.stageTag}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#cbd5e1]">{member.bio}</p>
                  <div className="border-t border-[#1f2937] pt-2 font-mono text-[10px] text-[#687689]">
                    {member.region} · {member.car}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Stage 1 India Landmarks + 3-Race Bugatti Climax */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 lg:col-span-7">
              <div className="mb-3 flex items-center gap-2">
                <MapPin className="h-4 w-4 text-[#e59a24]" />
                <h3 className="text-sm font-semibold text-[#e6edf3]">
                  Stage 1 — India Landmarks & Ghats (8 Locations)
                </h3>
              </div>
              <div className="divide-y divide-[#1f2937]/70">
                {STAGE1_INDIA_LOCATIONS.map((loc) => (
                  <div
                    key={loc.city}
                    className="grid grid-cols-1 gap-1 py-2.5 text-xs sm:grid-cols-12 sm:gap-3"
                  >
                    <div className="font-medium text-[#e6edf3] sm:col-span-4">{loc.city}</div>
                    <div className="text-[#93a0b0] sm:col-span-8">{loc.highlights}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 lg:col-span-5">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#e6edf3]">
                  Stage 1 Boss Climax (vs Bugatti)
                </h3>
                <span className="font-mono text-[11px] text-[#e59a24]">3-Race Showdown</span>
              </div>
              <div className="space-y-3">
                {STAGE1_BOSS_CLIMAX.map((item) => (
                  <div
                    key={item.race}
                    className="rounded-md border border-[#1f2937] bg-[#0b0f14] p-3.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-[#e6edf3]">{item.venue}</span>
                      <span className="font-mono text-[10px] tabular-nums text-[#e59a24]">
                        Race {item.race}/3
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#93a0b0]">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'career' && (
        <div className="space-y-4">
          {/* Interactive INR/USD & Paid Crash-Damage Repair Estimator */}
          <div className="rounded-lg border border-[#1f2937] bg-[#111720] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2937] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[#e6edf3]">
                  INR / USD Economy & Paid Crash-Damage Repair Simulator
                </h3>
                <p className="text-xs text-[#93a0b0]">
                  Test race payouts and post-race repair bills tied directly to crash damage percentage.
                </p>
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-[#687689]">
                  Sample Garage Wallet
                </div>
                <div className="font-mono text-base font-semibold tabular-nums text-[#e59a24]">
                  {formatInr(walletInr)}{' '}
                  <span className="text-xs font-normal text-[#93a0b0]">
                    ({formatUsdFromInr(walletInr, inrPerUsd)})
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <label className="space-y-1.5 text-xs">
                <span className="block text-[#93a0b0]">Stage Multiplier</span>
                <select
                  value={selectedStage}
                  onChange={(e) => setSelectedStage(Number(e.target.value))}
                  className="w-full rounded-md border border-[#1f2937] bg-[#0b0f14] px-2.5 py-2 font-mono text-xs text-[#e6edf3] focus:border-[#e59a24] focus:outline-none"
                >
                  {CAREER_STAGES.map((s) => (
                    <option key={s.stage} value={s.stage}>
                      Stage {s.stage} — {s.region}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="block text-[#93a0b0]">FX Rate (₹ per $1 USD)</span>
                <input
                  type="number"
                  step="0.5"
                  min="40"
                  max="150"
                  value={inrPerUsd}
                  onChange={(e) => {
                    const next = parseFloat(e.target.value);
                    setInrPerUsd(Number.isFinite(next) && next > 0 ? next : INR_PER_USD_DEFAULT);
                  }}
                  className="w-full rounded-md border border-[#1f2937] bg-[#0b0f14] px-2.5 py-2 font-mono text-xs tabular-nums text-[#e6edf3] focus:border-[#e59a24] focus:outline-none"
                />
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="flex items-center justify-between text-[#93a0b0]">
                  <span>Crash Damage</span>
                  <span className="font-mono tabular-nums text-[#e6edf3]">{damagePct}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={damagePct}
                  onChange={(e) => setDamagePct(Number(e.target.value))}
                  className="mt-2 w-full accent-[#e59a24]"
                />
              </label>

              <div className="flex flex-col justify-between gap-2 text-xs">
                <div className="flex items-baseline justify-between">
                  <span className="text-[#93a0b0]">Repair Bill</span>
                  <span className="font-mono tabular-nums text-[#ef4444]">
                    {formatInr(repairCostInr)} ({formatUsdFromInr(repairCostInr, inrPerUsd)})
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={handlePayRepair}
                    className="flex-1 whitespace-nowrap rounded bg-[#e59a24] px-2.5 py-1.5 text-xs font-medium text-[#0b0f14] hover:bg-[#f0aa38] transition-colors"
                  >
                    Pay Repair
                  </button>
                  <button
                    onClick={handleSimulateWin}
                    className="flex-1 whitespace-nowrap rounded border border-[#1f2937] bg-[#0b0f14] px-2.5 py-1.5 text-xs font-medium text-[#e6edf3] hover:border-[#e59a24] transition-colors"
                  >
                    +Stage Win
                  </button>
                </div>
              </div>
            </div>

            {economyNotice && (
              <div className="border-t border-[#1f2937] pt-2.5 font-mono text-[11px] text-[#cbd5e1]">
                {economyNotice}
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#1f2937] bg-[#111720]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1f2937] text-[#93a0b0]">
                <tr>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium">Chapter & Locations</th>
                  <th className="px-4 py-3 font-medium">Mode</th>
                  <th className="px-4 py-3 font-medium">Car Lock / Class</th>
                  <th className="px-4 py-3 font-medium text-right">Payout (INR / USD)</th>
                  <th className="px-4 py-3 font-medium">Pursuit (No EMP)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1f2937]/70">
                {CAREER_STAGES.map((s) => {
                  const payout = ECONOMY_AND_RULES.stagePayoutInr[s.stage - 1] ?? 250_000;
                  return (
                    <tr key={s.stage} className="hover:bg-[#161e29]">
                      <td className="whitespace-nowrap px-4 py-3 font-mono tabular-nums text-[#e59a24]">
                        Stage {s.stage}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#e6edf3]">{s.title}</div>
                        <div className="text-[#93a0b0]">
                          {s.region} · {s.map}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#687689]">{s.weather}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#e6edf3]">{s.mode}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#cbd5e1]">
                        {s.tierGate}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-[#e6edf3]">{formatInr(payout)}</div>
                        <div className="text-[11px] text-[#93a0b0]">
                          {formatUsdFromInr(payout, inrPerUsd)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium">
                        <span
                          className={
                            s.heat.includes('6') || s.heat.includes('5')
                              ? 'text-[#ef4444]'
                              : s.heat.includes('Retro')
                                ? 'text-[#e59a24]'
                                : 'text-[#f59e0b]'
                          }
                        >
                          {s.heat}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'vehicles' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#687689]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search brand, model, or region..."
                aria-label="Search vehicle roster"
                className="w-full rounded-md border border-[#1f2937] bg-[#111720] py-2 pl-8 pr-3 text-xs text-[#e6edf3] placeholder:text-[#687689] focus:border-[#e59a24] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-md border border-[#1f2937] bg-[#111720] p-1">
                <button
                  onClick={() => setStageLockMode('all')}
                  className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    stageLockMode === 'all'
                      ? 'bg-[#1f2937] text-[#e59a24]'
                      : 'text-[#93a0b0] hover:text-[#e6edf3]'
                  }`}
                >
                  All Cars (Stage 2+ Unlock)
                </button>
                <button
                  onClick={() => setStageLockMode('stage1')}
                  className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    stageLockMode === 'stage1'
                      ? 'bg-[#e59a24] text-[#0b0f14]'
                      : 'text-[#93a0b0] hover:text-[#e6edf3]'
                  }`}
                >
                  Stage 1 India Only
                </button>
              </div>

              <div className="flex items-center gap-1 rounded-md border border-[#1f2937] bg-[#111720] p-1">
                {(['All', 'D', 'C', 'B', 'A', 'S'] as const).map((tier) => (
                  <button
                    key={tier}
                    onClick={() => setTierFilter(tier)}
                    className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                      tierFilter === tier
                        ? 'bg-[#1f2937] text-[#e59a24]'
                        : 'text-[#93a0b0] hover:text-[#e6edf3]'
                    }`}
                  >
                    {tier === 'All' ? 'All Tiers' : `Class ${tier}`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <p className="text-xs text-[#93a0b0]">
            {ECONOMY_AND_RULES.carLockRule}
          </p>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredVehicles.length === 0 ? (
              <div className="col-span-full space-y-2 rounded-lg border border-[#1f2937] bg-[#111720] p-8 text-center">
                <p className="text-sm text-[#93a0b0]">No vehicles match your search or filter.</p>
                <button
                  onClick={() => {
                    setSearch('');
                    setTierFilter('All');
                    setStageLockMode('all');
                  }}
                  className="text-xs text-[#e59a24] hover:underline"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              filteredVehicles.map((group) => {
                const isIndiaUnlocked = group.origin.toLowerCase().includes('india');
                return (
                  <div
                    key={group.brand}
                    className="space-y-3 rounded-lg border border-[#1f2937] bg-[#111720] p-5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#e6edf3]">{group.brand}</h3>
                      <span className="font-mono text-[11px] text-[#e59a24]">
                        Class {group.tierSpan}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#93a0b0]">
                      {group.origin} · {group.category} ·{' '}
                      <span className={isIndiaUnlocked ? 'text-[#34d399]' : 'text-[#687689]'}>
                        {isIndiaUnlocked ? 'Stage 1 Unlocked' : 'Unlocks Post-Stage 2 (High INR)'}
                      </span>
                    </div>
                    <p className="border-t border-[#1f2937] pt-3 text-xs leading-relaxed text-[#cbd5e1]">
                      {group.models.join(' · ')}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'maps' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#1f2937] bg-[#111720] px-5 py-3.5 text-xs text-[#cbd5e1]">
            <span className="font-semibold text-[#e59a24]">Traffic & World Atmosphere: </span>
            {ECONOMY_AND_RULES.trafficRule}{' '}
            <span className="text-[#93a0b0]">No EMPs on any map — pursuits rely on physical ramming, wrecking, and blast scenes.</span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {GLOBAL_MAPS.map((region) => (
              <div
                key={region.region}
                className="space-y-2.5 rounded-lg border border-[#1f2937] bg-[#111720] p-5"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#e6edf3]">{region.region}</h3>
                  <span className="font-mono text-[11px] tabular-nums text-[#60a5fa]">
                    {region.count}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-[#cbd5e1]">{region.tracks}</p>
                <div className="border-t border-[#1f2937] pt-2 text-[11px] text-[#93a0b0]">
                  Biomes: {region.biomes}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
