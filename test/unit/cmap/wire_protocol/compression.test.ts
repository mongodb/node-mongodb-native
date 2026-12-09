import * as zstd from '@mongodb-js/zstd';
import { expect } from 'chai';
import * as Module from 'module';
import * as sinon from 'sinon';
import * as zlib from 'zlib';

import {
  compress,
  Compressor,
  decompress,
  getZstdLibrary,
  MongoMissingDependencyError
} from '../../../mongodb';

const hasBuiltInZstd =
  typeof zlib.zstdCompress === 'function' && typeof zlib.zstdDecompress === 'function';

describe('compression', function () {
  describe('.compress()', function () {
    context('when the agreed compressor is zstd', function () {
      const buffer = Buffer.from('test', 'utf8');

      context('when a level is not provided', function () {
        const options = { agreedCompressor: 'zstd' as const, zlibCompressionLevel: 0 };

        it('produces data that @mongodb-js/zstd can decompress', async function () {
          const data = await compress(options, buffer);
          // decompress throws if the message is not zstd compressed
          expect(await zstd.decompress(Buffer.from(data))).to.deep.equal(buffer);
        });
      });
    });

    context('when the agreed compressor is zlib', () => {
      const options = { agreedCompressor: 'zlib' as const, zlibCompressionLevel: 2 };
      const input = Buffer.from('test', 'utf8');

      it('compresses input with zlib', async () => {
        const data = await compress(options, input);
        // https://www.rfc-editor.org/rfc/rfc1950 (always leads with 0x78)
        expect(data.toString('hex', 0, 1)).to.equal('78');
      });
    });

    context('when the agreed compressor is snappy', () => {
      const options = { agreedCompressor: 'snappy' as const, zlibCompressionLevel: 2 };
      const input = Buffer.from('test', 'utf8');

      it('compresses input with snappy', async () => {
        // https://github.com/google/snappy/blob/main/format_description.txt#L18
        // Snappy starts with the length of the uncompressed data in bytes
        const data = await compress(options, input);
        expect(data.toString('hex', 0, 1)).to.equal('04');
      });
    });
  });

  describe('.decompress()', function () {
    context('when the agreed compressor is zstd', function () {
      const buffer = Buffer.from('test', 'utf8');
      const options = { agreedCompressor: 'zstd' as const, zlibCompressionLevel: 0 };

      it('decompresses the data', async function () {
        const data = await compress(options, buffer);
        const decompressed = await decompress(Compressor.zstd, data);
        expect(decompressed).to.deep.equal(buffer);
      });

      it('decompresses data compressed by @mongodb-js/zstd', async function () {
        const data = await zstd.compress(buffer, 3);
        const decompressed = await decompress(Compressor.zstd, data);
        expect(decompressed).to.deep.equal(buffer);
      });
    });

    context('when the input has a compressorID corresponding to zlib', () => {
      // zlib compressed string "test"
      const input = Buffer.from('785e2b492d2e0100045d01c1', 'hex');

      it('decompresses input with zlib', async () => {
        const data = await decompress(Compressor.zlib, input);
        expect(data.toString('utf8')).to.equal('test');
      });
    });

    context('when the agreed compressor is snappy', () => {
      // https://github.com/google/snappy/blob/main/format_description.txt#L18
      // 0x04 is the size, 0x0c are flags
      const input = Buffer.from('040c' + Buffer.from('test', 'utf8').toString('hex'), 'hex');

      it('decompresses input with snappy', async () => {
        const data = await decompress(Compressor.snappy, input);
        expect(data.toString('utf8')).to.equal('test');
      });
    });
  });
});

