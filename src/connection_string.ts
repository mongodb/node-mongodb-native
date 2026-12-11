import * as dns from 'dns';
import ConnectionString from 'mongodb-connection-string-url';
import * as process from 'process';
import { URLSearchParams } from 'url';

import type { Document } from './bson';
import { MongoCredentials, type MongoCredentialsOptions } from './cmap/auth/mongo_credentials';
import { AUTH_MECHS_AUTH_SRC_EXTERNAL, AuthMechanism } from './cmap/auth/providers';
import { Compressor, type CompressorName } from './cmap/wire_protocol/compression';
import { Encrypter } from './encrypter';
import { MongoAPIError, MongoInvalidArgumentError, MongoParseError } from './error';
import {
  MongoClient,
  type MongoClientOptions,
  type MongoOptions,
  type PkFactory,
  type ServerApi,
  ServerApiVersion
} from './mongo_client';
import { MongoLoggableComponent, MongoLogger, SeverityLevel } from './mongo_logger';
import { ReadConcern, type ReadConcernLevel } from './read_concern';
import {
  ReadPreference,
  type ReadPreferenceMode,
  type ReadPreferenceOptions
} from './read_preference';
import { resolveRuntimeAdapters } from './runtime_adapters';
import { ServerMonitoringMode } from './sdam/monitor';
import type { TagSet } from './sdam/server_description';
import {
  CaseInsensitiveMap,
  DEFAULT_PK_FACTORY,
  dnsNameToASCII,
  emitWarning,
  HostAddress,
  isRecord,
  normalizeDnsName,
  parseInteger,
  setDifference,
  squashError,
  verifySrvHost
} from './utils';
import { type W, WriteConcern, type WriteConcernSettings } from './write_concern';

const VALID_TXT_RECORDS = ['authSource', 'replicaSet', 'loadBalanced'];

/** Options that only apply to SRV resolution, and so are invalid with a non-SRV connection string */
const SRV_ONLY_OPTIONS = [
  'srvMaxHosts',
  'srvServiceName',
  'srvAllowedHostsSuffix',
  'srvHostValidator'
] as const;

/** Single labels that srvAllowedHostsSuffix may be, as they are reserved for private or special use */
const VALID_SINGLE_LABEL_SUFFIXES = new Set([
  // RFC 6761 special use names
  'test',
  'localhost',
  'invalid',
  'example',
  // RFC 6762 multicast DNS
  'local',
  // Reserved by ICANN for private use
  'internal',
  // Not officially reserved by ICANN, but commonly used privately
  'corp',
  'home',
  'mail'
]);

const LB_SINGLE_HOST_ERROR = 'loadBalanced option only supported with a single host in the URI';
const LB_REPLICA_SET_ERROR = 'loadBalanced option not supported with a replicaSet option';
const LB_DIRECT_CONNECTION_ERROR =
  'loadBalanced option not supported when directConnection is provided';

function retryDNSTimeoutFor(rrtype: 'SRV'): (lookupAddress: string) => Promise<dns.SrvRecord[]>;
function retryDNSTimeoutFor(rrtype: 'TXT'): (lookupAddress: string) => Promise<string[][]>;
function retryDNSTimeoutFor(
  rrtype: 'SRV' | 'TXT'
): (lookupAddress: string) => Promise<dns.SrvRecord[] | string[][]> {
  const resolve =
    rrtype === 'SRV'
      ? (address: string) => dns.promises.resolve(address, 'SRV')
      : (address: string) => dns.promises.resolve(address, 'TXT');
  return async function dnsReqRetryTimeout(lookupAddress: string) {
    try {
      return await resolve(lookupAddress);
    } catch (firstDNSError) {
      if (firstDNSError.code === dns.TIMEOUT) {
        return await resolve(lookupAddress);
      } else {
        throw firstDNSError;
      }
    }
  };
}

const resolveSrv = retryDNSTimeoutFor('SRV');
const resolveTxt = retryDNSTimeoutFor('TXT');

/**
 * Lookup a `mongodb+srv` connection string, combine the parts and reparse it as a normal
 * connection string.
 *
 * @param uri - The connection string to parse
 * @param options - Optional user provided connection string options
 * @throws MongoAPIError if the SRV lookup returns no hosts, or a returned host fails verification
 * @throws MongoParseError if the TXT record is invalid, or conflicts with the provided options
 * @throws Error the error from the DNS lookup, if it fails
 */
export async function resolveSRVRecord(options: MongoOptions): Promise<HostAddress[]> {
  if (typeof options.srvHost !== 'string') {
    throw new MongoAPIError('Option "srvHost" must not be empty');
  }

  // Asynchronously start TXT resolution so that we do not have to wait until
  // the SRV record is resolved before starting a second DNS query.
  const lookupAddress = options.srvHost;
  const txtResolutionPromise = resolveTxt(lookupAddress);

  txtResolutionPromise.then(undefined, squashError); // rejections will be handled later

  const hostname = `_${options.srvServiceName}._tcp.${lookupAddress}`;
  // Resolve the SRV record and use the result as the list of hosts to connect to.
  const addresses = await resolveSrv(hostname);

  if (addresses.length === 0) {
    throw new MongoAPIError('No addresses found at host');
  }

  const hostAddresses = addresses.map(({ name, port }) => {
    const host = normalizeDnsName(name);
    verifySrvHost(host, lookupAddress, options);
    return HostAddress.fromString(`${host}:${port ?? 27017}`);
  });

  validateLoadBalancedOptions(hostAddresses, options, true);

  // Use the result of resolving the TXT record and add options from there if they exist.
  let record;
  try {
    record = await txtResolutionPromise;
  } catch (error) {
    if (error.code !== 'ENODATA' && error.code !== 'ENOTFOUND') {
      throw error;
    }
    return hostAddresses;
  }

  if (record.length > 1) {
    throw new MongoParseError('Multiple text records not allowed');
  }

  const txtRecordOptions = new URLSearchParams(record[0].join(''));
  const txtRecordOptionKeys = [...txtRecordOptions.keys()];
  if (txtRecordOptionKeys.some(key => !VALID_TXT_RECORDS.includes(key))) {
    throw new MongoParseError(`Text record may only set any of: ${VALID_TXT_RECORDS.join(', ')}`);
  }

  if (VALID_TXT_RECORDS.some(option => txtRecordOptions.get(option) === '')) {
    throw new MongoParseError('Cannot have empty URI params in DNS TXT Record');
  }

  const source = txtRecordOptions.get('authSource') ?? undefined;
  const replicaSet = txtRecordOptions.get('replicaSet') ?? undefined;
  const loadBalanced = txtRecordOptions.get('loadBalanced') ?? undefined;

  if (
    !options.userSpecifiedAuthSource &&
    source &&
    options.credentials &&
    !AUTH_MECHS_AUTH_SRC_EXTERNAL.has(options.credentials.mechanism)
  ) {
    options.credentials = MongoCredentials.merge(options.credentials, { source });
  }

  if (!options.userSpecifiedReplicaSet && replicaSet) {
    options.replicaSet = replicaSet;
  }

  if (loadBalanced === 'true') {
    options.loadBalanced = true;
  }

  if (options.replicaSet && options.srvMaxHosts > 0) {
    throw new MongoParseError('Cannot combine replicaSet option with srvMaxHosts');
  }

  validateLoadBalancedOptions(hostAddresses, options, true);

  return hostAddresses;
}

