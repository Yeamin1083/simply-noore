// Runs migration 001 on Postgres (PGlite) with Supabase's auth bits stubbed,
// then exercises every rule as anon, a random signed-in user, staff, manager and owner.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";

const db = new PGlite();
const migrations = process.argv.slice(2).map((f) => fs.readFileSync(f, "utf8"));

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗", name, extra); }
};
async function as(who, sql, params = []) {
  // who: null (anon) or a user id; role chosen accordingly, like Supabase's API gateway
  const role = who ? "authenticated" : "anon";
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who ?? ""}', false);
                 select set_config('request.headers', '{"x-forwarded-for":"203.0.113.${who ? 9 : 7}"}', false);
                 set role ${role};`);
  try { return await db.query(sql, params); }
  finally { await db.exec("reset role;"); }
}
async function expectError(name, who, sql, params, match) {
  try { await as(who, sql, params); ok(name, false, "(no error)"); }
  catch (e) { ok(name, !match || new RegExp(match, "i").test(e.message), `(got: ${e.message})`); }
}

// ── Supabase stubs ──
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated;
`);

console.log("Migration:");
for (const m of migrations) await db.exec(m);
ok("runs cleanly", true);
for (const m of migrations) await db.exec(m);
ok("re-runs cleanly (idempotent)", true);

const OWNER = "11111111-1111-1111-1111-111111111111";
const MANAGER = "22222222-2222-2222-2222-222222222222";
const STAFF = "33333333-3333-3333-3333-333333333333";
const STRANGER = "44444444-4444-4444-4444-444444444444";
const UNCONFIRMED = "55555555-5555-5555-5555-555555555555";
await db.exec(`
  insert into auth.users values
    ('${OWNER}', 'yeamin@example.com', now()), ('${MANAGER}', 'manager@example.com', now()),
    ('${STAFF}', 'staff@example.com', now()), ('${STRANGER}', 'random@example.com', now()),
    ('${UNCONFIRMED}', 'pending@example.com', null);
  insert into public.staff (email, role) values ('yeamin@example.com', 'owner');
`);

const order = (over = {}) => JSON.stringify({
  idempotencyKey: crypto.randomUUID(),
  customerName: "Farzana Yasmin", phone: "01712-345678", district: "Dhaka",
  address: "House 24, Road 7A, Dhanmondi", paymentMethod: "cod",
  deliveryCharge: 80, discount: 0,
  items: [{ productId: "p1", variantId: "v1", title: "Rawdah Draped Abaya", colorName: "Terracotta", size: "54", unitPrice: 6850, quantity: 1 }],
  ...over,
});

console.log("\nStaff management:");
let r0 = null;
try {
  await as(OWNER, `select public.owner_upsert_staff('manager@example.com','manager')`);
  await as(OWNER, `select public.owner_upsert_staff('staff@example.com','staff')`);
  await as(OWNER, `select public.owner_upsert_staff('pending@example.com','staff')`);
} catch (e) { r0 = e; }
ok("owner can add staff", !(r0 instanceof Error), r0?.message);
await expectError("staff can't add staff", STAFF, `select public.owner_upsert_staff('x@example.com','owner')`, [], "role");
await expectError("owner can't demote themselves", OWNER, `select public.owner_upsert_staff('yeamin@example.com','staff')`, [], "own owner");
const who = await as(STAFF, `select public.whoami() w`);
ok("whoami returns role", who.rows[0].w.role === "staff", JSON.stringify(who.rows[0].w));
const who2 = await as(UNCONFIRMED, `select public.whoami() w`);
ok("unconfirmed email gets no access", who2.rows[0].w.role === null);

