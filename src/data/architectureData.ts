export interface PhaseItem {
  phase: number;
  title: string;
  deliverables: string;
  status: 'Signed Off' | 'Delivered' | 'Awaiting Confirmation' | 'Planned';
  budgetImpact: string;
}

export const PHASE_ROADMAP: PhaseItem[] = [
  {
    phase: 1,
    title: 'Workspace, RON Schemas & Culling Prototype',
    deliverables:
      '8 Rust crates + tools/blender_gen, root Cargo.toml, VehicleSpec/Career/RaceMode/Confinement schemas, SGSR 1.0 & rain teardrop WGSL contracts, placeholder CDLOD track with branching shortcut.',
    status: 'Signed Off',
    budgetImpact: '~22 MB binary · lightweight GLB',
  },
  {
    phase: 2,
    title: 'Pacejka + Chained-Joint Suspension (gavlig) & Live Vulkan',
    deliverables:
      'Rapier3D chained revolute wheel joints, surface-aware raycast curb/ramp detection, Pacejka Magic Formula curves, RPM torque/LSD drivetrain, anti-roll weight transfer, live wgpu Vulkan swapchain for desktop & Android.',
    status: 'Signed Off',
    budgetImpact: '+320 MB RAM · 120 Hz sub-step',
  },
  {
    phase: 3,
    title: 'Weather, Teardrop Lens & CDLOD Terrain',
    deliverables:
      'AgX/ACES grading, cascaded PCF/PCSS shadows, planar wet reflections, falling rain + windshield rivulet shader, real-world SRTM/GeoTIFF CDLOD streaming.',
    status: 'Signed Off',
    budgetImpact: '1.8–3.2 GB sustained RAM',
  },
  {
    phase: 4,
    title: 'No-Mercy AI & Most Wanted Police Pursuit',
    deliverables:
      'Equal-physics racing AI (drafting, shortcuts, barrel-roll alignment), Heat 1–6 police escalation, Rhino charges, spike strips, rolling roadblocks, pursuit breakers.',
    status: 'Signed Off',
    budgetImpact: '≤ 16 Zone-0 vehicles + spline pool',
  },
  {
    phase: 5,
    title: 'SGSR 2.0, AFME 2.0 & HyperOS Profiling',
    deliverables:
      '2-pass temporal SGSR 2.0 + dynamic resolution scaling on Pad 7 144 Hz display, AFME 2.0 UI-mask hook + fallback, 10-stage Syndicate Race career UI in egui 0.31, HyperOS thermal & RAM profiler.',
    status: 'Signed Off',
    budgetImpact: '2.0–4.6 GB total runtime target',
  },
  {
    phase: 6,
    title: 'Final Packaging & Automated Cloud Build',
    deliverables:
      'GitHub Actions CI (.github/workflows/apexrust_ci.yml) for desktop cargo check & Xiaomi Pad 7 arm64-v8a APK artifact, Gradle Android wrapper (Vulkan 1.1+ & 144 Hz ApexNativeActivity), and dedicated game_core android_entry cdylib glue.',
    status: 'Delivered',
    budgetImpact: 'Cloud CI · 16 KB aligned APK',
  },
];

export interface CrateNode {
  id: string;
  name: string;
  role: string;
  deps: string[];
  runtime: '100% Rust' | 'Offline Python';
}

