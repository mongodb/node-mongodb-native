import { expect } from 'chai';

import {
  type Collection,
  type CommandStartedEvent,
  type Db,
  type Document,
  type MongoClient,
  MongoServerError
} from '../../mongodb';

/**
 * Index options are never filtered by the driver: options the server supports but the driver has
 * not learned about yet are sent to the server as they are, and the server validates them.
 *
 * `createIndex` and `createIndexes` are separated here because they build their index descriptions
 * by different routes. `createIndexes` receives `IndexDescription` objects the user wrote directly,
 * so index options and command options never mix. `createIndex(keys, indexOptions, commandOptions)`
 * (on `Collection`, and as `createIndex(name, keys, indexOptions, commandOptions)` on `Db`) takes
 * them as separate parameters, so the separation is the caller's responsibility: a command
 * option left in `indexOptions` is forwarded to the server verbatim and the server rejects it,
 * which is the intended (and loud) outcome rather than something the driver silently repairs.
 */

/**
 * The `key` of an index description is a Map by the time it reaches the wire, so that index key
 * ordering is preserved. Convert it back to a plain object so descriptions can be compared with
 * `deep.equal`.
 */
function indexesSentBy(event: CommandStartedEvent): Document[] {
  return event.command.indexes.map(({ key, ...rest }: Document) => ({
    ...rest,
    key: Object.fromEntries(key)
  }));
}