/**
 * Checks if TLS options are valid
 *
 * @param allOptions - All options provided by user or included in default options map
 * @throws MongoAPIError if TLS options are invalid
 */
function checkTLSOptions(allOptions: CaseInsensitiveMap): void {
  if (!allOptions) return;
  const check = (a: string, b: string) => {
    if (allOptions.has(a) && allOptions.has(b)) {
      throw new MongoAPIError(`The '${a}' option cannot be used with the '${b}' option`);
    }
  };
  check('tlsInsecure', 'tlsAllowInvalidCertificates');
  check('tlsInsecure', 'tlsAllowInvalidHostnames');
}
// Move to config.ts
function getBooleanFromOptions(name: string, value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  switch (value) {
    case 'true':
      return true;
    case 'false':
      return false;
    default:
      throw new MongoParseError(`${name} must be either "true" or "false"`);
  }
}

function getIntFromOptions(name: string, value: unknown): number {
  const parsedInt = parseInteger(value);
  if (parsedInt != null) {
    return parsedInt;
  }
  throw new MongoParseError(`Expected ${name} to be stringified int value`);
}

function getUIntFromOptions(name: string, value: unknown): number {
  const parsedValue = getIntFromOptions(name, value);
  if (parsedValue < 0) {
    throw new MongoParseError(`${name} can only be a positive int value, got: ${parsedValue}`);
  }
  return parsedValue;
}

function* entriesFromString(value: string): Generator<[string, string]> {
  if (value === '') {
    return;
  }
  const keyValuePairs = value.split(',');
  for (const keyValue of keyValuePairs) {
    const [key, value] = keyValue.split(/:(.*)/);
    if (value == null) {
      throw new MongoParseError('Cannot have undefined values in key value pairs');
    }

    yield [key, value];
  }
}

