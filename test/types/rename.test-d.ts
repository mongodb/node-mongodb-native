import { expectAssignable, expectError, expectNotAssignable } from 'tsd';

import { MongoClient, type RenameOptions } from '../mongodb';

const db = new MongoClient('').db();
const collection = db.collection('test');

expectAssignable<RenameOptions>({ dropTarget: true });

// new_collection was removed from RenameOptions, it had no effect
expectNotAssignable<RenameOptions>({ new_collection: true });
expectError(collection.rename('newName', { new_collection: true }));
expectError(db.renameCollection('oldName', 'newName', { new_collection: true }));
