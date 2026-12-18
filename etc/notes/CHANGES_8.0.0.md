# Changes in the MongoDB Node.js Driver v8

## About

The following is a detailed collection of the changes in the major v8 release of the `mongodb` package for Node.js.
The main focus of this release was keeping up with the Node.js runtime, a stricter and more predictable BSON library, and removing deprecated functionality. Read on for details!

> [!IMPORTANT]
> This is a list of changes relative to the latest 7.x release of the driver. ALL changes listed below are BREAKING unless indicated otherwise.
> Users migrating from an older version of the driver are advised to upgrade to the latest 7.x release before adopting v8, and to move off any APIs marked as deprecated in it.

## Contents

- [🛠️ Runtime and dependency updates](#%EF%B8%8F-runtime-and-dependency-updates)
  - [Minimum Node.js version is now v22.24.0](#minimum-nodejs-version-is-now-v22240)
  - [`bson` and `mongodb-connection-string-url` versions 8.0.0](#bson-and-mongodb-connection-string-url-versions-800)
  - [Optional peer dependency releases and version bumps](#optional-peer-dependency-releases-and-version-bumps)
- [🧬 BSON changes that affect driver users](#-bson-changes-that-affect-driver-users)
  - [BSON type objects from bson 7 are rejected](#bson-type-objects-from-bson-7-are-rejected)
  - [Symbol values throw instead of being silently dropped](#symbol-values-throw-instead-of-being-silently-dropped)
  - [`Timestamp` is no longer a `Long`](#timestamp-is-no-longer-a-long)
  - [Numeric constructors throw on malformed strings](#numeric-constructors-throw-on-malformed-strings)
  - [`DBRef` keeps dots in the collection name](#dbref-keeps-dots-in-the-collection-name)
  - [`EJSON.stringify` throws on null bytes in field names](#ejsonstringify-throws-on-null-bytes-in-field-names)
  - [`Binary.toExtendedJSON()` only encodes the written bytes](#binarytoextendedjson-only-encodes-the-written-bytes)
  - [Other BSON changes](#other-bson-changes)
- [💥 Misc breaking improvements](#-misc-breaking-improvements)
  - [Index options are no longer filtered by the driver, `allowUnknownIndexOptions` is removed](#index-options-are-no-longer-filtered-by-the-driver-allowunknownindexoptions-is-removed)
- [📜 Removal of deprecated functionality](#-removal-of-deprecated-functionality)
  - [`new_collection` is removed from `RenameOptions`](#new_collection-is-removed-from-renameoptions)
  - [`SelectServerOptions` is now internal](#selectserveroptions-is-now-internal)
- [⚠️ ALL BREAKING CHANGES](#%EF%B8%8F-all-breaking-changes)

## 🛠️ Runtime and dependency updates

### Minimum Node.js version is now v22.24.0

The minimum supported Node.js version is now [v22.24.0](https://nodejs.org/en/blog/release/v22.24.0). Node.js 20 reached end of life on 2026-04-30. We strive to keep our minimum supported Node.js version in sync with the runtime's [release cadence](https://nodejs.dev/en/about/releases/) to keep up with the latest security updates and modern language features.

On older versions, npm prints an `EBADENGINE` warning at install time, or fails the install when `engine-strict` is enabled.

### `bson` and `mongodb-connection-string-url` versions 8.0.0

This driver version has been updated to use `bson@8.0.0` and `mongodb-connection-string-url@8.0.0`, which match the driver's Node.js runtime version support. BSON functionality re-exported from the driver is furthermore subject to the changes outlined in the [BSON V8 release notes](https://github.com/mongodb/js-bson/releases/tag/v8.0.0). The changes most likely to affect driver users are summarized [below](#-bson-changes-that-affect-driver-users).

### Optional peer dependency releases and version bumps

- `@mongodb-js/zstd` optional peer dependency minimum version raised to `8.0.0`, dropped support for `7.x`
- `kerberos` optional peer dependency minimum version raised to `8.0.0`, dropped support for `7.x`
- `mongodb-client-encryption` optional peer dependency minimum version raised to `8.0.0`, dropped support for `7.x`

Additionally, the driver is now compatible with the following packages:

| Dependency                    | Previous Range | New Allowed Range |
| ----------------------------- | -------------- | ----------------- |
| @aws-sdk/credential-providers | ^3.806.0       | ^3.1105.0         |
| gcp-metadata                  | ^7.0.1         | ^9.0.3            |
| snappy                        | ^7.3.2         | ^7.4.3            |
| socks                         | ^2.8.6         | ^2.8.10           |

`@aws-sdk/credential-providers` 3.1105.0 is the SDK version bundled in the AWS Lambda Node.js 22 runtime, and `gcp-metadata` 9 requires Node.js 22.

## 🧬 BSON changes that affect driver users

The driver re-exports the BSON types (`ObjectId`, `Long`, `Timestamp`, `DBRef` and others) and uses `bson` to encode every command and document. The following `bson@8` changes are the ones driver users are most likely to notice. See the [BSON V8 release notes](https://github.com/mongodb/js-bson/releases/tag/v8.0.0) for the complete list.

### BSON type objects from bson 7 are rejected

bson 8 only serializes BSON type objects (`ObjectId`, `Long`, `Binary` and so on) that were created by bson 8. Passing one created by bson 7 to the driver, for example in a filter or a document to insert, throws a `BSONVersionError`:

```
BSONVersionError: Unsupported BSON version, bson types must be from bson 8.x.x
```

This happens when your application imports the BSON types from a separately installed `bson@7` package. Import them from `mongodb` instead, or upgrade your own `bson` dependency to `^8.0.0`, so that all your packages resolve to the same bson major version.

### Symbol values throw instead of being silently dropped

Documents that contain a JavaScript `Symbol` value now throw a `BSONError` when the driver serializes them, instead of leaving the field out:

```ts
await collection.insertOne({ _id: Symbol('abc') });
// driver v7: the _id field was left out, the server generated its own _id, and insertedId did not match it
// driver v8: throws a BSONError
```

A JavaScript `Symbol` cannot be represented in BSON. If you want a BSON symbol, create it with `new BSONSymbol('abc')`. Functions are not affected: they are still skipped unless `serializeFunctions` is set.

### `Timestamp` is no longer a `Long`

A BSON `Timestamp` is a pair of two unsigned 32 bit values: `t` (seconds since the Unix epoch) and `i` (an increment). It no longer extends `Long`, so the 64 bit integer methods it inherited are removed. They were deprecated in bson 7.3.0. This affects every `Timestamp` the driver returns, such as `operationTime`, `clusterTime` and change stream `clusterTime` values.

| driver v7 (deprecated)    | driver v8                                    |
| ------------------------- | -------------------------------------------- |
| `ts.getHighBits()`        | `ts.t`                                       |
| `ts.getLowBits()`         | `ts.i`                                       |
| `ts.toNumber()`           | `ts.toBigInt()`                              |
| `ts.add(other)`           | not available, a `Timestamp` is not a number |
| `Timestamp.fromNumber(n)` | `new Timestamp({ t, i })`                    |

### Numeric constructors throw on malformed strings

`new Int32(string)`, `new Double(string)`, `new Long(string)` and `Long.fromString()` now throw a `BSONError` when the string is not a valid number, instead of coercing it:

```ts
new Int32('abc'); // driver v7: Int32 { value: 0 }, driver v8: throws
new Double('abc'); // driver v7: Double { value: NaN }, driver v8: throws
Long.fromString('1234xxx5'); // driver v7: 1234, driver v8: throws
Long.fromString('9223372036854775808'); // driver v7: wraps to the minimum, driver v8: throws
```

`Int32` only accepts plain decimal integer strings, so `'1e3'` and `'1.0'` throw too. `Long.fromString` is now what `Long.fromStringStrict` was, and `Long.fromStringStrict` is removed. `Double` still accepts `'NaN'`, `'Infinity'` and `'-Infinity'`.

If you relied on the old lenient behavior, convert the string yourself first. For `Int32` and `Double`, pass `Number(value)`. For `Long`, use `Long.fromNumber(Number(value))`, which is exact up to `Number.MAX_SAFE_INTEGER`, or `Long.fromBigInt(BigInt(value))`, which keeps every digit of a value in the signed 64 bit range and throws on malformed input. Neither rejects a value outside that range: `Long.fromBigInt` wraps it around and `Long.fromNumber` clamps it to the largest or smallest `Long`.

### `DBRef` keeps dots in the collection name

`DBRef` no longer treats a collection name with one dot as `<db>.<collection>`:

```ts
new DBRef('foo.bar', id);
// driver v7: DBRef { collection: 'bar', db: 'foo' }
// driver v8: DBRef { collection: 'foo.bar', db: undefined }
```

This also applies to DBRefs read from the server: a stored `{ $ref: 'foo.bar', $id: ... }` now reads back with `collection: 'foo.bar'`. If you relied on the old behavior to set the database, pass it as the third argument: `new DBRef('bar', id, 'foo')`.

### `EJSON.stringify` throws on null bytes in field names

`EJSON.stringify()` and `EJSON.serialize()` now throw a `BSONError` when a document has a field name containing a null byte (`\x00`), matching `BSON.serialize()` and `EJSON.parse()`. Null bytes in values are still allowed.

### `Binary.toExtendedJSON()` only encodes the written bytes

A `Binary` made with `new Binary()` and filled with `put()` or `write()` has a larger buffer than its content; its `position` marks where the content ends. `toExtendedJSON()` used to encode the whole buffer, zero padding included. Now it encodes only the bytes up to `position`, so `EJSON.stringify()` output for such a `Binary` changes:

```ts
const bin = new Binary();
bin.put(1);
bin.put(2);
bin.put(3);
EJSON.stringify(bin);
// driver v7: {"$binary":{"base64":"AQIDAAAA…AAA=","subType":"00"}} (256 bytes)
// driver v8: {"$binary":{"base64":"AQID","subType":"00"}} (3 bytes)
```

A `Binary` read from the server, parsed from Extended JSON or created from a `Uint8Array` is not affected. If you compare EJSON output produced by driver v7 and driver v8 for such values, expect them to differ.

### Other BSON changes

- The deprecated static `ObjectId.cacheHexString` flag has been removed. `ObjectId.toHexString()` is already fast and no longer caches its result.
- `BSON.onDemand.ByteUtils` and `BSON.onDemand.NumberUtils` have been removed. Use the top-level `BSON.ByteUtils` and `BSON.NumberUtils` instead.
- `BSON.ByteUtils.toUTF8` and `BSON.ByteUtils.fromUTF8` kept their names, but each now does what the other did before: `toUTF8(string)` returns bytes and `fromUTF8(bytes, start, end, fatal)` returns a string, matching `toHex`/`fromHex` and `toBase64`/`fromBase64`. Because the names are unchanged, plain JavaScript will not report an error for a call you missed.

## 💥 Misc breaking improvements

### Index options are no longer filtered by the driver, `allowUnknownIndexOptions` is removed

`createIndex` and `createIndexes` now send every index option to the server, which validates them. Before, the driver dropped options it did not recognise unless you passed `allowUnknownIndexOptions: true`. That parameter is removed, and its behavior is now the default.

This means an option that was silently ignored before, for example a typo or a leftover, is now rejected by the server with an error. Options the server supports but the driver does not know about yet (like `prepareUnique`) now work without any flag.

`collection.createIndex` and `db.createIndex` take index options and command options as two separate, optional parameters, and the second parameter now holds index options only. For `collection.createIndex` this removes the deprecated two-parameter form that mixed both in one object; the three-parameter form is already available in driver v7. `db.createIndex`, which only had the combined form, now has the same three-parameter signature:

```ts
// before (driver v7)
await collection.createIndex({ a: 1 }, { unique: true, commitQuorum: 2 });
await db.createIndex('coll', { a: 1 }, { unique: true, commitQuorum: 2 });

// after (driver v8)
await collection.createIndex({ a: 1 }, { unique: true }, { commitQuorum: 2 });
await db.createIndex('coll', { a: 1 }, { unique: true }, { commitQuorum: 2 });
```

If your code builds one combined options object, split it before the call. Command options configure the `createIndexes` command itself. The example below moves the ones you are most likely to pass: `commitQuorum`, `writeConcern`, `maxTimeMS`, `comment`, `session` and `readPreference`.

```ts
// before (driver v7)
await collection.createIndex(spec, combinedOptions);

// after (driver v8)
const { commitQuorum, writeConcern, maxTimeMS, comment, session, readPreference, ...indexOptions } =
  combinedOptions;
await collection.createIndex(spec, indexOptions, {
  commitQuorum,
  writeConcern,
  maxTimeMS,
  comment,
  session,
  readPreference
});
```

That list is not complete. Every field of the `CreateIndexOptions` type is a command option, including the serialization options such as `ignoreUndefined` and `serializeFunctions`, so move any of those to the third parameter as well. Fields that are not part of `CreateIndexOptions` are index options.

Index options accept any field, so the compiler does not catch command options such as `writeConcern`, `maxTimeMS`, `commitQuorum` or `comment` left in the second parameter. The server rejects them with an `InvalidIndexSpecificationOption` error.

`CreateIndexesOptions` now holds only command options, like `CreateIndexOptions`, and no longer accepts index options. The third parameter of `createIndexes` (`allowUnknownIndexOptions`) is removed as well.

## 📜 Removal of deprecated functionality

### `new_collection` is removed from `RenameOptions`

The `new_collection` option of `Collection.rename()` and `Db.renameCollection()` had no effect and has been deprecated since 7.1.0. It is removed, so passing it is now a TypeScript compile error. Remove it from your calls; there is no change in behavior.

### `SelectServerOptions` is now internal

`SelectServerOptions` is no longer part of the public API and is not included in the type definitions. It was deprecated in 7.9.0 and was not used by any public API.

## ⚠️ ALL BREAKING CHANGES

- **NODE-7714:** update dependencies and peer dependencies for V8 ([#5170](https://github.com/mongodb/node-mongodb-native/issues/5170))
- **NODE-7707:** require Node.js 22.24.0 or later ([#5165](https://github.com/mongodb/node-mongodb-native/issues/5165))
- **NODE-7868:** remove allowUnknownIndexOptions from createIndex and createIndexes ([#5154](https://github.com/mongodb/node-mongodb-native/issues/5154))
- **NODE-7332:** remove the deprecated new_collection option from rename ([#5164](https://github.com/mongodb/node-mongodb-native/issues/5164))
- **NODE-7342:** make SelectServerOptions internal ([#5149](https://github.com/mongodb/node-mongodb-native/issues/5149))