export function parseOptions(
  uri: string,
  mongoClient: MongoClient | MongoClientOptions | undefined = undefined,
  options: MongoClientOptions = {}
): MongoOptions {
  if (mongoClient != null && !(mongoClient instanceof MongoClient)) {
    options = mongoClient;
    mongoClient = undefined;
  }

  // validate BSONOptions
  if (options.useBigInt64 && typeof options.promoteLongs === 'boolean' && !options.promoteLongs) {
    throw new MongoAPIError('Must request either bigint or Long for int64 deserialization');
  }

  if (options.useBigInt64 && typeof options.promoteValues === 'boolean' && !options.promoteValues) {
    throw new MongoAPIError('Must request either bigint or Long for int64 deserialization');
  }

  let url: ConnectionString;
  try {
    url = new ConnectionString(uri);
  } catch (error) {
    // TODO(NODE-8016): remove this guard once mongodb-connection-string-url no longer includes the username in this error
    if (error.message?.startsWith('Username contains unescaped characters')) {
      throw new MongoParseError('Username contains unescaped characters');
    }
    throw error;
  }
  const { hosts, isSRV } = url;

  const mongoOptions = Object.create(null);

  mongoOptions.hosts = isSRV ? [] : hosts.map(HostAddress.fromString);

  const urlOptions = new CaseInsensitiveMap<unknown[]>();

  if (url.pathname !== '/' && url.pathname !== '') {
    const dbName = decodeURIComponent(
      url.pathname[0] === '/' ? url.pathname.slice(1) : url.pathname
    );
    if (dbName) {
      urlOptions.set('dbName', [dbName]);
    }
  }

  if (url.username !== '') {
    const auth: Document = {
      username: decodeURIComponent(url.username)
    };

    if (typeof url.password === 'string') {
      auth.password = decodeURIComponent(url.password);
    }

    urlOptions.set('auth', [auth]);
  }

  const supportedKeys = new Set(Object.keys(OPTIONS).map(s => s.toLowerCase()));

  // An unknown key may contain text intended as a credential, so only its position is reported
  const unsupportedPositions = Array.from(url.searchParams.keys()).flatMap((key, index) =>
    supportedKeys.has(key.toLowerCase()) ? [] : [index + 1]
  );
  if (unsupportedPositions.length !== 0) {
    throw new MongoParseError(
      `connection string contains unsupported options, at position: ${unsupportedPositions.join(', ')}`
    );
  }

  for (const key of url.searchParams.keys()) {
    const values = url.searchParams.getAll(key);
    // The name comes from the driver's own list, never from the connection string
    const name = Object.keys(OPTIONS).find(option => option.toLowerCase() === key.toLowerCase());

    const isReadPreferenceTags = /readPreferenceTags/i.test(key);

    if (!isReadPreferenceTags && values.length > 1) {
      throw new MongoInvalidArgumentError(
        `URI option "${name}" cannot appear more than once in the connection string`
      );
    }

    if (!isReadPreferenceTags && values.includes('') && !isIgnoredOption(key)) {
      throw new MongoAPIError(`URI option "${name}" cannot be specified with no value`);
    }

    if (!urlOptions.has(key)) {
      urlOptions.set(key, values);
    }
  }

  const objectOptions = new CaseInsensitiveMap<unknown>(
    Object.entries(options).filter(([, v]) => v != null)
  );

  // Checked here, where the value is known to come from the connection string, instead of deeper in
  // the transformer, where the source is obviated (could be provided from config in new MongoClient vs. URI)
  const [uriReadPreference] = urlOptions.get('readPreference') ?? [];
  if (typeof uriReadPreference === 'string' && !ReadPreference.isValid(uriReadPreference)) {
    throw new MongoInvalidArgumentError('readPreference is not a valid read preference mode');
  }

  // Validate options that can only be provided by one of uri or object

  if (urlOptions.has('serverApi')) {
    throw new MongoParseError(
      'URI cannot contain `serverApi`, it can only be passed to the client'
    );
  }

  if (urlOptions.has('srvHostValidator')) {
    throw new MongoParseError(
      'URI cannot contain `srvHostValidator`, it can only be passed to the client'
    );
  }

  const uriMechanismProperties = urlOptions.get('authMechanismProperties');
  if (uriMechanismProperties) {
    for (const property of uriMechanismProperties) {
      if (/(^|,)ALLOWED_HOSTS:/.test(property as string)) {
        throw new MongoParseError(
          'Auth mechanism property ALLOWED_HOSTS is not allowed in the connection string.'
        );
      }
    }
  }

  if (objectOptions.has('loadBalanced')) {
    throw new MongoParseError('loadBalanced is only a valid option in the URI');
  }

  // All option collection

  const allProvidedOptions = new CaseInsensitiveMap<unknown[]>();

  const allProvidedKeys = new Set<string>([...urlOptions.keys(), ...objectOptions.keys()]);

  for (const key of allProvidedKeys) {
    const values = [];
    const objectOptionValue = objectOptions.get(key);
    if (objectOptionValue != null) {
      values.push(objectOptionValue);
    }

    const urlValues = urlOptions.get(key) ?? [];
    values.push(...urlValues);
    allProvidedOptions.set(key, values);
  }

  if (allProvidedOptions.has('tls') || allProvidedOptions.has('ssl')) {
    const tlsAndSslOpts = (allProvidedOptions.get('tls') || [])
      .concat(allProvidedOptions.get('ssl') || [])
      .map(getBooleanFromOptions.bind(null, 'tls/ssl'));
    if (new Set(tlsAndSslOpts).size !== 1) {
      throw new MongoParseError('All values of tls/ssl must be the same.');
    }
  }

  checkTLSOptions(allProvidedOptions);

  const unsupportedOptions = setDifference(allProvidedKeys, supportedKeys);
  if (unsupportedOptions.size !== 0) {
    const optionWord = unsupportedOptions.size > 1 ? 'options' : 'option';
    const isOrAre = unsupportedOptions.size > 1 ? 'are' : 'is';
    throw new MongoParseError(
      `${optionWord} ${Array.from(unsupportedOptions).join(', ')} ${isOrAre} not supported`
    );
  }

  // Option parsing and setting

  for (const [key, { deprecated }] of Object.entries(OPTIONS)) {
    if (deprecated && allProvidedOptions.has(key)) {
      const deprecatedMsg = typeof deprecated === 'string' ? `: ${deprecated}` : '';
      emitWarning(`${key} is a deprecated option${deprecatedMsg}`);
    }
  }

  // Gathers keys per layer
  const valuesOf = (key: string): ProvidedOptionValues => ({
    default: DEFAULT_OPTIONS.has(key) ? [DEFAULT_OPTIONS.get(key)] : undefined,
    uri: urlOptions.get(key),
    code: objectOptions.has(key) ? [objectOptions.get(key)] : undefined
  });

  // Properties without a 'target'
  setUnsharedProperties(mongoOptions, valuesOf);
  // Properties with a 'target'
  setSharedProperties(mongoOptions, valuesOf);
  // Properties with a 'target' which procedurally build objects
  buildProcedurallyConstructedSettings(mongoOptions);

  if (mongoOptions.credentials) {
    const isGssapi = mongoOptions.credentials.mechanism === AuthMechanism.MONGODB_GSSAPI;
    const isX509 = mongoOptions.credentials.mechanism === AuthMechanism.MONGODB_X509;
    const isAws = mongoOptions.credentials.mechanism === AuthMechanism.MONGODB_AWS;
    const isOidc = mongoOptions.credentials.mechanism === AuthMechanism.MONGODB_OIDC;
    if (
      (isGssapi || isX509) &&
      allProvidedOptions.has('authSource') &&
      mongoOptions.credentials.source !== '$external'
    ) {
      // If authSource was explicitly given and its incorrect, we error
      throw new MongoParseError(
        `authMechanism ${mongoOptions.credentials.mechanism} requires an authSource of '$external'`
      );
    }

    if (
      !(isGssapi || isX509 || isAws || isOidc) &&
      mongoOptions.dbName &&
      !allProvidedOptions.has('authSource')
    ) {
      // inherit the dbName unless GSSAPI or X509, then silently ignore dbName
      // and there was no specific authSource given
      mongoOptions.credentials = MongoCredentials.merge(mongoOptions.credentials, {
        source: mongoOptions.dbName
      });
    }

    if (isAws) {
      const { username, password } = mongoOptions.credentials;
      if (username || password) {
        throw new MongoAPIError(
          'username and password cannot be provided when using MONGODB-AWS. Credentials must be provided in a manner that can be read by the AWS SDK.'
        );
      }
      if (mongoOptions.credentials.mechanismProperties.AWS_SESSION_TOKEN) {
        throw new MongoAPIError(
          'AWS_SESSION_TOKEN cannot be provided when using MONGODB-AWS. Credentials must be provided in a manner that can be read by the AWS SDK.'
        );
      }
    }

    mongoOptions.credentials.validate();

    // Check if the only auth related option provided was authSource, if so we can remove credentials
    if (
      mongoOptions.credentials.password === '' &&
      mongoOptions.credentials.username === '' &&
      mongoOptions.credentials.mechanism === AuthMechanism.MONGODB_DEFAULT &&
      Object.keys(mongoOptions.credentials.mechanismProperties).length === 0
    ) {
      delete mongoOptions.credentials;
    }
  }

  if (!mongoOptions.dbName) {
    // dbName default is applied here because of the credential validation above
    mongoOptions.dbName = 'test';
  }

  validateLoadBalancedOptions(hosts, mongoOptions, isSRV);

  if (mongoClient && mongoOptions.autoEncryption) {
    Encrypter.checkForMongoCrypt();
    mongoOptions.encrypter = new Encrypter(mongoClient, uri, options);
    mongoOptions.autoEncrypter = mongoOptions.encrypter.autoEncrypter;
  }

  // Potential SRV Overrides and SRV connection string validations

  mongoOptions.userSpecifiedAuthSource =
    objectOptions.has('authSource') || urlOptions.has('authSource');
  mongoOptions.userSpecifiedReplicaSet =
    objectOptions.has('replicaSet') || urlOptions.has('replicaSet');

  if (isSRV) {
    // SRV Record is resolved upon connecting
    mongoOptions.srvHost = hosts[0];

    if (mongoOptions.directConnection) {
      throw new MongoAPIError('SRV URI does not support directConnection');
    }

    if (mongoOptions.srvMaxHosts > 0 && typeof mongoOptions.replicaSet === 'string') {
      throw new MongoParseError('Cannot use srvMaxHosts option with replicaSet');
    }

    if (mongoOptions.srvAllowedHostsSuffix != null && mongoOptions.srvHostValidator != null) {
      throw new MongoParseError('Cannot use srvAllowedHostsSuffix together with srvHostValidator');
    }

    // SRV turns on TLS by default, but users can override and turn it off
    const noUserSpecifiedTLS = !objectOptions.has('tls') && !urlOptions.has('tls');
    const noUserSpecifiedSSL = !objectOptions.has('ssl') && !urlOptions.has('ssl');
    if (noUserSpecifiedTLS && noUserSpecifiedSSL) {
      mongoOptions.tls = true;
    }
  } else {
    const userSpecifiedSrvOptions = SRV_ONLY_OPTIONS.filter(
      option => urlOptions.has(option) || objectOptions.has(option)
    );

    if (userSpecifiedSrvOptions.length > 0) {
      throw new MongoParseError(
        `Cannot use ${userSpecifiedSrvOptions.join(', ')} with a non-srv connection string`
      );
    }
  }

  if (mongoOptions.directConnection && mongoOptions.hosts.length !== 1) {
    throw new MongoParseError('directConnection option requires exactly one host');
  }

  if (
    !mongoOptions.proxyHost &&
    (mongoOptions.proxyPort || mongoOptions.proxyUsername || mongoOptions.proxyPassword)
  ) {
    throw new MongoParseError('Must specify proxyHost if other proxy options are passed');
  }

  if (
    (mongoOptions.proxyUsername && !mongoOptions.proxyPassword) ||
    (!mongoOptions.proxyUsername && mongoOptions.proxyPassword)
  ) {
    throw new MongoParseError('Can only specify both of proxy username/password or neither');
  }

  const proxyOptions = ['proxyHost', 'proxyPort', 'proxyUsername', 'proxyPassword'].map(
    key => urlOptions.get(key) ?? []
  );

  if (proxyOptions.some(options => options.length > 1)) {
    throw new MongoParseError(
      'Proxy options cannot be specified multiple times in the connection string'
    );
  }

  mongoOptions.mongoLoggerOptions = MongoLogger.resolveOptions(
    {
      MONGODB_LOG_COMMAND: process.env.MONGODB_LOG_COMMAND,
      MONGODB_LOG_TOPOLOGY: process.env.MONGODB_LOG_TOPOLOGY,
      MONGODB_LOG_SERVER_SELECTION: process.env.MONGODB_LOG_SERVER_SELECTION,
      MONGODB_LOG_CONNECTION: process.env.MONGODB_LOG_CONNECTION,
      MONGODB_LOG_CLIENT: process.env.MONGODB_LOG_CLIENT,
      MONGODB_LOG_ALL: process.env.MONGODB_LOG_ALL,
      MONGODB_LOG_MAX_DOCUMENT_LENGTH: process.env.MONGODB_LOG_MAX_DOCUMENT_LENGTH,
      MONGODB_LOG_PATH: process.env.MONGODB_LOG_PATH
    },
    {
      mongodbLogPath: mongoOptions.mongodbLogPath,
      mongodbLogComponentSeverities: mongoOptions.mongodbLogComponentSeverities,
      mongodbLogMaxDocumentLength: mongoOptions.mongodbLogMaxDocumentLength
    }
  );

  mongoOptions.runtime = resolveRuntimeAdapters(options);
  // Mark the promise as handled so a rejection before any consumer awaits it (possible only in
  // runtimes where the dynamic import of the default os adapter fails) cannot crash the process
  // as an unhandled rejection; consumers awaiting `runtime` still observe the rejection.
  mongoOptions.runtime.then(undefined, squashError);

  // Enumerable, so that a copy of the options made with a spread is redacted as well
  mongoOptions[INSPECT_CUSTOM] = inspectRedactedOptions;
  mongoOptions.toJSON = redactOptions;

  return mongoOptions;
}