describe('createIndex option validation', function () {
  let client: MongoClient;
  let db: Db;
  let collection: Collection;
  let commands: CommandStartedEvent[];

  /** The `indexes` array as it appeared on the wire for the last createIndexes command. */
  function sentIndexes(): Document[] {
    expect(commands).to.have.lengthOf.at.least(1);
    return indexesSentBy(commands[commands.length - 1]);
  }

  /** The last createIndexes command itself, without its `indexes` array. */
  function sentCommand(): Document {
    expect(commands).to.have.lengthOf.at.least(1);
    const { indexes: _indexes, ...rest } = commands[commands.length - 1].command;
    return rest;
  }

  beforeEach(async function () {
    client = this.configuration.newClient({}, { monitorCommands: true });
    commands = [];
    client.on('commandStarted', ev => {
      if (ev.commandName === 'createIndexes') commands.push(ev);
    });
    db = client.db('create_index_option_validation');
    collection = db.collection('c');
  });

  afterEach(async function () {
    await db.dropDatabase().catch(() => null);
    await client.close();
  });

  describe('when no command options are given', function () {
    it('sends only the key and a generated name for a bare call', async function () {
      await collection.createIndex({ a: 1 });

      expect(sentIndexes()).to.deep.equal([{ key: { a: 1 }, name: 'a_1' }]);
    });

    it('sends index options and maps version to v', async function () {
      await collection.createIndex(
        { b: 1 },
        { unique: true, sparse: true, name: 'b_ix', version: 2 },
        undefined
      );

      expect(sentIndexes()).to.deep.equal([
        { unique: true, sparse: true, name: 'b_ix', v: 2, key: { b: 1 } }
      ]);
    });

    it('sends text index options', async function () {
      await collection.createIndex(
        { c: 'text' },
        { weights: { c: 5 }, default_language: 'english', textIndexVersion: 3 },
        undefined
      );

      expect(sentIndexes()).to.deep.equal([
        {
          weights: { c: 5 },
          default_language: 'english',
          textIndexVersion: 3,
          name: 'c_text',
          key: { c: 'text' }
        }
      ]);
    });

    it('keeps user-supplied command options out of the index description', async function () {
      await collection.createIndex(
        { e: 1 },
        { unique: true, expireAfterSeconds: 100 },
        { comment: 'a comment', maxTimeMS: 1000 }
      );

      expect(sentIndexes()).to.deep.equal([
        { unique: true, expireAfterSeconds: 100, name: 'e_1', key: { e: 1 } }
      ]);
      expect(sentCommand()).to.have.property('maxTimeMS', 1000);
    });

    it('keeps command options out of the index description for db.createIndex', async function () {
      await db.createIndex('c', { f: 1 }, { unique: true }, { comment: 'a comment' });

      expect(sentIndexes()).to.deep.equal([{ unique: true, name: 'f_1', key: { f: 1 } }]);
    });
  });

  describe('when command options are given', function () {
    describe('and the command options are an empty object', function () {
      it('fails to create an index using an index option which the server does not recognize', async function () {
        const error = await collection
          .createIndex({ d: 1 }, { notARealOption: true }, {})
          .catch(error => error);

        // the driver forwards the option; the server is what rejects it
        expect(sentIndexes()[0]).to.have.property('notARealOption', true);
        expect(error).to.be.instanceOf(MongoServerError);
        expect(error.message).to.match(/not valid for an index specification/);
      });

      it(
        'creates an index using an index option the driver does not know about',
        // `prepareUnique` was introduced in server 6.0; on older servers it is not a valid index
        // option and the server rejects the command, so this test cannot run there.
        { requires: { mongodb: '>=6.0' } },
        async function () {
          // `prepareUnique` is supported by the server but the driver does not know about it
          await collection.createIndex({ e: 1 }, { prepareUnique: true }, {});

          expect(sentIndexes()[0]).to.have.property('prepareUnique', true);
          const indexes = await collection.listIndexes().toArray();
          expect(indexes.find(index => index.name === 'e_1')).to.have.property(
            'prepareUnique',
            true
          );
        }
      );

      it('sends index options as normal', async function () {
        await collection.createIndex({ f: 1 }, { unique: true, sparse: true, version: 2 }, {});

        expect(sentIndexes()).to.deep.equal([
          { unique: true, sparse: true, v: 2, name: 'f_1', key: { f: 1 } }
        ]);
      });

      describe('and a command option is left in the index options', function () {
        it('forwards a comment to the server, which rejects it', async function () {
          const error = await collection
            .createIndex({ l: 1 }, { unique: true, comment: 'a comment' }, {})
            .catch(error => error);

          expect(sentIndexes()[0]).to.have.property('comment', 'a comment');
          expect(error).to.be.instanceOf(MongoServerError);
          expect(error.message).to.match(/not valid for an index specification/);
        });

        it('forwards maxTimeMS to the server, which rejects it', async function () {
          const error = await collection
            .createIndex({ m: 1 }, { unique: true, maxTimeMS: 1000 }, {})
            .catch(error => error);

          expect(sentIndexes()[0]).to.have.property('maxTimeMS', 1000);
          expect(error).to.be.instanceOf(MongoServerError);
          expect(error.message).to.match(/not valid for an index specification/);
        });
      });
    });

    describe('and the command options have values', function () {
      it('sends a session on the command and not in the index description', async function () {
        const session = client.startSession();
        try {
          await collection.createIndex({ i: 1 }, { unique: true }, { session });

          expect(sentIndexes()).to.deep.equal([{ unique: true, name: 'i_1', key: { i: 1 } }]);
          expect(sentCommand()).to.have.property('lsid');
        } finally {
          await session.endSession();
        }
      });

      it('sends a writeConcern on the command and not in the index description', async function () {
        await collection.createIndex({ j: 1 }, { unique: true }, { writeConcern: { w: 1 } });

        expect(sentIndexes()).to.deep.equal([{ unique: true, name: 'j_1', key: { j: 1 } }]);
        expect(sentCommand()).to.have.property('writeConcern');
      });

      it('sends index options and command options together', async function () {
        await collection.createIndex(
          { k: 1 },
          { unique: true, sparse: true, expireAfterSeconds: 100 },
          { maxTimeMS: 1000, writeConcern: { w: 1 } }
        );

        expect(sentIndexes()).to.deep.equal([
          { unique: true, sparse: true, expireAfterSeconds: 100, name: 'k_1', key: { k: 1 } }
        ]);
        expect(sentCommand()).to.have.property('maxTimeMS', 1000);
        expect(sentCommand()).to.have.property('writeConcern');
      });
    });
  });
});

