/**
 * @jest-environment node
 */
jest.mock('vike/plugin', () => ({ __esModule: true, default: () => ({ name: 'vike-mock' }) }));

import { baseConfig, createVikeConfig, tiConfig } from '../src/vite-config/vite.config';

const pluginNames = (plugins: any[]) => plugins.flat().map(p => p && p.name);

describe('@thoughtindustries/helium-server vite config', () => {
  it('keeps the settings deployments rely on', () => {
    expect(baseConfig.build.manifest).toBe(true);
    expect(baseConfig.envPrefix).toBe('HELIUM_PUBLIC_');
    expect(baseConfig.ssr.noExternal).toEqual(
      expect.arrayContaining(['@apollo/client', 'graphql', 'use-debounce'])
    );
    expect(baseConfig.resolve.dedupe).toContain('@apollo/client');
    expect(tiConfig).toBe(baseConfig);
  });

  it('includes the react plugin', () => {
    expect(pluginNames(baseConfig.plugins)).toContain('vite:react-babel');
  });

  it('createVikeConfig appends the vike plugin after the base plugins', async () => {
    const config: Record<string, any> = await createVikeConfig();
    const names = pluginNames(config.plugins);
    expect(names[names.length - 1]).toBe('vike-mock');
    expect(names).toContain('vite:react-babel');
    expect(config.build.manifest).toBe(true);
  });

  it('createVikeConfig returns an isolated copy each call', async () => {
    const first: Record<string, any> = await createVikeConfig();
    first.resolve.dedupe.push('react');
    first.plugins.push({ name: 'extra' });
    first.ssr.noExternal.push('something');

    const second: Record<string, any> = await createVikeConfig();
    expect(second.resolve.dedupe).toEqual(['@apollo/client']);
    expect(pluginNames(second.plugins)).not.toContain('extra');
    expect(baseConfig.resolve.dedupe).toEqual(['@apollo/client']);
    expect(baseConfig.ssr.noExternal).not.toContain('something');
    expect(pluginNames(baseConfig.plugins)).not.toContain('vike-mock');
  });

  it('createVikeConfig fails with a helpful error when vike cannot load', async () => {
    jest.resetModules();
    jest.doMock('vike/plugin', () => {
      throw new Error('boom');
    });
    const { createVikeConfig: create } = await import('../src/vite-config/vite.config');
    await expect(create()).rejects.toThrow(/Failed to load vike plugin[\s\S]*boom/);
  });
});