const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

/**
 * Returns a copy of the options it is called on, with choice-options redacted.
 * `nodejs.util.inspect.custom` is removed from the copy, so that inspecting it does not cause a cyclic call.
 */
function redactOptions(this: Record<PropertyKey, any>): Record<PropertyKey, any> {
  const redacted = { ...this };
  delete redacted[INSPECT_CUSTOM];
  for (const key of ['proxyUsername', 'proxyPassword', 'passphrase']) {
    if (redacted[key] != null) redacted[key] = '<redacted>';
  }
  return redacted;
}

/** Called by `util.inspect` and `console.log` */
function inspectRedactedOptions(
  this: Record<PropertyKey, any>,
  _depth: number,
  options: unknown,
  inspect: (value: unknown, options: unknown) => string
): string {
  return inspect(redactOptions.call(this), options);
}

/**
 * #### Throws if LB mode is true:
 * - hosts contains more than one host
 * - there is a replicaSet name set
 * - directConnection is set
 * - if srvMaxHosts is used when an srv connection string is passed in
 *
 * @throws MongoParseError
 */
function validateLoadBalancedOptions(
  hosts: HostAddress[] | string[],
  mongoOptions: MongoOptions,
  isSrv: boolean
): void {
  if (mongoOptions.loadBalanced) {
    if (hosts.length > 1) {
      throw new MongoParseError(LB_SINGLE_HOST_ERROR);
    }
    if (mongoOptions.replicaSet) {
      throw new MongoParseError(LB_REPLICA_SET_ERROR);
    }
    if (mongoOptions.directConnection) {
      throw new MongoParseError(LB_DIRECT_CONNECTION_ERROR);
    }

    if (isSrv && mongoOptions.srvMaxHosts > 0) {
      throw new MongoParseError('Cannot limit srv hosts with loadBalanced enabled');
    }
  }
  return;
}

/**
 * Validates and normalizes an `srvAllowedHostsSuffix` value, following the steps in the Initial DNS
 * Seedlist Discovery specification.
 *
 * @returns the suffix in lowercase A-label (Punycode) form, beginning with `.`
 * @throws MongoParseError if the value is not a valid suffix
 */
function normalizeSrvAllowedHostsSuffix(value: string): string {
  // 1. Strip leading and trailing dots
  const stripped = value.replace(/^\.+|\.+$/g, '');
  if (stripped === '') {
    throw new MongoParseError('srvAllowedHostsSuffix must contain at least one domain label');
  }

  // 2 and 3. Convert to lowercase A-label form, using the WHATWG URL Standard's domain parser, the
  // same conversion applied to the host names returned by the SRV lookup
  const suffix = dnsNameToASCII(stripped);
  if (suffix == null) {
    throw new MongoParseError('srvAllowedHostsSuffix is not a valid domain name');
  }

  // 4. Require at least two labels, unless the value is a reserved single label
  if (!suffix.includes('.') && !VALID_SINGLE_LABEL_SUFFIXES.has(suffix)) {
    throw new MongoParseError(
      `srvAllowedHostsSuffix must contain at least two domain labels, or be one of: ${[
        ...VALID_SINGLE_LABEL_SUFFIXES
      ].join(', ')}`
    );
  }

  // 5. Rejecting public suffixes via the Public Suffix List is a SHOULD that is intentionally not
  // implemented by the Node Driver. Skipping.

  // 6. Prepend a dot so the suffix only matches whole labels
  return `.${suffix}`;
}

/** Ignored options are never validated, since their values have no effect. */
function isIgnoredOption(key: string): boolean {
  return Object.entries(OPTIONS).some(
    ([name, descriptor]) => descriptor.ignored && name.toLowerCase() === key.toLowerCase()
  );
}