console.log("\nCheckout (anonymous visitor):");
const key = crypto.randomUUID();
const p1 = await as(null, `select * from public.place_order($1::jsonb)`, [order({ idempotencyKey: key })]);
const o1 = p1.rows[0];
ok("order placed with SN number", /^SN-\d{4}-\d{5}$/.test(o1.order_id), o1.order_id);
ok("COD order starts pending / unpaid", o1.status === "pending" && o1.payment_status === "unpaid");
ok("total recalculated on server", o1.total === 6850 + 80, o1.total);
const p1b = await as(null, `select * from public.place_order($1::jsonb)`, [order({ idempotencyKey: key, customerName: "Someone Else" })]);
ok("same idempotency key returns the same order", p1b.rows[0].order_id === o1.order_id);
const cnt = await db.query(`select count(*)::int n from public.orders`);
ok("double submit didn't create a second order", cnt.rows[0].n === 1);

const p2 = await as(null, `select * from public.place_order($1::jsonb)`, [order({ phone: "01811111111", paymentMethod: "bkash", paymentReference: "9j47klp3q", payerPhone: "01811111111", discount: 999999,
  items: [{ title: "Layla Ensemble", unitPrice: 9800, quantity: 2 }, { title: "Safia Corset", unitPrice: 3450, quantity: 1 }] })]);
const o2 = p2.rows[0];
ok("bKash order awaits payment verification", o2.payment_status === "awaiting_verification");
ok("discount capped at 30% of subtotal", o2.total === 23050 - Math.floor(23050 * 0.3) + 80, o2.total);
const lines = await db.query(`select line_no, line_total from public.order_items where order_id = $1 order by line_no`, [o2.order_id]);
ok("line items stored with line totals", lines.rows.length === 2 && lines.rows[0].line_total === 19600);
const ref = await db.query(`select payment_reference from public.orders where id = $1`, [o2.order_id]);
ok("TrxID normalised to upper case", ref.rows[0].payment_reference === "9J47KLP3Q");

await expectError("bKash without TrxID rejected", null, `select * from public.place_order($1::jsonb)`, [order({ phone: "01911111111", paymentMethod: "bkash" })], "TrxID");
await expectError("invalid phone rejected", null, `select * from public.place_order($1::jsonb)`, [order({ phone: "12345" })], "11-digit");
await expectError("empty bag rejected", null, `select * from public.place_order($1::jsonb)`, [order({ items: [] })], "empty");
await expectError("negative price rejected", null, `select * from public.place_order($1::jsonb)`, [order({ items: [{ title: "x", unitPrice: -5, quantity: 1 }] })], "valid");
await expectError("silly quantity rejected", null, `select * from public.place_order($1::jsonb)`, [order({ items: [{ title: "x", unitPrice: 5, quantity: 999 }] })], "valid");
await expectError("missing idempotency key rejected", null, `select * from public.place_order($1::jsonb)`, [JSON.stringify({ ...JSON.parse(order()), idempotencyKey: "nope" })], "refresh");

for (let i = 0; i < 4; i++) await as(null, `select * from public.place_order($1::jsonb)`, [order({ phone: "01799999999" })]);
await as(null, `select * from public.place_order($1::jsonb)`, [order({ phone: "01799999999" })]);
await expectError("6th order from one phone within an hour is blocked", null, `select * from public.place_order($1::jsonb)`, [order({ phone: "01799999999" })], "Too many");

console.log("\nPrivacy and direct table access:");
await expectError("anon can't read orders", null, `select * from public.orders`, [], "permission");
await expectError("anon can't insert orders", null, `insert into public.orders (customer_name) values ('x')`, [], "permission");
await expectError("anon can't read the audit log", null, `select * from public.audit_log`, [], "permission");
const s1 = await as(STRANGER, `select count(*)::int n from public.orders`);
ok("signed-in non-staff sees zero orders", s1.rows[0].n === 0);
await expectError("non-staff can't change status", STRANGER, `select public.staff_set_order_status($1,'confirmed',1)`, [o1.order_id], "staff");
await expectError("staff can't update the table directly", STAFF, `update public.orders set total = 1`, [], "permission");
await expectError("staff can't delete rows directly", STAFF, `delete from public.orders`, [], "permission");
await expectError("nobody can call private functions", STAFF, `select private.hit_rate_limit('x',1,'1 hour')`, [], "permission");
const s2 = await as(STAFF, `select count(*)::int n from public.orders`);
ok("staff can read orders", s2.rows[0].n >= 7, s2.rows[0].n);