export const CRATE_GRAPH: CrateNode[] = [
  {
    id: 'engine_render',
    name: 'engine_render',
    role: 'wgpu 24.0 PBR, AgX/ACES grading, 3-cascade shadows, planar wet reflections, rain/teardrop WGSL, 2-pass SGSR 2.0 & AFME 2.0 hook',
    deps: ['wgpu', 'glam', 'bytemuck', 'winit'],
    runtime: '100% Rust',
  },
  {
    id: 'engine_culling',
    name: 'engine_culling',
    role: 'Forward-skewed Confinement Zone (Zone 0/1/Spline), Gribb-Hartmann frustum, Hi-Z occlusion & rear-hemisphere discard',
    deps: ['glam', 'serde'],
    runtime: '100% Rust',
  },
  {
    id: 'engine_physics',
    name: 'engine_physics',
    role: 'VehicleSpec schema, Pacejka curves, SurfaceType friction scale, chained-joint suspension & LSD drivetrain contracts',
    deps: ['rapier3d', 'glam', 'serde'],
    runtime: '100% Rust',
  },
  {
    id: 'engine_terrain',
    name: 'engine_terrain',
    role: 'CDLOD streaming (bevy_terrain / dem-renderer concepts), spline roads, stunt ramps & NFS-style shortcut branches',
    deps: ['engine_physics', 'glam'],
    runtime: '100% Rust',
  },
  {
    id: 'engine_ai',
    name: 'engine_ai',
    role: 'Equal-physics racing AI (drafting, shortcuts, barrel-roll ramp alignment) & lightweight 1D spline progress tick (zero rubber-banding)',
    deps: ['engine_physics', 'glam', 'serde'],
    runtime: '100% Rust',
  },
  {
    id: 'engine_pursuit',
    name: 'engine_pursuit',
    role: 'Heat 1–6 police state machine, Rhino/PIT/spikes/roadblocks, pursuit breakers, cooldown/bust timers & <= 16 Zone-0 pool cap',
    deps: ['glam', 'serde'],
    runtime: '100% Rust',
  },
  {
    id: 'game_career',
    name: 'game_career',
    role: '10-Stage Asphalt-style career progression, class/PI gating & NFS race modes (Sprint, Circuit, Speed Trap, Test Drive)',
    deps: ['engine_physics', 'engine_pursuit', 'ron'],
    runtime: '100% Rust',
  },
  {
    id: 'game_core',
    name: 'game_core',
    role: 'Desktop binary & Android cdylib wiring winit, egui/egui-wgpu 0.31 Syndicate Career UI, HyperOS Profiler & full Phase 1–5 loop',
    deps: ['all engine/game crates', 'winit', 'egui', 'egui-wgpu'],
    runtime: '100% Rust',
  },
  {
    id: 'blender_gen',
    name: 'tools/blender_gen',
    role: 'Offline Blender Python (bpy) procedural generator outputting compact LOD0–LOD3 glTF (.glb) vehicle & prop meshes',
    deps: ['bpy (offline only)'],
    runtime: 'Offline Python',
  },
];

export interface CareerStageRow {
  stage: number;
  title: string;
  region: string;
  map: string;
  mode: string;
  weather: string;
  tierGate: string;
  heat: string;
}

export const CAREER_STAGES: CareerStageRow[] = [
  { stage: 1, title: 'India Underground (Ambassador -> Bugatti Climax)', region: 'India Only', map: 'Mumbai · Hyderabad · Delhi · Agra · Bangalore · WB · Patna · Munnar/Kerala Ghats', mode: 'Multi-Gang + 3-Race Boss', weather: 'Golden Hour / Monsoon', tierGate: 'Indian Cars Only (Ambassador / Tata / Mahindra)', heat: 'Retro Jeeps & Bikes (No EMP)' },
  { stage: 2, title: 'Tokyo Drift & Hana', region: 'Japan', map: 'Shinjuku · Shibuya · Train Stations · Wangan / Touge', mode: 'Stunt Ramps & Drift Sprint', weather: 'Day / Night Neon Rain', tierGate: 'Toyota Ties -> Unlocks Global Roster', heat: 'Heat 2 (No EMP)' },
  { stage: 3, title: 'Karst Ghost', region: 'China', map: 'Shanghai Neon & Guilin Karst', mode: 'Two-Lap Circuit', weather: 'Dense Fog / Monsoon', tierGate: 'Class C–B (High INR Price)', heat: 'Heat 2 (No EMP)' },
  { stage: 4, title: 'Sands of Giza', region: 'Egypt', map: 'Cairo & Pyramids Desert Run', mode: 'Single-Lap Sprint', weather: 'Dry Dusk / Crosswind', tierGate: 'Class B (Global Unlock)', heat: 'Heat 3 (No EMP)' },
  { stage: 5, title: 'Savanna & River Run', region: 'Africa', map: 'Desert & Riverside Crossing', mode: 'Speed Cross', weather: 'Overcast Dust / Rain', tierGate: 'Class B–A (Global Unlock)', heat: 'Heat 3 (No EMP)' },
  { stage: 6, title: 'Frostline Siberia', region: 'Russia', map: 'Moscow Ring & Siberian Ice Rally', mode: 'Two-Lap Circuit', weather: 'Blizzard Snow', tierGate: 'Class A (Global Unlock)', heat: 'Heat 4 (Rhino Ram)' },
  { stage: 7, title: 'Riviera Crown', region: 'Europe', map: 'Amalfi Coast & Monaco', mode: 'Single-Lap Sprint', weather: 'Clear Day', tierGate: 'Class A (Global Unlock)', heat: 'Heat 4 (No EMP)' },
  { stage: 8, title: 'Autobahn Velocity', region: 'Europe', map: 'Swiss Alps & German Autobahn', mode: 'Speed Trap', weather: 'Light Rain', tierGate: 'Class A–S (Global Unlock)', heat: 'Heat 5 (No EMP)' },
  { stage: 9, title: 'Pacific Qualifier', region: 'USA (West Coast)', map: 'PCH & Mojave Salt Flats', mode: 'Speed Trap / Sprint', weather: 'Overcast Dusk', tierGate: 'Class S (Global Unlock)', heat: 'Heat 5 (No EMP)' },
  { stage: 10, title: 'Syndicate Finale', region: 'New York, USA', map: 'Manhattan Canyons & Bridges', mode: 'Mastermind Showdown', weather: 'Heavy Monsoon', tierGate: 'Class S (All Cars Unlocked)', heat: 'Heat 6 Lockdown (No EMP)' },
];

