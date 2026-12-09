import * as zlib from 'zlib';

import { type Stream } from './cmap/connect';
import { MongoMissingDependencyError } from './error';
import type { Callback } from './utils';

function makeErrorModule(error: any) {
  const props = error ? { kModuleError: error } : {};
  return new Proxy(props, {
    get: (_: any, key: any) => {
      if (key === 'kModuleError') {
        return error;
      }
      throw error;
    },
    set: () => {
      throw error;
    }
  });
}

export type Kerberos = typeof import('kerberos') | { kModuleError: MongoMissingDependencyError };

export function getKerberos(): Kerberos {
  let kerberos: Kerberos;
  try {
    // Ensure you always wrap an optional require in the try block NODE-3199
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    kerberos = require('kerberos');
  } catch (error) {
    kerberos = makeErrorModule(
      new MongoMissingDependencyError(
        'Optional module `kerberos` not found. Please install it to enable kerberos authentication',
        { cause: error, dependencyName: 'kerberos' }
      )
    );
  }
  return kerberos;
}

export interface KerberosClient {
  step(challenge: string): Promise<string>;
  step(challenge: string, callback: Callback<string>): void;
  wrap(challenge: string, options: { user: string }): Promise<string>;
  wrap(challenge: string, options: { user: string }, callback: Callback<string>): void;
  unwrap(challenge: string): Promise<string>;
  unwrap(challenge: string, callback: Callback<string>): void;
}

type ZStandardLib = {
  /**
   * Compress using zstd.
   * @param buf - Buffer to be compressed.
   */
  compress(buf: Uint8Array, level?: number): Promise<Uint8Array>;

  /**
   * Decompress using zstd.
   */
  decompress(buf: Uint8Array): Promise<Uint8Array>;
};

export type ZStandard = ZStandardLib | { kModuleError: MongoMissingDependencyError };

/**
 * Returns Node.js' built-in zstd (available since Node.js 22.15.0), or null when unavailable.
 */
function getBuiltInZstdLibrary(): ZStandardLib | null {
  if (typeof zlib.zstdCompress !== 'function' || typeof zlib.zstdDecompress !== 'function') {
    return null;
  }

  return {
    compress(buf: Uint8Array, level?: number): Promise<Uint8Array> {
      const options =
        level == null ? {} : { params: { [zlib.constants.ZSTD_c_compressionLevel]: level } };
      return new Promise((resolve, reject) => {
        zlib.zstdCompress(buf, options, (error, result) => {
          if (error) return reject(error);
          resolve(result);
        });
      });
    },
    decompress(buf: Uint8Array): Promise<Uint8Array> {
      return new Promise((resolve, reject) => {
        zlib.zstdDecompress(buf, (error, result) => {
          if (error) return reject(error);
          resolve(result);
        });
      });
    }
  };
}

/**
 * @public
 * The implementations the driver can use for zstd network compression:
 * `'add-on'` is the optional `@mongodb-js/zstd` package, `'built-in'` is Node.js' own zstd
 * (available since Node.js 22.15.0).
 */
export type ZstdLibraryName = 'add-on' | 'built-in';

/** @internal */
export const ZSTD_LIBRARY_NAMES: readonly ZstdLibraryName[] = Object.freeze(['add-on', 'built-in']);

/** @internal */
export const DEFAULT_ZSTD_LIBRARIES: readonly ZstdLibraryName[] = ZSTD_LIBRARY_NAMES;

function makeMissingZstdError(libraries: readonly ZstdLibraryName[], cause: Error | undefined) {
  const addOn = libraries.includes('add-on');
  const builtIn = libraries.includes('built-in');
  let message: string;
  if (addOn && builtIn) {
    message =
      'Built-in zstd is unavailable (requires Node.js 22.15.0 or later) and optional module `@mongodb-js/zstd` not found. Please upgrade Node.js or install `@mongodb-js/zstd` to enable zstd compression';
  } else if (addOn) {
    message =
      "Optional module `@mongodb-js/zstd` not found and the `zstdLibraries` option does not include 'built-in'. Please install `@mongodb-js/zstd` or add 'built-in' to `zstdLibraries` to enable zstd compression";
  } else {
    message =
      "Built-in zstd is unavailable (requires Node.js 22.15.0 or later) and the `zstdLibraries` option does not include 'add-on'. Please upgrade Node.js or add 'add-on' to `zstdLibraries` to enable zstd compression";
  }
  return makeErrorModule(
    new MongoMissingDependencyError(message, {
      cause: cause ?? new Error('zlib.zstdCompress and zlib.zstdDecompress are not available'),
      dependencyName: 'zstd'
    })
  );
}

/**
 * Returns the first zstd implementation in `libraries` that can be loaded.
 * When none of them can be loaded, returns a module error that is thrown on first use.
 */