console.log("\nTracking:");
const t0 = await as(null, `select public.track_order($1, '01700000000') t`, [o1.order_id]);
ok("wrong phone finds nothing", t0.rows[0].t === null);
const t1 = await as(null, `select public.track_order($1, '+880 1712-345678') t`, [o1.order_id.toLowerCase()]);
const tr = t1.rows[0].t;
ok("right order + phone finds it (any formatting)", tr && tr.id === o1.order_id);
ok("tracking hides address and payment reference", tr && !("address" in tr) && !("paymentReference" in tr));
ok("timeline starts with 'Order received'", tr && tr.timeline[0].message === "Order received");

console.log("\nFulfilment rules:");
let v = (await as(STAFF, `select version from public.orders where id=$1`, [o1.order_id])).rows[0].version;
await expectError("can't jump pending → delivered", STAFF, `select public.staff_set_order_status($1,'delivered',$2)`, [o1.order_id, v], "Next step");
await expectError("stale version is rejected", STAFF, `select public.staff_set_order_status($1,'confirmed',$2)`, [o1.order_id, v + 5], "Someone else");
await as(STAFF, `select public.staff_set_order_status($1,'confirmed',$2)`, [o1.order_id, v]);
v++;
await as(STAFF, `select public.staff_set_order_status($1,'packed',$2)`, [o1.order_id, v]);
v++;
await expectError("shipping needs a courier", STAFF, `select public.staff_set_order_status($1,'shipped',$2)`, [o1.order_id, v], "courier");
await as(STAFF, `select public.staff_set_order_status($1,'shipped',$2,null,'Steadfast','ST-8829104')`, [o1.order_id, v]);
v++;
const d = (await as(STAFF, `select * from public.staff_set_order_status($1,'delivered',$2)`, [o1.order_id, v])).rows[0];
v++;
ok("delivered COD marks cash collected", d.payment_status === "verified" && d.payment_verified_at !== null);
ok("timestamps recorded for each step", d.confirmed_at && d.packed_at && d.shipped_at && d.delivered_at);
await expectError("staff can't mark returned (manager only)", STAFF, `select public.staff_set_order_status($1,'returned',$2,'Wrong size')`, [o1.order_id, v], "manager");
await expectError("return needs a reason", MANAGER, `select public.staff_set_order_status($1,'returned',$2)`, [o1.order_id, v], "reason");
await as(MANAGER, `select public.staff_set_order_status($1,'returned',$2,'Wrong size')`, [o1.order_id, v]);
const t2 = (await as(null, `select public.track_order($1, '01712345678') t`, [o1.order_id])).rows[0].t;
ok("customer timeline shows each step incl. courier", t2.timeline.map(e => e.status).join(">") === "pending>confirmed>packed>shipped>delivered>returned", t2.timeline.map(e => e.status).join(">"));
ok("shipping message includes tracking number", t2.timeline.find(e => e.status === "shipped").message.includes("ST-8829104"));
ok("internal cash-collected entry hidden from customer", !t2.timeline.some(e => e.message === "Cash collected on delivery"));

