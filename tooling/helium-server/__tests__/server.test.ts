/**
 * @jest-environment node
 */
import type { AddressInfo } from 'net';
import { createServer, IncomingHttpHeaders, Server } from 'http';

const mockRenderPage = jest.fn();
const mockFetchUserAndAppearance = jest.fn();
const mockFetchUser = jest.fn();
const tiInstance = { instanceUrl: 'https://instance.test', apiKey: 'k', email: 'dev@example.com' };

jest.mock('vike/server', () => ({ renderPage: mockRenderPage }));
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
    mockFetchUser.mockImplementation(async (_instance, token) => ({ id: `user-${token}` }));
    const get = await start('production');

    await get('/', { headers: { cookie: 'authToken=a' } });
    await get('/', { headers: { cookie: 'authToken=b' } });

    expect(mockFetchUserAndAppearance).toHaveBeenCalledTimes(1);
    expect(mockFetchUserAndAppearance).toHaveBeenCalledWith(tiInstance, 'a', true);
    expect(mockFetchUser).toHaveBeenCalledTimes(2);
    expect(mockFetchUser).toHaveBeenLastCalledWith(tiInstance, 'b', true);
    // the second learner must not get the first learner's user
    expect(mockRenderPage.mock.calls[1][0]).toMatchObject({
      currentUser: { id: 'user-b' },
      authToken: 'b'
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

  // a real upstream, so the proxy uses the real fetch (native on Node 18+)
  describe('dev /graphql proxy', () => {
    let upstream: Server;
    let upstreamUrl: string;
    let received: { headers: IncomingHttpHeaders; body: unknown }[];
    let setCookies: string[];

    beforeEach(done => {
      received = [];
      setCookies = [];
      upstream = createServer((req, res) => {
        let raw = '';
        req.on('data', chunk => (raw += chunk));
        req.on('end', () => {
          received.push({ headers: req.headers, body: JSON.parse(raw) });
          if (setCookies.length) res.setHeader('Set-Cookie', setCookies);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ data: { ok: true } }));
        });
      }).listen(0, () => {
        upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/helium`;
        done();
      });
    });
    afterEach(done => {
      upstream.close(() => done());
      upstream.closeAllConnections();
    });

    const post = (send: Awaited<ReturnType<typeof start>>, body: unknown, headers = {}) =>
      send('/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
      });

    it('forwards the authToken header and passes back the authToken cookie', async () => {
      setCookies = ['other=1', 'authToken=new; Path=/'];
      const send = await start('development', upstreamUrl);

      const res = await post(send, { query: '{ ok }' }, { authToken: 'abc' });

      expect(await res.json()).toEqual({ data: { ok: true } });
      expect(res.headers.get('set-cookie')).toBe('authToken=new; Path=/');
      expect(received).toHaveLength(1);
      expect(received[0].headers.authtoken).toBe('abc');
      expect(received[0].body).toEqual({ query: '{ ok }' });
    });

    it('still answers when Headers has no getSetCookie (Node < 18.14)', async () => {
      const proto = Headers.prototype as any;
      const { getSetCookie } = proto;
      delete proto.getSetCookie;
      try {
        const send = await start('development', upstreamUrl);
        const res = await post(send, { query: '{ ok }' });
        expect(await res.json()).toEqual({ data: { ok: true } });
      } finally {
        proto.getSetCookie = getSetCookie;
      }
    });

    it('impersonates the ti-config email when there is no token', async () => {
      const send = await start('development', upstreamUrl);

      await post(send, { query: '{ ok }' });
      await post(send, [{ query: '{ a }' }]);

      expect(received[0].body).toEqual({
        query: '{ ok }',
        user: 'dev@example.com'
      });
      expect(received[1].body).toEqual([{ query: '{ a }' }, { user: 'dev@example.com' }]);
    });
  });
});