function setOption(
  mongoOptions: any,
  key: string,
  descriptor: OptionDescriptor,
  values: unknown[]
) {
  const { target, type, transform } = descriptor;
  const name = target ?? key;

  switch (type) {
    case 'boolean':
      mongoOptions[name] = getBooleanFromOptions(name, values[0]);
      break;
    case 'int':
      mongoOptions[name] = getIntFromOptions(name, values[0]);
      break;
    case 'uint':
      mongoOptions[name] = getUIntFromOptions(name, values[0]);
      break;
    case 'string':
      if (values[0] == null) {
        break;
      }
      // The value should always be a string here, but since the array is typed as unknown
      // there still needs to be an explicit cast.
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      mongoOptions[name] = String(values[0]);
      break;
    case 'record':
      if (!isRecord(values[0])) {
        throw new MongoParseError(`${name} must be an object`);
      }
      mongoOptions[name] = values[0];
      break;
    case 'any':
      mongoOptions[name] = values[0];
      break;
    default: {
      if (!transform) {
        throw new MongoParseError('Descriptors missing a type must define a transform');
      }
      const transformValue = transform({ name, options: mongoOptions, values });
      mongoOptions[name] = transformValue;
      break;
    }
  }
}

/** Lays `parts` over `existing`. */
function mergeObject(existing: object | undefined, parts: object | undefined): object {
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(parts ?? {})) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

// Move to options.ts
/** The values given for one option by each source. */
interface ProvidedOptionValues {
  default: unknown[] | undefined;
  uri: unknown[] | undefined;
  code: unknown[] | undefined;
}

/**
 * Sets every property that only one option can set (e.g: `appName`, `maxPoolSize`).
 * The programmatic value is preferred, then the connection string value, then the default.
 */
function setUnsharedProperties(mongoOptions: any, valuesOf: (key: string) => ProvidedOptionValues) {
  for (const [key, descriptor] of Object.entries(OPTIONS)) {
    if (descriptor.ignored) continue;
    // Skips unpure properties (those which have targets)
    if (SHARED_PROPERTIES.has(descriptor.target ?? key)) continue;

    const values = valuesOf(key);

    if (descriptor.transform == null) {
      // The value is stored as given, so only the preferred source needs to be set
      const preferred = values.code ?? values.uri ?? values.default;
      if (preferred) setOption(mongoOptions, key, descriptor, preferred);
      continue;
    }

    // If the property is defined by multiple sources, prefer code, uri, then defaults
    for (const sourceValues of [values.default, values.uri, values.code]) {
      if (sourceValues) setOption(mongoOptions, key, descriptor, sourceValues);
    }
  }
}

/**
 * Sets every property that several options can set (e.g: `writeConcern`, set by `w`, `journal`,
 * `wtimeoutMS` and `writeConcern`).
 *
 * Each source is resolved on its own, by applying the options that set the property in `OPTIONS`
 * order. The results are then merged: the programmatic one is preferred, then the connection
 * string one, then the default. An option name therefore never decides which source wins.
 */
function setSharedProperties(mongoOptions: any, valuesOf: (key: string) => ProvidedOptionValues) {
  for (const [property, options] of SHARED_PROPERTIES) {
    const resolvedBySource = [];

    for (const source of ['default', 'uri', 'code'] as const) {
      const resolved = Object.create(null);
      for (const [key, descriptor] of options) {
        const values = valuesOf(key)[source];
        if (values) setOption(resolved, key, descriptor, values);
      }
      if (property in resolved) resolvedBySource.push(resolved[property]);
    }

    if (resolvedBySource.length === 0) continue;

    mongoOptions[property] = PROCEDURALLY_CONSTRUCTED_SETTINGS.has(property)
      ? resolvedBySource.reduce(mergeObject)
      : resolvedBySource[resolvedBySource.length - 1];
  }
}

/** Replaces the parts of each procedurally constructed setting with the setting they describe. */
function buildProcedurallyConstructedSettings(mongoOptions: any) {
  for (const [setting, build] of Object.entries(PROCEDURALLY_CONSTRUCTED_SETTING_BUILDERS)) {
    if (mongoOptions[setting] != null) {
      mongoOptions[setting] = build(mongoOptions[setting]);
    }
  }
}

interface OptionDescriptor {
  target?: string;
  type?: 'boolean' | 'int' | 'uint' | 'record' | 'string' | 'any';
  default?: any;

  deprecated?: boolean | string;
  /** The option is accepted but has no effect, so it is never stored on the resolved options. */
  ignored?: boolean;
  /**
   * @param name - the original option name
   * @param options - the options so far for resolution
   * @param values - the possible values in precedence order
   */
  transform?: (args: { name: string; options: MongoOptions; values: unknown[] }) => unknown;
}

/**
 * How each procedurally constructed setting is built, once the parts given by every source have
 * been merged. A procedurally constructed setting with no entry here (e.g: `driverInfo`) is used
 * as the plain object of its parts.
 */
const PROCEDURALLY_CONSTRUCTED_SETTING_BUILDERS = {
  credentials(parts: Partial<MongoCredentialsOptions>) {
    const { mechanism } = parts;
    // some mechanisms have '$external' as the Auth Source
    const isExternal =
      mechanism === AuthMechanism.MONGODB_PLAIN ||
      (mechanism != null && AUTH_MECHS_AUTH_SRC_EXTERNAL.has(mechanism));

    let password = parts.password;
    if (mechanism === AuthMechanism.MONGODB_X509 && password === '') {
      password = undefined;
    }
    return MongoCredentials.merge(undefined, {
      ...parts,
      source: parts.source ?? (isExternal ? '$external' : undefined),
      password
    });
  },
  readConcern(parts: { level?: ReadConcernLevel }) {
    return ReadConcern.fromOptions(parts);
  },
  readPreference(parts: ReadPreferenceOptions & { mode: ReadPreferenceMode; tags?: TagSet[] }) {
    const { mode, tags, ...options } = parts;
    return new ReadPreference(mode, tags, options);
  },
  writeConcern(parts: WriteConcernSettings) {
    return new WriteConcern(parts.w, parts.wtimeoutMS, parts.journal);
  }
};

/* OPTIONS
 *
 * How it works:
 * The OPTIONS object is a mindedly-ordered list of options supplied by the URL, code, or internal logic.
 * OPTIONS are set depending on the defined type, but can also have custom setter logic in the form of a transformer,
 * which can share state. This transformer is called every time a supplied key is encountered, meaning that if the
 * same property is supplied in both the URL and the code, the transformer is called twice. The last transformer to be
 * called is the determined value. OPTION construction happens in 3 phases: once for defaults, again for URI values, and
 * one more time for code values. This ensures values set in-code are favoured above all else.
 *
 * An OPTION can also 'target' another option. So keep in mind, if multiple properties target the same member, and those
 * properties are set, that means the resolved value for the target is the *last value encountered*.
 *
 * Finally, when the targeted option of multiple targeters resolves to an object, a merge occurs, wherein subproperties
 * of the incoming value overwrite subproperties on the target. (one level deep). This ensures that sunproperties set 
 * by a url, but not in code, are not lost.
 *
 */