console.log("\nPayment rules:");
let v2 = (await as(STAFF, `select version from public.orders where id=$1`, [o2.order_id])).rows[0].version;
await expectError("can't confirm before bKash payment is verified", STAFF, `select public.staff_set_order_status($1,'confirmed',$2)`, [o2.order_id, v2], "payment first");
await expectError("rejecting needs a note", STAFF, `select public.staff_set_payment_status($1,'rejected',$2)`, [o2.order_id, v2], "note");
await as(STAFF, `select public.staff_set_payment_status($1,'rejected',$2,'TrxID not found')`, [o2.order_id, v2]); v2++;
await as(STAFF, `select public.staff_set_payment_status($1,'verified',$2)`, [o2.order_id, v2]); v2++;
await expectError("staff can't refund (manager only)", STAFF, `select public.staff_set_payment_status($1,'refunded',$2,'Customer cancelled')`, [o2.order_id, v2], "manager");
await as(STAFF, `select public.staff_set_order_status($1,'confirmed',$2)`, [o2.order_id, v2]); v2++;
await expectError("cancelling needs a reason", STAFF, `select public.staff_set_order_status($1,'cancelled',$2)`, [o2.order_id, v2], "reason");
await as(STAFF, `select public.staff_set_order_status($1,'cancelled',$2,'Customer changed mind')`, [o2.order_id, v2]); v2++;
await expectError("cancelled orders can't move on", STAFF, `select public.staff_set_order_status($1,'packed',$2)`, [o2.order_id, v2], "Next step: none");
await as(MANAGER, `select public.staff_set_payment_status($1,'refunded',$2,'Refunded to 01811111111')`, [o2.order_id, v2]); v2++;
const o2row = (await as(STAFF, `select status, payment_status, cancel_reason, verifier.email as verified_by from public.orders o left join auth.users verifier on verifier.id = o.payment_verified_by where o.id=$1`, [o2.order_id]).catch(async () => as(STAFF, `select status, payment_status, cancel_reason from public.orders where id=$1`, [o2.order_id]))).rows[0];
ok("cancelled + refunded with reason kept", o2row.status === "cancelled" && o2row.payment_status === "refunded" && o2row.cancel_reason === "Customer changed mind");

console.log("\nEdits, notes, phone orders, archive:");
let v3 = (await as(STAFF, `select version from public.orders where id=$1`, [o1.order_id])).rows[0].version;
await expectError("can't edit totals through the edit function", STAFF, `select public.staff_update_order_details($1,'{"total":1}',$2)`, [o1.order_id, v3], "can't be edited");
await as(STAFF, `select public.staff_update_order_details($1,'{"address":"House 9, Road 2, Gulshan"}',$2)`, [o1.order_id, v3]); v3++;
await as(STAFF, `select public.staff_add_order_note($1,'Customer asked for evening delivery')`, [o1.order_id]);
const ph = (await as(STAFF, `select * from public.staff_create_order($1::jsonb)`, [order({ phone: "01555555555", source: "whatsapp" })])).rows[0];
ok("staff phone/WhatsApp order keeps source and creator", ph.source === "whatsapp" && ph.created_by === STAFF);
await expectError("staff can't archive (manager only)", STAFF, `select public.staff_archive_order($1,'Duplicate',$2)`, [ph.id, ph.version], "manager");
await as(MANAGER, `select public.staff_archive_order($1,'Duplicate entry',$2)`, [ph.id, ph.version]);
const arch = (await as(null, `select public.track_order($1,'01555555555') t`, [ph.id])).rows[0].t;
ok("archived order no longer trackable", arch === null);

