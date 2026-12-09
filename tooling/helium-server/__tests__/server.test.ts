/**
 * @jest-environment node
 */
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const mockRenderPage = jest.fn();
const mockTiFetch = jest.fn();
const mockFetchUserAndAppearance = jest.fn();
const mockFetchUser = jest.fn();
const tiInstance = { instanceUrl: 'https://instance.test', apiKey: 'k', email: 'dev@example.com' };

jest.mock('vike/server', () => ({ renderPage: mockRenderPage }));
jest.mock('isomorphic-unfetch', () => ({ __esModule: true, default: mockTiFetch }));
jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('../src/utilities/find-ti-instance', () => ({
  __esModule: true,
  default: () => Promise.resolve(tiInstance)
}));
jest.mock('../src/utilities/fetch-user-and-appearance', () => ({
  fetchUserAndAppearance: mockFetchUserAndAppearance,
  fetchUser: mockFetchUser
}));

const ENDPOINT = 'https://instance.test/helium';
let server: Server | undefined;

// NODE_ENV and HELIUM_ENDPOINT are read at import time, so load a fresh copy per test.
async function start(env: 'production' | 'development', endpoint: string | null = ENDPOINT) {
  process.env.NODE_ENV = env;
  if (endpoint) process.env.HELIUM_ENDPOINT = endpoint;
  else delete process.env.HELIUM_ENDPOINT;

  let setup: any;
  jest.isolateModules(() => {
    setup = require('../src/server/server').default;
  });
  const viteDevServer = {
    ssrLoadModule: async () => ({ renderPage: mockRenderPage }),
    middlewares: (_req: unknown, _res: unknown, next: () => void) => next()
  };
  // a root with no dist/client, so express.static always falls through
  const app = await setup(
    `${__dirname}/no-such-root`,
    env === 'development' ? viteDevServer : null,
    3000
  );
  const listening: Server = app.listen(0);
  server = listening;
  const { port } = listening.address() as AddressInfo;
  return (path: string, init?: RequestInit) =>
    fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', ...init });
}

const page = (httpResponse?: { statusCode: number; body: string }, redirectTo?: string) =>
  mockRenderPage.mockResolvedValue({ httpResponse, redirectTo });

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchUserAndAppearance.mockResolvedValue({
    currentUser: {},
    appearanceBlock: { logo: 'x' }
  });
  mockFetchUser.mockResolvedValue({ id: 'user-1' });
});

afterEach(done => {
  process.env.NODE_ENV = 'test';
  delete process.env.HELIUM_ENDPOINT;
  if (server) {
    server.close(() => done());
    // a request the app never answered must not keep jest alive
    server.closeAllConnections();
  } else done();
  server = undefined;
});

describe('@thoughtindustries/helium-server server', () => {
  it('refuses to start without HELIUM_ENDPOINT', async () => {
    await expect(start('production', null)).rejects.toThrow(/HELIUM_ENDPOINT/);
  });

  it('renders pages as utf-8 HTML with the appearance and current user', async () => {
    page({ statusCode: 200, body: '<html>héllo</html>' });
    const get = await start('production');

    const res = await get('/courses/abc?x=1');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await res.text()).toBe('<html>héllo</html>');
    expect(mockRenderPage).toHaveBeenCalledWith(
      expect.objectContaining({
        urlOriginal: '/courses/abc?x=1',
        appearance: { logo: 'x' },
        heliumEndpoint: ENDPOINT,
        isProduction: true
      })
    );
  });

  it('fetches appearance once, then the user per request from the authToken cookie', async () => {
    page({ statusCode: 200, body: 'ok' });
    const get = await start('production');

    await get('/', { headers: { cookie: 'authToken=abc' } });
    await get('/', { headers: { cookie: 'authToken=abc' } });

    expect(mockFetchUserAndAppearance).toHaveBeenCalledTimes(1);
    expect(mockFetchUserAndAppearance).toHaveBeenCalledWith(tiInstance, 'abc', true);
    expect(mockFetchUser).toHaveBeenCalledWith(tiInstance, 'abc', true);
    expect(mockRenderPage.mock.calls[1][0]).toMatchObject({
      currentUser: { id: 'user-1' },
      authToken: 'abc'
    });
  });

  it('redirects when the page asks for it', async () => {
    page(undefined, '/login');
    const get = await start('production');

    const res = await get('/dashboard');

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
  });

  it('serves client-routing pageContext.json as utf-8 JSON and keeps the status', async () => {
    page({ statusCode: 404, body: '{"is404":true}' });
    const get = await start('production');

    const res = await get('/missing/index.pageContext.json');

    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await res.json()).toEqual({ is404: true });
  });

  it('falls through to 404 when nothing was rendered', async () => {
    page(undefined);
    const get = await start('production');

    expect((await get('/nothing')).status).toBe(404);
    expect((await get('/nothing.pageContext.json')).status).toBe(404);
  });

  describe('dev /graphql proxy', () => {
    const tiResponds = (setCookies: string[]) =>
      mockTiFetch.mockResolvedValue({
        status: 200,
        headers: { raw: () => ({ 'set-cookie': setCookies }) },
        json: () => Promise.resolve({ data: { ok: true } })
      });
    const post = (send: Awaited<ReturnType<typeof start>>, body: unknown, headers = {}) =>
      send('/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
      });

    it('forwards the authToken header and passes back the authToken cookie', async () => {
      tiResponds(['other=1', 'authToken=new; Path=/']);
      const send = await start('development');

      const res = await post(send, { query: '{ ok }' }, { authToken: 'abc' });

      expect(await res.json()).toEqual({ data: { ok: true } });
      expect(res.headers.get('set-cookie')).toBe('authToken=new; Path=/');
      const [url, options] = mockTiFetch.mock.calls[0];
      expect(url).toBe(ENDPOINT);
      expect(options.headers.authToken).toBe('abc');
      expect(JSON.parse(options.body)).toEqual({ query: '{ ok }' });
    });

    it('impersonates the ti-config email when there is no token', async () => {
      tiResponds([]);
      const send = await start('development');

      await post(send, { query: '{ ok }' });
      await post(send, [{ query: '{ a }' }]);

      expect(JSON.parse(mockTiFetch.mock.calls[0][1].body)).toEqual({
        query: '{ ok }',
        user: 'dev@example.com'
      });
      expect(JSON.parse(mockTiFetch.mock.calls[1][1].body)).toEqual([
        { query: '{ a }' },
        { user: 'dev@example.com' }
      ]);
    });
  });
});
