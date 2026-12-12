import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
const db=new PGlite();
beforeAll(async()=>{
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE TABLE "Store" (id TEXT PRIMARY KEY); ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated;`);
  await db.exec(readFileSync('prisma/migrations/20261211090000_store_channel_onboarding/migration.sql','utf8'));
  await db.exec(readFileSync('prisma/migrations/20261211150000_meta_authorization_lifecycle/migration.sql','utf8'));
  await db.exec(readFileSync('prisma/migrations/20261211163000_messenger_managed_page_barrier/migration.sql', 'utf8'));
});
afterAll(()=>db.close());
it('revokes inherited default table grants as well as PUBLIC access for all private channel tables',async()=>{
  for(const table of ['StoreChannelConnection','StoreChannelAuthorization','MetaAuthorizationRevocation','MetaDataDeletionReceipt','MessengerManagedPage'])for(const role of ['anon','authenticated']){
    const result=await db.query('SELECT has_table_privilege($1,$2,\'SELECT\') AS readable,has_table_privilege($1,$2,\'INSERT\') AS writable',[role,'"'+table+'"']);
    expect(result.rows).toEqual([{readable:false,writable:false}]);
  }
});
it('keeps RLS enabled on all tables even when default privileges would have exposed them',async()=>{
  expect((await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname IN ('StoreChannelConnection','StoreChannelAuthorization','MetaAuthorizationRevocation','MetaDataDeletionReceipt','MessengerManagedPage')`)).rows).toEqual(Array.from({length:5},()=>({relrowsecurity:true})));
});
