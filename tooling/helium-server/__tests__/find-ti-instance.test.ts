/**
 * @jest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import findTiInstance from '../src/utilities/find-ti-instance';

const instances = [
  { nickname: 'first', instanceUrl: 'https://first.test', apiKey: 'key-1' },
  { nickname: 'second', instanceUrl: 'https://second.test', apiKey: 'key-2' },
  { nickname: 'nokey', instanceUrl: 'https://nokey.test' }
];

describe('@thoughtindustries/helium-server findTiInstance', () => {
  const originalCwd = process.cwd();
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helium-ti-config-'));
    process.chdir(dir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const writeConfig = (config: unknown) =>
    fs.writeFileSync(path.join(dir, 'ti-config.json'), JSON.stringify(config));

  it('returns the first instance when no name is given', async () => {
    writeConfig({ instances });
    await expect(findTiInstance('')).resolves.toEqual(instances[0]);
  });

  it('returns the instance matching the nickname', async () => {
    writeConfig({ instances });
    await expect(findTiInstance('second')).resolves.toEqual(instances[1]);
  });

  it('falls back to the first instance when the match has no api key', async () => {
    writeConfig({ instances });
    await expect(findTiInstance('nokey')).resolves.toEqual(instances[0]);
  });

  it('falls back to the first instance for an unknown nickname', async () => {
    writeConfig({ instances });
    await expect(findTiInstance('missing')).resolves.toEqual(instances[0]);
  });

  it('returns undefined when the config has no instances', async () => {
    writeConfig({});
    await expect(findTiInstance('')).resolves.toBeUndefined();
  });

  it('rejects when ti-config.json is missing', async () => {
    await expect(findTiInstance('')).rejects.toThrow(/ENOENT/);
  });
});
