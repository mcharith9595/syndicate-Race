export interface CastMember {
  id: string;
  name: string;
  role: string;
  stageTag: string;
  region: string;
  car: string;
  bio: string;
  appearance: string;
  portraitUrl?: string;
  initials: string;
  accentHex: string;
}

export const INR_PER_USD_DEFAULT = 84.0;

export const STAGE1_INDIA_LOCATIONS: { city: string; highlights: string }[] = [
  { city: 'Mumbai', highlights: 'Heavy NPC traffic with blinkers, legacy colonial architecture, Marine Drive longest boss lap' },
  { city: 'Hyderabad', highlights: 'Charminar night-lit corridor, old-city choke points, Stage 1 Boss showdown leg' },
  { city: 'Delhi', highlights: 'Red Fort boulevards, sweeping ring-road chases with retro police Jeeps & bikes' },
  { city: 'Agra', highlights: 'Taj Mahal golden-hour approach, narrow market shortcuts & heritage crowds' },
  { city: 'Bangalore', highlights: 'Outer-ring flyovers, late-night IT corridor traffic & rain-soaked asphalt' },
  { city: 'West Bengal', highlights: 'Kolkata heritage bridges, tram-lined turns & tight underground meetups' },
  { city: 'Patna', highlights: 'Ganga riverfront straightaways, dusty shortcuts & regional heavy truck traffic' },
  { city: 'West Coast Ghats (Munnar & Kerala)', highlights: 'Volumetric canopy trees, waterfalls, curvy ghat hairpins & live local Indian train crossings' },
];

export const STAGE1_BOSS_CLIMAX = [
  { race: 1, venue: 'Mumbai Longest Lap', detail: 'High-traffic endurance sprint through legacy downtown streets against the politician’s son’s Bugatti.' },
  { race: 2, venue: 'Hyderabad Charminar Run', detail: 'Midnight multi-gang street duel past Charminar with retro Jeep & bike pursuits (zero EMPs).' },
  { race: 3, venue: 'Western Ghats Finale', detail: 'Monsoon waterfall hairpins & train crossing decider to win the invite to Japan.' },
];

