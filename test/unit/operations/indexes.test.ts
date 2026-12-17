import { expect } from 'chai';

import {
  CreateIndexesOperation,
  type CreateIndexesOptions,
  type CreateIndexOptions,
  type IndexDirection,
  type IndexOptions,
  ns
} from '../../mongodb';
describe('class CreateIndexesOperation', () => {
  const testCases = [
    {
      description: 'single string',
      input: 'sample_index',
      mapData: new Map<string, IndexDirection>([['sample_index', 1]]),
      name: 'sample_index_1'
    },
    {
      description: 'single [string, IndexDirection]',
      input: ['sample_index', -1],
      mapData: new Map<string, IndexDirection>([['sample_index', -1]]),
      name: 'sample_index_-1'
    },
    {
      description: 'array of strings',
      input: ['sample_index1', 'sample_index2', 'sample_index3'],
      mapData: new Map<string, IndexDirection>([
        ['sample_index1', 1],
        ['sample_index2', 1],
        ['sample_index3', 1]
      ]),
      name: 'sample_index1_1_sample_index2_1_sample_index3_1'
    },
    {
      description: 'array of [string, IndexDirection]',
      input: [
        ['sample_index1', -1],
        ['sample_index2', 1],
        ['sample_index3', '2d']
      ],
      mapData: new Map<string, IndexDirection>([
        ['sample_index1', -1],
        ['sample_index2', 1],
        ['sample_index3', '2d']
      ]),
      name: 'sample_index1_-1_sample_index2_1_sample_index3_2d'
    },
    {
      description: 'single  { [key: string]: IndexDirection }',
      input: { x: 1 },
      mapData: new Map<string, IndexDirection>([['x', 1]]),
      name: 'x_1'
    },
    {
      description: 'array of { [key: string]: IndexDirection }',
      input: [{ sample_index1: -1 }, { sample_index2: 1 }, { sample_index3: '2d' }],
      mapData: new Map<string, IndexDirection>([
        ['sample_index1', -1],
        ['sample_index2', 1],
        ['sample_index3', '2d']
      ]),
      name: 'sample_index1_-1_sample_index2_1_sample_index3_2d'
    },
    {
      description:
        'mixed array of [string, [string, IndexDirection], { [key: string]: IndexDirection }, Map<string, IndexDirection>]',
      input: [
        'sample_index1',
        ['sample_index2', -1],
        { sample_index3: '2d' },
        new Map<string, IndexDirection>([['sample_index4', '2dsphere']])
      ],
      mapData: new Map<string, IndexDirection>([
        ['sample_index1', 1],
        ['sample_index2', -1],
        ['sample_index3', '2d'],
        ['sample_index4', '2dsphere']
      ]),
      name: 'sample_index1_1_sample_index2_-1_sample_index3_2d_sample_index4_2dsphere'
    },
    {
      description: 'array of Map<string, IndexDirection>',
      input: [
        new Map<string, IndexDirection>([['sample_index1', 1]]),
        new Map<string, IndexDirection>([['sample_index2', -1]]),
        new Map<string, IndexDirection>([['sample_index3', '2d']])
      ],
      mapData: new Map<string, IndexDirection>([
        ['sample_index1', 1],
        ['sample_index2', -1],
        ['sample_index3', '2d']
      ]),
      name: 'sample_index1_1_sample_index2_-1_sample_index3_2d'
    },
    {
      description: 'single  Map<string, IndexDirection>',
      input: new Map<string, IndexDirection>([['sample_index', -1]]),
      mapData: new Map<string, IndexDirection>([['sample_index', -1]]),
      name: 'sample_index_-1'
    }
  ];

  const makeIndexOperation = (
    input,
    indexOptions: IndexOptions = {},
    commandOptions?: CreateIndexOptions
  ) =>
    CreateIndexesOperation.fromIndexSpecification(
      { s: { namespace: ns('a.b') } },
      'b',
      input,
      indexOptions,
      commandOptions
    );

  const makeIndexesOperation = (indexes, commandOptions: CreateIndexesOptions = {}) =>
    CreateIndexesOperation.fromIndexDescriptionArray(
      { s: { namespace: ns('a.b') } },
      'b',
      indexes,
      commandOptions
    );

  describe('#constructor()', () => {
    for (const { description, input, mapData, name } of testCases) {
      it(`should create fieldHash correctly when input is: ${description}`, () => {
        const realOutput = makeIndexOperation(input);
        expect(realOutput.indexes[0].key).to.deep.equal(mapData);
      });

      it(`should set name correctly if none provided with ${description} input `, () => {
        const realOutput = makeIndexOperation(input);
        expect(realOutput.indexes[0].name).to.equal(name);
      });
    }

    it('should not generate a name if one is provided', () => {
      const realOutput = makeIndexOperation({ a: 1, b: 1 }, { name: 'MyIndex' });
      expect(realOutput.indexes).to.be.an('array');
      expect(realOutput.indexes).to.have.nested.property('[0].name', 'MyIndex');
    });

    it('should keep numerical keys in chronological ordering when using Map input type', () => {
      const desiredMapData = new Map<string, IndexDirection>([
        ['2', -1],
        ['1', 1]
      ]);
      const realOutput = makeIndexOperation(desiredMapData);
      const desiredName = '2_-1_1_1';
      expect(realOutput.indexes[0].key).to.deep.equal(desiredMapData);
      expect(realOutput.indexes[0].name).to.equal(desiredName);
    });

    it('should retain options that the driver does not know about', () => {
      const indexOutput = makeIndexOperation(
        { a: 1 },
        { randomOptionThatWillNeverBeAdded: true, storageEngine: { iLoveJavascript: 1 } }
      );
      expect(indexOutput.indexes).to.have.lengthOf(1);
      expect(indexOutput.indexes[0]).to.have.property('key').that.is.instanceOf(Map);
      expect(indexOutput.indexes[0]).to.have.property('name', 'a_1');
      expect(indexOutput.indexes[0])
        .to.have.property('storageEngine')
        .that.deep.equals({ iLoveJavascript: 1 });
      expect(indexOutput.indexes[0]).to.have.property('randomOptionThatWillNeverBeAdded', true);
    });
  });

  describe('CreateIndexesOperation.fromIndexDescriptionArray', () => {
    describe('passthrough of index options', () => {
      const indexDescription = () => ({
        key: { a: 1 },
        finestIndexedLevel: 15,
        randomOptionThatWillNeverBeAdded: true
      });

      it('retains options the driver does not know about', () => {
        const output = makeIndexesOperation([indexDescription()]);
        expect(output.indexes[0]).to.have.property('finestIndexedLevel', 15);
        expect(output.indexes[0]).to.have.property('randomOptionThatWillNeverBeAdded', true);
      });

      it('rebuilds `key` as a Map even when unknown options are passed through', () => {
        const output = makeIndexesOperation([{ key: { a: 1, b: -1 } }]);

        // `key` must not survive the option filter: the operation rebuilds it as a Map so that
        // index key ordering is preserved, and re-adds it after the filtered options.
        expect(output.indexes[0].key).to.be.instanceOf(Map);
        expect(output.indexes[0].key).to.deep.equal(
          new Map([
            ['a', 1],
            ['b', -1]
          ])
        );
      });

      it('renames the text index language option names to ones the server expects', () => {
        const output = makeIndexesOperation([
          { key: { a: 'text' }, defaultLanguage: 'spanish', languageOverride: 'lang' }
        ]);
        expect(output.indexes[0]).to.have.property('default_language', 'spanish');
        expect(output.indexes[0]).to.have.property('language_override', 'lang');
        expect(output.indexes[0]).to.not.have.property('defaultLanguage');
        expect(output.indexes[0]).to.not.have.property('languageOverride');
      });

      it('still maps `version` to `v`', () => {
        const output = makeIndexesOperation([{ key: { a: 1 }, version: 1 }]);
        expect(output.indexes[0]).to.have.property('v', 1);
        expect(output.indexes[0]).to.not.have.property('version');
      });
    });
  });

  describe('CreateIndexesOperation.fromIndexSpecification', () => {
    it('keeps command options out of the index description', () => {
      const output = makeIndexOperation({ a: 1 }, { unique: true }, { comment: 'a comment' });
      expect(output.indexes[0]).to.have.property('unique', true);
      expect(output.indexes[0]).to.not.have.property('comment');
      expect(output.options).to.have.property('comment', 'a comment');
    });
  });

  describe('#buildCommand()', () => {
    it('does not write `comment` to the command', () => {
      const op = makeIndexOperation({ a: 1 }, {}, { comment: 'a comment' });
      expect(op.options).to.have.property('comment', 'a comment');

      // `comment` is accepted by the option types, but createIndexes has never sent it. Asserted
      // so that changing this is a deliberate decision.
      expect(op.buildCommand({} as any)).to.not.have.property('comment');
    });
  });
});
