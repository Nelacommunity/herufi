// Copies every Supabase Storage image the database links to into Cloudflare R2, then points the
// database at the R2 copies. Supabase originals are left in place (delete them later, by hand).
//
//   node --env-file=.env.prod scripts/migrate-images-to-r2.mjs            dry run: report only
//   node --env-file=.env.prod scripts/migrate-images-to-r2.mjs --apply    copy + update links
//   node --env-file=.env.prod scripts/migrate-images-to-r2.mjs --rollback scripts/image-migration-<time>.json
//
// Needs SUPABASE_DB_URL, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET and
// NEXT_PUBLIC_IMAGES_URL. Safe to run again: links already on R2 are skipped.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { AwsClient } from 'aws4fetch';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ROLLBACK = args.includes('--rollback') ? args[args.indexOf('--rollback') + 1] : null;
const env = (k) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing ${k}. Add it to the env file you pass with --env-file.`); process.exit(1); }
  return v;
};

const dbUrl = env('SUPABASE_DB_URL');
const noSsl = /localhost|127\.0\.0\.1|sslmode=disable/.test(dbUrl);
const db = new pg.Client({ connectionString: dbUrl.replace(/[?&]sslmode=disable/, ''), ssl: noSsl ? false : { rejectUnauthorized: false } });
await db.connect();

const MARKER = '/storage/v1/object/public/';
// Supabase public object URL: https://<project>/storage/v1/object/public/<bucket>/<path>
const URL_RE = /https?:\/\/[^\s"'<>\\]+\/storage\/v1\/object\/public\/[^\s"'<>\\?#]+/g;

/** Every text/varchar/jsonb column in public whose values contain a Supabase Storage link. */
async function columnsWithLinks() {
  const { rows: cols } = await db.query(`
    select c.table_name, c.column_name, c.data_type
    from information_schema.columns c join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.data_type in ('text', 'character varying', 'jsonb', 'json')
    order by 1, 2`);
  const found = [];
  for (const c of cols) {
    const { rows } = await db.query(
      `select count(*)::int as n from public.${pg.escapeIdentifier(c.table_name)} where ${pg.escapeIdentifier(c.column_name)}::text like $1`,
      [`%${MARKER}%`],
    );
    if (rows[0].n > 0) found.push({ ...c, rows: rows[0].n });
  }
  return found;
}

/** Replaces `from` with `to` in every matching column (text and json alike). */
async function replaceEverywhere(columns, from, to) {
  for (const c of columns) {
    const col = pg.escapeIdentifier(c.column_name);
    const tbl = `public.${pg.escapeIdentifier(c.table_name)}`;
    const cast = c.data_type === 'jsonb' || c.data_type === 'json' ? `::${c.data_type}` : '';
    await db.query(`update ${tbl} set ${col} = replace(${col}::text, $1, $2)${cast} where ${col}::text like '%' || $1 || '%'`, [from, to]);
  }
}

if (ROLLBACK) {
  const log = JSON.parse(readFileSync(ROLLBACK, 'utf8'));
  const columns = log.columns;
  console.log(`Rolling back ${log.moved.length} links using ${ROLLBACK}…`);
  await db.query('begin');
  for (const m of log.moved) await replaceEverywhere(columns, m.to, m.from);
  await db.query('commit');
  console.log('Done. The database links point at Supabase Storage again (the R2 copies were not deleted).');
  await db.end();
  process.exit(0);
}

const accountId = env('R2_ACCOUNT_ID');
const bucket = env('R2_BUCKET');
const publicBase = env('NEXT_PUBLIC_IMAGES_URL').replace(/\/$/, '');
const r2 = new AwsClient({ accessKeyId: env('R2_ACCESS_KEY_ID'), secretAccessKey: env('R2_SECRET_ACCESS_KEY'), service: 's3', region: 'auto' });
// R2_ENDPOINT overrides the R2 address (used only to test against a local S3-compatible store).
const endpoint = (process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/$/, '');
const objectUrl = (key) => `${endpoint}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;