console.log("\nAudit trail:");
const staffAudit = await as(STAFF, `select count(*)::int n from public.audit_log`).catch(() => null);
if (staffAudit) ok("staff sees 0 audit rows", staffAudit.rows[0].n === 0);
const audit = await as(MANAGER, `select action, actor_email, actor_role, changed from public.audit_log where record_id=$1 order by id`, [o1.order_id]);
ok("manager reads the audit log", audit.rows.length > 0);
ok("checkout recorded as anon", audit.rows[0].action === "INSERT" && audit.rows[0].actor_role === "anon");
const addr = audit.rows.find(r => r.changed && r.changed.address);
ok("address change recorded with old and new value and who", addr && addr.changed.address[0].includes("Dhanmondi") && addr.actor_email === "staff@example.com");
const ver = await db.query(`select version, updated_by from public.orders where id=$1`, [o1.order_id]);
ok("version increments and updated_by set", ver.rows[0].version === v3 && ver.rows[0].updated_by === STAFF);
await expectError("audit log can't be edited, even by the database owner", null, `delete from audit.log`, [], "");
try { await db.exec(`delete from audit.log`); ok("audit log is append-only (owner)", false); } catch (e) { ok("audit log is append-only (owner)", /append-only/.test(e.message), e.message); }
const staffLog = await db.query(`select count(*)::int n from audit.log where table_name='public.staff'`);
ok("staff changes are audited too", staffLog.rows[0].n >= 3);

