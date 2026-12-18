import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const parse = (version) => version.split('.').map(Number);
const greater = (a, b) => {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

const declared = JSON.parse(readFileSync('package.json', 'utf8')).version;
let lastTag = '';
try {
  lastTag = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*.[0-9]*.[0-9]*');
} catch {
  lastTag = '';
}

let version = declared;
let release = true;
if (lastTag) {
  const commits = git('log', `${lastTag}..HEAD`, '--format=%s%n%b%x1e')
    .split('\x1e')
    .map((c) => c.trim())
    .filter(Boolean);
  const [major, minor, patch] = parse(lastTag.slice(1));
  if (!commits.length) {
    version = lastTag.slice(1);
    release = false;
  } else {
    const breaking = commits.some((c) => /^\w+(\([^)]*\))?!:/.test(c) || /^BREAKING[ -]CHANGE:/m.test(c));
    const feature = commits.some((c) => /^feat(\([^)]*\))?!?:/.test(c));
    version = breaking ? (major === 0 ? `0.${minor + 1}.0` : `${major + 1}.0.0`) : feature ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
    if (greater(declared, version)) version = declared;
  }
}

const output = `version=${version}\nrelease=${release}\n`;
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
process.stdout.write(output);