/** Where a Supabase object goes in R2. Avatars keep `<user id>/…` so per-user cleanup still works. */
function keyFor(url) {
  const rest = decodeURIComponent(new URL(url).pathname.split(MARKER)[1] ?? '');
  const [sbBucket, ...parts] = rest.split('/');
  const path = parts.join('/');
  if (sbBucket === 'avatars') return `avatars/${path}`;
  if (sbBucket === 'category-images') return `categories/legacy/${path.replace(/^categories\//, '')}`;
  if (sbBucket === 'product-images') return `products/legacy/${path.replace(/^products\//, '')}`;
  return `legacy/${sbBucket}/${path}`;
}

const columns = await columnsWithLinks();
if (!columns.length) {
  console.log('No Supabase Storage links found in the database. Nothing to move.');
  await db.end();
  process.exit(0);
}
console.log('Columns with Supabase Storage links:');
for (const c of columns) console.log(`  ${c.table_name}.${c.column_name}: ${c.rows} row(s)`);

const urls = new Set();
for (const c of columns) {
  const { rows } = await db.query(
    `select ${pg.escapeIdentifier(c.column_name)}::text as v from public.${pg.escapeIdentifier(c.table_name)} where ${pg.escapeIdentifier(c.column_name)}::text like $1`,
    [`%${MARKER}%`],
  );
  for (const r of rows) for (const m of r.v.matchAll(URL_RE)) urls.add(m[0]);
}
console.log(`\n${urls.size} distinct image file(s) to move to R2 bucket "${bucket}" (${publicBase}).`);

if (!APPLY) {
  for (const u of [...urls].slice(0, 5)) console.log(`  ${u}\n    → ${publicBase}/${keyFor(u)}`);
  if (urls.size > 5) console.log(`  …and ${urls.size - 5} more`);
  console.log('\nDry run: nothing was copied or changed. Run again with --apply to move them.');
  await db.end();
  process.exit(0);
}

const moved = [];
const failed = [];
const queue = [...urls];
async function worker() {
  while (queue.length) {
    const from = queue.shift();
    const key = keyFor(from);
    try {
      const res = await fetch(from);
      if (!res.ok) throw new Error(`download ${res.status}`);
      const body = new Uint8Array(await res.arrayBuffer());
      const type = res.headers.get('content-type') || 'application/octet-stream';
      const put = await r2.fetch(objectUrl(key), { method: 'PUT', body, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' } });
      if (!put.ok) throw new Error(`R2 upload ${put.status}: ${(await put.text()).slice(0, 120)}`);
      // Confirm the copy is complete before any link changes.
      const head = await r2.fetch(objectUrl(key), { method: 'HEAD' });
      if (!head.ok || Number(head.headers.get('content-length')) !== body.byteLength) throw new Error('R2 copy check failed');
      moved.push({ from, to: `${publicBase}/${key}` });
      process.stdout.write('.');
    } catch (e) {
      failed.push({ from, error: e.message });
      process.stdout.write('x');
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log(`\nCopied ${moved.length}, failed ${failed.length}.`);

const logFile = fileURLToPath(new URL(`./image-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, import.meta.url));
writeFileSync(logFile, JSON.stringify({ columns, moved, failed }, null, 2));
console.log(`Log written to ${logFile} (keep it: --rollback uses it).`);

await db.query('begin');
try {
  for (const m of moved) await replaceEverywhere(columns, m.from, m.to);
  await db.query('commit');
  console.log(`Updated the database links for ${moved.length} image(s).`);
} catch (e) {
  await db.query('rollback');
  console.error('Updating links failed; nothing was changed in the database.', e.message);
  process.exitCode = 1;
}
if (failed.length) {
  console.log('These were NOT moved (their links still point at Supabase):');
  for (const f of failed) console.log(`  ${f.from}  (${f.error})`);
}
await db.end();