describe('createIndexes option validation', function () {
  let client: MongoClient;
  let db: Db;
  let collection: Collection;
  let commands: CommandStartedEvent[];

  function sentIndexes(): Document[] {
    expect(commands).to.have.lengthOf.at.least(1);
    return indexesSentBy(commands[commands.length - 1]);
  }

  function sentCommand(): Document {
    expect(commands).to.have.lengthOf.at.least(1);
    const { indexes: _indexes, ...rest } = commands[commands.length - 1].command;
    return rest;
  }

  beforeEach(async function () {
    client = this.configuration.newClient({}, { monitorCommands: true });
    commands = [];
    client.on('commandStarted', ev => {
      if (ev.commandName === 'createIndexes') commands.push(ev);
    });
    db = client.db('create_indexes_option_validation');
    collection = db.collection('c');
  });

  afterEach(async function () {
    await db.dropDatabase().catch(() => null);
    await client.close();
  });

  describe('when no command options are given', function () {
    it('sends only the key and a generated name for a bare description', async function () {
      await collection.createIndexes([{ key: { a: 1 } }]);

      expect(sentIndexes()).to.deep.equal([{ key: { a: 1 }, name: 'a_1' }]);
    });

    it('sends index options and maps version to v', async function () {
      await collection.createIndexes([
        { key: { b: 1 }, name: 'b_ix', unique: true, version: 2 },
        { key: { c: -1 }, hidden: true, expireAfterSeconds: 60 }
      ]);

      expect(sentIndexes()).to.deep.equal([
        { name: 'b_ix', unique: true, v: 2, key: { b: 1 } },
        { hidden: true, expireAfterSeconds: 60, name: 'c_-1', key: { c: -1 } }
      ]);
    });

    it('keeps user-supplied command options out of the index description', async function () {
      await collection.createIndexes([{ key: { e: 1 } }], { writeConcern: { w: 1 } });

      expect(sentIndexes()).to.deep.equal([{ key: { e: 1 }, name: 'e_1' }]);
      expect(sentCommand()).to.have.property('writeConcern');
    });
  });

  describe('when command options are given', function () {
    it('does not send driver options the user never supplied', async function () {
      await collection.createIndexes([{ key: { a: 1 } }], {});

      expect(sentIndexes()).to.deep.equal([{ key: { a: 1 }, name: 'a_1' }]);
    });

    it('sends an unknown option to the server', async function () {
      const error = await collection
        .createIndexes(
          // @ts-expect-error IndexDescription is a closed interface
          [{ key: { d: 1 }, name: 'd_1', notARealOption: true }],
          {}
        )
        .catch(error => error);

      expect(sentIndexes()[0]).to.have.property('notARealOption', true);
      expect(error).to.be.instanceOf(MongoServerError);
      expect(error.message).to.match(/not valid for an index specification/);
    });

    it(
      'creates an index using a server option the driver does not know about',
      // `prepareUnique` was introduced in server 6.0; on older servers it is not a valid index
      // option and the server rejects the command, so this test cannot run there.
      { requires: { mongodb: '>=6.0' } },
      async function () {
        await collection.createIndexes(
          // @ts-expect-error IndexDescription is a closed interface
          [{ key: { e: 1 }, name: 'e_1', prepareUnique: true }],
          {}
        );

        expect(sentIndexes()[0]).to.have.property('prepareUnique', true);
        const indexes = await collection.listIndexes().toArray();
        expect(indexes.find(index => index.name === 'e_1')).to.have.property('prepareUnique', true);
      }
    );

    it('sends index options as normal', async function () {
      await collection.createIndexes(
        [{ key: { f: 1 }, unique: true, sparse: true, version: 2 }],
        {}
      );

      expect(sentIndexes()).to.deep.equal([
        { unique: true, sparse: true, v: 2, name: 'f_1', key: { f: 1 } }
      ]);
    });

    it('keeps user-supplied command options out of the index description', async function () {
      await collection.createIndexes([{ key: { g: 1 }, unique: true }], { writeConcern: { w: 1 } });

      expect(sentIndexes()).to.deep.equal([{ unique: true, name: 'g_1', key: { g: 1 } }]);
      expect(sentCommand()).to.have.property('writeConcern');
    });

    it('keeps a user-supplied session out of the index description', async function () {
      const session = client.startSession();
      try {
        await collection.createIndexes([{ key: { i: 1 }, unique: true }], { session });

        expect(sentIndexes()).to.deep.equal([{ unique: true, name: 'i_1', key: { i: 1 } }]);
        expect(sentCommand()).to.have.property('lsid');
      } finally {
        await session.endSession();
      }
    });
  });
});
