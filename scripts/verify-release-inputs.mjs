#!/usr/bin/env node

/**
 * Fail closed when the tracked Linux release contract drifts.
 *
 * The installer intentionally embeds the identities of the small support files and the model.
 * Keeping this check separate from assembly makes those duplicated values reviewable while still
 * ensuring a maintainer cannot accidentally publish an installer with stale hashes or filenames.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELEASES = path.join(ROOT, 'releases');
const LINUX = path.join(RELEASES, 'linux-x86_64');
const INSTALLER_PATH = path.join(LINUX, 'install.sh');
const UNINSTALLER_PATH = path.join(LINUX, 'uninstall.sh');
const MODEL_MANIFEST_PATH = path.join(RELEASES, 'model-manifest.json');
const APACHE_LICENSE_PATH = path.join(RELEASES, 'licenses', 'Apache-2.0.txt');
const LLAMA_CPP_LICENSE_PATH = path.join(RELEASES, 'licenses', 'llama.cpp', 'LICENSE');

const read = (file) => fs.readFileSync(file, 'utf8');
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const assertEqual = (actual, expected, label) => {
  if (actual !== expected) {
    throw new Error(`${label} is out of sync (expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)})`);
  }
};

const packageJson = JSON.parse(read(path.join(ROOT, 'package.json')));
const model = JSON.parse(read(MODEL_MANIFEST_PATH));
const installer = read(INSTALLER_PATH);
const uninstaller = read(UNINSTALLER_PATH);

assertEqual(
  sha256(APACHE_LICENSE_PATH),
  'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'canonical Apache-2.0 license text'
);
assertEqual(
  sha256(LLAMA_CPP_LICENSE_PATH),
  '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d',
  'pinned llama.cpp MIT license text'
);

const bashLiteral = (source, name) => {
  const match = source.match(new RegExp(`^readonly ${name}='([^'\\n]*)'$`, 'm'));
  if (!match) throw new Error(`install.sh must define ${name} as a single-quoted readonly literal`);
  return match[1];
};

const bashInteger = (source, name) => {
  const match = source.match(new RegExp(`^readonly ${name}=([0-9]+)$`, 'm'));
  if (!match) throw new Error(`install.sh must define ${name} as a readonly integer literal`);
  return Number(match[1]);
};

assert(/^0\.\d+\.\d+-alpha\.\d+$/.test(packageJson.version), 'package version must be an alpha semver');
assertEqual(bashLiteral(installer, 'VERSION'), packageJson.version, 'installer VERSION');
assertEqual(bashLiteral(installer, 'PLATFORM'), 'linux-x86_64', 'installer PLATFORM');
assertEqual(bashLiteral(installer, 'APP_ID'), packageJson.build?.appId, 'installer APP_ID');
assertEqual(packageJson.build?.directories?.output, 'releases/dist', 'electron-builder output directory');
assertEqual(packageJson.build?.linux?.executableName, 'antimatter', 'Linux executable name');
assertEqual(
  packageJson.build?.linux?.artifactName,
  'Antimatter-${version}-linux-x86_64.${ext}',
  'Linux artifact name'
);
assertEqual(packageJson.devDependencies?.electron, '44.3.0', 'pinned Electron version');

const repository = packageJson.repository?.url?.replace(/\.git$/, '');
assertEqual(repository, 'https://github.com/exec-software/exec-antimatter', 'release repository');
const repositorySlug = new URL(repository).pathname.replace(/^\//, '');
assertEqual(bashLiteral(installer, 'RELEASE_REPOSITORY'), repositorySlug, 'installer release repository');
assert(installer.includes('gh release download "$RELEASE_TAG"'), 'installer lacks authenticated release download support');

const modelMappings = [
  ['MODEL_ID', model.id],
  ['MODEL_REPOSITORY', model.source?.repository],
  ['MODEL_REVISION', model.source?.revision],
  ['MODEL_FILENAME', model.source?.filename],
  ['MODEL_SHA256', model.sha256],
];
for (const [constant, expected] of modelMappings) {
  assertEqual(bashLiteral(installer, constant), expected, `installer ${constant}`);
}
assertEqual(bashInteger(installer, 'MODEL_BYTES'), model.bytes, 'installer MODEL_BYTES');
assertEqual(model.source?.provider, 'Hugging Face', 'model source provider');
assertEqual(model.installRelativePath, `models/${model.id}/${model.source.filename}`, 'model install path');
assert(
  installer.includes(`printf -v quoted_llama_vulkan_model '%q' "$model_file"\n`),
  'installer must shell-quote the installed default model path for the generated launcher'
);
assert(
  installer.includes(
    `  printf 'export ANTIMATTER_LLAMA_VULKAN_MODEL=%s\\n' "$quoted_llama_vulkan_model"\n`
  ),
  'generated launcher must export ANTIMATTER_LLAMA_VULKAN_MODEL'
);
assert(/^https:\/\/huggingface\.co\//.test(model.source?.url ?? ''), 'model URL must use Hugging Face HTTPS');
assert(model.source.url.includes(`/${model.source.revision}/`), 'model URL must contain its pinned revision');
assert(model.source.url.endsWith(`/${model.source.filename}?download=true`), 'model URL filename does not match');
assert(/^[0-9a-f]{64}$/.test(model.sha256 ?? ''), 'model SHA-256 must be a lowercase 64-character digest');

const support = [
  ['CONFIG_TEMPLATE_NAME', 'CONFIG_TEMPLATE_SHA256', 'beholdd.streaming.yaml'],
  ['ICON_NAME', 'ICON_SHA256', 'co.antimatter.app.svg'],
  ['UNINSTALLER_NAME', 'UNINSTALLER_SHA256', 'uninstall.sh'],
];
for (const [nameConstant, hashConstant, expectedName] of support) {
  assertEqual(bashLiteral(installer, nameConstant), expectedName, `installer ${nameConstant}`);
  assertEqual(
    bashLiteral(installer, hashConstant),
    sha256(path.join(LINUX, expectedName)),
    `installer ${hashConstant}`
  );
}

const configTemplate = read(path.join(LINUX, 'beholdd.streaming.yaml'));
assertEqual(model.configTemplate, 'linux-x86_64/beholdd.streaming.yaml', 'model config template');
assertEqual(
  (configTemplate.match(/^    path: '@MODEL_PATH@'$/gm) ?? []).length,
  1,
  'streaming template model placeholder count'
);
assert(configTemplate.includes(`  - id: ${model.id}\n`), 'streaming template model id does not match');
assert(configTemplate.includes('    allow_unsafe_storage: false\n'), 'streaming template must disable unsafe storage');

for (const [file, source] of [
  [INSTALLER_PATH, installer],
  [UNINSTALLER_PATH, uninstaller],
]) {
  assert((fs.statSync(file).mode & 0o111) !== 0, `${path.basename(file)} must be executable`);
  assert(source.includes('Managed by the Antimatter user-local installer.'), `${path.basename(file)} lacks its marker`);
}
execFileSync('bash', ['-n', INSTALLER_PATH, UNINSTALLER_PATH], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'generate-beholdd-licenses.mjs'), '--check'], {
  cwd: ROOT,
  stdio: 'inherit',
});

for (const name of ['README.md', 'RELEASE_NOTES.md']) {
  const contents = read(path.join(RELEASES, name));
  assert(contents.includes(packageJson.version), `${name} does not name package version ${packageJson.version}`);
}

console.log(`verified Linux release inputs for Antimatter v${packageJson.version}`);
