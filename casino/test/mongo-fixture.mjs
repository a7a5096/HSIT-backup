import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Store } from '../backend/store.mjs';
const replica=await MongoMemoryReplSet.create({replSet:{count:1,storageEngine:'wiredTiger'}});
export const mongoUri=replica.getUri();
const stores=[];
export async function makeStore(){const store=await Store.open({CASINO_MONGODB_URI:mongoUri,CASINO_MONGODB_DATABASE:'hsit_casino_test_'+randomUUID().replaceAll('-','')});stores.push(store);return store;}
after(async()=>{for(const store of stores)await store.close();await replica.stop();});
