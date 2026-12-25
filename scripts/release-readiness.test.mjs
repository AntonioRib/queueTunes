import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const repository = 'example/queueTunes';
const trustedRun = {
  conclusion: 'success',
  event: 'push',
  head_branch: 'main',
  head_repository: { full_name: repository },
};

test('Azure-linked frontend workflow retains its configured name and path', () => {
  const path = '.github/workflows/azure-static-web-apps-happy-ground-0d8a70103.yml';
  assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), true);
  assert.match(read(path), /^name: Azure Static Web Apps CI\/CD$/m);
  assert.equal(existsSync(new URL('../.github/workflows/deploy-frontend.yml', import.meta.url)), false);
});

test('frontend-only deployment omits unused API build configuration', () => {
  const workflow = read('.github/workflows/azure-static-web-apps-happy-ground-0d8a70103.yml');
  assert.doesNotMatch(workflow, /^\s+(?:api_location|skip_api_build):/m);
});

test('frontend deployment injects its run number into the build', () => {
  const workflow = read('.github/workflows/azure-static-web-apps-happy-ground-0d8a70103.yml');
  const buildStep = workflow.match(/- run: \|\n\s+npm run build\n[\s\S]*?(?=\n\s+- name: Upload frontend build)/)?.[0];
  assert.ok(buildStep);
  assert.match(buildStep, /VITE_RELEASE_NUMBER:\s*\$\{\{\s*github\.run_number\s*\}\}/);
});

test('frontend identity is limited to a successful build artifact deployment', () => {
  const workflow = read('.github/workflows/azure-static-web-apps-happy-ground-0d8a70103.yml');
  const build = workflow.match(/^  build:\n([\s\S]*?)(?=^  deploy:\n)/m)?.[1];
  const deploy = workflow.match(/^  deploy:\n([\s\S]*)/m)?.[1];
  assert.ok(build);
  assert.ok(deploy);
  assert.doesNotMatch(build, /id-token:\s*write/);
  assert.match(build, /artifact-id:\s*\$\{\{\s*steps\.frontend_artifact\.outputs\.artifact-id\s*\}\}/);
  assert.match(deploy, /^    needs: build$/m);
  assert.doesNotMatch(deploy, /^    if:/m);
  assert.match(deploy, /^      id-token: write$/m);
  assert.doesNotMatch(deploy, /npm\s+(?:ci|install|run)/);
  assert.match(deploy, /artifact-ids:\s*\$\{\{\s*needs\.build\.outputs\.artifact-id\s*\}\}/);
  assert.match(deploy, /merge-multiple:\s*true/);
  assert.match(deploy, /core\.getIDToken\(\)/);
  assert.match(deploy, /github_id_token:\s*\$\{\{\s*steps\.identity\.outputs\.result\s*\}\}/);
});