describe('getZstdLibrary()', function () {
  const buffer = Buffer.from('test', 'utf8');

  // Makes `require('@mongodb-js/zstd')` fail the way it does when the package is not installed
  function hideAddon() {
    const originalLoad = (Module as any)._load;
    sinon.stub(Module as any, '_load').callsFake(function (
      this: unknown,
      request: string,
      ...rest
    ) {
      if (request === '@mongodb-js/zstd') {
        throw new Error("Cannot find module '@mongodb-js/zstd'");
      }
      return originalLoad.call(this, request, ...rest);
    });
  }

  function hideBuiltIn() {
    // Node.js versions before 22.15.0 have no built-in zstd, so there is nothing to hide
    if (hasBuiltInZstd) {
      sinon.stub(zlib, 'zstdCompress').value(undefined);
      sinon.stub(zlib, 'zstdDecompress').value(undefined);
    }
  }

  afterEach(function () {
    sinon.restore();
  });

  context('when @mongodb-js/zstd is installed', function () {
    it('prefers @mongodb-js/zstd over the built-in implementation', async function () {
      const addonCompress = sinon.spy(zstd, 'compress');
      const addonDecompress = sinon.spy(zstd, 'decompress');
      const builtInCompress = hasBuiltInZstd ? sinon.spy(zlib, 'zstdCompress') : null;
      const builtInDecompress = hasBuiltInZstd ? sinon.spy(zlib, 'zstdDecompress') : null;

      const library = getZstdLibrary();
      if ('kModuleError' in library) throw library.kModuleError;
      const compressed = await library.compress(buffer, 3);
      expect(await library.decompress(compressed)).to.deep.equal(buffer);

      expect(addonCompress).to.have.been.calledOnceWith(buffer, 3);
      expect(addonDecompress).to.have.been.calledOnce;
      if (builtInCompress && builtInDecompress) {
        expect(builtInCompress).to.not.have.been.called;
        expect(builtInDecompress).to.not.have.been.called;
      }
    });

    it('uses @mongodb-js/zstd when Node.js does not provide built-in zstd', async function () {
      hideBuiltIn();
      const addonCompress = sinon.spy(zstd, 'compress');
      const addonDecompress = sinon.spy(zstd, 'decompress');

      const library = getZstdLibrary();
      if ('kModuleError' in library) throw library.kModuleError;
      const compressed = await library.compress(buffer, 3);
      expect(await library.decompress(compressed)).to.deep.equal(buffer);

      expect(addonCompress).to.have.been.calledOnceWith(buffer, 3);
      expect(addonDecompress).to.have.been.calledOnce;
    });
  });

  context('when @mongodb-js/zstd is not installed', function () {
    beforeEach(function () {
      hideAddon();
    });

    context('when Node.js provides built-in zstd', function () {
      beforeEach(function () {
        if (!hasBuiltInZstd) {
          this.skip();
        }
      });

      it('falls back to the built-in implementation', async function () {
        const builtInCompress = sinon.spy(zlib, 'zstdCompress');
        const builtInDecompress = sinon.spy(zlib, 'zstdDecompress');
        const addonCompress = sinon.spy(zstd, 'compress');
        const addonDecompress = sinon.spy(zstd, 'decompress');

        const library = getZstdLibrary();
        if ('kModuleError' in library) throw library.kModuleError;
        const compressed = await library.compress(buffer, 3);
        expect(await library.decompress(compressed)).to.deep.equal(buffer);

        expect(builtInCompress).to.have.been.calledOnce;
        expect(builtInDecompress).to.have.been.calledOnce;
        expect(addonCompress).to.not.have.been.called;
        expect(addonDecompress).to.not.have.been.called;
      });

      it('passes the compression level to the built-in implementation', async function () {
        const builtInCompress = sinon.spy(zlib, 'zstdCompress');

        const library = getZstdLibrary();
        if ('kModuleError' in library) throw library.kModuleError;
        await library.compress(buffer, 7);

        expect(builtInCompress.firstCall.args[1]).to.deep.equal({
          params: { [zlib.constants.ZSTD_c_compressionLevel]: 7 }
        });
      });

      it('produces data that @mongodb-js/zstd can decompress', async function () {
        const library = getZstdLibrary();
        if ('kModuleError' in library) throw library.kModuleError;
        const compressed = await library.compress(buffer, 3);
        expect(await zstd.decompress(Buffer.from(compressed))).to.deep.equal(buffer);
      });

      it('decompresses data compressed by @mongodb-js/zstd', async function () {
        const library = getZstdLibrary();
        if ('kModuleError' in library) throw library.kModuleError;
        const compressed = await zstd.compress(buffer, 3);
        expect(await library.decompress(compressed)).to.deep.equal(buffer);
      });
    });

    context('when Node.js does not provide built-in zstd', function () {
      beforeEach(function () {
        hideBuiltIn();
      });

      it('returns a missing dependency error', function () {
        const library = getZstdLibrary();

        expect(library)
          .to.have.property('kModuleError')
          .that.is.instanceOf(MongoMissingDependencyError);
        expect(library).to.have.nested.property('kModuleError.dependencyName', 'zstd');
      });
    });
  });

  context('when a list of libraries is given', function () {
    it("does not load the add-on when the list is ['built-in']", function () {
      if (!hasBuiltInZstd) {
        this.skip();
      }
      const load = sinon.spy(Module as any, '_load');

      const library = getZstdLibrary(['built-in']);

      expect(library).to.not.have.property('kModuleError');
      expect(load.getCalls().map(call => call.args[0])).to.not.include('@mongodb-js/zstd');
    });

    it("prefers the built-in implementation when the list is ['built-in', 'add-on']", async function () {
      if (!hasBuiltInZstd) {
        this.skip();
      }
      const builtInCompress = sinon.spy(zlib, 'zstdCompress');
      const addonCompress = sinon.spy(zstd, 'compress');

      const library = getZstdLibrary(['built-in', 'add-on']);
      if ('kModuleError' in library) throw library.kModuleError;
      await library.compress(buffer, 3);

      expect(builtInCompress).to.have.been.calledOnce;
      expect(addonCompress).to.not.have.been.called;
    });

    it("returns an error that mentions the option when the list is ['add-on'] and it is not installed", function () {
      hideAddon();

      const library = getZstdLibrary(['add-on']);

      expect(library)
        .to.have.property('kModuleError')
        .that.is.instanceOf(MongoMissingDependencyError);
      expect(library)
        .to.have.nested.property('kModuleError.message')
        .that.includes('zstdLibraries');
    });

    it("returns an error that mentions the option when the list is ['built-in'] and Node.js has no built-in zstd", function () {
      hideBuiltIn();

      const library = getZstdLibrary(['built-in']);

      expect(library)
        .to.have.property('kModuleError')
        .that.is.instanceOf(MongoMissingDependencyError);
      expect(library)
        .to.have.nested.property('kModuleError.message')
        .that.includes('zstdLibraries');
    });
  });
});

