import { expect } from 'chai';
import * as dns from 'dns';
import { once } from 'events';
import * as process from 'process';
import * as sinon from 'sinon';
import { inspect } from 'util';

import {
  AUTH_MECHS_AUTH_SRC_EXTERNAL,
  AuthMechanism,
  COSMOS_DB_MSG,
  DEFAULT_ALLOWED_HOSTS,
  DOCUMENT_DB_MSG,
  type Log,
  MongoAPIError,
  MongoClient,
  type MongoClientOptions,
  MongoCredentials,
  MongoInvalidArgumentError,
  type MongoOptions,
  MongoParseError,
  MongoRuntimeError,
  OPTIONS,
  parseOptions,
  resolveSRVRecord
} from '../mongodb';
describe('Connection String', function () {
  context('when serverMonitoringMode is set', function () {
    context('when it is valid', function () {
      context('when set in the connection string', function () {
        it('sets the mode', function () {
          const options = parseOptions('mongodb://localhost:27017/?serverMonitoringMode=poll');
          expect(options.serverMonitoringMode).to.equal('poll');
        });
      });

      context('when set in the options', function () {
        it('sets the mode', function () {
          const options = parseOptions('mongodb://localhost:27017', {
            serverMonitoringMode: 'poll'
          });
          expect(options.serverMonitoringMode).to.equal('poll');
        });
      });
    });

    context('when it is not valid', function () {
      context('when set in the connection string', function () {
        it('throws a parse error', function () {
          expect(() =>
            parseOptions('mongodb://localhost:27017/?serverMonitoringMode=invalid')
          ).to.throw(MongoParseError, /serverMonitoringMode/);
        });
      });
    });
  });

  context('when serverMonitoringMode is not set', function () {
    it('defaults to auto', function () {
      const options = parseOptions('mongodb://localhost:27017');
      expect(options.serverMonitoringMode).to.equal('auto');
    });
  });

  it('should not support auth passed with user', function () {
    const optionsWithUser = {
      authMechanism: 'SCRAM-SHA-1',
      auth: { user: 'testing', password: 'llamas' }
    };

    expect(() => parseOptions('mongodb://localhost', optionsWithUser as any)).to.throw(
      MongoParseError
    );
  });

  it('should support auth passed with username', function () {
    const optionsWithUsername = {
      authMechanism: 'SCRAM-SHA-1',
      auth: { username: 'testing', password: 'llamas' }
    };
    const options = parseOptions('mongodb://localhost', optionsWithUsername as any);
    expect(options.credentials).to.containSubset({
      source: 'admin',
      username: 'testing',
      password: 'llamas'
    });
  });

  it('throws an error related to the option that was given an empty value', function () {
    expect(() => parseOptions('mongodb://localhost?tls=', {})).to.throw(
      MongoAPIError,
      /tls" cannot/i
    );
  });

  it('should provide a default port if one is not provided', function () {
    const options = parseOptions('mongodb://hostname');
    expect(options.hosts[0].socketPath).to.be.undefined;
    expect(options.hosts[0].host).to.be.a('string');
    expect(options.hosts[0].port).to.equal(27017);
  });

  describe('ca option', () => {
    context('when set in the options object', () => {
      it('should parse a string', () => {
        const options = parseOptions('mongodb://localhost', {
          ca: 'hello'
        });
        expect(options).to.have.property('ca').to.equal('hello');
      });

      it('should parse a NodeJS buffer', () => {
        const options = parseOptions('mongodb://localhost', {
          ca: Buffer.from([1, 2, 3, 4])
        });

        expect(options)
          .to.have.property('ca')
          .to.deep.equal(Buffer.from([1, 2, 3, 4]));
      });

      it('should parse arrays with a single element', () => {
        const options = parseOptions('mongodb://localhost', {
          ca: ['hello']
        });
        expect(options).to.have.property('ca').to.deep.equal(['hello']);
      });

      it('should parse an empty array', () => {
        const options = parseOptions('mongodb://localhost', {
          ca: []
        });
        expect(options).to.have.property('ca').to.deep.equal([]);
      });

      it('should parse arrays with multiple elements', () => {
        const options = parseOptions('mongodb://localhost', {
          ca: ['hello', 'world']
        });
        expect(options).to.have.property('ca').to.deep.equal(['hello', 'world']);
      });
    });

    context('when set in the uri', () => {
      it('should parse a string value', () => {
        const options = parseOptions('mongodb://localhost?ca=hello', {});
        expect(options).to.have.property('ca').to.equal('hello');
      });

      it('should throw an error with a buffer value', () => {
        const buffer = Buffer.from([1, 2, 3, 4]);
        expect(() => {
          parseOptions(`mongodb://localhost?ca=${buffer.toString()}`, {});
        }).to.throw(MongoAPIError);
      });

      it('should not parse multiple string values (array of options)', () => {
        const options = parseOptions('mongodb://localhost?ca=hello,world', {});
        expect(options).to.have.property('ca').to.equal('hello,world');
      });
    });

    it('should prioritize options set in the object over those set in the URI', () => {
      const options = parseOptions('mongodb://localhost?ca=hello', {
        ca: ['world']
      });
      expect(options).to.have.property('ca').to.deep.equal(['world']);
    });
  });

  describe('readPreferenceTags option', function () {
    context('when the option is passed in the uri', () => {
      it('should parse a single read preference tag', () => {
        const options = parseOptions('mongodb://hostname?readPreferenceTags=bar:foo');
        expect(options.readPreference.tags).to.deep.equal([{ bar: 'foo' }]);
      });

      it('should parse multiple readPreferenceTags', () => {
        const options = parseOptions(
          'mongodb://hostname?readPreferenceTags=bar:foo&readPreferenceTags=baz:bar'
        );
        expect(options.readPreference.tags).to.deep.equal([{ bar: 'foo' }, { baz: 'bar' }]);
      });

      it('should parse multiple readPreferenceTags for the same key', () => {
        const options = parseOptions(
          'mongodb://hostname?readPreferenceTags=bar:foo&readPreferenceTags=bar:banana&readPreferenceTags=baz:bar'
        );
        expect(options.readPreference.tags).to.deep.equal([
          { bar: 'foo' },
          { bar: 'banana' },
          { baz: 'bar' }
        ]);
      });

      it('should parse multiple and empty readPreferenceTags', () => {
        const options = parseOptions(
          'mongodb://hostname?readPreferenceTags=bar:foo&readPreferenceTags=baz:bar&readPreferenceTags='
        );
        expect(options.readPreference.tags).to.deep.equal([{ bar: 'foo' }, { baz: 'bar' }, {}]);
      });

      it('will set "__proto__" as own property on readPreferenceTag', () => {
        const options = parseOptions('mongodb://hostname?readPreferenceTags=__proto__:foo');
        expect(options.readPreference.tags?.[0]).to.have.own.property('__proto__', 'foo');
        expect(Object.getPrototypeOf(options.readPreference.tags?.[0])).to.be.null;
      });
    });

    context('when the option is passed in the options object', () => {
      it('should not parse an empty readPreferenceTags object', () => {
        const options = parseOptions('mongodb://hostname?', {
          readPreferenceTags: []
        });
        expect(options.readPreference.tags).to.deep.equal([]);
      });

      it('should parse a single readPreferenceTags object', () => {
        const options = parseOptions('mongodb://hostname?', {
          readPreferenceTags: [{ bar: 'foo' }]
        });
        expect(options.readPreference.tags).to.deep.equal([{ bar: 'foo' }]);
      });

      it('should parse multiple readPreferenceTags', () => {
        const options = parseOptions('mongodb://hostname?', {
          readPreferenceTags: [{ bar: 'foo' }, { baz: 'bar' }]
        });
        expect(options.readPreference.tags).to.deep.equal([{ bar: 'foo' }, { baz: 'bar' }]);
      });

      it('should parse multiple readPreferenceTags for the same key', () => {
        const options = parseOptions('mongodb://hostname?', {
          readPreferenceTags: [{ bar: 'foo' }, { bar: 'banana' }, { baz: 'bar' }]
        });
        expect(options.readPreference.tags).to.deep.equal([
          { bar: 'foo' },
          { bar: 'banana' },
          { baz: 'bar' }
        ]);
      });
    });

    it('should prioritize options from the options object over the uri options', () => {
      const options = parseOptions('mongodb://hostname?readPreferenceTags=a:b', {
        readPreferenceTags: [{ bar: 'foo' }, { baz: 'bar' }]
      });
      expect(options.readPreference.tags).to.deep.equal([{ bar: 'foo' }, { baz: 'bar' }]);
    });

    it('should keep the uri tags when only the mode is set in the options object', () => {
      const options = parseOptions('mongodb://hostname?readPreferenceTags=dc:uri', {
        readPreference: 'secondary'
      });
      expect(options.readPreference.mode).to.equal('secondary');
      expect(options.readPreference.tags).to.deep.equal([{ dc: 'uri' }]);
    });

    it('should use the mode from the options object over the provisional mode for uri tags', () => {
      const options = parseOptions('mongodb://hostname?readPreferenceTags=dc:uri', {
        readPreference: 'nearest'
      });
      expect(options.readPreference.mode).to.equal('nearest');
      expect(options.readPreference.tags).to.deep.equal([{ dc: 'uri' }]);
    });
  });

  describe('readPreference option', function () {
    it('should default to primary when it is not supplied but readPreferenceTags are', () => {
      const options = parseOptions('mongodb://hostname?readPreferenceTags=dc:uri');
      expect(options.readPreference.mode).to.equal('primary');
      expect(options.readPreference.tags).to.deep.equal([{ dc: 'uri' }]);
    });
  });

  describe('maxStalenessSeconds option', function () {
    it('should be validated against the mode set in the options object', () => {
      const options = parseOptions('mongodb://hostname?readPreference=primary', {
        readPreference: 'secondary',
        maxStalenessSeconds: 120
      });
      expect(options.readPreference.mode).to.equal('secondary');
      expect(options.readPreference.maxStalenessSeconds).to.equal(120);
    });
  });

  context('boolean options', function () {
    const valuesExpectations: { value: string; expectation: 'error' | boolean }[] = [
      { value: 'true', expectation: true },
      { value: 'false', expectation: false },
      { value: '-1', expectation: 'error' },
      { value: '1', expectation: 'error' },
      { value: '0', expectation: 'error' },
      { value: 't', expectation: 'error' },
      { value: 'f', expectation: 'error' },
      { value: 'n', expectation: 'error' },
      { value: 'y', expectation: 'error' },
      { value: 'yes', expectation: 'error' },
      { value: 'no', expectation: 'error' },
      { value: 'unknown', expectation: 'error' }
    ];
    for (const { value, expectation } of valuesExpectations) {
      const connString = `mongodb://hostname?retryWrites=${value}`;
      context(`when provided '${value}'`, function () {
        if (expectation === 'error') {
          it('throws MongoParseError', function () {
            expect(() => {
              parseOptions(connString);
            }).to.throw(MongoParseError);
          });
        } else {
          it(`parses as ${expectation}`, function () {
            const options = parseOptions(connString);
            expect(options).to.have.property('retryWrites', expectation);
          });
        }
      });
    }
  });

  context('autoSelectFamily option', function () {
    it('is not set by default', function () {
      const options = parseOptions('mongodb://localhost');
      expect(options).to.not.have.property('autoSelectFamily');
    });

    for (const value of [true, false]) {
      it(`preserves ${value} from the connection string`, function () {
        const options = parseOptions(`mongodb://localhost?autoSelectFamily=${value}`);
        expect(options).to.have.property('autoSelectFamily', value);
      });

      it(`preserves ${value} from the options object`, function () {
        const options = parseOptions('mongodb://localhost', { autoSelectFamily: value });
        expect(options).to.have.property('autoSelectFamily', value);
      });
    }
  });

  it('should parse compression options', function () {
    const options = parseOptions('mongodb://localhost/?compressors=zlib&zlibCompressionLevel=4');
    expect(options).to.have.property('compressors');
    expect(options.compressors).to.include('zlib');
    expect(options.zlibCompressionLevel).to.equal(4);
  });

  it('prefers the code value over the URI value for every option', function () {
    // Options that cannot be given a URI value and a different code value on their own
    const skipped = new Set([
      // uri-only
      'loadBalanced',
      'srvMaxHosts',
      'srvServiceName',
      'srvAllowedHostsSuffix',

      // code-only
      'autoEncryption',
      'fieldsAsRaw',
      'runtimeAdapters',
      'pkFactory',
      'srvHostValidator',
      'mongodbLogComponentSeverities',
      'serverApi',

      // Covered by their own tests
      'compressors',
      'tlsInsecure',

      // Validation rules forbid the test
      'tls',
      'ssl',

      // Cannot be provided on its own
      'proxyHost',
      'proxyPort',
      'proxyUsername',
      'proxyPassword'
    ]);

    const valuesByType: Record<string, { uriValue: string; codeValue: unknown }> = {
      boolean: { uriValue: 'true', codeValue: false },
      int: { uriValue: '1', codeValue: 2 },
      uint: { uriValue: '1', codeValue: 2 },
      string: { uriValue: 'fromUri', codeValue: 'fromCode' },
      any: { uriValue: 'fromUri', codeValue: 'fromCode' }
    };

    // Transformed options that need a value their transform accepts
    const valueOverrides: Record<string, { uriValue: string; codeValue: unknown }> = {
      family: { uriValue: '4', codeValue: 6 },
      maxConnecting: { uriValue: '1', codeValue: 5 },
      serverMonitoringMode: { uriValue: 'poll', codeValue: 'stream' },
      mongodbLogPath: { uriValue: 'stdout', codeValue: 'stderr' }
    };

    // A list of all 'targets' with an arr of their targeter keys
    const keysByTarget = new Map<string, string[]>();
    for (const [key, descriptor] of Object.entries<any>(OPTIONS)) {
      const target = descriptor.target ?? key;
      keysByTarget.set(target, [...(keysByTarget.get(target) ?? []), key]);
    }

    const failures: string[] = [];
    for (const [key, descriptor] of Object.entries<any>(OPTIONS)) {
      const { type, transform, target, ignored } = descriptor;
      const resolvedKey = target ?? key;
      // Skips targets with multiple targeters
      if (ignored || skipped.has(key) || (keysByTarget.get(resolvedKey) || []).length > 1) continue;

      // Does the key require a custom value? If so, use that, otherwise use the normal type or transform
      const values = valueOverrides[key] ?? (transform ? undefined : valuesByType[type]);
      if (!values) {
        failures.push(`${key}: no test values defined`);
        continue;
      }

      const { uriValue, codeValue } = values;
      const uri = `mongodb://localhost/?${key}=${uriValue}`;
      try {
        const uriOnly = (parseOptions(uri) as any)[resolvedKey];
        const codeOnly = (parseOptions('mongodb://localhost/', { [key]: codeValue }) as any)[
          resolvedKey
        ];
        const both = (parseOptions(uri, { [key]: codeValue }) as any)[resolvedKey];
        expect(uriOnly, 'the URI value must differ from the code value').to.not.deep.equal(
          codeOnly
        );
        expect(both, 'the code value must win').to.deep.equal(codeOnly);
      } catch (error) {
        failures.push(`${key}: ${error.message}`);
      }
    }

    expect(failures).to.deep.equal([]);
  });

  it('prefers the code value over the URI value for options that share a target', function () {
    const host = 'mongodb://localhost/';
    const cases: Array<{
      uri: string;
      code: Record<string, unknown>;
      read: (options: MongoOptions) => unknown;
      expected: unknown;
    }> = [
      // credentials
      {
        uri: 'mongodb://uriUser:uriPass@localhost/',
        code: { auth: { username: 'codeUser', password: 'codePass' } },
        read: o => o.credentials?.username,
        expected: 'codeUser'
      },
      {
        uri: 'mongodb://u:p@localhost/?authMechanism=SCRAM-SHA-1',
        code: { authMechanism: 'SCRAM-SHA-256' },
        read: o => o.credentials?.mechanism,
        expected: 'SCRAM-SHA-256'
      },
      {
        uri: 'mongodb://u:p@localhost/?authSource=uriDb',
        code: { authSource: 'codeDb' },
        read: o => o.credentials?.source,
        expected: 'codeDb'
      },
      {
        uri: 'mongodb://u@localhost/?authMechanism=GSSAPI&authMechanismProperties=SERVICE_NAME:uri',
        code: { authMechanismProperties: { SERVICE_NAME: 'code' } },
        read: o => o.credentials?.mechanismProperties.SERVICE_NAME,
        expected: 'code'
      },
      // writeConcern
      {
        uri: `${host}?j=false`,
        code: { writeConcern: { journal: true } },
        read: o => o.writeConcern?.journal,
        expected: true
      },
      {
        uri: `${host}?wtimeout=1`,
        code: { wtimeoutMS: 2 },
        read: o => o.writeConcern?.wtimeoutMS,
        expected: 2
      },
      {
        uri: `${host}?writeConcern=majority`,
        code: { w: 1 },
        read: o => o.writeConcern?.w,
        expected: 1
      },
      {
        // parts the code does not set are kept from the URI
        uri: `${host}?w=majority`,
        code: { journal: true },
        read: o => [o.writeConcern?.w, o.writeConcern?.journal],
        expected: ['majority', true]
      },
      // readConcern
      {
        uri: `${host}?readConcernLevel=local`,
        code: { readConcern: { level: 'majority' } },
        read: o => o.readConcern?.level,
        expected: 'majority'
      },
      // readPreference
      {
        uri: `${host}?readPreference=secondary&readPreferenceTags=dc:uri`,
        code: { readPreferenceTags: [{ dc: 'code' }] },
        read: o => o.readPreference.tags,
        expected: [{ dc: 'code' }]
      },
      {
        uri: `${host}?readPreference=secondary&readPreferenceTags=dc:uri`,
        code: { readPreference: { mode: 'secondary', tags: [{ dc: 'code' }] } },
        read: o => o.readPreference.tags,
        expected: [{ dc: 'code' }]
      },
      // driverInfo
      {
        uri: `${host}?name=fromUri`,
        code: { driverInfo: { name: 'fromCode' } },
        read: o => o.driverInfo.name,
        expected: 'fromCode'
      },
      // tls
      {
        uri: `${host}?rejectUnauthorized=false`,
        code: { tlsAllowInvalidCertificates: false },
        read: o => o.rejectUnauthorized,
        expected: true
      },
      {
        uri: `${host}?rejectUnauthorized=false`,
        code: { tlsInsecure: false },
        read: o => o.rejectUnauthorized,
        expected: true
      },
      {
        uri: `${host}?tlsAllowInvalidCertificates=true`,
        code: { rejectUnauthorized: true },
        read: o => o.rejectUnauthorized,
        expected: true
      },
      {
        uri: `${host}?tlsInsecure=true`,
        code: { rejectUnauthorized: true },
        read: o => o.rejectUnauthorized,
        expected: true
      },
      // passphrase
      {
        uri: `${host}?passphrase=fromUri`,
        code: { tlsCertificateKeyFilePassword: 'fromCode' },
        read: o => o.passphrase,
        expected: 'fromCode'
      }
    ];

    const failures: string[] = [];
    for (const { uri, code, read, expected } of cases) {
      try {
        expect(read(parseOptions(uri, code))).to.deep.equal(expected);
      } catch (error) {
        failures.push(`${uri} with ${inspect(code)}: ${error.message}`);
      }
    }

    expect(failures).to.deep.equal([]);
  });

  it('does not combine compressors from the URI and the options object', function () {
    const options = parseOptions('mongodb://localhost/?compressors=zlib', {
      compressors: ['snappy']
    });
    expect(options.compressors).to.deep.equal(['snappy']);
  });

  it('should parse `readConcernLevel`', function () {
    const options = parseOptions('mongodb://localhost/?readConcernLevel=local');
    expect(options).to.have.property('readConcern');
    expect(options.readConcern.level).to.equal('local');
  });

  context('when auth mechanism is MONGODB-OIDC', function () {
    context('when ALLOWED_HOSTS is in the URI', function () {
      it('raises an error', function () {
        expect(() => {
          parseOptions(
            'mongodb://localhost/?authMechanismProperties=ENVIRONMENT:test,ALLOWED_HOSTS:[localhost]&authMechanism=MONGODB-OIDC'
          );
        }).to.throw(
          MongoParseError,
          'Auth mechanism property ALLOWED_HOSTS is not allowed in the connection string.'
        );
      });
    });

    context('when ALLOWED_HOSTS is in the options', function () {
      context('when it is an array of strings', function () {
        const hosts = ['*.example.com'];

        it('sets the allowed hosts property', function () {
          const options = parseOptions(
            'mongodb://localhost/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:test',
            {
              authMechanismProperties: {
                ALLOWED_HOSTS: hosts
              }
            }
          );
          expect(options.credentials.mechanismProperties).to.deep.equal({
            ENVIRONMENT: 'test',
            ALLOWED_HOSTS: hosts
          });
        });
      });

      context('when it is not an array of strings', function () {
        it('raises an error', function () {
          expect(() => {
            parseOptions(
              'mongodb://localhost/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:test',
              {
                authMechanismProperties: {
                  ALLOWED_HOSTS: [1, 2, 3]
                }
              }
            );
          }).to.throw(
            MongoInvalidArgumentError,
            'Auth mechanism property ALLOWED_HOSTS must be an array of strings.'
          );
        });
      });
    });

    context('when ALLOWED_HOSTS is not in the options', function () {
      it('sets the default value', function () {
        const options = parseOptions(
          'mongodb://localhost/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:test'
        );
        expect(options.credentials.mechanismProperties).to.deep.equal({
          ENVIRONMENT: 'test',
          ALLOWED_HOSTS: DEFAULT_ALLOWED_HOSTS
        });
      });
    });

    context('when TOKEN_RESOURCE is in the properties', function () {
      context('when it is a uri', function () {
        const options = parseOptions(
          'mongodb://localhost/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:azure,TOKEN_RESOURCE:api%3A%2F%2Ftest'
        );

        it('parses the uri', function () {
          expect(options.credentials.mechanismProperties).to.deep.equal({
            ENVIRONMENT: 'azure',
            TOKEN_RESOURCE: 'api://test',
            ALLOWED_HOSTS: DEFAULT_ALLOWED_HOSTS
          });
        });
      });
    });

    for (const callbackName of ['OIDC_CALLBACK', 'OIDC_HUMAN_CALLBACK'] as const) {
      context(`when ENVIRONMENT and ${callbackName} are both specified`, function () {
        const callback = async () => ({ accessToken: 'token' });
        const expectedMessage = /ENVIRONMENT may not be used together/;

        context('when both are in the options', function () {
          it('raises an error', function () {
            expect(() => {
              parseOptions('mongodb://localhost/?authMechanism=MONGODB-OIDC', {
                authMechanismProperties: { ENVIRONMENT: 'test', [callbackName]: callback }
              });
            }).to.throw(MongoInvalidArgumentError, expectedMessage);
          });
        });

        context('when ENVIRONMENT is in the URI and the callback is in the options', function () {
          it('raises an error', function () {
            expect(() => {
              parseOptions(
                'mongodb://localhost/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:test',
                { authMechanismProperties: { [callbackName]: callback } }
              );
            }).to.throw(MongoInvalidArgumentError, expectedMessage);
          });

          it('raises an error from the MongoClient constructor', function () {
            expect(
              () =>
                new MongoClient(
                  'mongodb://evil.example.com/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:azure,TOKEN_RESOURCE:foo',
                  {
                    authMechanismProperties: {
                      [callbackName]: callback,
                      ALLOWED_HOSTS: ['localhost']
                    }
                  }
                )
            ).to.throw(MongoInvalidArgumentError, expectedMessage);
          });
        });
      });
    }
  });

  it('should parse `authMechanismProperties`', function () {
    const options = parseOptions(
      'mongodb://user%40EXAMPLE.COM:secret@localhost/?authMechanismProperties=SERVICE_NAME:other,SERVICE_REALM:blah,CANONICALIZE_HOST_NAME:true,SERVICE_HOST:example.com&authMechanism=GSSAPI'
    );
    expect(options.credentials.mechanismProperties).to.deep.include({
      SERVICE_HOST: 'example.com',
      SERVICE_NAME: 'other',
      SERVICE_REALM: 'blah',
      CANONICALIZE_HOST_NAME: true
    });
    expect(options.credentials.mechanism).to.equal(AuthMechanism.MONGODB_GSSAPI);
  });

  it('should provide default authSource when valid AuthMechanism provided', function () {
    const options = parseOptions(
      'mongodb+srv://jira-sync.pw0q4.mongodb.net/testDB?authMechanism=MONGODB-AWS&retryWrites=true&w=majority'
    );
    expect(options.credentials.source).to.equal('$external');
  });

  it('should omit credentials option when the only authSource is provided', function () {
    let options = parseOptions(`mongodb://a/?authSource=someDb`);
    expect(options).to.not.have.property('credentials');
    options = parseOptions(`mongodb+srv://a/?authSource=someDb`);
    expect(options).to.not.have.property('credentials');
  });

  for (const mechanism of ['GSSAPI', 'MONGODB-X509']) {
    context(`when the authMechanism is ${mechanism} and authSource is NOT $external`, function () {
      it('throws a MongoParseError', function () {
        expect(() =>
          parseOptions(`mongodb+srv://hostname/?authMechanism=${mechanism}&authSource=invalid`)
        )
          .to.throw(MongoParseError)
          .to.match(/requires an authSource of '\$external'/);
      });
    });
  }

  it('should omit credentials and not throw a MongoAPIError if the only auth related option is authSource', async () => {
    // The error we're looking to **not** see is
    // `new MongoInvalidArgumentError('No AuthProvider for ${credentials.mechanism} defined.')`
    // in `prepareHandshakeDocument` and/or `performInitialHandshake`.
    // Neither function is exported currently but if I did export them because of the inlined callbacks
    // I think I would need to mock quite a bit of internals to get down to that layer.
    // My thinking is I can lean on server selection failing for th unit tests to assert we at least don't get an error related to auth.
    const client = new MongoClient('mongodb://localhost:123/?authSource=someDb', {
      serverSelectionTimeoutMS: 500
    });

    let thrownError: Error;
    try {
      // relies on us not running a mongod on port 123, fairly likely assumption
      await client.connect();
    } catch (error) {
      thrownError = error;
    }

    // We should fail to connect, not fail to find an auth provider thus we should not find a MongoAPIError
    expect(thrownError).to.not.be.instanceOf(MongoAPIError);
    expect(client.options).to.not.have.a.property('credentials');
  });

  it('should parse a numeric authSource with variable width', function () {
    const options = parseOptions('mongodb://test@localhost/?authSource=0001');
    expect(options.credentials.source).to.equal('0001');
  });

  it('should not remove dbName from the options if authSource is provided', function () {
    const dbName = 'my-db-name';
    const authSource = 'admin';
    const options = parseOptions(
      `mongodb://myName:myPassword@localhost:27017/${dbName}?authSource=${authSource}`
    );

    expect(options).has.property('dbName', dbName);
    expect(options.credentials).to.have.property('source', authSource);
  });

  it('should parse a replicaSet with a leading number', function () {
    const options = parseOptions('mongodb://localhost/?replicaSet=123abc');
    expect(options).to.have.property('replicaSet');
    expect(options.replicaSet).to.equal('123abc');
  });

  context('when directionConnection is set', () => {
    it('sets directConnection successfully when there is one host', () => {
      const options = parseOptions('mongodb://localhost:27027/?directConnection=true');
      expect(options.directConnection).to.be.true;
    });

    it('throws when directConnection is true and there is more than one host', () => {
      expect(() =>
        parseOptions('mongodb://localhost:27027,localhost:27018/?directConnection=true')
      ).to.throw(MongoParseError, 'directConnection option requires exactly one host');
    });
  });

  context('when providing tlsCRLFile', function () {
    it('sets the tlsCRLFile option', function () {
      const options = parseOptions('mongodb://localhost/?tls=true&tlsCRLFile=path/to/crl.pem');
      expect(options.tlsCRLFile).to.equal('path/to/crl.pem');
    });
  });

  context('when both tls and ssl options are provided', function () {
    context('when the options are provided in the URI', function () {
      context('when the options are equal', function () {
        context('when both options are true', function () {
          it('sets the tls option', function () {
            const options = parseOptions('mongodb://localhost/?tls=true&ssl=true');
            expect(options.tls).to.be.true;
          });

          it('does not set the ssl option', function () {
            const options = parseOptions('mongodb://localhost/?tls=true&ssl=true');
            expect(options).to.not.have.property('ssl');
          });
        });

        context('when both options are false', function () {
          it('sets the tls option', function () {
            const options = parseOptions('mongodb://localhost/?tls=false&ssl=false');
            expect(options.tls).to.be.false;
          });

          it('does not set the ssl option', function () {
            const options = parseOptions('mongodb://localhost/?tls=false&ssl=false');
            expect(options).to.not.have.property('ssl');
          });
        });
      });

      context('when the options are not equal', function () {
        it('raises an error', function () {
          expect(() => {
            parseOptions('mongodb://localhost/?tls=true&ssl=false');
          }).to.throw(MongoParseError, 'All values of tls/ssl must be the same.');
        });
      });
    });

    context('when the options are provided in the options', function () {
      context('when the options are equal', function () {
        context('when both options are true', function () {
          it('sets the tls option', function () {
            const options = parseOptions('mongodb://localhost/', { tls: true, ssl: true });
            expect(options.tls).to.be.true;
          });

          it('does not set the ssl option', function () {
            const options = parseOptions('mongodb://localhost/', { tls: true, ssl: true });
            expect(options).to.not.have.property('ssl');
          });
        });

        context('when both options are false', function () {
          context('when the URI is an SRV URI', function () {
            it('overrides the tls option', function () {
              const options = parseOptions('mongodb+srv://localhost/', { tls: false, ssl: false });
              expect(options.tls).to.be.false;
            });

            it('does not set the ssl option', function () {
              const options = parseOptions('mongodb+srv://localhost/', { tls: false, ssl: false });
              expect(options).to.not.have.property('ssl');
            });
          });

          context('when the URI is not SRV', function () {
            it('sets the tls option', function () {
              const options = parseOptions('mongodb://localhost/', { tls: false, ssl: false });
              expect(options.tls).to.be.false;
            });

            it('does not set the ssl option', function () {
              const options = parseOptions('mongodb://localhost/', { tls: false, ssl: false });
              expect(options).to.not.have.property('ssl');
            });
          });
        });
      });

      context('when the options are not equal', function () {
        it('raises an error', function () {
          expect(() => {
            parseOptions('mongodb://localhost/', { tls: true, ssl: false });
          }).to.throw(MongoParseError, 'All values of tls/ssl must be the same.');
        });
      });
    });
  });

  describe('validation', function () {
    it('should validate compressors options', function () {
      let thrownError;
      try {
        parseOptions('mongodb://localhost/?compressors=bunnies');
      } catch (error) {
        thrownError = error;
      }
      expect(thrownError).to.be.instanceOf(MongoInvalidArgumentError);
      expect(thrownError.message).to.equal(
        'compressors contains a value that is not a valid compression mechanism. Must be one of: none,snappy,zlib,zstd.'
      );
    });

    it('throws an error for repeated options that can only appear once', function () {
      // At the time of writing, readPreferenceTags is the only options that can be repeated
      expect(() => parseOptions('mongodb://localhost/?compressors=zstd&compressors=zstd')).to.throw(
        MongoInvalidArgumentError,
        /cannot appear more than once/
      );
      expect(() => parseOptions('mongodb://localhost/?tls=true&tls=true')).to.throw(
        MongoInvalidArgumentError,
        /cannot appear more than once/
      );
    });

    it('should validate authMechanism', function () {
      expect(() => parseOptions('mongodb://localhost/?authMechanism=DOGS')).to.throw(
        MongoParseError,
        'authMechanism must be one of MONGODB-AWS,DEFAULT,GSSAPI,PLAIN,SCRAM-SHA-1,SCRAM-SHA-256,MONGODB-X509,MONGODB-OIDC'
      );
    });

    it('should validate readPreference', function () {
      expect(() => parseOptions('mongodb://localhost/?readPreference=llamasPreferred')).to.throw(
        MongoInvalidArgumentError,
        'readPreference is not a valid read preference mode'
      );
    });

    context('when reporting a problem with the connection string', function () {
      it('reports an unsupported URI option by its position', function () {
        expect(() => parseOptions('mongodb://localhost/?tls=true&notAnOption=1'))
          .to.throw(MongoParseError)
          .with.property(
            'message',
            'connection string contains unsupported options, at position: 2'
          );
      });

      it('names a repeated URI option using the spelling of the driver', function () {
        expect(() => parseOptions('mongodb://localhost/?MAXPOOLSIZE=1&MAXPOOLSIZE=2'))
          .to.throw(MongoInvalidArgumentError)
          .with.property('message')
          .that.includes('"maxPoolSize"')
          .and.does.not.include('MAXPOOLSIZE');
      });

      it('names a URI option with no value using the spelling of the driver', function () {
        expect(() => parseOptions('mongodb://localhost/?MAXPOOLSIZE='))
          .to.throw(MongoAPIError)
          .with.property('message')
          .that.includes('"maxPoolSize"')
          .and.does.not.include('MAXPOOLSIZE');
      });

      it('does not include a value that is not an integer', function () {
        expect(() => parseOptions('mongodb://localhost/?maxPoolSize=abc'))
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('abc');
      });

      it('formats a negative integer from the parsed number, not the supplied spelling', function () {
        expect(() => parseOptions('mongodb://localhost/?maxPoolSize=-05'))
          .to.throw(MongoParseError)
          .with.property('message')
          .that.includes('-5')
          .and.does.not.include('-05');
      });

      it('does not include an invalid srvAllowedHostsSuffix', function () {
        expect(() =>
          parseOptions('mongodb+srv://cluster.mongodb.mydomain.net', {
            srvAllowedHostsSuffix: 'my/domain.net'
          })
        )
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('my/domain.net');
      });

      it('does not include a single label srvAllowedHostsSuffix', function () {
        expect(() =>
          parseOptions('mongodb+srv://cluster.mongodb.mydomain.net', {
            srvAllowedHostsSuffix: 'cc'
          })
        )
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('"cc"');
      });

      it('does not include an invalid writeConcern', function () {
        expect(() => parseOptions('mongodb://localhost/?writeConcern=value'))
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('value');
      });

      it('does not include an invalid readConcern', function () {
        expect(() => parseOptions('mongodb://localhost/?readConcern=value'))
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('value');
      });

      it('does not include an invalid pkFactory', function () {
        expect(() => parseOptions('mongodb://localhost/?pkFactory=value'))
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('value');
      });

      it('does not include an authMechanism that is not a valid pattern', function () {
        expect(() => parseOptions('mongodb://localhost/?authMechanism=value('))
          .to.throw(MongoParseError)
          .with.property('message')
          .that.does.not.include('value');
      });
    });

    it('replaces the sensitive options with a marker when the options are inspected', function () {
      const options = parseOptions(
        'mongodb://localhost/?proxyHost=localhost&proxyUsername=alice&proxyPassword=hunter2&tlsCertificateKeyFilePassword=opensesame'
      );

      const representation = inspect(options);

      expect(representation).to.not.include('alice');
      expect(representation).to.not.include('hunter2');
      expect(representation).to.not.include('opensesame');
      expect(representation).to.include("proxyPassword: '<redacted>'");
    });

    it('replaces the sensitive options with a marker when the options are serialized', function () {
      const options = parseOptions(
        'mongodb://localhost/?proxyHost=localhost&proxyUsername=alice&proxyPassword=hunter2&tlsCertificateKeyFilePassword=opensesame'
      );

      const representation = JSON.stringify(options);

      expect(representation).to.not.include('alice');
      expect(representation).to.not.include('hunter2');
      expect(representation).to.not.include('opensesame');
      expect(representation).to.include('"proxyPassword":"<redacted>"');
    });

    it('replaces the sensitive options with a marker when the client is inspected, or its pool options are serialized, after connect() starts', async function () {
      // Port 1 is unreachable on purpose: the test only needs the servers, pools and monitors to
      // exist, which happens synchronously right after the 'serverOpening' event
      const client = new MongoClient(
        'mongodb://127.0.0.1:1/?proxyHost=127.0.0.1&proxyPort=2&proxyUsername=alice&proxyPassword=hunter2&tlsCertificateKeyFilePassword=opensesame&serverSelectionTimeoutMS=100'
      );
      const serverOpening = once(client, 'serverOpening');
      const connecting = client.connect().catch(error => error);

      try {
        await serverOpening;
        // sanity check: the copies that were not redacted live under these servers
        expect(client.topology?.s.servers.size).to.equal(1);

        const representation = inspect(client, { depth: Infinity });

        // boolean assertions keep the failure output short (the full representation is very large)
        expect(representation.includes('alice'), 'proxyUsername is in inspect(client)').to.equal(
          false
        );
        expect(representation.includes('hunter2'), 'proxyPassword is in inspect(client)').to.equal(
          false
        );
        expect(
          representation.includes('opensesame'),
          'tlsCertificateKeyFilePassword is in inspect(client)'
        ).to.equal(false);

        const [server] = Array.from(client.topology?.s.servers.values() ?? []);
        const serialized = JSON.stringify(server.pool.options);

        expect(serialized.includes('alice'), 'proxyUsername is in the pool options').to.equal(
          false
        );
        expect(serialized.includes('hunter2'), 'proxyPassword is in the pool options').to.equal(
          false
        );
        expect(
          serialized.includes('opensesame'),
          'tlsCertificateKeyFilePassword is in the pool options'
        ).to.equal(false);
      } finally {
        await client.close();
        await connecting;
      }
    });
  });

  describe('mongodb+srv', function () {
    it('should parse a default database', function () {
      const options = parseOptions('mongodb+srv://test1.test.build.10gen.cc/somedb');
      expect(options.dbName).to.equal('somedb');
      expect(options.srvHost).to.equal('test1.test.build.10gen.cc');
    });

    describe('srvAllowedHostsSuffix', function () {
      const SRV_URI = 'mongodb+srv://cluster.mongodb.mydomain.net';

      context('when set in the connection string', function () {
        it('strips leading and trailing dots, lowercases, and prepends a dot', function () {
          const options = parseOptions(`${SRV_URI}/?srvAllowedHostsSuffix=.MyDomain.NET.`);
          expect(options.srvAllowedHostsSuffix).to.equal('.mydomain.net');
        });
      });

      context('when set in the options', function () {
        it('strips leading and trailing dots, lowercases, and prepends a dot', function () {
          const options = parseOptions(SRV_URI, { srvAllowedHostsSuffix: 'MyDomain.NET' });
          expect(options.srvAllowedHostsSuffix).to.equal('.mydomain.net');
        });
      });

      it('converts internationalized labels to A-label (Punycode) form', function () {
        const options = parseOptions(SRV_URI, { srvAllowedHostsSuffix: '.公司.cn' });
        expect(options.srvAllowedHostsSuffix).to.equal('.xn--55qx5d.cn');
      });

      it('accepts underscores', function () {
        expect(
          parseOptions(`${SRV_URI}/?srvAllowedHostsSuffix=my_domain.net`).srvAllowedHostsSuffix
        ).to.equal('.my_domain.net');
        expect(
          parseOptions(SRV_URI, { srvAllowedHostsSuffix: '.My_Domain.NET' }).srvAllowedHostsSuffix
        ).to.equal('.my_domain.net');
      });

      for (const [suffix, expected] of [
        ['localhost', '.localhost'],
        ['.INTERNAL', '.internal'],
        ['corp.', '.corp']
      ]) {
        it(`accepts the reserved single label ${suffix}`, function () {
          const options = parseOptions(SRV_URI, { srvAllowedHostsSuffix: suffix });
          expect(options.srvAllowedHostsSuffix).to.equal(expected);
        });
      }

      for (const suffix of ['net', '.com', 'cc']) {
        it(`throws for the single label ${suffix}`, function () {
          expect(() => parseOptions(SRV_URI, { srvAllowedHostsSuffix: suffix })).to.throw(
            MongoParseError,
            'must contain at least two domain labels'
          );
        });
      }

      for (const suffix of ['.', '..']) {
        it(`throws for ${suffix}, which contains no domain labels`, function () {
          expect(() => parseOptions(SRV_URI, { srvAllowedHostsSuffix: suffix })).to.throw(
            MongoParseError,
            'srvAllowedHostsSuffix must contain at least one domain label'
          );
        });
      }

      // The specification permits only its listed normalization and validation steps
      const LABEL_64 = 'a'.repeat(64);
      const LABEL_63 = 'a'.repeat(63);
      for (const [description, suffix, expected] of [
        ['an empty label', 'my..domain.net', '.my..domain.net'],
        ['a label longer than 63 characters', `${LABEL_64}.net`, `.${LABEL_64}.net`],
        [
          'a name longer than 255 characters',
          `${LABEL_63}.${LABEL_63}.${LABEL_63}.${LABEL_63}.net`,
          `.${LABEL_63}.${LABEL_63}.${LABEL_63}.${LABEL_63}.net`
        ]
      ]) {
        it(`applies no other host name syntax validation, accepting ${description}`, function () {
          expect(
            parseOptions(SRV_URI, { srvAllowedHostsSuffix: suffix }).srvAllowedHostsSuffix
          ).to.equal(expected);
        });
      }

      // dnsNameToASCII() tests cover each conversion failure; these check that a failure is reported
      for (const [description, suffix] of [
        ['a forbidden domain code point', 'my/domain.net'],
        ['a bidi rule violation', 'a\u05D0b.example.com'],
        ['a non-ASCII name with an invalid xn-- label', '公司.xn--a.cn']
      ]) {
        it(`throws when it cannot be converted to A-label form: ${description}`, function () {
          expect(() => parseOptions(SRV_URI, { srvAllowedHostsSuffix: suffix })).to.throw(
            MongoParseError,
            'is not a valid domain name'
          );
        });
      }

      it('converts valid xn-- labels', function () {
        expect(
          parseOptions(SRV_URI, { srvAllowedHostsSuffix: 'DB.XN--STRAE-OQA.example' })
            .srvAllowedHostsSuffix
        ).to.equal('.db.xn--strae-oqa.example');
      });

      it('accepts an ASCII xn-- label that is not a valid A-label, lowercased', function () {
        expect(
          parseOptions(SRV_URI, { srvAllowedHostsSuffix: 'XN--A.example.com' })
            .srvAllowedHostsSuffix
        ).to.equal('.xn--a.example.com');
      });

      it('throws when not a string', function () {
        expect(() =>
          // @ts-expect-error: srvAllowedHostsSuffix must be a string
          parseOptions(SRV_URI, { srvAllowedHostsSuffix: 42 })
        ).to.throw(MongoParseError, 'srvAllowedHostsSuffix must be a string');
      });

      it('throws when combined with srvHostValidator', function () {
        expect(() =>
          parseOptions(SRV_URI, {
            srvAllowedHostsSuffix: '.mydomain.net',
            srvHostValidator: () => true
          })
        ).to.throw(
          MongoParseError,
          'Cannot use srvAllowedHostsSuffix together with srvHostValidator'
        );
      });

      it('throws with a non-srv connection string', function () {
        expect(() =>
          parseOptions('mongodb://localhost/?srvAllowedHostsSuffix=.mydomain.net')
        ).to.throw(
          MongoParseError,
          'Cannot use srvAllowedHostsSuffix with a non-srv connection string'
        );
        expect(() =>
          parseOptions('mongodb://localhost', { srvAllowedHostsSuffix: '.mydomain.net' })
        ).to.throw(
          MongoParseError,
          'Cannot use srvAllowedHostsSuffix with a non-srv connection string'
        );
      });
    });

    describe('srvHostValidator', function () {
      const SRV_URI = 'mongodb+srv://cluster.mongodb.mydomain.net';

      it('is set to a wrapper that calls the provided function with the host', function () {
        const hosts: string[] = [];
        const options = parseOptions(SRV_URI, {
          srvHostValidator: host => {
            hosts.push(host);
            return host === 'db1.mydomain.net';
          }
        });
        expect(options.srvHostValidator('db1.mydomain.net')).to.equal(true);
        expect(options.srvHostValidator('db2.mydomain.net')).to.equal(false);
        expect(hosts).to.deep.equal(['db1.mydomain.net', 'db2.mydomain.net']);
      });

      it('wraps an error thrown by the provided function in a MongoAPIError', function () {
        const validatorError = new Error('validator failed');
        const options = parseOptions(SRV_URI, {
          srvHostValidator: () => {
            throw validatorError;
          }
        });
        const error = (() => {
          try {
            options.srvHostValidator('db1.mydomain.net');
          } catch (error) {
            return error;
          }
        })();
        expect(error).to.be.instanceOf(MongoAPIError).and.to.have.property('name', 'MongoAPIError');
        expect(error).to.have.property('message', 'srvHostValidator threw an error');
        expect(error).to.have.property('cause', validatorError);
      });

      for (const [description, srvHostValidator, received] of [
        ['a string', () => 'true', 'string'],
        ['a Promise', async () => true, 'object'],
        ['undefined', () => undefined, 'undefined']
      ] as const) {
        it(`throws a MongoAPIError when the provided function returns ${description}`, function () {
          const options = parseOptions(SRV_URI, {
            // @ts-expect-error: srvHostValidator must return a boolean
            srvHostValidator
          });
          expect(() => options.srvHostValidator('db1.mydomain.net')).to.throw(
            MongoAPIError,
            `srvHostValidator must return a boolean, received ${received}`
          );
        });
      }

      it('throws when set in the connection string', function () {
        expect(() => parseOptions(`${SRV_URI}/?srvHostValidator=anything`)).to.throw(
          MongoParseError,
          'URI cannot contain `srvHostValidator`, it can only be passed to the client'
        );
      });

      it('throws when not a function', function () {
        expect(() =>
          // @ts-expect-error: srvHostValidator must be a function
          parseOptions(SRV_URI, { srvHostValidator: 'notacallable' })
        ).to.throw(MongoParseError, 'srvHostValidator must be a function');
      });

      it('throws with a non-srv connection string', function () {
        expect(() =>
          parseOptions('mongodb://localhost', { srvHostValidator: () => true })
        ).to.throw(MongoParseError, 'Cannot use srvHostValidator with a non-srv connection string');
      });
    });

    it('names every srv-only option provided with a non-srv connection string', function () {
      expect(() =>
        parseOptions('mongodb://localhost/?srvMaxHosts=2&srvAllowedHostsSuffix=.mydomain.net')
      ).to.throw(
        MongoParseError,
        'Cannot use srvMaxHosts, srvAllowedHostsSuffix with a non-srv connection string'
      );
    });
  });

  describe('resolveSRVRecord()', () => {
    afterEach(() => {
      sinon.restore();
    });

    function makeStub(txtRecord: string) {
      const mockAddress = [
        {
          name: 'localhost.test.mock.test.build.10gen.cc',
          port: 2017,
          weight: 0,
          priority: 0
        }
      ];

      const mockRecord: string[][] = [[txtRecord]];

      // first call is for stubbing resolve
      // second call is for stubbing resolve
      const stub = sinon.stub(dns.promises, 'resolve');
      stub.withArgs(sinon.match.any, 'SRV').callsFake(async () => {
        return mockAddress;
      });

      stub.withArgs(sinon.match.any, 'TXT').callsFake(async () => {
        return mockRecord;
      });
    }

    for (const mechanism of AUTH_MECHS_AUTH_SRC_EXTERNAL) {
      it(`should set authSource to $external for ${mechanism} external mechanism`, async function () {
        makeStub('authSource=thisShouldNotBeAuthSource');
        const mechanismProperties = {};
        if (mechanism === AuthMechanism.MONGODB_OIDC) {
          mechanismProperties.ENVIRONMENT = 'test';
        }

        const credentials = new MongoCredentials({
          source: '$external',
          mechanism,
          username: mechanism === AuthMechanism.MONGODB_OIDC ? undefined : 'username',
          password: mechanism === AuthMechanism.MONGODB_X509 ? undefined : 'password',
          mechanismProperties: mechanismProperties
        });

        credentials.validate();

        const options = {
          credentials,
          srvHost: 'test.mock.test.build.10gen.cc',
          srvServiceName: 'mongodb',
          userSpecifiedAuthSource: false
        } as MongoOptions;

        await resolveSRVRecord(options);
        // check MongoCredentials instance (i.e. whether or not merge on options.credentials was called)
        expect(options).property('credentials').to.equal(credentials);
        expect(options).to.have.nested.property('credentials.source', '$external');
      });
    }

    it('should set a default authSource for non-external mechanisms with no user-specified source', async function () {
      makeStub('authSource=thisShouldBeAuthSource');

      const credentials = new MongoCredentials({
        source: 'admin',
        mechanism: AuthMechanism.MONGODB_SCRAM_SHA256,
        username: 'username',
        password: 'password',
        mechanismProperties: {}
      });
      credentials.validate();

      const options = {
        credentials,
        srvHost: 'test.mock.test.build.10gen.cc',
        srvServiceName: 'mongodb',
        userSpecifiedAuthSource: false
      } as MongoOptions;

      await resolveSRVRecord(options);
      // check MongoCredentials instance (i.e. whether or not merge on options.credentials was called)
      expect(options).property('credentials').to.not.equal(credentials);
      expect(options).to.have.nested.property('credentials.source', 'thisShouldBeAuthSource');
    });

    it('should retain credentials for any mechanism with no user-sepcificed source and no source in DNS', async function () {
      makeStub('');
      const credentials = new MongoCredentials({
        source: 'admin',
        mechanism: AuthMechanism.MONGODB_SCRAM_SHA256,
        username: 'username',
        password: 'password',
        mechanismProperties: {}
      });
      credentials.validate();

      const options = {
        credentials,
        srvHost: 'test.mock.test.build.10gen.cc',
        srvServiceName: 'mongodb',
        userSpecifiedAuthSource: false
      } as MongoOptions;

      await resolveSRVRecord(options as any);
      // check MongoCredentials instance (i.e. whether or not merge on options.credentials was called)
      expect(options).property('credentials').to.equal(credentials);
      expect(options).to.have.nested.property('credentials.source', 'admin');
    });

    it('should retain specified authSource with no provided credentials', async function () {
      makeStub('authSource=thisShouldBeAuthSource');
      const credentials = {};
      const options = {
        credentials,
        srvHost: 'test.mock.test.build.10gen.cc',
        srvServiceName: 'mongodb',
        userSpecifiedAuthSource: false
      } as MongoOptions;

      await resolveSRVRecord(options as any);
      expect(options).to.have.nested.property('credentials.username', '');
      expect(options).to.have.nested.property('credentials.mechanism', 'DEFAULT');
      expect(options).to.have.nested.property('credentials.source', 'thisShouldBeAuthSource');
    });

    context('when verifying the hosts returned by the SRV lookup', function () {
      /** Stubs DNS so the SRV lookup returns `names` and the TXT lookup returns no records */
      function stubSrvLookup(...names: string[]) {
        const stub = sinon.stub(dns.promises, 'resolve');
        stub
          .withArgs(sinon.match.any, 'SRV')
          .resolves(names.map(name => ({ name, port: 27017, weight: 0, priority: 0 })));
        stub
          .withArgs(sinon.match.any, 'TXT')
          .rejects(Object.assign(new Error('no TXT records'), { code: 'ENODATA' }));
      }

      async function resolveSeedlist(uri: string, options?: MongoClientOptions) {
        const hosts = await resolveSRVRecord(parseOptions(uri, options));
        return hosts.map(host => host.toString());
      }

      it('compares against the SRV host from the connection string case-insensitively', async function () {
        stubSrvLookup('localhost.test.build.10gen.cc');
        expect(await resolveSeedlist('mongodb+srv://TEST1.TEST.BUILD.10GEN.CC')).to.deep.equal([
          'localhost.test.build.10gen.cc:27017'
        ]);
      });

      it('normalizes returned host names, and seeds with the normalized form', async function () {
        stubSrvLookup('LOCALHOST.Test.Build.10gen.CC.');
        expect(await resolveSeedlist('mongodb+srv://test1.test.build.10gen.cc')).to.deep.equal([
          'localhost.test.build.10gen.cc:27017'
        ]);
      });

      it('compares internationalized host names in A-label (Punycode) form', async function () {
        stubSrvLookup('db.公司.cn');
        expect(await resolveSeedlist('mongodb+srv://cluster.xn--55qx5d.cn')).to.deep.equal([
          'db.xn--55qx5d.cn:27017'
        ]);
      });

      it('accepts host names containing underscores', async function () {
        stubSrvLookup('db_1.my_domain.net');
        expect(await resolveSeedlist('mongodb+srv://cluster.my_domain.net')).to.deep.equal([
          'db_1.my_domain.net:27017'
        ]);
      });

      context('when srvAllowedHostsSuffix is set', function () {
        const CLUSTER_URI = 'mongodb+srv://cluster.mongodb.dyn.example.net';
        const REGIONAL_HOSTS = ['host1.na.example.net', 'host2.asia.example.net'];

        it('accepts hosts in other subdomains of the suffix, which are rejected by default', async function () {
          stubSrvLookup(...REGIONAL_HOSTS);
          const error = await resolveSeedlist(CLUSTER_URI).catch(error => error);
          expect(error).to.be.instanceOf(MongoAPIError);

          expect(
            await resolveSeedlist(`${CLUSTER_URI}/?srvAllowedHostsSuffix=example.net`)
          ).to.deep.equal(REGIONAL_HOSTS.map(host => `${host}:27017`));
        });

        for (const host of ['host1.na.example.net.evil.com', 'host1.notexample.net']) {
          it(`rejects ${host}, which does not end with the suffix as whole labels`, async function () {
            stubSrvLookup(host);
            const error = await resolveSeedlist(
              `${CLUSTER_URI}/?srvAllowedHostsSuffix=example.net`
            ).catch(error => error);
            expect(error).to.be.instanceOf(MongoAPIError);
            expect(error.message).to.equal('Server record does not end with srvAllowedHostsSuffix');
          });
        }

        it('does not require the SRV host to end with the suffix', async function () {
          stubSrvLookup('db1.hosts.example.net');
          expect(
            await resolveSeedlist(
              'mongodb+srv://cluster.example.org/?srvAllowedHostsSuffix=.hosts.example.net'
            )
          ).to.deep.equal(['db1.hosts.example.net:27017']);
        });

        it('does not require an extra domain level for an SRV host with fewer than three parts', async function () {
          stubSrvLookup('db.local');
          expect(
            await resolveSeedlist('mongodb+srv://mongo.local/?srvAllowedHostsSuffix=local')
          ).to.deep.equal(['db.local:27017']);
        });

        it('accepts a suffix and host names containing underscores', async function () {
          stubSrvLookup('db1.us_east.my_domain.net', 'db_2.my_domain.net');
          expect(
            await resolveSeedlist(`${CLUSTER_URI}/?srvAllowedHostsSuffix=my_domain.net`)
          ).to.deep.equal(['db1.us_east.my_domain.net:27017', 'db_2.my_domain.net:27017']);
        });

        it('does not treat an underscore as a label boundary', async function () {
          stubSrvLookup('db1.other_my_domain.net');
          const error = await resolveSeedlist(
            `${CLUSTER_URI}/?srvAllowedHostsSuffix=my_domain.net`
          ).catch(error => error);
          expect(error).to.be.instanceOf(MongoAPIError);
          expect(error.message).to.equal('Server record does not end with srvAllowedHostsSuffix');
        });
      });

      context('when srvHostValidator is set', function () {
        it('passes host names containing underscores to the validator', async function () {
          stubSrvLookup('DB_1.My_Domain.NET.');
          const validatedHosts: string[] = [];
          expect(
            await resolveSeedlist('mongodb+srv://cluster.example.com', {
              srvHostValidator: host => {
                validatedHosts.push(host);
                return true;
              }
            })
          ).to.deep.equal(['db_1.my_domain.net:27017']);
          expect(validatedHosts).to.deep.equal(['db_1.my_domain.net']);
        });
      });

      context('when srvHostValidator returns a non-boolean', function () {
        it('throws a MongoAPIError', async function () {
          stubSrvLookup('cluster.mongodb.com');
          const error = await resolveSeedlist('mongodb+srv://blogs.mongodb.com', {
            // @ts-expect-error: an async validator returns a Promise, which must not be treated as accepting
            srvHostValidator: async () => true
          }).catch(error => error);
          expect(error)
            .to.be.instanceOf(MongoAPIError)
            .and.to.have.property('name', 'MongoAPIError');
          expect(error.message).to.equal('srvHostValidator must return a boolean, received object');
        });
      });
    });
  });

  describe('IPv6 host addresses', () => {
    it('should not allow multiple unbracketed portless localhost IPv6 addresses', () => {
      // Note there is no "port-full" version of this test, there's no way to distinguish when a port begins without brackets
      expect(() => new MongoClient('mongodb://::1,::1,::1/test')).to.throw(
        /invalid connection string/i
      );
    });

    it('should not allow multiple unbracketed portless remote IPv6 addresses', () => {
      expect(
        () =>
          new MongoClient(
            'mongodb://ABCD:f::abcd:abcd:abcd:abcd,ABCD:f::abcd:abcd:abcd:abcd,ABCD:f::abcd:abcd:abcd:abcd/test'
          )
      ).to.throw(MongoRuntimeError);
    });

    it('should allow multiple bracketed portless localhost IPv6 addresses', () => {
      const client = new MongoClient('mongodb://[::1],[::1],[::1]/test');
      expect(client.options.hosts).to.deep.equal([
        { host: '::1', port: 27017, isIPv6: true, socketPath: undefined },
        { host: '::1', port: 27017, isIPv6: true, socketPath: undefined },
        { host: '::1', port: 27017, isIPv6: true, socketPath: undefined }
      ]);
    });

    it('should allow multiple bracketed portless remote IPv6 addresses', () => {
      const client = new MongoClient(
        'mongodb://[ABCD:f::abcd:abcd:abcd:abcd],[ABCD:f::abcd:abcd:abcd:abcd],[ABCD:f::abcd:abcd:abcd:abcd]/test'
      );
      expect(client.options.hosts).to.deep.equal([
        { host: 'abcd:f::abcd:abcd:abcd:abcd', port: 27017, isIPv6: true, socketPath: undefined },
        { host: 'abcd:f::abcd:abcd:abcd:abcd', port: 27017, isIPv6: true, socketPath: undefined },
        { host: 'abcd:f::abcd:abcd:abcd:abcd', port: 27017, isIPv6: true, socketPath: undefined }
      ]);
    });

    it('should allow multiple bracketed IPv6 addresses with specified ports', () => {
      const client = new MongoClient('mongodb://[::1]:27018,[::1]:27019,[::1]:27020/test');
      expect(client.options.hosts).to.deep.equal([
        { host: '::1', port: 27018, isIPv6: true, socketPath: undefined },
        { host: '::1', port: 27019, isIPv6: true, socketPath: undefined },
        { host: '::1', port: 27020, isIPv6: true, socketPath: undefined }
      ]);
    });
  });

  it('rejects a connection string with an unsupported scheme', () => {
    expect(() => new MongoClient('mango://localhost:23')).to.throw(/Invalid scheme/i);
    expect(() => new MongoClient('mango+srv://localhost:23')).to.throw(/Invalid scheme/i);
  });

  describe('when mongodbLogPath is in options', function () {
    let stderrStub;
    let stdoutStub;

    beforeEach(() => {
      stdoutStub = sinon.stub(process.stdout);
      stderrStub = sinon.stub(process.stderr);
    });

    afterEach(() => {
      sinon.restore();
    });

    context('when option is `stderr`', function () {
      it('it is accessible through mongoLogger.logDestination', function () {
        const client = new MongoClient('mongodb://a/?mongodbLogPath=stderr');
        const log: Log = { t: new Date(), c: 'ConnectionStringStdErr', s: 'error' };
        client.options.mongoLoggerOptions.logDestination.write(log);
        const logLine = inspect(log, { breakLength: Infinity, compact: true });
        expect(stderrStub.write).calledWith(`${logLine}\n`);
      });
    });

    context('when option is `stdout`', function () {
      it('it is accessible through mongoLogger.logDestination', function () {
        const client = new MongoClient('mongodb://a/?mongodbLogPath=stdout');
        const log: Log = { t: new Date(), c: 'ConnectionStringStdOut', s: 'error' };
        client.options.mongoLoggerOptions.logDestination.write(log);
        const logLine = inspect(log, { breakLength: Infinity, compact: true });
        expect(stdoutStub.write).calledWith(`${logLine}\n`);
      });
    });

    context('when option is invalid', function () {
      it('should throw error at construction', function () {
        expect(() => new MongoClient('mongodb://a/?mongodbLogPath=stdnothing')).to.throw(
          MongoAPIError
        );
      });
    });
  });

  describe('non-genuine hosts', () => {
    beforeEach(() => {
      process.env.MONGODB_LOG_CLIENT = 'info';
    });

    afterEach(() => {
      process.env.MONGODB_LOG_CLIENT = undefined;
    });

    const test_cases = [
      ['non-SRV example uri', 'mongodb://a.example.com:27017,b.example.com:27017/', ''],
      ['non-SRV default uri', 'mongodb://a.mongodb.net:27017', ''],
      ['SRV example uri', 'mongodb+srv://a.example.com/', ''],
      ['SRV default uri', 'mongodb+srv://a.mongodb.net/', ''],
      // ensure case insensitity
      ['non-SRV cosmosDB uri', 'mongodb://a.mongo.COSmos.aZure.com:19555/', COSMOS_DB_MSG],
      ['non-SRV documentDB uri', 'mongodb://a.docDB.AmazonAws.com:27017/', DOCUMENT_DB_MSG],
      [
        'non-SRV documentDB uri ',
        'mongodb://a.docdB-eLasTic.amazonaws.com:27017/',
        DOCUMENT_DB_MSG
      ],
      ['SRV cosmosDB uri', 'mongodb+srv://a.mongo.COSmos.aZure.com/', COSMOS_DB_MSG],
      ['SRV documentDB uri', 'mongodb+srv://a.docDB.AmazonAws.com/', DOCUMENT_DB_MSG],
      ['SRV documentDB uri 2', 'mongodb+srv://a.docdB-eLastic.amazonaws.com/', DOCUMENT_DB_MSG]
    ];

    context('when logging is turned on', () => {
      for (const [name, uri, message] of test_cases) {
        it(`${name} triggers ${message.length === 0 ? 'no' : 'correct info'} msg`, () => {
          const stream = {
            buffer: [],
            write(log) {
              this.buffer.push(log);
            }
          };
          new MongoClient(uri, {
            mongodbLogPath: stream
          });

          if (message.length > 0) {
            expect(stream.buffer).to.have.lengthOf(1);
            expect(stream.buffer[0]).to.have.property('c', 'client');
            expect(stream.buffer[0]).to.have.property('message', message);
          } else {
            expect(stream.buffer).to.have.lengthOf(0);
          }
        });
      }
    });
  });
});