test('frontend deployment actions use immutable commit references', () => {
  const workflow = read('.github/workflows/azure-static-web-apps-happy-ground-0d8a70103.yml');
  const actions = [...workflow.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map(match => match[1]);
  assert.ok(actions.length > 0);
  for (const action of actions) assert.match(action, /^[^@]+@[a-f0-9]{40}$/);
});

test('workflows do not use Node 20 checkout or setup-node actions', () => {
  for (const name of ['ci', 'azure-static-web-apps-happy-ground-0d8a70103', 'deploy-backend']) {
    const workflow = read(`.github/workflows/${name}.yml`);
    assert.doesNotMatch(workflow, /uses:\s*actions\/(?:checkout|setup-node)@v[1-4](?:\D|$)/);
  }
});

test('backend deployment avoids actions that declare the deprecated Node 20 runtime', () => {
  const workflow = read('.github/workflows/deploy-backend.yml');
  assert.doesNotMatch(workflow, /uses:\s*actions\/upload-artifact@v[1-5](?:\D|$)/);
  assert.doesNotMatch(workflow, /uses:\s*actions\/download-artifact@v[1-5](?:\D|$)/);
  assert.doesNotMatch(workflow, /uses:\s*azure\/login@v[1-2](?:\D|$)/i);
});

for (const [name, filename] of [
  ['frontend', 'azure-static-web-apps-happy-ground-0d8a70103'],
  ['backend', 'deploy-backend'],
]) {
  const workflow = read(`.github/workflows/${filename}.yml`);
  const condition = workflow.match(/^    if: >-\n((?: {6}.*\n)+)/m)?.[1].trim();
  test(`${name} deploy permits only trusted successful main pushes`, () => {
    assert.ok(condition);
    const evaluate = (run) => runInNewContext(condition, {
      github: { repository, event_name: 'workflow_run', ref: 'refs/heads/main', event: { workflow_run: run } },
    });
    assert.equal(evaluate(trustedRun), true);
    for (const change of [
      { event: 'pull_request' },
      { head_repository: { full_name: 'outsider/queueTunes' } },
      { head_branch: 'feature' },
      { conclusion: 'failure' },
      { conclusion: 'cancelled' },
    ]) assert.equal(evaluate({ ...trustedRun, ...change }), false);
    assert.doesNotMatch(workflow, /^\s+pull_request(?:_target)?:/m);
    assert.match(workflow, /ref: \$\{\{ github\.event\.workflow_run\.head_sha/);
    assert.match(workflow, /persist-credentials: false/);
    assert.match(workflow, /node-version: "22\.x"/);
    assert.match(workflow, /(?:environment: Production|name: "Production")/);
  });
  if (name === 'backend') {
    test('manual backend deploy rejects non-main refs', () => {
      for (const [ref, expected] of [['refs/heads/main', true], ['refs/heads/feature', false], ['refs/tags/main', false]]) {
        assert.equal(runInNewContext(condition, {
          github: { ref, repository, event_name: 'workflow_dispatch', event: { workflow_run: {} } },
        }), expected);
      }
    });
  }
}

test('private env files and runtime caches stay ignored; examples remain publishable', () => {
  for (const path of ['.env', 'frontend/.env', 'frontend/.env.production', 'backend/.env', 'backend/.env.production', 'backend/data/episodes.json']) {
    execFileSync('git', ['check-ignore', '--quiet', '--no-index', path], { cwd: root });
  }
  for (const path of ['frontend/.env.example', 'backend/.env.example']) {
    assert.equal(spawnSync('git', ['check-ignore', '--quiet', '--no-index', path], { cwd: root }).status, 1);
  }
});

test('Azure production inputs and compiled parameters stay private', () => {
  for (const path of ['infra/production.bicepparam', 'infra/production.local.bicepparam', 'infra/production.local.json', 'infra/domain-phase.json']) {
    execFileSync('git', ['check-ignore', '--quiet', '--no-index', path], { cwd: root });
  }
  const example = read('infra/example.bicepparam');
  assert.ok(!/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(example), 'Remove Azure IDs from the example');
  assert.equal(spawnSync('git', ['check-ignore', '--quiet', '--no-index', 'infra/example.bicepparam'], { cwd: root }).status, 1);
});

test('only the original SVG icon is referenced and distributed', () => {
  assert.match(read('frontend/index.html'), /href="\/favicon\.svg"/);
  assert.match(read('frontend/public/favicon.svg'), /<svg /);
  assert.equal(existsSync(new URL('../frontend/public/favicon.ico', import.meta.url)), false);
  assert.equal(existsSync(new URL('../frontend/src/logo.svg', import.meta.url)), false);
  const manifest = JSON.parse(read('frontend/public/manifest.json'));
  assert.equal(manifest.icons[0].src, '/favicon.svg');
  const config = JSON.parse(read('frontend/staticwebapp.config.json'));
  assert.ok(config.navigationFallback.exclude.includes('/favicon.svg'));
  assert.ok(config.navigationFallback.exclude.includes('/third-party-notices.txt'));
});

test('license and runtime declarations are consistent', () => {
  assert.match(read('LICENSE'), /^ISC License/);
  for (const [project, nodeRange] of [['frontend', '^22.13.0'], ['backend', '22.x']]) {
    const pkg = JSON.parse(read(`${project}/package.json`));
    const lock = JSON.parse(read(`${project}/package-lock.json`));
    assert.equal(pkg.license, 'ISC');
    assert.equal(pkg.engines.node, nodeRange);
    assert.deepEqual(lock.packages[''].engines, pkg.engines);
    assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  }
});
