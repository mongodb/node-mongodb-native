import { Long } from 'bson';
import { expect } from 'chai';
import * as sinon from 'sinon';

import {
  type Collection,
  type Document,
  DropIndexOperation,
  isHello,
  MongoClient,
  MONGODB_ERROR_CODES,
  MongoNetworkError,
  MongoServerError
} from '../mongodb';
import { cleanup, createServer, HELLO } from '../tools/mongodb-mock';

describe('Collection', function () {
  let server = null;

  beforeEach(async () => {
    server = await createServer();
  });

  afterEach(async () => {
    sinon.restore();
    await cleanup();
  });

  context('#listSearchIndexes', () => {
    it('does not throw when given frozen options', () => {
      const client = new MongoClient('mongodb://localhost:27017');
      const options = Object.freeze({ timeoutMS: 100 });

      expect(() => client.db().collection('test').listSearchIndexes(options)).to.not.throw();
    });
  });

  context('#aggregate', () => {
    // general test for aggregate function
    async function testAggregate(config) {
      const client = new MongoClient(`mongodb://${server.uri()}/test`);

      server.setMessageHandler(request => {
        const doc = request.document;
        if (doc.aggregate) {
          expect(doc.bypassDocumentValidation).equal(config.expected);
          request.reply({
            ok: 1,
            cursor: {
              firstBatch: [{}],
              id: Long.ZERO,
              ns: 'test.test'
            }
          });
        }

        if (isHello(doc)) {
          request.reply(Object.assign({}, HELLO));
        } else if (doc.endSessions) {
          request.reply({ ok: 1 });
        }
      });

      await client.connect();
      const db = client.db('test');
      const collection = db.collection('test_c');

      const options = { bypassDocumentValidation: config.actual };

      const pipeline = [
        {
          $project: {}
        }
      ];
      await collection.aggregate(pipeline, options).next();
      await client.close();
    }

    context('bypass document validation', () => {
      it('should only set bypass document validation if strictly true in aggregate', async function () {
        await testAggregate({ expected: true, actual: true });
      });

      it('should not set bypass document validation if not strictly true in aggregate', async function () {
        await testAggregate({ expected: undefined, actual: false });
      });
    });
  });

  context('#findOneAndModify', () => {
    async function testFindOneAndUpdate(config) {
      const client = new MongoClient(`mongodb://${server.uri()}/test`);

      server.setMessageHandler(request => {
        const doc = request.document;
        if (doc.findAndModify) {
          expect(doc.bypassDocumentValidation).equal(config.expected);
          request.reply({
            ok: 1
          });
        }

        if (isHello(doc)) {
          request.reply(Object.assign({}, HELLO));
        } else if (doc.endSessions) {
          request.reply({ ok: 1 });
        }
      });

      await client.connect();
      const db = client.db('test');
      const collection = db.collection('test_c');

      const options = { bypassDocumentValidation: config.actual };

      await collection.findOneAndUpdate({ name: 'Andy' }, { $inc: { score: 1 } }, options);
      await client.close();
    }

    it('should only set bypass document validation if strictly true in findOneAndUpdate', async function () {
      await testFindOneAndUpdate({ expected: true, actual: true });
    });

    it('should not set bypass document validation if not strictly true in findOneAndUpdate', async function () {
      await testFindOneAndUpdate({ expected: undefined, actual: false });
    });
  });

  context('#bulkWrite', () => {
    async function testBulkWrite(config) {
      const client = new MongoClient(`mongodb://${server.uri()}/test`);

      server.setMessageHandler(request => {
        const doc = request.document;
        if (doc.insert) {
          expect(doc.bypassDocumentValidation).equal(config.expected);
          request.reply({
            ok: 1
          });
        }

        if (isHello(doc)) {
          request.reply(Object.assign({}, HELLO));
        } else if (doc.endSessions) {
          request.reply({ ok: 1 });
        }
      });

      await client.connect();
      const db = client.db('test');
      const collection = db.collection('test_c');

      const options = {
        bypassDocumentValidation: config.actual,
        ordered: config.ordered
      };

      await collection.bulkWrite([{ insertOne: { document: { a: 1 } } }], options);
      await client.close();
    }

    // ordered bulk write, testing change in ordered.js
    it('should only set bypass document validation if strictly true in ordered bulkWrite', async function () {
      await testBulkWrite({ expected: true, actual: true, ordered: true });
    });

    it('should not set bypass document validation if not strictly true in ordered bulkWrite', async function () {
      await testBulkWrite({ expected: undefined, actual: false, ordered: true });
    });

    // unordered bulk write, testing change in ordered.js
    it('should only set bypass document validation if strictly true in unordered bulkWrite', async function () {
      await testBulkWrite({ expected: true, actual: true, ordered: false });
    });

    it('should not set bypass document validation if not strictly true in unordered bulkWrite', async function () {
      await testBulkWrite({ expected: undefined, actual: false, ordered: false });
    });
  });

  context('#createIndex', () => {
    /**
     * Runs `createIndex` against the mock server and returns the `createIndexes` command
     * that went over the wire, so both the command root and the index descriptions can be
     * asserted on.
     */
    async function captureCreateIndexes(
      run: (collection: Collection) => Promise<unknown>
    ): Promise<Document> {
      const client = new MongoClient(`mongodb://${server.uri()}/test`);
      let command: Document | undefined;

      server.setMessageHandler(request => {
        const doc = request.document;
        if (doc.createIndexes) {
          command = doc;
          request.reply({ ok: 1, createdCollectionAutomatically: false });
        } else if (isHello(doc)) {
          request.reply(Object.assign({}, HELLO));
        } else if (doc.endSessions) {
          request.reply({ ok: 1 });
        }
      });

      await client.connect();
      try {
        await run(client.db('test').collection('test_c'));
      } finally {
        await client.close();
      }

      expect(command, 'no createIndexes command was sent').to.exist;
      return command as Document;
    }

    context('when command options are supplied', () => {
      it('passes index and command options separately', async () => {
        const command = await captureCreateIndexes(collection =>
          collection.createIndex(
            { a: 1 },
            { unique: true, finestIndexedLevel: 15, commitQuorum: 1 },
            { commitQuorum: 2 }
          )
        );

        // index options come only from the second argument, unknown ones included
        expect(command.indexes[0]).to.include({
          unique: true,
          finestIndexedLevel: 15,
          commitQuorum: 1
        });
        // command options come only from the third argument
        expect(command).to.have.property('commitQuorum', 2);
        expect(command).to.not.have.property('unique');
      });

      it('accepts undefined index options', async () => {
        const command = await captureCreateIndexes(collection =>
          collection.createIndex({ a: 1 }, undefined, { commitQuorum: 2 })
        );

        expect(command).to.have.property('commitQuorum', 2);
        expect(command.indexes[0]).to.not.have.property('commitQuorum');
        expect(command.indexes[0]).to.have.property('name', 'a_1');
      });
    });

    context('when only index options are supplied', () => {
      it('sends them as index options and sets no command options', async () => {
        const command = await captureCreateIndexes(collection =>
          collection.createIndex({ a: 1 }, { unique: true, finestIndexedLevel: 15 })
        );

        expect(command.indexes[0]).to.include({ unique: true, finestIndexedLevel: 15 });
        expect(command).to.not.have.property('unique');
        expect(command).to.not.have.property('commitQuorum');
      });
    });

    context('when no options are supplied', () => {
      it('creates the index with a generated name', async () => {
        const command = await captureCreateIndexes(collection => collection.createIndex({ a: 1 }));

        expect(command.indexes).to.have.lengthOf(1);
        expect(command.indexes[0]).to.have.property('name', 'a_1');
      });
    });
  });

  context('#dropIndexes', () => {
    /**
     * Runs `dropIndexes` against the mock server, letting `respond` answer the command.
     * `executeOperation` cannot be stubbed under the bundled runtime, so the outcome is driven
     * from the server reply instead.
     */
    async function dropIndexes(respond: (request) => void): Promise<boolean> {
      const client = new MongoClient(`mongodb://${server.uri()}/test`);

      server.setMessageHandler(request => {
        const doc = request.document;
        if (doc.dropIndexes) {
          respond(request);
        } else if (isHello(doc)) {
          request.reply(Object.assign({}, HELLO));
        } else if (doc.endSessions) {
          request.reply({ ok: 1 });
        }
      });

      await client.connect();
      try {
        return await client.db('test').collection('test_c').dropIndexes();
      } finally {
        await client.close();
      }
    }

    context('when the operation succeeds', () => {
      it('resolves true', async () => {
        expect(await dropIndexes(request => request.reply({ ok: 1 }))).to.equal(true);
      });
    });

    context('when the operation rejects with NamespaceNotFound', () => {
      it('resolves false', async () => {
        const result = await dropIndexes(request =>
          request.reply({
            ok: 0,
            code: MONGODB_ERROR_CODES.NamespaceNotFound,
            codeName: 'NamespaceNotFound',
            errmsg: 'ns not found'
          })
        );

        expect(result).to.equal(false);
      });
    });

    context('when the operation rejects with any other server error', () => {
      it('rethrows that error', async () => {
        const error = await dropIndexes(request =>
          request.reply({
            ok: 0,
            code: MONGODB_ERROR_CODES.HostUnreachable,
            codeName: 'HostUnreachable',
            errmsg: 'x'
          })
        ).catch(error => error);

        expect(error).to.be.instanceOf(MongoServerError);
        expect(error).to.have.property('codeName', 'HostUnreachable');
      });
    });

    context('when the operation rejects with a non-server error', () => {
      it('rethrows that error', async () => {
        const error = await dropIndexes(request => request.connection.destroy()).catch(
          error => error
        );

        expect(error).to.be.instanceOf(MongoNetworkError);
      });
    });

    context(
      'when the operation rejects with a non-server error that has code NamespaceNotFound',
      () => {
        it('rethrows that error', async () => {
          const thrown = Object.assign(new Error('not a server error'), {
            code: MONGODB_ERROR_CODES.NamespaceNotFound
          });
          sinon.stub(DropIndexOperation.prototype, 'buildCommandDocument').throws(thrown);

          const error = await dropIndexes(request => request.reply({ ok: 1 })).catch(
            error => error
          );

          expect(error).to.equal(thrown);
        });
      }
    );
  });
});
