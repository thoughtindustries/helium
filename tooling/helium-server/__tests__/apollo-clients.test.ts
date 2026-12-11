/**
 * @jest-environment node
 */
jest.mock('isomorphic-unfetch', () => jest.fn());
jest.mock('crypto-hash', () => ({ sha256: jest.fn(() => Promise.resolve('hash')) }));

import fetch from 'isomorphic-unfetch';
import { createHash } from 'crypto';
import { gql } from '@apollo/client';
import srcInitPageContext from '../src/utilities/init-page-context';
import makeApolloClient from '../src/utilities/make-apollo-client';

// the deployed worker ships its own JS copy of initPageContext
const workerInitPageContext = require('../worker/init-page-context').default;
// what the CLI registers at deploy time
const { buildFragmentMap, transformDoc, hashQuery } = require('../../cli/lib/helpers/graphql');

const mockFetch = fetch as unknown as jest.Mock;
const QUERY = gql`
  query Ping {
    ping
  }
`;

// BatchHttpLink posts an array of operations; answer each with the same payload.
const answer = (fetchMock: jest.Mock = mockFetch) =>
  fetchMock.mockImplementation((_uri: string, options: any) => {
    const ops = JSON.parse(options.body);
    return Promise.resolve(
      new Response(JSON.stringify(ops.map(() => ({ data: { ping: 'pong' } }))), {
        headers: { 'Content-Type': 'application/json' }
      })
    );
  });

describe.each([
  ['src', srcInitPageContext],
  ['worker', workerInitPageContext as typeof srcInitPageContext]
])('@thoughtindustries/helium-server initPageContext (%s)', (_name, initPageContext) => {
  beforeEach(() => mockFetch.mockReset());

  it('passes the page context to renderPage and returns its result', async () => {
    const renderPage = jest.fn(async (ctx: any) => ({ ...ctx, httpResponse: { statusCode: 200 } }));
    const assetUrls = { scripts: ['/a.js'], styles: ['/a.css'] };

    const result = await initPageContext(
      '/catalog',
      renderPage,
      { id: 'u1' },
      { accentColor: '#000' },
      'https://instance.test/helium',
      true,
      null,
      'token',
      undefined,
      assetUrls
    );

    const ctx = renderPage.mock.calls[0][0];
    expect(ctx).toMatchObject({
      urlOriginal: '/catalog',
      currentUser: { id: 'u1' },
      appearance: { accentColor: '#000' },
      heliumEndpoint: 'https://instance.test/helium',
      isProduction: true,
      authToken: 'token',
      assetUrls
    });
    expect(ctx.apolloClient).toBeDefined();
    expect(result.httpResponse).toEqual({ statusCode: 200 });
  });

  it('sends persisted queries to the helium endpoint with the auth token in production', async () => {
    answer();
    const renderPage = jest.fn(async (ctx: any) => ctx);
    const { apolloClient } = await initPageContext(
      '/',
      renderPage,
      {},
      {},
      'https://instance.test/helium',
      true,
      () => 'hash',
      'token'
    );

    await expect(apolloClient.query({ query: QUERY })).resolves.toMatchObject({
      data: { ping: 'pong' }
    });
    const [uri, options] = mockFetch.mock.calls[0];
    expect(uri).toBe('https://instance.test/helium');
    // Apollo normalizes header names to lower case
    expect(options.headers.authtoken).toBe('token');
    expect(JSON.parse(options.body)[0].extensions.persistedQuery.sha256Hash).toBe('hash');
  });

  it('sends the same persisted-query hash the CLI registers at deploy', async () => {
    answer();
    const sha256 = (query: string) => createHash('sha256').update(query).digest('hex');
    const renderPage = jest.fn(async (ctx: any) => ctx);
    const { apolloClient } = await initPageContext(
      '/',
      renderPage,
      {},
      {},
      'https://instance.test/helium',
      true,
      sha256 as any,
      null
    );
    const fragment = 'fragment AuthorName on Author { name }';
    const operation = 'query Course($id: ID!) { course(id: $id) { id author { ...AuthorName } } }';

    await apolloClient.query({
      query: gql(operation + fragment),
      variables: { id: '1' },
      fetchPolicy: 'no-cache'
    });

    const sent = JSON.parse(mockFetch.mock.calls[0][1].body)[0].extensions.persistedQuery;
    const registered = hashQuery(transformDoc(operation, buildFragmentMap([fragment])));
    expect(sent.sha256Hash).toBe(registered.hash);
  });

  it('proxies through the local dev server when a port is given outside production', async () => {
    answer();
    const renderPage = jest.fn(async (ctx: any) => ctx);
    const { apolloClient } = await initPageContext(
      '/',
      renderPage,
      {},
      {},
      'https://instance.test/helium',
      false,
      null,
      null,
      3000
    );

    await apolloClient.query({ query: QUERY });
    const [uri, options] = mockFetch.mock.calls[0];
    expect(uri).toBe('http://localhost:3000/graphql');
    expect(options.headers.authtoken).toBeUndefined();
  });
});

describe('@thoughtindustries/helium-server makeApolloClient', () => {
  it('restores the server-rendered cache', async () => {
    const state = { ROOT_QUERY: { __typename: 'Query', ping: 'cached' } };
    const client = await makeApolloClient('https://instance.test/helium', state, false, undefined);

    expect(client.readQuery({ query: QUERY })).toEqual({ ping: 'cached' });
    expect(client.extract()).toEqual(state);
  });

  describe('requests', () => {
    // makeApolloClient passes no fetch, so Apollo uses the global one
    const originalFetch = global.fetch;
    const globalFetch = jest.fn();
    beforeEach(() => {
      global.fetch = globalFetch;
      answer(globalFetch);
    });
    afterEach(() => {
      global.fetch = originalFetch;
      globalFetch.mockReset();
    });

    it('sends persisted queries to the helium endpoint with the auth token', async () => {
      const client = await makeApolloClient('https://instance.test/helium', {}, true, 'token');

      await expect(client.query({ query: QUERY })).resolves.toMatchObject({
        data: { ping: 'pong' }
      });
      const [uri, options] = globalFetch.mock.calls[0];
      expect(uri).toBe('https://instance.test/helium');
      expect(options.headers.authtoken).toBe('token');
      expect(JSON.parse(options.body)[0].extensions.persistedQuery.sha256Hash).toBe('hash');
    });

    it('sends queries to the local proxy outside production', async () => {
      const client = await makeApolloClient('https://instance.test/helium', {}, false, undefined);

      await client.query({ query: QUERY });
      const [uri, options] = globalFetch.mock.calls[0];
      expect(uri).toBe('/graphql');
      expect(JSON.parse(options.body)[0].extensions).toBeUndefined();
    });
  });
});