if (migrations.length > 1) {
  console.log("\nRetention (migration 002):");
  // A finished order from 3 years ago, an archived order from 2 years ago, an open old order
  const mk = async (phone) => (await as(null, `select * from public.place_order($1::jsonb)`, [order({ phone, customerNote: "Leave with guard", email: "c@example.com" })])).rows[0].order_id;
  const oldDone = await mk("01600000001");
  const oldArchived = await mk("01600000002");
  const oldOpen = await mk("01600000003");
  let vv = 1;
  for (const st of ["confirmed", "packed"]) { await as(STAFF, `select public.staff_set_order_status($1,$2,$3)`, [oldDone, st, vv]); vv++; }
  await as(STAFF, `select public.staff_set_order_status($1,'shipped',$2,null,'Steadfast')`, [oldDone, vv]); vv++;
  await as(STAFF, `select public.staff_set_order_status($1,'delivered',$2)`, [oldDone, vv]); vv++;
  await as(STAFF, `select public.staff_update_order_details($1,'{"internal_note":"VIP, prefers evening"}',$2)`, [oldDone, vv]); vv++;
  await as(STAFF, `select public.staff_add_order_note($1,'Called customer about gate code 4471')`, [oldDone]);
  await as(MANAGER, `select public.staff_archive_order($1,'Test order',1)`, [oldArchived]);
  // time travel (as the database owner, with the maintenance switch so the audit log can be backdated)
  await db.exec(`
    select set_config('simplynoore.retention','on',false);
    update public.orders set delivered_at = now() - interval '3 years' where id = '${oldDone}';
    update public.orders set deleted_at  = now() - interval '2 years' where id = '${oldArchived}';
    update public.orders set created_at  = now() - interval '3 years' where id = '${oldOpen}';
    update audit.log set occurred_at = now() - interval '200 days' where record_id in ('${oldDone}','${oldOpen}');
    insert into audit.log (occurred_at, table_name, record_id, action, actor_role) values (now() - interval '4 years', 'public.orders', 'SN-0001-00001', 'UPDATE', 'staff');
    insert into private.rate_limits values ('order-phone:old', now() - interval '5 days', 3);
    select set_config('simplynoore.retention','off',false);
  `);
  const before = (await db.query(`select count(*)::int n from audit.log where record_id = '${oldDone}'`)).rows[0].n;
  const r = (await db.query(`select private.apply_retention() r`)).rows[0].r;
  ok("job reports what it did", r.orders_personal_data_removed >= 1 && r.archived_orders_deleted === 1, JSON.stringify(r));
  const done = (await db.query(`select * from public.orders where id = $1`, [oldDone])).rows[0];
  ok("finished 2y+ order: address, email, notes and payer phone removed", done.address === "[removed]" && done.email === null && done.customer_note === null && done.internal_note === null && done.personal_data_removed_at);
  ok("…order number, name, district, totals and status kept", done.customer_name === "Farzana Yasmin" && done.district === "Dhaka" && done.total === 6930 && done.status === "delivered");
  ok("…version and updated-by untouched by maintenance", done.version === vv && done.updated_by === STAFF, `${done.version} ${vv}`);
  const leak = (await db.query(`select count(*)::int n from audit.log where record_id = $1 and (coalesce(old_row::text,'') || coalesce(new_row::text,'') || coalesce(changed::text,'')) ~ '(Dhanmondi|Leave with guard|c@example.com|VIP)'`, [oldDone])).rows[0].n;
  ok("…and not copied back into the audit log", leak === 0, leak);
  const notes = (await db.query(`select count(*)::int n from public.order_events where order_id = $1 and message ~ '(gate code|VIP)'`, [oldDone])).rows[0].n;
  ok("…internal notes on its timeline removed", notes === 0);
  const tl = (await as(null, `select public.track_order($1,'01600000001') t`, [oldDone])).rows[0].t;
  ok("…customer can still see their old order", tl && tl.status === "delivered");
  const open = (await db.query(`select address from public.orders where id = $1`, [oldOpen])).rows[0];
  ok("open orders are never stripped, however old", open.address.includes("Dhanmondi"));
  const arch = (await db.query(`select (select count(*) from public.orders where id=$1)::int o, (select count(*) from public.order_items where order_id=$1)::int i, (select count(*) from public.order_events where order_id=$1)::int e`, [oldArchived])).rows[0];
  ok("archived 1y+ order deleted with its lines and history", arch.o === 0 && arch.i === 0 && arch.e === 0, JSON.stringify(arch));
  const snaps = (await db.query(`select count(*)::int n from audit.log where record_id = $1 and (old_row is not null or new_row is not null)`, [oldOpen])).rows[0].n;
  const summ = (await db.query(`select count(*)::int n from audit.log where record_id = $1`, [oldOpen])).rows[0].n;
  ok("audit snapshots older than 90 days compacted, entries kept", snaps === 0 && summ > 0);
  const ancient = (await db.query(`select count(*)::int n from audit.log where record_id = 'SN-0001-00001'`)).rows[0].n;
  ok("audit entries older than 3 years deleted", ancient === 0);
  ok("old spam-limit counters deleted", (await db.query(`select count(*)::int n from private.rate_limits where bucket='order-phone:old'`)).rows[0].n === 0);
  const purgeLog = (await db.query(`select changed from audit.log where record_id = $1 and action = 'DELETE'`, [oldArchived])).rows[0];
  ok("permanent deletion itself is recorded (without personal data)", purgeLog && purgeLog.changed.reason === "retention policy");
  try { await db.exec(`delete from audit.log`); ok("audit log still append-only outside the job", false); } catch (e) { ok("audit log still append-only outside the job", /append-only/.test(e.message)); }
  const last1 = (await db.query(`select last_run_at from private.retention_settings`)).rows[0].last_run_at;
  await as(null, `select public.ping()`);
  const last2 = (await db.query(`select last_run_at from private.retention_settings`)).rows[0].last_run_at;
  ok("keep-awake ping doesn't re-run the job within 20 hours", String(last1) === String(last2));
  await db.exec(`update private.retention_settings set last_run_at = now() - interval '1 day'`);
  await as(null, `select public.ping()`);
  const last3 = (await db.query(`select last_run_at from private.retention_settings`)).rows[0].last_run_at;
  ok("…but runs it once a day", new Date(last3) > new Date(Date.now() - 60000));
  await expectError("anon can't run the job directly", null, `select private.apply_retention()`, [], "permission");
  await expectError("staff can't see the storage report", STAFF, `select public.staff_storage_report()`, [], "manager");
  const rep = (await as(MANAGER, `select public.staff_storage_report() r`)).rows[0].r;
  ok("manager sees database size vs the 500 MB limit", rep.databaseBytes > 0 && rep.limitBytes === 524288000);
}

console.log("\nKeep-awake:");
ok("anon can ping", (await as(null, `select public.ping() p`)).rows[0].p === "ok");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