export const GLOBAL_MAPS = [
  {
    region: 'Asia — India (Stage 1 Lock)',
    count: '8 landmarks',
    tracks: 'Mumbai (legacy architecture & traffic), Hyderabad (Charminar), Delhi (Red Fort), Agra (Taj Mahal), Bangalore, West Bengal, Patna, West Coast Ghats (Munnar & Kerala waterfalls + train crossings)',
    biomes: 'Heavy urban traffic w/ blinkers, volumetric trees, waterfalls, retro police Jeeps & bikes',
  },
  {
    region: 'Asia — Japan (Stage 2)',
    count: '3 maps',
    tracks: 'Shinjuku, Shibuya Crossing, Tokyo Train Stations, Wangan Expressways & Hakone Touge',
    biomes: 'Day/night neon rain, cinematic frames, Asphalt-style stunt ramps',
  },
  {
    region: 'Asia — China (Stage 3)',
    count: '3 maps',
    tracks: 'Shanghai Neon Metropolis, Zhangjiajie / Guilin Karst Mountain Roads, Great Wall / Gobi Highway',
    biomes: 'Metropolis night rain, misty karst peaks, arid highway',
  },
  {
    region: 'Egypt & Africa (Stages 4–5)',
    count: '4 maps',
    tracks: 'Cairo & Pyramids of Giza, Red Sea Highway, East African Desert & Riverside Crossings',
    biomes: 'Ancient pyramid skyline, sand crosswinds, river-bed gravel transitions',
  },
  {
    region: 'Eurasia / Russia (Stage 6)',
    count: '3 maps',
    tracks: 'Moscow Urban Ring, Siberian Snow & Ice Rally, Caucasus Mountain Passes',
    biomes: 'Wide boulevards, deep snow/ice, rocky ridge',
  },
  {
    region: 'Europe & North America (Stages 7–10)',
    count: '8+ maps',
    tracks: 'Amalfi Coast, Monaco, Swiss Alps, German Autobahn, Pacific Coast Highway, Mojave Salt Flats, New York (Manhattan Canyons & Bridges)',
    biomes: 'Cliffside tarmac, alpine rain, desert salt, NYC monsoon finale',
  },
];

export interface VehicleRosterGroup {
  brand: string;
  origin: string;
  tierSpan: string;
  category: string;
  models: string[];
}