export function getZstdLibrary(
  libraries: readonly ZstdLibraryName[] = DEFAULT_ZSTD_LIBRARIES
): ZStandardLib | { kModuleError: MongoMissingDependencyError } {
  let addOnError: Error | undefined;
  for (const library of libraries) {
    if (library === 'built-in') {
      const builtInZstd = getBuiltInZstdLibrary();
      if (builtInZstd != null) {
        return builtInZstd;
      }
    } else {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('@mongodb-js/zstd');
      } catch (error) {
        addOnError = error as Error;
      }
    }
  }

  return makeMissingZstdError(libraries, addOnError);
}

/**
 * @public
 * Copy of the AwsCredentialIdentityProvider interface from [`smithy/types`](https://socket.dev/npm/package/\@smithy/types/files/1.1.1/dist-types/identity/awsCredentialIdentity.d.ts),
 * the return type of the aws-sdk's `fromNodeProviderChain().provider()`.
 */
export interface AWSCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
}

type CredentialProvider = {
  fromNodeProviderChain(
    this: void,
    options: { clientConfig: { region: string } }
  ): () => Promise<AWSCredentials>;
  fromNodeProviderChain(this: void): () => Promise<AWSCredentials>;
};

export function getAwsCredentialProvider():
  | CredentialProvider
  | { kModuleError: MongoMissingDependencyError } {
  try {
    // Ensure you always wrap an optional require in the try block NODE-3199
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const credentialProvider = require('@aws-sdk/credential-providers');
    return credentialProvider;
  } catch (error) {
    return makeErrorModule(
      new MongoMissingDependencyError(
        'Optional module `@aws-sdk/credential-providers` not found.' +
          ' Please install it to enable getting aws credentials via the official sdk.',
        { cause: error, dependencyName: '@aws-sdk/credential-providers' }
      )
    );
  }
}

/** @internal */
export type GcpMetadata =
  | typeof import('gcp-metadata')
  | { kModuleError: MongoMissingDependencyError };

export function getGcpMetadata(): GcpMetadata {
  try {
    // Ensure you always wrap an optional require in the try block NODE-3199
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const credentialProvider = require('gcp-metadata');
    return credentialProvider;
  } catch (error) {
    return makeErrorModule(
      new MongoMissingDependencyError(
        'Optional module `gcp-metadata` not found.' +
          ' Please install it to enable getting gcp credentials via the official sdk.',
        { cause: error, dependencyName: 'gcp-metadata' }
      )
    );
  }
}

/** @internal */
export type SnappyLib = {
  /**
   * In order to support both we must check the return value of the function
   * @param buf - Buffer to be compressed
   */
  compress(buf: Uint8Array): Promise<Uint8Array>;

  /**
   * In order to support both we must check the return value of the function
   * @param buf - Buffer to be compressed
   */
  uncompress(buf: Uint8Array, opt: { asBuffer: true }): Promise<Uint8Array>;
};

export function getSnappy(): SnappyLib | { kModuleError: MongoMissingDependencyError } {
  try {
    // Ensure you always wrap an optional require in the try block NODE-3199
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const value = require('snappy');
    return value;
  } catch (error) {
    const kModuleError = new MongoMissingDependencyError(
      'Optional module `snappy` not found. Please install it to enable snappy compression',
      { cause: error, dependencyName: 'snappy' }
    );
    return { kModuleError };
  }
}

export type SocksLib = {
  SocksClient: {
    createConnection(options: {
      command: 'connect';
      destination: { host: string; port: number };
      proxy: {
        /** host and port are ignored because we pass existing_socket */
        host: 'iLoveJavaScript';
        port: 0;
        type: 5;
        userId?: string;
        password?: string;
      };
      timeout?: number;
      /** We always create our own socket, and pass it to this API for proxy negotiation */
      existing_socket: Stream;
    }): Promise<{ socket: Stream }>;
  };
};

export function getSocks(): SocksLib | { kModuleError: MongoMissingDependencyError } {
  try {
    // Ensure you always wrap an optional require in the try block NODE-3199
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const value = require('socks');
    return value;
  } catch (error) {
    const kModuleError = new MongoMissingDependencyError(
      'Optional module `socks` not found. Please install it to connections over a SOCKS5 proxy',
      { cause: error, dependencyName: 'socks' }
    );
    return { kModuleError };
  }
}

/** A utility function to get the instance of mongodb-client-encryption, if it exists. */
export function getMongoDBClientEncryption():
  | typeof import('mongodb-client-encryption')
  | { kModuleError: MongoMissingDependencyError } {
  let mongodbClientEncryption = null;

  try {
    // NOTE(NODE-3199): Ensure you always wrap an optional require literally in the try block
    // Cannot be moved to helper utility function, bundlers search and replace the actual require call
    // in a way that makes this line throw at bundle time, not runtime, catching here will make bundling succeed
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mongodbClientEncryption = require('mongodb-client-encryption');
  } catch (error) {
    const kModuleError = new MongoMissingDependencyError(
      'Optional module `mongodb-client-encryption` not found. Please install it to use auto encryption or ClientEncryption.',
      { cause: error, dependencyName: 'mongodb-client-encryption' }
    );
    return { kModuleError };
  }

  return mongodbClientEncryption;
}
