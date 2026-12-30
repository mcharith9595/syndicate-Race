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
    status: 'Delivered',
    budgetImpact: '+320 MB RAM · 120 Hz sub-step',
  },
  {
    phase: 3,
    title: 'Weather, Teardrop Lens & CDLOD Terrain',
    deliverables:
      'AgX/ACES grading, cascaded PCF/PCSS shadows, planar wet reflections, falling rain + windshield rivulet shader, real-world SRTM/GeoTIFF CDLOD streaming.',
    status: 'Awaiting Confirmation',
    budgetImpact: '1.8–3.2 GB sustained RAM',
  },
  {
    phase: 4,
    title: 'No-Mercy AI & Most Wanted Police Pursuit',
    deliverables:
      'Equal-physics racing AI (drafting, shortcuts, barrel-roll alignment), Heat 1–6 police escalation, Rhino charges, spike strips, rolling roadblocks, pursuit breakers.',
    status: 'Planned',
    budgetImpact: '≤ 16 Zone-0 vehicles + spline pool',
  },
  {
    phase: 5,
    title: 'SGSR 2.0, AFME 2.0 & HyperOS Profiling',
    deliverables:
      'Dynamic resolution scaling on Pad 7 144 Hz display, Vulkan frame-motion hook + fallback, full 10-stage career UI in egui/Rust, thermal stability validation.',
    status: 'Planned',
    budgetImpact: '2.0–4.6 GB total runtime target',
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
    role: 'wgpu 24 forward-first PBR, AgX/ACES grading, SGSR 1.0/2.0 & AFME 2.0 frame pacing, rain/teardrop WGSL shaders',
    deps: ['wgpu', 'glam', 'bytemuck'],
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
    role: 'Equal-physics racing AI & lightweight 1D spline progress tick for out-of-view competitors (zero rubber-banding)',
    deps: ['engine_physics', 'serde'],
    runtime: '100% Rust',
  },
  {
    id: 'engine_pursuit',
    name: 'engine_pursuit',
    role: 'Heat 1–6 police state machine, tactical behaviors (roadblocks, PIT, Rhino, spikes), cooldown & bust timers',
    deps: ['engine_physics', 'serde'],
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
    role: 'Main desktop binary & Android cdylib entrypoint integrating winit, egui, wgpu context & active game loop',
    deps: ['all engine/game crates', 'winit', 'egui'],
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
  { stage: 1, title: 'First Spark', region: 'North America', map: 'Manhattan Bridges', mode: 'Single-Lap Sprint', weather: 'Golden Hour', tierGate: 'Class D–C (PI 280–460)', heat: 'None' },
  { stage: 2, title: 'Coastal Run', region: 'Europe', map: 'Amalfi Coast', mode: 'Two-Lap Circuit', weather: 'Clear Day', tierGate: 'Class C (PI 400–520)', heat: 'Heat 1' },
  { stage: 3, title: 'Quarry Break', region: 'Asia', map: 'Mumbai Coastal / Ghats', mode: 'Speed Trap', weather: 'Overcast Dusk', tierGate: 'Class C–B (PI 460–600)', heat: 'Heat 2' },
  { stage: 4, title: 'Alpine Cut', region: 'Europe', map: 'Swiss Alps Pass', mode: 'Single-Lap Sprint', weather: 'Light Rain', tierGate: 'Class B (PI 540–660)', heat: 'Heat 2' },
  { stage: 5, title: 'Monsoon Touge', region: 'Asia', map: 'Hakone Touge (Japan)', mode: 'Two-Lap Circuit', weather: 'Heavy Monsoon', tierGate: 'Class B–A (PI 580–780)', heat: 'Heat 3' },
  { stage: 6, title: 'Ice Corridor', region: 'Eurasia / Russia', map: 'Siberian Snow Rally', mode: 'Speed Cross', weather: 'Blizzard Snow', tierGate: 'Class A (PI 680–820)', heat: 'Heat 3' },
  { stage: 7, title: 'Canyon Express', region: 'Asia', map: 'Zhangjiajie / Guilin (China)', mode: 'Two-Lap Circuit', weather: 'Dense Fog', tierGate: 'Class A (PI 740–860)', heat: 'Heat 4 (Rhino)' },
  { stage: 8, title: 'Autobahn Velocity', region: 'Europe', map: 'German Autobahn', mode: 'Speed Trap', weather: 'Light Rain', tierGate: 'Class A–S (PI 800–920)', heat: 'Heat 4' },
  { stage: 9, title: 'Himalayan Crown', region: 'Asia', map: 'Leh–Manali Pass (India)', mode: 'Single-Lap Sprint', weather: 'Overcast Dusk', tierGate: 'Class S (PI 850–980)', heat: 'Heat 5' },
  { stage: 10, title: 'Apex Lockdown', region: 'Asia', map: 'Shanghai Neon Metropolis', mode: 'Pursuit Escape', weather: 'Heavy Monsoon', tierGate: 'Class S (PI 880–1050)', heat: 'Heat 6 Lockdown' },
];

export const GLOBAL_MAPS = [
  {
    region: 'North America',
    count: '5–10 maps',
    tracks: 'New York (Manhattan canyon & bridges), Pacific Coast Highway, Mojave Salt Flats, Rocky Mountain Pass, Miami Causeway, Chicago Loop',
    biomes: 'Urban canyon, desert salt, coastal bridge, alpine',
  },
  {
    region: 'Asia — India',
    count: '3+ maps',
    tracks: 'Himalayan Passes (Leh–Manali), Western Ghats & Konkan Coastal Highway, Bengaluru / Mumbai Urban Expressways',
    biomes: 'High-altitude snow, monsoon coast, dense urban',
  },
  {
    region: 'Asia — Japan',
    count: '2–3 maps',
    tracks: 'Tokyo Bay Expressways (C1 / Wangan), Hakone & Usui Touge Mountain Passes',
    biomes: 'Elevated neon highway, wet mountain hairpins',
  },
  {
    region: 'Asia — China',
    count: '3 distinct maps',
    tracks: 'Shanghai Neon Metropolis, Zhangjiajie / Guilin Karst Mountain Roads, Great Wall / Gobi Desert Highway',
    biomes: 'Metropolis night rain, misty karst peaks, arid highway',
  },
  {
    region: 'Eurasia / Russia',
    count: '3+ maps',
    tracks: 'Moscow Urban Ring, Siberian Snow & Ice Rally, Caucasus Mountain Passes',
    biomes: 'Wide boulevards, deep snow/ice, rocky ridge',
  },
  {
    region: 'Europe',
    count: '5–10 maps',
    tracks: 'Swiss/Italian Alps, Amalfi Coast, Monaco & French Riviera, German Autobahn, Scottish Highlands, Dolomites, Nurburg Forest',
    biomes: 'Riviera coastline, highland gravel, forest tarmac, autobahn',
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
    brand: 'Indian Manufacturers',
    origin: 'India',
    tierSpan: 'D – S',
    category: 'Compact / EV / Hypercar',
    models: ['Tata Curvv', 'Tata Nexon', 'Tata Racemo Concept', 'Mahindra XUV', 'Mahindra BE 6e / XEV', 'Pininfarina Battista', 'DC Avanti'],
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
