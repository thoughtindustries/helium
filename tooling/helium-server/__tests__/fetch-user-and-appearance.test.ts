/**
 * @jest-environment node
 */
jest.mock('isomorphic-unfetch', () => jest.fn());

import fetch from 'isomorphic-unfetch';
import { fetchUser, fetchUserAndAppearance } from '../src/utilities/fetch-user-and-appearance';

const mockFetch = fetch as unknown as jest.Mock;
const tiInstance = {
  instanceUrl: 'https://instance.test',
  apiKey: 'api-key',
  email: 'dev@example.com'
};

const respondWith = (body: unknown) =>
  mockFetch.mockResolvedValueOnce({ json: () => Promise.resolve(body) });

const lastRequest = () => {
  const [endpoint, options] = mockFetch.mock.calls[mockFetch.mock.calls.length - 1];
  return { endpoint, options, body: JSON.parse(options.body) };
};

describe('@thoughtindustries/helium-server fetchUser', () => {
  beforeEach(() => mockFetch.mockReset());

  it('posts the user query to the instance helium endpoint', async () => {
    respondWith({ data: { CurrentUser: { id: 'u1' } } });

    await expect(fetchUser(tiInstance, 'token')).resolves.toEqual({ id: 'u1' });

    const { endpoint, options, body } = lastRequest();
    expect(endpoint).toBe('https://instance.test/helium?apiKey=api-key');
    expect(options.method).toBe('POST');
    expect(options.headers).toEqual({ 'Content-Type': 'application/json', authToken: 'token' });
    expect(body.query).toContain('CurrentUser');
    expect(body.user).toBeUndefined();
  });

  it('impersonates the configured email in development without a token', async () => {
    respondWith({ data: { CurrentUser: null } });

    await expect(fetchUser(tiInstance, undefined, false)).resolves.toEqual({});

    const { options, body } = lastRequest();
    expect(body.user).toBe('dev@example.com');
    expect(options.headers.authToken).toBeUndefined();
  });

  it('never impersonates in production', async () => {
    respondWith({ data: {} });
    await fetchUser(tiInstance, undefined, true);
    expect(lastRequest().body.user).toBeUndefined();
  });

  it('returns an empty user when the response has no data', async () => {
    respondWith({ errors: [{ message: 'nope' }] });
    await expect(fetchUser(tiInstance)).resolves.toEqual({});
  });
});

describe('@thoughtindustries/helium-server fetchUserAndAppearance', () => {
  beforeEach(() => mockFetch.mockReset());

  it('returns the current user and appearance settings', async () => {
    const settings = { accentColor: '#000', logoAsset: 'logo.png' };
    respondWith({ data: { CurrentUser: { id: 'u1' }, CompanyDetails: { settings } } });

    await expect(fetchUserAndAppearance(tiInstance, 'token')).resolves.toEqual({
      currentUser: { id: 'u1' },
      appearanceBlock: settings
    });
    expect(lastRequest().body.query).toContain('CompanyDetails');
  });

  it('defaults to empty objects when data is missing', async () => {
    respondWith({ data: { CurrentUser: null, CompanyDetails: null } });
    await expect(fetchUserAndAppearance(tiInstance)).resolves.toEqual({
      currentUser: {},
      appearanceBlock: {}
    });
  });

  it('impersonates the configured email in development without a token', async () => {
    respondWith({ data: {} });
    await fetchUserAndAppearance(tiInstance, undefined, false);
    expect(lastRequest().body.user).toBe('dev@example.com');
  });

  it('propagates network failures', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await expect(fetchUserAndAppearance(tiInstance)).rejects.toThrow('offline');
  });
});