export const OPTIONS = {
  enableOverloadRetargeting: {
    default: false,
    type: 'boolean'
  },
  appName: {
    type: 'string'
  },
  auth: {
    target: 'credentials',
    transform({ name, options, values: [value] }) {
      if (!isRecord(value, ['username', 'password'] as const)) {
        throw new MongoParseError(
          `${name} must be an object with 'username' and 'password' properties`
        );
      }
      return {
        ...options.credentials,
        username: value.username,
        password: value.password
      };
    }
  },
  authMechanism: {
    target: 'credentials',
    transform({ options, values: [value] }) {
      const mechanisms = Object.values(AuthMechanism);
      let mechanism: AuthMechanism | undefined;
      try {
        // new RegExp() can reject with the input on v8
        [mechanism] = mechanisms.filter(m => m.match(RegExp(String.raw`\b${value}\b`, 'i')));
      } catch {
        // swallow the error
      }
      if (!mechanism) {
        throw new MongoParseError(`authMechanism must be one of ${mechanisms}`);
      }
      return { ...options.credentials, mechanism };
    }
  },
  // Note that if the authMechanismProperties contain a TOKEN_RESOURCE that has a
  // comma in it, it MUST be supplied as a MongoClient option instead of in the
  // connection string.
  authMechanismProperties: {
    target: 'credentials',
    transform({ options, values }) {
      // We can have a combination of options passed in the URI and options passed
      // as an object to the MongoClient. So we must transform the string options
      // as well as merge them together with a potentially provided object.
      let mechanismProperties = Object.create(null);

      for (const optionValue of values) {
        if (typeof optionValue === 'string') {
          for (const [key, value] of entriesFromString(optionValue)) {
            try {
              mechanismProperties[key] = getBooleanFromOptions(key, value);
            } catch {
              mechanismProperties[key] = value;
            }
          }
        } else {
          if (!isRecord(optionValue)) {
            throw new MongoParseError('AuthMechanismProperties must be an object');
          }
          mechanismProperties = { ...optionValue };
        }
      }
      return { ...options.credentials, mechanismProperties };
    }
  },
  authSource: {
    target: 'credentials',
    transform({ options, values: [value] }) {
      const source = String(value);
      return { ...options.credentials, source };
    }
  },
  autoEncryption: {
    type: 'record'
  },
  autoSelectFamily: {
    type: 'boolean'
  },
  autoSelectFamilyAttemptTimeout: {
    type: 'uint'
  },
  bsonRegExp: {
    type: 'boolean'
  },
  serverApi: {
    target: 'serverApi',
    transform({ values: [version] }): ServerApi {
      const serverApiToValidate =
        typeof version === 'string' ? ({ version } as ServerApi) : (version as ServerApi);
      const versionToValidate = serverApiToValidate && serverApiToValidate.version;
      if (!versionToValidate) {
        throw new MongoParseError(
          `Invalid \`serverApi\` property; must specify a version from the following enum: ["${Object.values(
            ServerApiVersion
          ).join('", "')}"]`
        );
      }
      if (!Object.values(ServerApiVersion).some(v => v === versionToValidate)) {
        throw new MongoParseError(
          `Invalid server API version=${versionToValidate}; must be in the following enum: ["${Object.values(
            ServerApiVersion
          ).join('", "')}"]`
        );
      }
      return serverApiToValidate;
    }
  },
  checkKeys: {
    type: 'boolean'
  },
  compressors: {
    default: 'none',
    target: 'compressors',
    transform({ values }) {
      const compressionList = new Set();
      for (const compVal of values as (CompressorName[] | string)[]) {
        const compValArray = typeof compVal === 'string' ? compVal.split(',') : compVal;
        if (!Array.isArray(compValArray)) {
          throw new MongoInvalidArgumentError(
            'compressors must be an array or a comma-delimited list of strings'
          );
        }
        for (const c of compValArray) {
          if (Object.keys(Compressor).includes(String(c))) {
            compressionList.add(String(c));
          } else {
            throw new MongoInvalidArgumentError(
              `compressors contains a value that is not a valid compression mechanism. Must be one of: ${Object.keys(
                Compressor
              )}.`
            );
          }
        }
      }
      return [...compressionList];
    }
  },
  connectTimeoutMS: {
    default: 30000,
    type: 'uint'
  },
  dbName: {
    type: 'string'
  },
  directConnection: {
    default: false,
    type: 'boolean'
  },
  driverInfo: {
    default: {},
    type: 'record'
  },
  enableUtf8Validation: { type: 'boolean', default: true },
  family: {
    transform({ name, values: [value] }): 4 | 6 {
      const transformValue = getIntFromOptions(name, value);
      if (transformValue === 4 || transformValue === 6) {
        return transformValue;
      }
      throw new MongoParseError(`Option 'family' must be 4 or 6 got ${transformValue}.`);
    }
  },
  fieldsAsRaw: {
    type: 'record'
  },
  forceServerObjectId: {
    default: false,
    type: 'boolean'
  },
  fsync: {
    deprecated: 'Please use journal instead',
    target: 'writeConcern',
    transform({ name, options, values: [value] }): WriteConcern {
      const wc = WriteConcern.fromOptions({
        writeConcern: {
          ...options.writeConcern,
          fsync: getBooleanFromOptions(name, value)
        }
      });
      if (!wc) throw new MongoParseError(`Unable to make a writeConcern from fsync=${value}`);
      return wc;
    }
  } as OptionDescriptor,
  heartbeatFrequencyMS: {
    default: 10000,
    type: 'uint'
  },
  ignoreUndefined: {
    type: 'boolean'
  },
  j: {
    deprecated: 'Please use journal instead',
    target: 'writeConcern',
    transform({ name, options, values: [value] }): WriteConcern {
      const wc = WriteConcern.fromOptions({
        writeConcern: {
          ...options.writeConcern,
          journal: getBooleanFromOptions(name, value)
        }
      });
      if (!wc) throw new MongoParseError(`Unable to make a writeConcern from journal=${value}`);
      return wc;
    }
  } as OptionDescriptor,
  journal: {
    target: 'writeConcern',
    transform({ name, options, values: [value] }): WriteConcern {
      const wc = WriteConcern.fromOptions({
        writeConcern: {
          ...options.writeConcern,
          journal: getBooleanFromOptions(name, value)
        }
      });
      if (!wc) throw new MongoParseError(`Unable to make a writeConcern from journal=${value}`);
      return wc;
    }
  },
  loadBalanced: {
    default: false,
    type: 'boolean'
  },
  localThresholdMS: {
    default: 15,
    type: 'uint'
  },
  maxAdaptiveRetries: {
    default: 2,
    type: 'uint'
  },
  maxConnecting: {
    default: 2,
    transform({ name, values: [value] }): number {
      const maxConnecting = getUIntFromOptions(name, value);
      if (maxConnecting === 0) {
        throw new MongoInvalidArgumentError('maxConnecting must be > 0 if specified');
      }
      return maxConnecting;
    }
  },
  maxIdleTimeMS: {
    default: 0,
    type: 'uint'
  },
  maxPoolSize: {
    default: 100,
    type: 'uint'
  },
  maxStalenessSeconds: {
    target: 'readPreference',
    transform({ name, options, values: [value] }) {
      const maxStalenessSeconds = getUIntFromOptions(name, value);
      return { ...options.readPreference, maxStalenessSeconds };
    }
  },
  minInternalBufferSize: {
    type: 'uint'
  },
  minPoolSize: {
    default: 0,
    type: 'uint'
  },
  minHeartbeatFrequencyMS: {
    default: 500,
    type: 'uint'
  },
  monitorCommands: {
    default: false,
    type: 'boolean'
  },
  name: {
    target: 'driverInfo',
    transform({ values: [value], options }) {
      return { ...options.driverInfo, name: String(value) };
    }
  } as OptionDescriptor,
  noDelay: {
    default: true,
    type: 'boolean'
  },
  pkFactory: {
    default: DEFAULT_PK_FACTORY,
    transform({ values: [value] }): PkFactory {
      if (isRecord(value, ['createPk'] as const) && typeof value.createPk === 'function') {
        return value as PkFactory;
      }
      throw new MongoParseError('Option pkFactory must be an object with a createPk function');
    }
  },
  promoteBuffers: {
    type: 'boolean'
  },
  promoteLongs: {
    type: 'boolean'
  },
  promoteValues: {
    type: 'boolean'
  },
  useBigInt64: {
    type: 'boolean'
  },
  proxyHost: {
    type: 'string'
  },
  proxyPassword: {
    type: 'string'
  },
  proxyPort: {
    type: 'uint'
  },
  proxyUsername: {
    type: 'string'
  },
  raw: {
    default: false,
    type: 'boolean'
  },
  readConcern: {
    transform({ values: [value], options }) {
      if (value instanceof ReadConcern || isRecord(value, ['level'] as const)) {
        return ReadConcern.fromOptions({ ...options.readConcern, ...value });
      }
      throw new MongoParseError('ReadConcern must be an object');
    }
  },
  readConcernLevel: {
    target: 'readConcern',
    transform({ values: [level], options }) {
      return ReadConcern.fromOptions({
        ...options.readConcern,
        level: level as ReadConcernLevel
      });
    }
  },
  readPreference: {
    default: ReadPreference.primary,
    transform({ values: [value], options }) {
      if (value instanceof ReadPreference) {
        return ReadPreference.fromOptions({
          readPreference: { ...options.readPreference, ...value },
          ...value
        });
      }
      if (isRecord(value, ['mode'] as const)) {
        const rp = ReadPreference.fromOptions({
          readPreference: { ...options.readPreference, ...value },
          ...value
        });
        if (rp) return rp;
        else throw new MongoParseError(`Cannot make read preference from ${JSON.stringify(value)}`);
      }
      if (typeof value === 'string') {
        const rpOpts = {
          hedge: options.readPreference?.hedge,
          maxStalenessSeconds: options.readPreference?.maxStalenessSeconds
        };
        return new ReadPreference(
          value as ReadPreferenceMode,
          options.readPreference?.tags,
          rpOpts
        );
      }
      throw new MongoParseError(`Unknown ReadPreference value: ${value}`);
    }
  },
  readPreferenceTags: {
    target: 'readPreference',
    transform({
      values,
      options
    }: {
      values: Array<string | Record<string, string>[]>;
      options: MongoOptions;
    }) {
      const tags: Array<string | Record<string, string>> = Array.isArray(values[0])
        ? values[0]
        : (values as Array<string>);
      const readPreferenceTags = [];
      for (const tag of tags) {
        const readPreferenceTag: TagSet = Object.create(null);
        if (typeof tag === 'string') {
          for (const [k, v] of entriesFromString(tag)) {
            readPreferenceTag[k] = v;
          }
        }
        if (isRecord(tag)) {
          for (const [k, v] of Object.entries(tag)) {
            readPreferenceTag[k] = v;
          }
        }
        readPreferenceTags.push(readPreferenceTag);
      }
      return { ...options.readPreference, tags: readPreferenceTags };
    }
  },
  replicaSet: {
    type: 'string'
  },
  retryReads: {
    default: true,
    type: 'boolean'
  },
  retryWrites: {
    default: true,
    type: 'boolean'
  },
  runtimeAdapters: {
    type: 'record'
  },
  serializeFunctions: {
    type: 'boolean'
  },
  serverMonitoringMode: {
    default: 'auto',
    transform({ values: [value] }) {
      if (!Object.values(ServerMonitoringMode).includes(value as any)) {
        throw new MongoParseError(
          'serverMonitoringMode must be one of `auto`, `poll`, or `stream`'
        );
      }
      return value;
    }
  },
  serverSelectionTimeoutMS: {
    default: 30000,
    type: 'uint'
  },
  servername: {
    type: 'string'
  },
  socketTimeoutMS: {
    default: 0,
    type: 'uint'
  },
  srvAllowedHostsSuffix: {
    transform({ values: [value] }): string {
      if (typeof value !== 'string') {
        throw new MongoParseError('srvAllowedHostsSuffix must be a string');
      }
      return normalizeSrvAllowedHostsSuffix(value);
    }
  },
  srvHostValidator: {
    transform({ values: [value] }): (host: string) => boolean {
      if (typeof value !== 'function') {
        throw new MongoParseError('srvHostValidator must be a function');
      }
      // Wrap the validator so that every caller gets a boolean or a MongoAPIError
      return (host: string): boolean => {
        let isValid: unknown;
        try {
          isValid = value(host);
        } catch (error) {
          throw new MongoAPIError('srvHostValidator threw an error', { cause: error });
        }
        // A Promise (e.g. from an async validator) is truthy, so accepting it would silently allow every host
        if (typeof isValid !== 'boolean') {
          throw new MongoAPIError(
            `srvHostValidator must return a boolean, received ${typeof isValid}`
          );
        }
        return isValid;
      };
    }
  },
  srvMaxHosts: {
    type: 'uint',
    default: 0
  },
  srvServiceName: {
    type: 'string',
    default: 'mongodb'
  },
  ssl: {
    target: 'tls',
    type: 'boolean'
  },
  timeoutMS: {
    deprecated: 'timeoutMS has no effect and will be removed in a future release',
    ignored: true
  },
  tls: {
    type: 'boolean'
  },
  tlsAllowInvalidCertificates: {
    target: 'rejectUnauthorized',
    transform({ name, values: [value] }) {
      // allowInvalidCertificates is the inverse of rejectUnauthorized
      return !getBooleanFromOptions(name, value);
    }
  },
  tlsAllowInvalidHostnames: {
    target: 'checkServerIdentity',
    transform({ name, values: [value] }) {
      // tlsAllowInvalidHostnames means setting the checkServerIdentity function to a noop
      return getBooleanFromOptions(name, value) ? () => undefined : undefined;
    }
  },
  tlsCAFile: {
    type: 'string'
  },
  tlsCRLFile: {
    type: 'string'
  },
  tlsCertificateKeyFile: {
    type: 'string'
  },
  tlsCertificateKeyFilePassword: {
    target: 'passphrase',
    type: 'any'
  },
  tlsInsecure: {
    transform({ name, options, values: [value] }) {
      const tlsInsecure = getBooleanFromOptions(name, value);
      if (tlsInsecure) {
        options.checkServerIdentity = () => undefined;
        options.rejectUnauthorized = false;
      } else {
        options.checkServerIdentity = options.tlsAllowInvalidHostnames
          ? () => undefined
          : undefined;
        options.rejectUnauthorized = options.tlsAllowInvalidCertificates ? false : true;
      }
      return tlsInsecure;
    }
  },
  w: {
    target: 'writeConcern',
    transform({ values: [value], options }) {
      return WriteConcern.fromOptions({ writeConcern: { ...options.writeConcern, w: value as W } });
    }
  },
  waitQueueTimeoutMS: {
    default: 0,
    type: 'uint'
  },
  writeConcern: {
    target: 'writeConcern',
    transform({ values: [value], options }) {
      if (isRecord(value) || value instanceof WriteConcern) {
        return WriteConcern.fromOptions({
          writeConcern: {
            ...options.writeConcern,
            ...value
          }
        });
      } else if (value === 'majority' || typeof value === 'number') {
        return WriteConcern.fromOptions({
          writeConcern: {
            ...options.writeConcern,
            w: value
          }
        });
      }

      throw new MongoParseError('Invalid WriteConcern cannot parse');
    }
  },
  wtimeout: {
    deprecated: 'Please use wtimeoutMS instead',
    target: 'writeConcern',
    transform({ values: [value], options }) {
      const wc = WriteConcern.fromOptions({
        writeConcern: {
          ...options.writeConcern,
          wtimeout: getUIntFromOptions('wtimeout', value)
        }
      });
      if (wc) return wc;
      throw new MongoParseError(`Cannot make WriteConcern from wtimeout`);
    }
  } as OptionDescriptor,
  wtimeoutMS: {
    target: 'writeConcern',
    transform({ values: [value], options }) {
      const wc = WriteConcern.fromOptions({
        writeConcern: {
          ...options.writeConcern,
          wtimeoutMS: getUIntFromOptions('wtimeoutMS', value)
        }
      });
      if (wc) return wc;
      throw new MongoParseError(`Cannot make WriteConcern from wtimeout`);
    }
  },
  zlibCompressionLevel: {
    default: 0,
    type: 'int'
  },
  mongodbLogPath: {
    transform({ values: [value] }) {
      if (
        !(
          (typeof value === 'string' && ['stderr', 'stdout'].includes(value)) ||
          (value &&
            typeof value === 'object' &&
            'write' in value &&
            typeof value.write === 'function')
        )
      ) {
        throw new MongoAPIError(
          `Option 'mongodbLogPath' must be of type 'stderr' | 'stdout' | MongoDBLogWritable`
        );
      }
      return value;
    }
  },
  mongodbLogComponentSeverities: {
    transform({ values: [value] }) {
      if (typeof value !== 'object' || !value) {
        throw new MongoAPIError(`Option 'mongodbLogComponentSeverities' must be a non-null object`);
      }
      for (const [k, v] of Object.entries(value)) {
        if (typeof v !== 'string' || typeof k !== 'string') {
          throw new MongoAPIError(
            `User input for option 'mongodbLogComponentSeverities' object cannot include a non-string key or value`
          );
        }
        if (!Object.values(MongoLoggableComponent).some(val => val === k) && k !== 'default') {
          throw new MongoAPIError(
            `User input for option 'mongodbLogComponentSeverities' contains invalid key: ${k}`
          );
        }
        if (!Object.values(SeverityLevel).some(val => val === v)) {
          throw new MongoAPIError(
            `Option 'mongodbLogComponentSeverities' does not support ${v} as a value for ${k}`
          );
        }
      }
      return value;
    }
  },
  mongodbLogMaxDocumentLength: { type: 'uint' },
  // Custom types for modifying core behavior
  connectionType: { type: 'any' },
  srvPoller: { type: 'any' },
  // Accepted Node.js Options
  allowPartialTrustChain: { type: 'any' },
  minDHSize: { type: 'any' },
  pskCallback: { type: 'any' },
  secureContext: { type: 'any' },
  enableTrace: { type: 'any' },
  requestCert: { type: 'any' },
  rejectUnauthorized: { type: 'any' },
  checkServerIdentity: { type: 'any' },
  keepAliveInitialDelay: { type: 'any' },
  ALPNProtocols: { type: 'any' },
  SNICallback: { type: 'any' },
  session: { type: 'any' },
  requestOCSP: { type: 'any' },
  localAddress: { type: 'any' },
  localPort: { type: 'any' },
  hints: { type: 'any' },
  lookup: { type: 'any' },
  ca: { type: 'any' },
  cert: { type: 'any' },
  ciphers: { type: 'any' },
  crl: { type: 'any' },
  ecdhCurve: { type: 'any' },
  key: { type: 'any' },
  passphrase: { type: 'any' },
  pfx: { type: 'any' },
  secureProtocol: { type: 'any' },
  index: { type: 'any' },
  // Legacy options from v3 era
  __skipPingOnConnect: { type: 'boolean' }
} as Record<keyof MongoClientOptions, OptionDescriptor>;

