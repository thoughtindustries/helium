import { buildSchema, parse } from 'graphql';
import { Types } from '@graphql-codegen/plugin-helpers';
import { plugin } from '../src';

const schema = buildSchema(/* GraphQL */ `
  scalar Slug

  enum Status {
    ACTIVE
    ARCHIVED
  }

  enum Unused {
    NEVER
  }

  enum SortDirection {
    ASC
    DESC
  }

  input SortInput {
    direction: SortDirection!
  }

  input FilterInput {
    status: Status
    sort: SortInput
  }

  input UnusedInput {
    value: String
  }

  interface Node {
    id: ID!
  }

  type Author implements Node {
    id: ID!
    name: String
  }

  type Course implements Node {
    id: ID!
    slug: Slug!
    status: Status!
    author: Author
    lessons(first: Int): [String]
  }

  type Orphan {
    id: ID!
  }

  type Query {
    courses(filter: FilterInput): [Course!]!
    orphan: Orphan
  }
`);

const documents: Types.DocumentFile[] = [
  {
    location: 'courses.graphql',
    document: parse(/* GraphQL */ `
      query Courses($filter: FilterInput) {
        courses(filter: $filter) {
          id
          slug
          status
          author {
            name
          }
          lessons(first: 1)
        }
      }
    `)
  }
];

const run = (config = {}) =>
  plugin(schema, documents, config, { outputFile: 'global-types.ts' }) as Types.ComplexPluginOutput;

describe('@thoughtindustries/graphql-codegen-plugin', () => {
  it('emits only the types reachable from operations', () => {
    const { content } = run();

    // input types and enums reached through variables, recursively
    expect(content).toContain('export type FilterInput');
    expect(content).toContain('export type SortInput');
    expect(content).toContain('export enum Status');
    expect(content).toContain('export enum SortDirection');
    // object types (and their interfaces) reached through selections
    expect(content).toContain('export type Course');
    expect(content).toContain('export type Author');
    expect(content).toContain('export type Node');

    expect(content).not.toContain('Unused');
    expect(content).not.toContain('UnusedInput');
    expect(content).not.toContain('Orphan');
  });

  it('always emits scalars', () => {
    const { content } = run();
    expect(content).toMatch(/export type Scalars = {[\s\S]*Slug:/);
  });

  it('omits object and interface types when omitObjectTypes is set', () => {
    const { content } = run({ omitObjectTypes: true });

    expect(content).toContain('export type FilterInput');
    expect(content).toContain('export enum Status');
    expect(content).not.toContain('export type Course');
    expect(content).not.toContain('export type Author');
    expect(content).not.toContain('export type Node');
  });

  it('does not emit field argument types', () => {
    const { content } = run();
    expect(content).toContain('lessons?:');
    expect(content).not.toContain('CourseLessonsArgs');
  });

  it('applies scalar mappings and wrapper definitions', () => {
    const output = run({ scalars: { Slug: 'string' }, maybeValue: 'T' });
    expect(output.content).toMatch(/Slug: string/);
    expect(output.prepend).toContain('export type Maybe<T> = T;');
  });

  it('matches the generated output', () => {
    const output = run({ scalars: { Slug: 'string' }, maybeValue: 'T', strictScalars: true });
    expect(output).toMatchSnapshot();
  });
});
