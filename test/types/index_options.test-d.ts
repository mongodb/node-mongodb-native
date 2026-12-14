import { expectAssignable, expectError, expectNotAssignable, expectNotDeprecated } from 'tsd';

import type {
  Collection,
  CreateIndexesOptions,
  CreateIndexOptions,
  Db,
  IndexDescription,
  IndexDescriptionInfo,
  IndexOptions
} from '../mongodb';

// test that all valid index options are allowed in IndexDescription
expectAssignable<IndexDescription>({ key: {}, background: true });
expectAssignable<IndexDescription>({ key: {}, expireAfterSeconds: 2400 });
expectAssignable<IndexDescription>({ key: {}, name: 'index_1' });
expectAssignable<IndexDescription>({ key: {}, sparse: true });
expectAssignable<IndexDescription>({ key: {}, storageEngine: {} });
expectAssignable<IndexDescription>({ key: {}, unique: true });
expectAssignable<IndexDescription>({ key: {}, version: 1 });
expectAssignable<IndexDescription>({ key: {}, default_language: 'english' });
expectAssignable<IndexDescription>({ key: {}, language_override: 'english' });
expectAssignable<IndexDescription>({ key: {}, textIndexVersion: 2 });
expectAssignable<IndexDescription>({ key: {}, weights: {} });
expectAssignable<IndexDescription>({ key: {}, '2dsphereIndexVersion': 2 });
expectAssignable<IndexDescription>({ key: {}, bits: 1 });
expectAssignable<IndexDescription>({ key: {}, max: 1.1 });
expectAssignable<IndexDescription>({ key: {}, min: 9.9 });
expectAssignable<IndexDescription>({ key: {}, bucketSize: 100 });
expectAssignable<IndexDescription>({ key: {}, partialFilterExpression: {} });
expectAssignable<IndexDescription>({ key: {}, collation: { locale: 'en' } });
expectAssignable<IndexDescription>({ key: {}, wildcardProjection: {} });
expectAssignable<IndexDescription>({ key: {}, hidden: true });
expectNotAssignable<IndexDescription>({ key: {}, invalidOption: 2400 });

// `IndexOptions` holds options for the index itself. It uses the names the index management
// specification defines, which differ from the field names the `createIndexes` command expects for
// three of them (`version`, `defaultLanguage`, `languageOverride`).
expectAssignable<IndexOptions>({ expireAfterSeconds: 2400 });
expectAssignable<IndexOptions>({ name: 'index_1' });
expectAssignable<IndexOptions>({ sparse: true });
expectAssignable<IndexOptions>({ storageEngine: {} });
expectAssignable<IndexOptions>({ unique: true });
expectAssignable<IndexOptions>({ version: 1 });
expectAssignable<IndexOptions>({ defaultLanguage: 'english' });
expectAssignable<IndexOptions>({ languageOverride: 'language' });
expectAssignable<IndexOptions>({ textIndexVersion: 2 });
expectAssignable<IndexOptions>({ weights: {} });
expectAssignable<IndexOptions>({ '2dsphereIndexVersion': 2 });
expectAssignable<IndexOptions>({ bits: 1 });
expectAssignable<IndexOptions>({ max: 1.1 });
expectAssignable<IndexOptions>({ min: 9.9 });
expectAssignable<IndexOptions>({ bucketSize: 100 });
expectAssignable<IndexOptions>({ partialFilterExpression: {} });
expectAssignable<IndexOptions>({ collation: { locale: 'en' } });
expectAssignable<IndexOptions>({ wildcardProjection: {} });
expectAssignable<IndexOptions>({ hidden: true });

// 2dsphere cell levels are supported by the server but are not modelled by the driver; they are
// accepted because `IndexOptions` is open, and passed through to the server for validation.
expectAssignable<IndexOptions>({ finestIndexedLevel: 15 });
expectAssignable<IndexOptions>({ coarsestIndexedLevel: 3 });

// `IndexOptions` is intentionally open so that index options the driver has not learned about yet
// can be supplied and passed through to the server for validation.
expectAssignable<IndexOptions>({ anOptionTheDriverDoesNotKnowAbout: true });

// `CreateIndexOptions` holds options for the `createIndexes` command, not for the index. The
// command level options it does not declare itself are inherited from `CommandOperationOptions`.
expectAssignable<CreateIndexOptions>({ commitQuorum: 2 });
expectAssignable<CreateIndexOptions>({ commitQuorum: 'votingMembers' });
expectAssignable<CreateIndexOptions>({ maxTimeMS: 1000 });
expectAssignable<CreateIndexOptions>({ comment: 'a comment' });
expectAssignable<CreateIndexOptions>({ writeConcern: { w: 1 } });
expectAssignable<CreateIndexOptions>({ timeoutMS: 1000 });

// `collation` belongs on the index description, not at the command root, so it is omitted.
expectNotAssignable<CreateIndexOptions>({ collation: { locale: 'en' } });
// index options do not belong in the command options bag
expectNotAssignable<CreateIndexOptions>({ unique: true });

// `CreateIndexesOptions` is the same type as `CreateIndexOptions`, so an option that is not declared
// on it is caught at compile time.
expectNotAssignable<CreateIndexesOptions>({ anOptionTheDriverDoesNotKnowAbout: true });

// `createIndexes` takes index options from `IndexDescription`, and `listIndexes` returns them on
// `IndexDescriptionInfo`. None of these options is deprecated.
declare const description: IndexDescription;
expectNotDeprecated(description.unique);
expectNotDeprecated(description.default_language);
expectNotDeprecated(description.expireAfterSeconds);
declare const listed: IndexDescriptionInfo;
expectNotDeprecated(listed.unique);
expectNotDeprecated(listed.default_language);

// `createIndex` takes the index options and the command options as separate, optional parameters.
declare const collection: Collection;
expectNotDeprecated(collection.createIndex({ a: 1 }));
expectNotDeprecated(collection.createIndex({ a: 1 }, { unique: true }));
expectNotDeprecated(collection.createIndex({ a: 1 }, undefined, { commitQuorum: 2 }));
expectNotDeprecated(collection.createIndex({ a: 1 }, { unique: true }, { commitQuorum: 2 }));
expectNotDeprecated(collection.createIndex({ a: 1 }, undefined, undefined));
// index options do not belong in the command options
expectError(collection.createIndex({ a: 1 }, { unique: true }, { unique: true }));

// `Db.createIndex` takes the same parameters, after the collection name.
declare const db: Db;
expectNotDeprecated(db.createIndex('c', { a: 1 }));
expectNotDeprecated(db.createIndex('c', { a: 1 }, { unique: true }));
expectNotDeprecated(db.createIndex('c', { a: 1 }, undefined, { commitQuorum: 2 }));
expectNotDeprecated(db.createIndex('c', { a: 1 }, { unique: true }, { commitQuorum: 2 }));
expectError(db.createIndex('c', { a: 1 }, { unique: true }, { unique: true }));