/**
 * The properties that more than one option can set, each with the options that set it, in `OPTIONS`
 * order (e.g: `driverInfo` with the `driverInfo` and `name` options).
 */
const SHARED_PROPERTIES = new Map<string, [string, OptionDescriptor][]>();
for (const [key, descriptor] of Object.entries(OPTIONS)) {
  if (descriptor.target != null && descriptor.target !== key) {
    SHARED_PROPERTIES.set(descriptor.target, []);
  }
}
for (const [key, descriptor] of Object.entries(OPTIONS)) {
  SHARED_PROPERTIES.get(descriptor.target ?? key)?.push([key, descriptor]);
}

/**
 * The shared properties that are made of parts, each part set by a different option (e.g: `w`,
 * `journal` and `writeConcern` each set a part of the write concern).
 *
 * A shared property is made of parts unless the option of the same name stores a single value
 * (e.g: `tls` is a boolean, so `ssl` and `tls` set the whole of it).
 */
const PROCEDURALLY_CONSTRUCTED_SETTINGS = new Set(
  [...SHARED_PROPERTIES.keys()].filter(property => {
    const type = (OPTIONS as Record<string, OptionDescriptor | undefined>)[property]?.type;
    return type == null || type === 'record';
  })
);

export const DEFAULT_OPTIONS = new CaseInsensitiveMap(
  Object.entries(OPTIONS)
    .filter(([, descriptor]) => descriptor.default != null)
    .map(([k, d]) => [k, d.default])
);