export const VEHICLE_ROSTER: VehicleRosterGroup[] = [
  {
    brand: 'Ferrari',
    origin: 'Italy',
    tierSpan: 'B – S',
    category: 'Supercar / Hypercar',
    models: ['288 GTO', 'F40', 'F50', 'Enzo', 'LaFerrari', 'Monza SP1', 'Monza SP2', 'Daytona SP3', 'SF90 Stradale', 'SF90 Spider', 'SF90 XX Stradale', '849 Testarossa'],
  },
  {
    brand: 'Lamborghini',
    origin: 'Italy',
    tierSpan: 'B – S',
    category: 'Supercar / Hypercar / SUV',
    models: ['350 GT', '400 GT', 'Espada', 'Miura', 'Countach', 'Diablo', 'Gallardo', 'Huracán', 'Aventador', 'Reventón', 'Sesto Elemento', 'Veneno', 'Centenario', 'Sián', 'Invencible', 'Revuelto', 'Temerario', 'Urus'],
  },
  {
    brand: 'Bugatti',
    origin: 'France',
    tierSpan: 'S',
    category: 'Hypercar',
    models: ['Veyron', 'Chiron', 'Chiron Super Sport', 'Divo', 'Centodieci', 'Bolide', 'Mistral', 'Tourbillon'],
  },
  {
    brand: 'Koenigsegg',
    origin: 'Sweden',
    tierSpan: 'S',
    category: 'Hypercar / Concept',
    models: ['Agera', 'Agera R / RS', 'Regera', 'Jesko', 'Gemera', 'CC850', 'Full Koenigsegg Lineage'],
  },
  {
    brand: 'Rolls-Royce',
    origin: 'United Kingdom',
    tierSpan: 'C – B',
    category: 'Muscle / GT & EV',
    models: ['Spectre', 'Ghost', 'Phantom', 'Wraith'],
  },
  {
    brand: 'Chinese EVs & Supercars',
    origin: 'China',
    tierSpan: 'D – S',
    category: 'Performance EV / Hypercar',
    models: ['Xiaomi SU7', 'Xiaomi SU7 Ultra', 'BYD Yangwang U9', 'BYD Seal', 'Wuling Compact', 'NIO EP9', 'Hongqi S9', 'Chinese Concept Hypercars'],
  },
  {
    brand: 'Japanese Icons',
    origin: 'Japan',
    tierSpan: 'C – S',
    category: 'Tuner / JDM / Hypercar',
    models: ['Honda NSX', 'Honda Civic Type R', 'Nissan GT-R', 'Nissan Fairlady Z', 'Toyota Supra', 'Toyota GR Series', 'Mazda RX-7', 'Subaru WRX STI', 'Lexus LFA', 'Aspark Owl'],
  },
  {
    brand: 'British & European',
    origin: 'UK / DE / IT / HR',
    tierSpan: 'D – S',
    category: 'Compact / Track / Hypercar',
    models: ['Mini Cooper Classic & JCW', 'McLaren Lineup', 'Aston Martin Lineup', 'Porsche GT / Turbo', 'Pagani Huayra / Utopia', 'Rimac Nevera'],
  },
  {
    brand: 'Indian Manufacturers (Stage 1 Unlocked)',
    origin: 'India',
    tierSpan: 'D – S',
    category: 'Starter / EV / Hypercar',
    models: ["Hindustan Ambassador (Father's Starter / Loan Rebuild)", 'Tata Curvv', 'Tata Nexon', 'Tata Racemo Concept', 'Mahindra XUV', 'Mahindra BE 6e / XEV', 'Pininfarina Battista', 'DC Avanti'],
  },
];

export const PAD7_SPECS = [
  { label: 'Device', value: 'Xiaomi Pad 7 (HyperOS)' },
  { label: 'SoC / GPU', value: 'Snapdragon 7+ Gen 3 · Adreno GPU' },
  { label: 'Memory / Storage', value: '12 GB LPDDR5X · 256 GB UFS 4.0' },
  { label: 'Target Runtime RAM', value: '2.0 GB – 5.0 GB ceiling' },
  { label: 'Upscaling / Pacing', value: 'SGSR 1.0/2.0 WGSL · AFME 2.0 hook' },
  { label: 'ABI / Build Tool', value: 'aarch64-linux-android · cargo-ndk' },
];

export const TOOLCHAIN_CHECKLIST = [
  {
    id: 'rust-target',
    title: 'Add ARM64 Android compilation target',
    command: 'rustup target add aarch64-linux-android',
  },
  {
    id: 'cargo-ndk',
    title: 'Install cargo-ndk bridge for NDK r26d+',
    command: 'cargo install cargo-ndk',
  },
  {
    id: 'ndk-env',
    title: 'Export ANDROID_NDK_HOME on build host',
    command: 'export ANDROID_NDK_HOME="$HOME/Android/Sdk/ndk/26.3.11579264"',
  },
  {
    id: 'host-tests',
    title: 'Verify deterministic core math tests natively',
    command: 'cargo test --workspace --exclude game_core',
  },
  {
    id: 'blender-cli',
    title: 'Confirm headless Blender bpy for offline LOD0–LOD3 GLBs',
    command: 'blender --version',
  },
  {
    id: 'adb-vulkan',
    title: 'Verify Vulkan device & extension flags on Xiaomi Pad 7',
    command: 'adb shell cmd gpu vkjson | head -n 20',
  },
];