export const STORY_CAST: CastMember[] = [
  {
    id: 'protagonist',
    name: 'Aravind "Arav" Menon',
    role: 'Protagonist',
    stageTag: 'Stages 1–10',
    region: 'India',
    car: "Father's Hindustan Ambassador (Rebuilt on Loan) -> Global Roster",
    bio: 'An ordinary Indian B.Tech graduate who could not land a corporate job and chases his underground street-racing dream. After beating his childhood bully, facing his father’s punishment, and taking a loan to rebuild the family Ambassador, he rises across 10 nations.',
    appearance: '6 ft tall · Slim build · Medium-dark skin tone · Glasses (specs) · Long dark hair · Black over-collar coat',
    portraitUrl: '/src/assets/images/cast_protagonist_btech_1798656690982.jpg',
    initials: 'AM',
    accentHex: '#e59a24',
  },
  {
    id: 'bully_rival',
    name: 'Rohan Verma',
    role: 'Childhood Bully & First Rival',
    stageTag: 'Stage 1 · Early',
    region: 'India (Mumbai)',
    car: 'Modified Tata / Domestic Turbo Build',
    bio: 'Aravind’s arrogant high-school bully who mocks his unemployed B.Tech degree. Beating him in the opening street race ignites Aravind’s underground reputation—and sets off his father’s punishment at home.',
    appearance: 'Athletic build · Sharp swept hair · Maroon & black street bomber jacket',
    portraitUrl: '/src/assets/images/cast_childhood_bully_1798656691287.jpg',
    initials: 'RV',
    accentHex: '#f87171',
  },
  {
    id: 'foreign_friend',
    name: 'Renji Sato',
    role: 'Foreign Mentor & Connector',
    stageTag: 'Mid-Stage 1 -> Stage 2',
    region: 'Japan / International',
    car: 'Toyota GR Supra (Stage 2 Host)',
    bio: 'A foreign street-racing veteran Aravind meets mid-way through India’s multi-gang circuit. Impressed by Aravind’s grit in a loan-rebuilt Ambassador, Renji invites him to Tokyo’s drift underground for Stage 2.',
    appearance: 'Mid-20s · Tousled dark blonde hair · Olive & charcoal motorsport jacket',
    portraitUrl: '/src/assets/images/cast_foreign_friend_1798656692236.jpg',
    initials: 'RS',
    accentHex: '#60a5fa',
  },
  {
    id: 'stage1_boss',
    name: 'Aryan Devrath',
    role: 'Stage 1 Boss (India)',
    stageTag: 'Stage 1 · 3-Race Climax',
    region: 'India (Mumbai & Hyderabad)',
    car: 'Bugatti Chiron (Imported Celebrity Spec)',
    bio: 'A politician’s rich celebrity son who treats Indian streets like his private track. Defeating him across the 3-race climax—including the longest lap in Mumbai and a showdown in Hyderabad—breaks his political syndicate hold.',
    appearance: 'Slicked dark hair · Ivory-and-gold tailored blazer · Designer sunglasses',
    portraitUrl: '/src/assets/images/cast_stage1_boss_1798656691979.jpg',
    initials: 'AD',
    accentHex: '#fbbf24',
  },
  {
    id: 'japan_partner',
    name: 'Hana Fujimoto',
    role: 'Love Interest & Traveling Partner',
    stageTag: 'Stages 2–10',
    region: 'Japan (Shibuya)',
    car: 'Toyota GR86 / Co-Driver Support',
    bio: 'Met in Tokyo during Stage 2’s Shibuya and Shinjuku drift nights. Sharp, empathetic, and fearless around high-speed stunts, Hana travels beside Aravind from Stage 2 through the New York climax as his partner and emotional anchor.',
    appearance: 'Early 20s · Dark layered hair · Cropped charcoal & cream motorsport jacket',
    portraitUrl: '/src/assets/images/cast_japan_partner_1798656691923.jpg',
    initials: 'HF',
    accentHex: '#f472b6',
  },
  {
    id: 'stage10_boss',
    name: 'Victor Hale',
    role: 'Global Mastermind Boss',
    stageTag: 'Stage 10 · Finale',
    region: 'New York, USA',
    car: 'Apex Syndicate X-Tier Hypercar',
    bio: 'The calculating architect behind the international underground circuit, controlling race bans, political favors, and global hypercar allocations. He awaits Aravind and Hana under the rain-soaked skyline of Manhattan.',
    appearance: 'Silver-streaked hair · Structured charcoal wool overcoat · Leather driving gloves',
    portraitUrl: '/src/assets/images/cast_stage10_boss_1798656693765.jpg',
    initials: 'VH',
    accentHex: '#cbd5e1',
  },
  {
    id: 'india_friends',
    name: 'Kabir & Siddharth',
    role: 'Underground Indian Crew',
    stageTag: 'Stage 1 · Support',
    region: 'India (Delhi / Bangalore / Patna)',
    car: 'Mahindra XUV / Domestic Garage Van',
    bio: 'Aravind’s loyal college friends who run night-shift diagnostics, negotiate the garage rebuild loan, warn about retro police Jeep roadblocks, and map Indian railway crossings ahead of race runs.',
    appearance: 'Grease-stained garage hoodies · Radio headsets · Tool crates',
    initials: 'KS',
    accentHex: '#34d399',
  },
  {
    id: 'stage3_boss',
    name: 'Mei Lin Zhou',
    role: 'Stage 3 Boss (China)',
    stageTag: 'Stage 3',
    region: 'China (Shanghai & Guilin)',
    car: 'NIO EP9 / Xiaomi SU7 Ultra',
    bio: 'Former telemetry prodigy who left corporate EV testing to dominate Shanghai’s monsoon expressways and foggy Guilin karst mountain passes.',
    appearance: 'Minimalist slate racing jacket · Quiet precision',
    initials: 'MZ',
    accentHex: '#38bdf8',
  },
  {
    id: 'stage4_boss',
    name: 'Tariq El-Masri',
    role: 'Stage 4 Boss (Egypt)',
    stageTag: 'Stage 4',
    region: 'Egypt (Cairo & Giza Pyramids)',
    car: 'Custom Twin-Turbo GT',
    bio: 'Guardian of Cairo’s nocturnal desert runs near the Pyramids of Giza, respected for mastering crosswind sand drift and brutal highway heat.',
    appearance: 'Desert scarf · Sun-weathered leather vest',
    initials: 'TE',
    accentHex: '#f59e0b',
  },
  {
    id: 'stage5_boss',
    name: 'Kofi Mensah',
    role: 'Stage 5 Boss (Africa)',
    stageTag: 'Stage 5',
    region: 'Africa (Desert & Riverside)',
    car: 'Rally-Spec AWD Interceptor',
    bio: 'An endurance champion born along rugged riverside corridors who thrives where tarmac breaks into loose desert gravel and sudden water crossings.',
    appearance: 'High-collar rally shell · Dust goggles',
    initials: 'KM',
    accentHex: '#a3e635',
  },
  {
    id: 'stage6_boss',
    name: 'Viktor Morozov',
    role: 'Stage 6 Boss (Russia)',
    stageTag: 'Stage 6',
    region: 'Russia (Moscow & Siberia)',
    car: 'AWD Ice-Rally Coupe',
    bio: 'Cold-blooded Siberian night runner who treats black ice and whiteout blizzards as home turf, punishing any impatient braking input.',
    appearance: 'Heavy fur-trimmed parka · Steel-gray gaze',
    initials: 'VM',
    accentHex: '#93c5fd',
  },
  {
    id: 'stage7_boss',
    name: 'Marco Bellini',
    role: 'Stage 7 Boss (Italy & Monaco)',
    stageTag: 'Stage 7',
    region: 'Europe (Amalfi / Monaco)',
    car: 'Ferrari SF90 XX / Pagani Utopia',
    bio: 'Third-generation coachbuilder’s heir who guards Riviera cliffside hairpins with relentless corner-exit discipline and classic Italian pride.',
    appearance: 'Tailored racing knit · Classic leather loafers',
    initials: 'MB',
    accentHex: '#fb7185',
  },
  {
    id: 'stage8_boss',
    name: 'Hannah Kruger',
    role: 'Stage 8 Boss (Alps & Autobahn)',
    stageTag: 'Stage 8',
    region: 'Europe (Switzerland & Germany)',
    car: 'Porsche GT / Koenigsegg Jesko',
    bio: 'Ex-test driver known for razor-sharp 340+ km/h slipstream duels on wet Autobahn straights and alpine switchbacks.',
    appearance: 'Charcoal aero jacket · Rimless visor glasses',
    initials: 'HK',
    accentHex: '#c084fc',
  },
  {
    id: 'stage9_boss',
    name: 'Dante Morales',
    role: 'Stage 9 Boss (US West Coast)',
    stageTag: 'Stage 9',
    region: 'USA (Pacific Coast & Mojave)',
    car: 'Custom Hypercar / Muscle GT',
    bio: 'Syndicate gatekeeper guarding the final transatlantic qualifier to New York across sunlit coastal cliffs and shimmering salt flats.',
    appearance: 'Denim pit jacket · Aviator frames',
    initials: 'DM',
    accentHex: '#fb923c',
  },
];

