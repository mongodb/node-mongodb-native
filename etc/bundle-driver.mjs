#!/usr/bin/env node
import fs from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');

// The driver's Node.js footprint. Any other built-in import fails the bundle (and so every
// bundled/nodeless test run) before tests start. Shrink freely, grow only deliberately.
const ALLOWED_NODE_BUILTINS = new Set([
  'child_process',
  'crypto', // NODE-7424: runtime require for SCRAM-SHA-1
  'dns',
  'events',
  'fs',
  'fs/promises',
  'http',
  'net',
  'os',
  'process',
  'stream',
  'timers',
  'timers/promises',
  'tls',
  'url',
  'util',
  'zlib'
]);

const outdir = path.join(rootDir, 'test/tools/runner/bundle/');
await fs.rm(outdir, { recursive: true, force: true });

const outputBundleFile = path.join(outdir, 'driver-bundle.js');
await esbuild.build({
  entryPoints: [path.join(rootDir, 'test/mongodb_all.ts')],
  bundle: true,
  outfile: outputBundleFile,
  platform: 'browser',
  format: 'cjs',
  target: 'chrome112',
  external: [
    '@aws-sdk/credential-providers',
    '@mongodb-js/saslprep',
    '@mongodb-js/zstd',
    '@napi-rs/snappy*',
    'gcp-metadata',
    'kerberos',
    'mongodb-client-encryption',
    'mongodb-connection-string-url',
    'snappy',
    'socks'
  ],
  plugins: [
    {
      name: 'externalize-allowed-node-builtins',
      setup(build) {
        // Runs before esbuild's own resolution, so an npm package sharing a built-in's name
        // (e.g. `string_decoder`, `buffer`) cannot silently satisfy the import.
        build.onResolve({ filter: /.*/ }, args => {
          if (!isBuiltin(args.path)) return;
          const name = args.path.replace(/^node:/, '');
          if (ALLOWED_NODE_BUILTINS.has(name)) return { path: args.path, external: true };
          return {
            errors: [{ text: `Node.js built-in '${args.path}' is not in ALLOWED_NODE_BUILTINS` }]
          };
        });
      }
    }
  ],
  sourcemap: 'inline',
  logLevel: 'info'
});

// eslint-disable-next-line no-console
console.log(`✓ Driver bundle created at ${outputBundleFile}`);