describe('zstd library selection per call', function () {
  const buffer = Buffer.from('test', 'utf8');

  beforeEach(function () {
    if (!hasBuiltInZstd) {
      this.skip();
    }
  });

  afterEach(function () {
    sinon.restore();
  });

  it('compresses with the library given in the options of each call', async function () {
    const builtInCompress = sinon.spy(zlib, 'zstdCompress');
    const addonCompress = sinon.spy(zstd, 'compress');

    await compress(
      { agreedCompressor: 'zstd', zlibCompressionLevel: 0, zstdLibraries: ['built-in'] },
      buffer
    );
    await compress(
      { agreedCompressor: 'zstd', zlibCompressionLevel: 0, zstdLibraries: ['add-on'] },
      buffer
    );

    expect(builtInCompress).to.have.been.calledOnce;
    expect(addonCompress).to.have.been.calledOnce;
  });

  it('decompresses with the library given for each call', async function () {
    const compressed = await zstd.compress(buffer, 3);
    const builtInDecompress = sinon.spy(zlib, 'zstdDecompress');
    const addonDecompress = sinon.spy(zstd, 'decompress');

    expect(await decompress(Compressor.zstd, compressed, ['built-in'])).to.deep.equal(buffer);
    expect(await decompress(Compressor.zstd, compressed, ['add-on'])).to.deep.equal(buffer);

    expect(builtInDecompress).to.have.been.calledOnce;
    expect(addonDecompress).to.have.been.calledOnce;
  });
});