export const ECONOMY_AND_RULES = {
  currencyLabel: 'Indian Rupees (₹ INR) with live US Dollar ($ USD) conversion',
  carLockRule: 'Stage 1 (India Only): Exclusively Indian cars (Ambassador, Mahindra, Tata, DC Avanti). Foreign supercars unlock after Stage 2 (Japan) at high race-earned prices.',
  policeRule: 'Zero EMPs. Stage 1 features classic Indian retro police Jeeps and bikes focused strictly on physical ramming, crashing, blast scenes, and wrecking mechanics.',
  trafficRule: 'Regional NPC traffic with working turn blinkers, motorbikes, heavy trucks, and region-authentic street crowds.',
  repairFormula: (damagePct: number, stageNum: number): number => {
    const basePerPct = 1800 + (stageNum - 1) * 950;
    return Math.round(Math.max(0, Math.min(100, damagePct)) * basePerPct);
  },
  stagePayoutInr: [
    250_000,
    750_000,
    1_400_000,
    2_200_000,
    3_100_000,
    4_500_000,
    6_800_000,
    9_200_000,
    12_500_000,
    25_000_000,
  ],
};

export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatUsdFromInr(amountInr: number, rate: number): string {
  const safeRate = rate > 0 ? rate : INR_PER_USD_DEFAULT;
  const usd = amountInr / safeRate;
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}
