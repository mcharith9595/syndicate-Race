import type { FileLang } from '../data/phase1Files';

export interface CodeToken {
  text: string;
  kind: 'plain' | 'keyword' | 'type' | 'string' | 'number' | 'comment' | 'macro';
}

const RUST_KW = new Set([
  'pub', 'struct', 'enum', 'impl', 'fn', 'let', 'mut', 'const', 'use', 'mod', 'for', 'in',
  'while', 'if', 'else', 'match', 'return', 'where', 'as', 'ref', 'self', 'Self', 'true',
  'false', 'continue', 'break', 'type', 'trait', 'async', 'await', 'move', 'unsafe', 'crate',
]);

const WGSL_KW = new Set([
  'struct', 'var', 'let', 'fn', 'return', 'if', 'else', 'for', 'in', 'true', 'false',
  'uniform', 'workgroup', 'storage', 'read', 'write', 'const', 'override',
]);

const PY_KW = new Set([
  'import', 'from', 'def', 'return', 'if', 'elif', 'else', 'for', 'in', 'as', 'and', 'or',
  'not', 'True', 'False', 'None', 'class', 'with', 'pass',
]);

const SH_KW = new Set([
  'set', 'if', 'then', 'else', 'fi', 'echo', 'command', 'export', 'cd', 'mkdir', 'cat', 'chmod',
]);

const RON_KW = new Set(['true', 'false', 'Some', 'None']);

const TYPES = new Set([
  'f32', 'f64', 'i32', 'u8', 'u16', 'u32', 'u64', 'usize', 'bool', 'str', 'String', 'Vec',
  'Option', 'Result', 'Vec2', 'Vec3', 'Vec4', 'Mat4', 'vec2', 'vec3', 'vec4', 'mat4x4',
  'texture_2d', 'texture_storage_2d', 'r32float', 'sampler', 'PerformanceTier', 'MetaCategory',
  'Drivetrain', 'SurfaceType', 'VehicleSpec', 'CareerStage', 'RaceMode', 'ConfinementConfig',
  'ConfinementZone', 'SimState', 'SplineAgent', 'Frustum', 'TerrainChunk', 'ShortcutBranch',
  'PursuitState', 'HeatLevel', 'UpscalerMode', 'FramePacerConfig', 'SgsrParams', 'Default',
  'Serialize', 'Deserialize', 'Pod', 'Zeroable', 'PowertrainCurve', 'AeroSpec', 'TrackSegment',
  'VehicleClassGate', 'SpeedTarget', 'Window', 'ApplicationHandler', 'EventLoop',
]);

const YAML_KW = new Set(['name', 'on', 'jobs', 'runs-on', 'steps', 'uses', 'with', 'run', 'env', 'needs', 'if', 'true', 'false']);
const GRADLE_KW = new Set(['plugins', 'android', 'defaultConfig', 'buildTypes', 'debug', 'release', 'compileOptions', 'packaging', 'jniLibs', 'sourceSets', 'repositories', 'pluginManagement', 'dependencyResolutionManagement', 'include', 'id', 'version', 'apply', 'false', 'true', 'listOf', 'getByName', 'getDefaultProguardFile']);
const JAVA_KW = new Set(['package', 'import', 'public', 'private', 'class', 'extends', 'if', 'return', 'for', 'void', 'super', 'boolean', 'true', 'false', 'null']);

export function tokenizeLine(line: string, lang: FileLang): CodeToken[] {
  const commentPrefix =
    lang === 'rust' || lang === 'wgsl' || lang === 'ron' || lang === 'gradle' || lang === 'java'
      ? '//'
      : lang === 'xml' || lang === 'html'
        ? '<!--'
        : '#';
  const tokens: CodeToken[] = [];

  let i = 0;
  const kwSet =
    lang === 'rust'
      ? RUST_KW
      : lang === 'wgsl'
        ? WGSL_KW
        : lang === 'python'
          ? PY_KW
          : lang === 'shell'
            ? SH_KW
            : lang === 'ron'
              ? RON_KW
              : lang === 'yaml'
                ? YAML_KW
                : lang === 'gradle'
                  ? GRADLE_KW
                  : lang === 'java'
                    ? JAVA_KW
                    : new Set<string>();

  while (i < line.length) {
    if (line.startsWith(commentPrefix, i)) {
      tokens.push({ text: line.slice(i), kind: 'comment' });
      break;
    }

    const ch = line[i];

    if ((lang === 'rust' && ch === '#' && line[i + 1] === '[') || (lang === 'wgsl' && ch === '@')) {
      let j = i + 1;
      if (ch === '#') {
        while (j < line.length && line[j] !== ']') j++;
        if (j < line.length) j++;
      } else {
        while (j < line.length && /[a-zA-Z0-9_]/.test(line[j])) j++;
      }
      tokens.push({ text: line.slice(i, j), kind: 'macro' });
      i = j;
      continue;
    }

    if (lang === 'toml' && i === 0 && ch === '[') {
      const end = line.indexOf(']');
      if (end !== -1) {
        tokens.push({ text: line.slice(0, end + 1), kind: 'type' });
        i = end + 1;
        continue;
      }
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length && line[j] !== quote) {
        if (line[j] === '\\' && j + 1 < line.length) j++;
        j++;
      }
      if (j < line.length) j++;
      tokens.push({ text: line.slice(i, j), kind: 'string' });
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /[0-9._xXeEfFuU]/.test(line[j])) j++;
      tokens.push({ text: line.slice(i, j), kind: 'number' });
      i = j;
      continue;
    }

    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[a-zA-Z0-9_!]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (lang === 'rust' && word.endsWith('!')) {
        tokens.push({ text: word, kind: 'macro' });
      } else if (kwSet.has(word)) {
        tokens.push({ text: word, kind: 'keyword' });
      } else if (TYPES.has(word)) {
        tokens.push({ text: word, kind: 'type' });
      } else if ((lang === 'toml' && /^\s*=/.test(line.slice(j))) || (lang === 'ron' && /^\s*:/.test(line.slice(j)))) {
        tokens.push({ text: word, kind: 'keyword' });
      } else {
        tokens.push({ text: word, kind: 'plain' });
      }
      i = j;
      continue;
    }

    let j = i + 1;
    while (
      j < line.length &&
      !line.startsWith(commentPrefix, j) &&
      !/[a-zA-Z0-9_"'@#]/.test(line[j])
    ) {
      j++;
    }
    tokens.push({ text: line.slice(i, j), kind: 'plain' });
    i = j;
  }

  return tokens;
}

export function tokenClass(kind: CodeToken['kind']): string {
  switch (kind) {
    case 'keyword':
      return 'text-[#e59a24]';
    case 'type':
      return 'text-[#60a5fa]';
    case 'string':
      return 'text-[#86efac]';
    case 'number':
      return 'text-[#f8b4d9]';
    case 'comment':
      return 'text-[#687689] italic';
    case 'macro':
      return 'text-[#c084fc]';
    default:
      return 'text-[#e6edf3]';
  }
}
