import { BSON, Int32, ObjectId } from 'bson';
import { expect } from 'chai';
import * as os from 'os';
import * as process from 'process';
import * as sinon from 'sinon';
import { inspect } from 'util';

import { version as NODE_DRIVER_VERSION } from '../../../../package.json';
import {
  AGENT_ENV_UNIDENTIFYING,
  AGENT_ENV_VARIABLES,
  DriverStringUtils,
  FAAS_ENV_VARIABLES,
  getAgentEnv,
  getFAASEnv,
  LimitedSizeDocument,
  makeClientMetadata,
  MongoInvalidArgumentError,
  runNodelessTests
} from '../../../mongodb';
import { runtime } from '../../../tools/utils';

const handshakeEnvVars: string[] = [
  ...FAAS_ENV_VARIABLES,
  ...AGENT_ENV_VARIABLES.map(([key]) => key)
];

describe('client metadata module', () => {
  let cachedEnv: NodeJS.ProcessEnv;

  before(() => {
    cachedEnv = process.env;
    const cleanedEnv = { ...cachedEnv };
    for (const key of handshakeEnvVars) delete cleanedEnv[key];
    process.env = cleanedEnv;
  });

  after(() => {
    process.env = cachedEnv;
  });

  afterEach(() => sinon.restore());

  describe('new LimitedSizeDocument()', () => {
    // For the sake of testing the size limiter features
    // We test document: { _id: ObjectId() }
    // 4 bytes + 1 type byte + 4 bytes for key + 12 bytes Oid + 1 null term byte
    // = 22 bytes

    it('allows setting a key and value that fit within maxSize', () => {
      const doc = new LimitedSizeDocument(22);
      expect(doc.ifItFitsItSits('_id', new ObjectId())).to.be.true;
      expect(doc.toObject()).to.have.all.keys('_id');
    });

    it('ignores attempts to set key-value pairs that are over size', () => {
      const doc = new LimitedSizeDocument(22);
      expect(doc.ifItFitsItSits('_id', new ObjectId())).to.be.true;
      expect(doc.ifItFitsItSits('_id2', '')).to.be.false;
      expect(doc.toObject()).to.have.all.keys('_id');
    });

    it('does not double-count incoming value sizes into the document', () => {
      const doc = new LimitedSizeDocument(22);
      // A replacement op with the same byte length does not exceed the size limit
      expect(doc.ifItFitsItSits('_id', new ObjectId())).to.be.true;
      expect(doc.ifItFitsItSits('_id', new ObjectId())).to.be.true;
      // But a new op does
      expect(doc.ifItFitsItSits('_id2', new ObjectId())).to.be.false;
    });
  });

  describe('getFAASEnv()', function () {
    const tests: Array<[envVariable: string, provider: string]> = [
      ['AWS_LAMBDA_RUNTIME_API', 'aws.lambda'],
      ['FUNCTIONS_WORKER_RUNTIME', 'azure.func'],
      ['K_SERVICE', 'gcp.func'],
      ['FUNCTION_NAME', 'gcp.func'],
      ['VERCEL', 'vercel']
    ];
    for (const [envVariable, provider] of tests) {
      context(`when ${envVariable} is set to a non-empty string`, () => {
        before(() => {
          process.env[envVariable] = 'non_empty_string';
        });
        after(() => {
          delete process.env[envVariable];
        });
        it('determines the correct provider', () => {
          expect(getFAASEnv()?.get('name')).to.equal(provider);
        });

        context(`when ${envVariable} is set to an empty string`, () => {
          before(() => {
            process.env[envVariable] = '';
          });
          after(() => {
            delete process.env[envVariable];
          });
          it('returns an empty map', () => {
            expect(getFAASEnv()).to.have.property('size', 0);
          });
        });
      });
    }

    context('when AWS_EXECUTION_ENV starts with "AWS_Lambda_"', () => {
      before(() => {
        process.env.AWS_EXECUTION_ENV = 'AWS_Lambda_correctStartString';
      });
      after(() => {
        delete process.env.AWS_EXECUTION_ENV;
      });
      it('indicates the runtime is aws lambda', () => {
        expect(getFAASEnv()?.get('name')).to.equal('aws.lambda');
      });
    });

    context('when AWS_EXECUTION_ENV does not start with "AWS_Lambda_"', () => {
      before(() => {
        process.env.AWS_EXECUTION_ENV = 'AWS_LambdaIncorrectStartString';
      });
      after(() => {
        delete process.env.AWS_EXECUTION_ENV;
      });
      it('returns an empty map', () => {
        expect(getFAASEnv()).to.have.property('size', 0);
      });
    });

    context('when there is no FAAS provider data in the env', () => {
      it('returns an empty map', () => {
        expect(getFAASEnv()).to.have.property('size', 0);
      });
    });

    context('when there is data from multiple cloud providers in the env', () => {
      context('unrelated environments', () => {
        before(() => {
          // aws
          process.env.AWS_EXECUTION_ENV = 'AWS_Lambda_non_empty_string';
          // azure
          process.env.FUNCTIONS_WORKER_RUNTIME = 'non_empty_string';
        });
        after(() => {
          delete process.env.AWS_EXECUTION_ENV;
          delete process.env.FUNCTIONS_WORKER_RUNTIME;
        });
        it('returns an empty map', () => {
          expect(getFAASEnv()).to.have.property('size', 0);
        });
      });

      context('vercel and aws which share env variables', () => {
        before(() => {
          // vercel
          process.env.VERCEL = 'non_empty_string';
          // aws
          process.env.AWS_EXECUTION_ENV = 'non_empty_string';
          process.env.AWS_LAMBDA_RUNTIME_API = 'non_empty_string';
        });
        after(() => {
          delete process.env.VERCEL;
          delete process.env.AWS_EXECUTION_ENV;
          delete process.env.AWS_LAMBDA_RUNTIME_API;
        });

        it('parses vercel', () => {
          expect(getFAASEnv()?.get('name')).to.equal('vercel');
        });
      });
    });
  });

  describe('makeClientMetadata()', () => {
    context('when no FAAS environment is detected', () => {
      it('does not append FAAS metadata', async () => {
        const metadata = await makeClientMetadata([], { runtime });
        expect(metadata).not.to.have.property(
          'env',
          'faas metadata applied in a non-faas environment'
        );
        expect(metadata).to.deep.equal({
          driver: {
            name: 'nodejs',
            version: NODE_DRIVER_VERSION
          },
          os: {
            type: os.type(),
            name: os.platform(),
            architecture: os.arch(),
            version: os.release()
          },
          platform: `Node.js ${process.version}, ${os.endianness()}`
        });
      });
    });

    context('when driverInfo.platform is provided', () => {
      it('truncates the platform field if driverInfo.platform is too large', async () => {
        const metadata = await makeClientMetadata([{ platform: 'a'.repeat(512) }], { runtime });
        expect(metadata.platform).to.have.length.lessThan(512);
        expect(BSON.serialize(metadata).byteLength).to.equal(512);
      });

      it('appends driverInfo.platform to the platform field', async () => {
        const metadata = await makeClientMetadata([{ platform: 'myPlatform' }], { runtime });
        expect(metadata).to.deep.equal({
          driver: {
            name: 'nodejs',
            version: NODE_DRIVER_VERSION
          },
          os: {
            type: os.type(),
            name: os.platform(),
            architecture: os.arch(),
            version: os.release()
          },
          platform: `Node.js ${process.version}, ${os.endianness()}|myPlatform`
        });
      });
    });

    context('when driverInfo.name is provided', () => {
      it('throws an error if driverInfo.name is too large', async () => {
        const error = await makeClientMetadata([{ name: 'a'.repeat(512) }], { runtime }).catch(
          e => e
        );
        expect(error).to.be.instanceOf(MongoInvalidArgumentError).to.match(/name/);
      });

      it('appends driverInfo.name to the driver.name field', async () => {
        const metadata = await makeClientMetadata([{ name: 'myName' }], { runtime });
        expect(metadata).to.deep.equal({
          driver: {
            name: 'nodejs|myName',
            version: NODE_DRIVER_VERSION
          },
          os: {
            type: os.type(),
            name: os.platform(),
            architecture: os.arch(),
            version: os.release()
          },
          platform: `Node.js ${process.version}, ${os.endianness()}`
        });
      });
    });

    context('when driverInfo.version is provided', () => {
      it('throws an error if driverInfo.version is too large', async () => {
        const error = await makeClientMetadata([{ version: 'a'.repeat(512) }], { runtime }).catch(
          e => e
        );
        expect(error)
          .to.be.instanceOf(MongoInvalidArgumentError)
          .to.match(/version/);
      });

      it('appends driverInfo.version to the version field', async () => {
        const metadata = await makeClientMetadata([{ version: 'myVersion' }], { runtime });
        expect(metadata).to.deep.equal({
          driver: {
            name: 'nodejs',
            version: `${NODE_DRIVER_VERSION}|myVersion`
          },
          os: {
            type: os.type(),
            name: os.platform(),
            architecture: os.arch(),
            version: os.release()
          },
          platform: `Node.js ${process.version}, ${os.endianness()}`
        });
      });
    });

    context('when no custom driverInto is provided', () => {
      it('does not append the driver info to the metadata', async () => {
        const metadata = await makeClientMetadata([], { runtime });
        expect(metadata).to.deep.equal({
          driver: {
            name: 'nodejs',
            version: NODE_DRIVER_VERSION
          },
          os: {
            type: os.type(),
            name: os.platform(),
            architecture: os.arch(),
            version: os.release()
          },
          platform: `Node.js ${process.version}, ${os.endianness()}`
        });
      });

      it('does not set the application field', async () => {
        const metadata = await makeClientMetadata([], { runtime });
        expect(metadata).not.to.have.property('application');
      });
    });

    context('when app name is provided', () => {
      it('truncates the application name with truncateStringBytes', async () => {
        const spy = sinon.spy(DriverStringUtils, 'truncateStringBytes');
        await makeClientMetadata([], { runtime, appName: 'myApplication' });
        expect(spy.calledWith('myApplication', 128)).to.be.true;
      });

      it('does not split a multi-byte character straddling byte 128', async () => {
        const metadata = await makeClientMetadata([], { runtime, appName: '€'.repeat(300) });
        expect(metadata.application?.name).to.equal('€'.repeat(42));
        expect(Buffer.byteLength(metadata.application?.name ?? '', 'utf8')).to.equal(126);
      });
    });

    context('when globalThis indicates alternative runtime', () => {
      beforeEach(function () {
        if (runNodelessTests) {
          this.currentTest.skipReason =
            'These tests are meant to run in node and will fail in nodeless environments';
          this.currentTest.skip();
        }
      });

      context('deno', () => {
        afterEach(() => {
          expect(delete globalThis.Deno, 'failed to delete Deno global').to.be.true;
        });

        it('sets platform to Deno', async () => {
          globalThis.Deno = { version: { deno: '1.2.3' } };
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Deno v1.2.3, LE');
        });

        it('sets platform to Deno with driverInfo.platform', async () => {
          globalThis.Deno = { version: { deno: '1.2.3' } };
          const metadata = await makeClientMetadata([{ platform: 'myPlatform' }], { runtime });
          expect(metadata.platform).to.equal('Deno v1.2.3, LE|myPlatform');
        });

        it('ignores version if Deno.version.deno is not a string', async () => {
          globalThis.Deno = { version: { deno: 1 } };
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Deno v0.0.0-unknown, LE');
        });

        it('ignores version if Deno.version does not have a deno property', async () => {
          globalThis.Deno = { version: { somethingElse: '1.2.3' } };
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Deno v0.0.0-unknown, LE');
        });

        it('ignores version if Deno.version is null', async () => {
          globalThis.Deno = { version: null };
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Deno v0.0.0-unknown, LE');
        });

        it('ignores version if Deno is nullish', async () => {
          globalThis.Deno = null;
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Deno v0.0.0-unknown, LE');
        });
      });

      context('bun', () => {
        afterEach(() => {
          expect(delete globalThis.Bun, 'failed to delete Bun global').to.be.true;
        });

        it('sets platform to Bun', async () => {
          globalThis.Bun = class {
            static version = '1.2.3';
          };
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Bun v1.2.3, LE');
        });

        it('sets platform to Bun with driverInfo.platform', async () => {
          globalThis.Bun = class {
            static version = '1.2.3';
          };
          const metadata = await makeClientMetadata([{ platform: 'myPlatform' }], { runtime });
          expect(metadata.platform).to.equal('Bun v1.2.3, LE|myPlatform');
        });

        it('ignores version if Bun.version is not a string', async () => {
          globalThis.Bun = class {
            static version = 1;
          };
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata.platform).to.equal('Bun v0.0.0-unknown, LE');
        });

        it('ignores version if Bun.version is not a string and sets driverInfo.platform', async () => {
          globalThis.Bun = class {
            static version = 1;
          };
          const metadata = await makeClientMetadata([{ platform: 'myPlatform' }], { runtime });
          expect(metadata.platform).to.equal('Bun v0.0.0-unknown, LE|myPlatform');
        });

        it('ignores version if Bun is nullish', async () => {
          globalThis.Bun = null;
          const metadata = await makeClientMetadata([{ platform: 'myPlatform' }], { runtime });
          expect(metadata.platform).to.equal('Bun v0.0.0-unknown, LE|myPlatform');
        });
      });
    });
  });

  describe('FAAS metadata application to handshake', () => {
    const tests = {
      aws: [
        {
          context: 'no additional metadata',
          env: [['AWS_EXECUTION_ENV', 'AWS_Lambda_non_empty_string']],
          outcome: {
            name: 'aws.lambda'
          }
        },
        {
          context: 'AWS_REGION provided',
          env: [
            ['AWS_EXECUTION_ENV', 'AWS_Lambda_non_empty_string'],
            ['AWS_REGION', 'non-null']
          ],
          outcome: {
            name: 'aws.lambda',
            region: 'non-null'
          }
        },
        {
          context: 'AWS_LAMBDA_FUNCTION_MEMORY_SIZE provided',
          env: [
            ['AWS_EXECUTION_ENV', 'AWS_Lambda_non_empty_string'],
            ['AWS_LAMBDA_FUNCTION_MEMORY_SIZE', '3']
          ],
          outcome: {
            name: 'aws.lambda',
            memory_mb: new Int32(3)
          }
        },
        {
          context: 'AWS_LAMBDA_FUNCTION_MEMORY_SIZE is an integer in exponent notation',
          env: [
            ['AWS_EXECUTION_ENV', 'AWS_Lambda_non_empty_string'],
            ['AWS_LAMBDA_FUNCTION_MEMORY_SIZE', '1e3']
          ],
          outcome: {
            name: 'aws.lambda',
            memory_mb: new Int32(1000)
          }
        }
      ],
      azure: [
        {
          context: 'no additional metadata',
          env: [['FUNCTIONS_WORKER_RUNTIME', 'non-empty']],
          outcome: {
            name: 'azure.func'
          }
        }
      ],
      gcp: [
        {
          context: 'no additional metadata',
          env: [['FUNCTION_NAME', 'non-empty']],
          outcome: {
            name: 'gcp.func'
          }
        },
        {
          context: 'FUNCTION_MEMORY_MB provided',
          env: [
            ['FUNCTION_NAME', 'non-empty'],
            ['FUNCTION_MEMORY_MB', '1024']
          ],
          outcome: {
            name: 'gcp.func',
            memory_mb: new Int32(1024)
          }
        },
        {
          context: 'FUNCTION_MEMORY_MB is an integer in exponent notation',
          env: [
            ['FUNCTION_NAME', 'non-empty'],
            ['FUNCTION_MEMORY_MB', '1e3']
          ],
          outcome: {
            name: 'gcp.func',
            memory_mb: new Int32(1000)
          }
        },
        {
          context: 'FUNCTION_REGION provided',
          env: [
            ['FUNCTION_NAME', 'non-empty'],
            ['FUNCTION_REGION', 'region']
          ],
          outcome: {
            name: 'gcp.func',
            region: 'region'
          }
        },
        {
          context: 'FUNCTION_TIMEOUT_SEC provided',
          env: [
            ['FUNCTION_NAME', 'non-empty'],
            ['FUNCTION_TIMEOUT_SEC', '12345']
          ],
          outcome: {
            name: 'gcp.func',
            timeout_sec: new Int32(12345)
          }
        },
        {
          context: 'FUNCTION_TIMEOUT_SEC is an integer in exponent notation',
          env: [
            ['FUNCTION_NAME', 'non-empty'],
            ['FUNCTION_TIMEOUT_SEC', '1e2']
          ],
          outcome: {
            name: 'gcp.func',
            timeout_sec: new Int32(100)
          }
        }
      ],
      vercel: [
        {
          context: 'no additional metadata',
          env: [['VERCEL', 'non-empty']],
          outcome: {
            name: 'vercel'
          }
        },
        {
          context: 'VERCEL_REGION provided',
          env: [
            ['VERCEL', 'non-empty'],
            ['VERCEL_REGION', 'region']
          ],
          outcome: {
            name: 'vercel',
            region: 'region'
          }
        }
      ]
    };

    for (const [provider, testsForEnv] of Object.entries(tests)) {
      for (const { context: title, env: faasVariables, outcome } of testsForEnv) {
        context(`${provider} - ${title}`, () => {
          beforeEach(() => {
            sinon.stub(process, 'env').get(() => Object.fromEntries(faasVariables));
          });

          it(`returns ${inspect(outcome)} under env property`, async () => {
            const { env } = await makeClientMetadata([], { runtime });
            expect(env).to.deep.equal(outcome);
          });

          it('places name as the last key in map', () => {
            const keys = Array.from(getFAASEnv()?.keys() ?? []);
            expect(keys).to.have.property(`${keys.length - 1}`, 'name');
          });
        });
      }
    }

    context('when a numeric FAAS env variable is not numerically parsable', () => {
      before(() => {
        process.env.AWS_EXECUTION_ENV = 'AWS_Lambda_non_empty_string';
        process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE = '123not numeric';
      });

      after(() => {
        delete process.env.AWS_EXECUTION_ENV;
        delete process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE;
      });

      it('does not attach it to the metadata', async () => {
        expect(await makeClientMetadata([], { runtime })).not.to.have.nested.property(
          'aws.memory_mb'
        );
      });
    });
  });

  describe('metadata truncation', function () {
    context('when the env document is too large', () => {
      beforeEach('1. Omit fields from `env` except `env.name` & `env.agent`.', () => {
        sinon.stub(process, 'env').get(() => ({
          AWS_EXECUTION_ENV: 'AWS_Lambda_iLoveJavaScript',
          AWS_REGION: 'a'.repeat(512),
          CLAUDECODE: '1'
        }));
      });

      it('faas fields, keeping env.name and env.agent', async () => {
        const metadata = await makeClientMetadata([], { runtime });
        expect(metadata.env).to.deep.equal({ name: 'aws.lambda', agent: 'claude_code' });
      });
    });

    context('when env.name fits but env.agent does not', () => {
      beforeEach('2. Omit `env.agent`.', () => {
        sinon.stub(process, 'env').get(() => ({
          AWS_EXECUTION_ENV: 'AWS_Lambda_iLoveJavaScript',
          AI_AGENT: 'a'.repeat(64)
        }));
      });

      it('omits env.agent before env.name', async () => {
        // The padded driver.name leaves roughly 70 bytes: room for env.name (31 bytes as a BSON
        // element) but not for env.name plus a 64-byte env.agent (107 bytes).
        const metadata = await makeClientMetadata([{ name: 'a'.repeat(260) }], { runtime });
        expect(metadata.env).to.deep.equal({ name: 'aws.lambda' });
      });
    });

    context('when os information is too large', () => {
      context('release too large', () => {
        beforeEach('3. Omit fields from `os` except `os.type`.', () => {
          sinon.stub(process, 'env').get(() => ({
            AWS_EXECUTION_ENV: 'AWS_Lambda_iLoveJavaScript',
            AWS_REGION: 'abc'
          }));
          sinon.stub(os, 'release').returns('a'.repeat(512));
        });

        it('only includes os.type', async () => {
          const metadata = await makeClientMetadata([], { runtime });
          expect(metadata).to.have.property('env');
          expect(metadata).not.to.have.nested.property('env.region', 'abc');
          expect(metadata).to.have.nested.property('env.name', 'aws.lambda');
          expect(metadata.os).to.have.all.keys('type');
        });
      });

      context('os.type too large', () => {
        beforeEach(() => {
          sinon.stub(process, 'env').get(() => ({
            AWS_EXECUTION_ENV: 'iLoveJavaScript',
            AWS_REGION: 'abc'
          }));
          sinon.stub(os, 'type').returns('a'.repeat(512));
        });

        it('throws an error', async () => {
          const error = await makeClientMetadata([], { runtime }).catch(e => e);
          expect(error)
            .to.be.instanceOf(MongoInvalidArgumentError)
            .to.match(/Unable to include os\.type, metadata cannot exceed 512 bytes/);
        });
      });
    });

    context('when there is no space for any env field', () => {
      beforeEach('4. Omit the `env` document entirely.', () => {
        sinon.stub(process, 'env').get(() => ({
          KUBERNETES_SERVICE_HOST: 'non_empty_string',
          AWS_EXECUTION_ENV: 'iLoveJavaScript',
          AWS_LAMBDA_RUNTIME_API: 'non_empty_string',
          AWS_REGION: 'abc',
          CLAUDECODE: '1'
        }));
        sinon.stub(os, 'type').returns('a'.repeat(50));
      });

      it('omits the env document', async () => {
        const metadata = await makeClientMetadata([{ name: 'a'.repeat(350) }], { runtime });
        expect(metadata).to.not.have.property('env');
      });
    });

    describe('truncation order', () => {
      const fullOs = {
        type: 'Linux',
        name: 'linux',
        architecture: 'arm64',
        version: '6.17.0-41-generic'
      };

      const stubEnv = (env: NodeJS.ProcessEnv) => {
        sinon.stub(process, 'env').get(() => env);
      };

      const stubOs = (release = fullOs.version) => {
        sinon.stub(os, 'type').returns(fullOs.type);
        sinon.stub(os, 'platform').returns(fullOs.name);
        sinon.stub(os, 'arch').returns(fullOs.architecture);
        sinon.stub(os, 'release').returns(release);
      };

      context('when the rest of env overfills the metadata document', () => {
        it('omits the rest of env and keeps env.name, env.agent', async () => {
          stubOs();
          stubEnv({
            AWS_EXECUTION_ENV: 'AWS_Lambda_java8',
            AWS_REGION: 'a'.repeat(512),
            CLAUDECODE: '1'
          });

          const metadata = await makeClientMetadata([], { runtime });

          expect(metadata.env).to.deep.equal({ name: 'aws.lambda', agent: 'claude_code' });
          expect(metadata.os).to.deep.equal(fullOs);
          expect(metadata).to.have.property('platform');
        });
      });

      context('when env.agent overfills the metadata document', () => {
        it('omits env.agent and the rest of env and keeps env.name', async () => {
          stubOs();
          stubEnv({ AWS_EXECUTION_ENV: 'AWS_Lambda_java8', AWS_REGION: 'abc', CLAUDECODE: '1' });

          const metadata = await makeClientMetadata([{ platform: 'a'.repeat(273) }], { runtime });

          expect(metadata.env).to.deep.equal({ name: 'aws.lambda' });
          expect(metadata.os).to.deep.equal(fullOs);
          expect(metadata).to.have.property('platform');
        });

        it('omits env entirely when no env properties remain', async () => {
          stubOs();
          stubEnv({ CLAUDECODE: '1' });

          const metadata = await makeClientMetadata([{ platform: 'a'.repeat(367) }], { runtime });

          expect(metadata).to.not.have.property('env');
          expect(metadata).to.have.property('platform');
        });
      });

      context('when os fields overfill the metadata document', () => {
        it('omits os fields but keeps os.type', async () => {
          stubOs('a'.repeat(512));
          stubEnv({ AWS_EXECUTION_ENV: 'AWS_Lambda_java8', AWS_REGION: 'abc', CLAUDECODE: '1' });

          const metadata = await makeClientMetadata([], { runtime });

          expect(metadata.os).to.deep.equal({ type: 'Linux' });
          expect(metadata.env).to.deep.equal({ name: 'aws.lambda' });
          expect(metadata).to.have.property('platform');
        });
      });

      context('when env.name overfills the metadata document', () => {
        it('omits env entirely', async () => {
          stubOs();
          stubEnv({ AWS_EXECUTION_ENV: 'AWS_Lambda_java8', AWS_REGION: 'abc', CLAUDECODE: '1' });

          const metadata = await makeClientMetadata([{ platform: 'a'.repeat(367) }], { runtime });

          expect(metadata).to.not.have.property('env');
          expect(metadata.os).to.deep.equal({ type: 'Linux' });
          expect(metadata).to.have.property('platform');
        });
      });

      context('when platform overfills the metadata document', () => {
        it('truncates platform to fit and omits env', async () => {
          stubOs();
          stubEnv({ AWS_EXECUTION_ENV: 'AWS_Lambda_java8', AWS_REGION: 'abc', CLAUDECODE: '1' });

          const metadata = await makeClientMetadata([{ platform: 'a'.repeat(512) }], { runtime });

          expect(metadata).to.not.have.property('env');
          expect(metadata.os).to.deep.equal({ type: 'Linux' });
          expect(metadata.platform).to.have.length.lessThan(512);
          expect(metadata.platform).to.include('aaa');
          expect(BSON.serialize(metadata).byteLength).to.equal(512);
        });
      });
    });
  });

  describe('getAgentEnv()', function () {
    const stubEnv = (env: NodeJS.ProcessEnv) => {
      sinon.stub(process, 'env').get(() => env);
    };
    const stubEnvBefore = (env: NodeJS.ProcessEnv) => {
      beforeEach(function () {
        stubEnv(env);
      });
    };

    context('when a fixed-value is used', function () {
      stubEnvBefore({ GEMINI_CLI: 'some-other-value' });
      it('returns the value from the agent table, not the environment', function () {
        expect(getAgentEnv()).to.equal('gemini_cli');
      });
      context('and normalization results in an empty value', function () {
        stubEnvBefore({ GEMINI_CLI: ` ` });
        it('it skips literals', function () {
          expect(getAgentEnv()).to.equal('');
        });
      });
    });

    context('when a generic agent variable is used', function () {
      context('and the value is already normalized', function () {
        stubEnvBefore({ AI_AGENT: 'custom-agent' });
        it('returns the provided value', function () {
          expect(getAgentEnv()).to.equal('custom-agent');
        });
      });

      context('and the value needs to be normalized', function () {
        it('whitespace is stripped', function () {
          stubEnv({ AI_AGENT: '  custom-agent  ' });
          expect(getAgentEnv()).to.equal('custom-agent');
        });
        it('ucase is flipped', function () {
          stubEnv({ AI_AGENT: 'cUsToM-aGeNt' });
          expect(getAgentEnv()).to.equal('custom-agent');
        });
        it('truncation is tripped', function () {
          const spy = sinon.spy(DriverStringUtils, 'truncateStringBytes');
          stubEnv({ AI_AGENT: '  CUSTOM-AGENT  ' });
          getAgentEnv();
          expect(spy.called).to.be.true;
        });
      });

      context('and the normalized value resolves to a non-identfying presence', function () {
        Array.from(AGENT_ENV_UNIDENTIFYING).forEach(val => {
          it(`should map '${val}' to 'ai-agent'`, function () {
            stubEnv({ AI_AGENT: val });
            expect(getAgentEnv()).to.equal('ai_agent');
          });
        });
      });

      context('and normalization results in an empty value', function () {
        stubEnvBefore({ AI_AGENT: ' ' });
        it('skips fixed values', function () {
          expect(getAgentEnv()).to.equal('');
        });
      });
    });

    context('when an agent variable is set to undefined', function () {
      context('and the variable is a generic', function () {
        stubEnvBefore({ AI_AGENT: undefined });
        it('treats the variable as unpopulated', function () {
          expect(getAgentEnv()).to.equal('');
        });
      });

      context('and the variable is a literal', function () {
        stubEnvBefore({ CLAUDECODE: undefined });
        it('treats the variable as unpopulated', function () {
          expect(getAgentEnv()).to.equal('');
        });
      });

      context('and the subject is an earlier variable', function () {
        stubEnvBefore({ AI_AGENT: undefined, CLAUDECODE: '1' });

        it('skips it and considers the next variable', function () {
          expect(getAgentEnv()).to.equal('claude_code');
        });
      });
    });

    context('each agent variable maps to its expected value', function () {
      const agentTable: Array<{ variable: string; value: string; expected: string }> = [
        { variable: 'CLAUDECODE', value: '1', expected: 'claude_code' },
        { variable: 'CLAUDE_CODE_ENTRYPOINT', value: 'cli', expected: 'claude_code' },
        { variable: 'CURSOR_AGENT', value: '1', expected: 'cursor' },
        { variable: 'CODEX_SANDBOX', value: 'seatbelt', expected: 'codex_cli' },
        { variable: 'CLINE_ACTIVE', value: 'true', expected: 'cline' },
        { variable: 'GEMINI_CLI', value: '1', expected: 'gemini_cli' },
        { variable: 'AUGMENT_AGENT', value: '1', expected: 'auggie_cli' },
        { variable: 'OPENCODE', value: 'cli', expected: 'opencode_client' },
        { variable: 'OPENCODE_CLIENT', value: 'cli', expected: 'opencode_client' },
        { variable: 'TRAE_AI_SHELL_ID', value: 'some-id', expected: 'trae_ai' },
        { variable: 'GOOSE_TERMINAL', value: '1', expected: 'goose' },
        { variable: 'GOOSE_AGENT', value: '1', expected: 'goose' },
        { variable: 'AI_AGENT', value: 'custom-agent', expected: 'custom-agent' }
      ];

      for (const { variable, value, expected } of agentTable) {
        it(`maps ${variable}=${value} to '${expected}'`, function () {
          stubEnv({ [variable]: value });
          expect(getAgentEnv()).to.equal(expected);
        });
      }
    });
  });
});
