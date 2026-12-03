"use client";

/**
 * Orders: one API for the whole site.
 *
 * With Supabase configured, every call goes to the database functions in
 * supabase/migrations/001_orders_and_staff.sql, which enforce the rules.
 * Without it ("local mode"), the same rules run against this browser's storage
 * so the site can be demoed. The UI never needs to know which one is active.
 */

import { backendEnabled, getSupabase } from "./supabase";

// ─── Types ──────────────────────────────────────────────────────────────────
export type FulfilmentStatus = "pending" | "confirmed" | "packed" | "shipped" | "delivered" | "cancelled" | "returned";
export type PaymentStatus = "unpaid" | "awaiting_verification" | "verified" | "rejected" | "refunded";
export type PaymentMethod = "cod" | "bkash" | "nagad" | "card";
export type OrderSource = "website" | "phone" | "whatsapp" | "admin";
export type StaffRole = "owner" | "manager" | "staff";

export interface OrderLine {
  lineNo: number;
  productId?: string | null;
  variantId?: string | null;
  title: string;
  colorName?: string | null;
  size?: string | null;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface OrderEvent {
  id: number | string;
  at: string;
  kind: "placed" | "status" | "payment" | "courier" | "note" | "edit";
  from?: string | null;
  to?: string | null;
  message?: string | null;
  customerVisible: boolean;
  actorEmail?: string | null;
}

export interface Order {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  customerName: string;
  phone: string;
  email?: string | null;
  district: string;
  address: string;
  customerNote?: string | null;
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  couponCode?: string | null;
  status: FulfilmentStatus;
  confirmedAt?: string | null;
  packedAt?: string | null;
  shippedAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  returnedAt?: string | null;
  cancelReason?: string | null;
  courier?: string | null;
  trackingNumber?: string | null;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReference?: string | null;
  payerPhone?: string | null;
  paymentVerifiedAt?: string | null;
  paymentNote?: string | null;
  source: OrderSource;
  internalNote?: string | null;
  items: OrderLine[];
  events?: OrderEvent[];
}

export interface PlaceOrderInput {
  idempotencyKey: string;
  customerName: string;
  phone: string;
  email?: string;
  district: string;
  address: string;
  note?: string;
  paymentMethod: PaymentMethod;
  paymentReference?: string;
  payerPhone?: string;
  couponCode?: string;
  discount: number;
  deliveryCharge: number;
  items: {
    productId?: string;
    variantId?: string;
    title: string;
    colorName?: string;
    size?: string;
    unitPrice: number;
    quantity: number;
  }[];
  source?: OrderSource;
}

export interface PlacedOrder {
  orderId: string;
  total: number;
  status: FulfilmentStatus;
  paymentStatus: PaymentStatus;
  createdAt: string;
}

export interface TrackedOrder {
  id: string;
  createdAt: string;
  status: FulfilmentStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  district: string;
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  courier?: string | null;
  trackingNumber?: string | null;
  items: { title: string; colorName?: string | null; size?: string | null; quantity: number; unitPrice: number }[];
  timeline: { at: string; kind: string; status?: string | null; message?: string | null }[];
}

export interface StaffProfile {
  email: string | null;
  role: StaffRole | null;
  displayName?: string | null;
}

// ─── Labels and rules (mirrors the database) ────────────────────────────────
export const STATUS_LABEL: Record<FulfilmentStatus, string> = {
  pending: "New",
  confirmed: "Confirmed",
  packed: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};

export const STATUS_ACTION: Partial<Record<FulfilmentStatus, string>> = {
  confirmed: "Confirm order",
  packed: "Mark packed",
  shipped: "Mark shipped",
  delivered: "Mark delivered",
  cancelled: "Cancel order",
  returned: "Mark returned",
};

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid (cash on delivery)",
  awaiting_verification: "Needs checking",
  verified: "Paid",
  rejected: "Payment not found",
  refunded: "Refunded",
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  cod: "Cash on delivery",
  bkash: "bKash",
  nagad: "Nagad",
  card: "Card",
};

export const SOURCE_LABEL: Record<OrderSource, string> = {
  website: "Website",
  phone: "Phone",
  whatsapp: "WhatsApp",
  admin: "Admin",
};

/** Customer-facing journey, in order */
export const FULFILMENT_STEPS: FulfilmentStatus[] = ["pending", "confirmed", "packed", "shipped", "delivered"];

export function allowedNextStatus(s: FulfilmentStatus): FulfilmentStatus[] {
  switch (s) {
    case "pending":
      return ["confirmed", "cancelled"];
    case "confirmed":
      return ["packed", "cancelled"];
    case "packed":
      return ["shipped", "cancelled"];
    case "shipped":
      return ["delivered", "returned"];
    case "delivered":
      return ["returned"];
    default:
      return [];
  }
}

export function allowedNextPayment(p: PaymentStatus): PaymentStatus[] {
  switch (p) {
    case "unpaid":
      return ["verified"];
    case "awaiting_verification":
      return ["verified", "rejected"];
    case "rejected":
      return ["awaiting_verification", "verified"];
    case "verified":
      return ["refunded"];
    default:
      return [];
  }
}

const ROLE_RANK: Record<StaffRole, number> = { staff: 1, manager: 2, owner: 3 };
export function roleAtLeast(role: StaffRole | null | undefined, need: StaffRole) {
  return !!role && ROLE_RANK[role] >= ROLE_RANK[need];
}

// ─── Errors ─────────────────────────────────────────────────────────────────
export class OrdersError extends Error {
  /** true when someone else changed the order first; refresh and retry */
  conflict: boolean;
  constructor(message: string, conflict = false) {
    super(message);
    this.name = "OrdersError";
    this.conflict = conflict;
  }
}

function toOrdersError(err: unknown): OrdersError {
  const e = err as { message?: string; code?: string; name?: string } | undefined;
  const msg = e?.message ?? "";
  if (e?.name === "TypeError" || /Failed to fetch|NetworkError|Load failed/i.test(msg)) {
    return new OrdersError("Couldn't reach the server. Check your connection and try again.");
  }
  if (e?.code === "40001") return new OrdersError(msg, true);
  if (e?.code === "PGRST301" || /JWT/i.test(msg)) {
    return new OrdersError("Your session has expired. Please sign in again.");
  }
  // Messages raised by our database functions are written for people; others are not
  if (e?.code && ["22023", "P0429", "P0002", "42501"].includes(e.code)) return new OrdersError(msg);
  return new OrdersError("Something went wrong. Please try again in a moment.");
}

// ─── Database mapping ───────────────────────────────────────────────────────
type Row = Record<string, any>;

function fromRow(r: Row): Order {
  return {
    id: r.id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    version: r.version,
    customerName: r.customer_name,
    phone: r.phone,
    email: r.email,
    district: r.district,
    address: r.address,
    customerNote: r.customer_note,
    subtotal: r.subtotal,
    discount: r.discount,
    deliveryCharge: r.delivery_charge,
    total: r.total,
    couponCode: r.coupon_code,
    status: r.status,
    confirmedAt: r.confirmed_at,
    packedAt: r.packed_at,
    shippedAt: r.shipped_at,
    deliveredAt: r.delivered_at,
    cancelledAt: r.cancelled_at,
    returnedAt: r.returned_at,
    cancelReason: r.cancel_reason,
    courier: r.courier,
    trackingNumber: r.tracking_number,
    paymentMethod: r.payment_method,
    paymentStatus: r.payment_status,
    paymentReference: r.payment_reference,
    payerPhone: r.payer_phone,
    paymentVerifiedAt: r.payment_verified_at,
    paymentNote: r.payment_note,
    source: r.source,
    internalNote: r.internal_note,
    items: (r.order_items ?? [])
      .map((i: Row) => ({
        lineNo: i.line_no,
        productId: i.product_id,
        variantId: i.variant_id,
        title: i.title,
        colorName: i.color_name,
        size: i.size,
        unitPrice: i.unit_price,
        quantity: i.quantity,
        lineTotal: i.line_total,
      }))
      .sort((a: OrderLine, b: OrderLine) => a.lineNo - b.lineNo),
    events: r.order_events
      ? r.order_events
          .map((e: Row) => ({
            id: e.id,
            at: e.occurred_at,
            kind: e.kind,
            from: e.from_value,
            to: e.to_value,
            message: e.message,
            customerVisible: e.customer_visible,
            actorEmail: e.actor_email,
          }))
          .sort((a: OrderEvent, b: OrderEvent) => a.at.localeCompare(b.at) || Number(a.id) - Number(b.id))
      : undefined,
  };
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  try {
    const sb = await getSupabase();
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw error;
    return data as T;
  } catch (err) {
    throw err instanceof OrdersError ? err : toOrdersError(err);
  }
}

// ─── Public API ─────────────────────────────────────────────────────────────
export const ordersBackend = backendEnabled ? "online" : "local";

export async function placeOrder(input: PlaceOrderInput): Promise<PlacedOrder> {
  if (!backendEnabled) return local.placeOrder(input);
  const rows = await rpc<Row[]>("place_order", { p: input });
  const r = rows[0];
  return { orderId: r.order_id, total: r.total, status: r.status, paymentStatus: r.payment_status, createdAt: r.created_at };
}

export async function trackOrder(orderId: string, phone: string): Promise<TrackedOrder | null> {
  if (!backendEnabled) return local.trackOrder(orderId, phone);
  return rpc<TrackedOrder | null>("track_order", { p_order_id: orderId, p_phone: phone });
}

export async function listOrders(): Promise<Order[]> {
  if (!backendEnabled) return local.listOrders();
  try {
    const sb = await getSupabase();
    const { data, error } = await sb
      .from("orders")
      .select("*, order_items(*)")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;
    return (data ?? []).map(fromRow);
  } catch (err) {
    throw toOrdersError(err);
  }
}

export async function getOrder(id: string): Promise<Order | null> {
  if (!backendEnabled) return local.getOrder(id);
  try {
    const sb = await getSupabase();
    const { data, error } = await sb
      .from("orders")
      .select("*, order_items(*), order_events(*)")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? fromRow(data) : null;
  } catch (err) {
    throw toOrdersError(err);
  }
}

export async function setOrderStatus(
  order: Pick<Order, "id" | "version">,
  status: FulfilmentStatus,
  opts: { reason?: string; courier?: string; trackingNumber?: string } = {}
): Promise<void> {
  if (!backendEnabled) return local.setOrderStatus(order, status, opts);
  await rpc("staff_set_order_status", {
    p_order_id: order.id,
    p_status: status,
    p_expected_version: order.version,
    p_reason: opts.reason ?? null,
    p_courier: opts.courier ?? null,
    p_tracking_number: opts.trackingNumber ?? null,
  });
}

export async function setPaymentStatus(order: Pick<Order, "id" | "version">, status: PaymentStatus, note?: string): Promise<void> {
  if (!backendEnabled) return local.setPaymentStatus(order, status, note);
  await rpc("staff_set_payment_status", {
    p_order_id: order.id,
    p_payment_status: status,
    p_expected_version: order.version,
    p_note: note ?? null,
  });
}

export type EditableOrderFields = Partial<
  Pick<Order, "customerName" | "phone" | "email" | "district" | "address" | "internalNote" | "courier" | "trackingNumber">
>;

export async function updateOrderDetails(order: Pick<Order, "id" | "version">, changes: EditableOrderFields): Promise<void> {
  if (!backendEnabled) return local.updateOrderDetails(order, changes);
  const map: Record<string, string> = {
    customerName: "customer_name",
    phone: "phone",
    email: "email",
    district: "district",
    address: "address",
    internalNote: "internal_note",
    courier: "courier",
    trackingNumber: "tracking_number",
  };
  const p: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(changes)) if (map[k]) p[map[k]] = v ?? "";
  await rpc("staff_update_order_details", { p_order_id: order.id, p_changes: p, p_expected_version: order.version });
}

export async function addOrderNote(orderId: string, note: string): Promise<void> {
  if (!backendEnabled) return local.addOrderNote(orderId, note);
  await rpc("staff_add_order_note", { p_order_id: orderId, p_note: note });
}

export async function createStaffOrder(input: PlaceOrderInput): Promise<string> {
  if (!backendEnabled) return (await local.placeOrder(input)).orderId;
  const row = await rpc<Row>("staff_create_order", { p: input });
  return (Array.isArray(row) ? row[0] : row).id;
}

export async function archiveOrder(order: Pick<Order, "id" | "version">, reason: string): Promise<void> {
  if (!backendEnabled) return local.archiveOrder(order, reason);
  await rpc("staff_archive_order", { p_order_id: order.id, p_reason: reason, p_expected_version: order.version });
}

export async function whoami(): Promise<StaffProfile> {
  if (!backendEnabled) return { email: "demo@local", role: "owner", displayName: "Demo" };
  return rpc<StaffProfile>("whoami", {});
}

export interface StorageReport {
  databaseBytes: number;
  limitBytes: number;
  orders: number;
  lastRetentionRun: string | null;
  lastRetentionResult: Record<string, unknown> | null;
  policy: { auditSnapshotDays: number; auditKeepDays: number; archivedOrderPurgeDays: number; personalDataDays: number };
}

/** Database size and retention status (owners and managers; null in local mode) */
export async function storageReport(): Promise<StorageReport | null> {
  if (!backendEnabled) return null;
  return rpc<StorageReport>("staff_storage_report", {});
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  // RFC 4122 v4 fallback for older browsers
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const isValidBdPhone = (p: string) => /^01[3-9]\d{8}$/.test(p.replace(/\D/g, "").slice(-11));

// ─── Local mode (no backend): same rules, stored in this browser ────────────
const LOCAL_KEY = "sn_orders_v2";

interface LocalDb {
  seq: number;
  orders: (Order & { idempotencyKey?: string; deletedAt?: string | null })[];
}

const local = (() => {
  const nowIso = () => new Date().toISOString();

  function load(): LocalDb {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return seed();
  }
  function save(db: LocalDb) {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(db));
    } catch {
      throw new OrdersError("This browser's storage is full, so the order couldn't be saved.");
    }
  }
  function nextId(db: LocalDb) {
    db.seq += 1;
    const d = new Date();
    return `SN-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}-${db.seq}`;
  }
  function event(o: Order, kind: OrderEvent["kind"], to: string | null, message: string, customerVisible: boolean, from: string | null = null) {
    o.events = o.events ?? [];
    o.events.push({ id: `${o.id}-${o.events.length + 1}`, at: nowIso(), kind, from, to, message, customerVisible, actorEmail: "demo@local" });
  }
  function find(db: LocalDb, id: string, version: number) {
    const o = db.orders.find((x) => x.id === id && !x.deletedAt);
    if (!o) throw new OrdersError(`Order ${id} wasn't found.`);
    if (o.version !== version) {
      throw new OrdersError(`Someone else changed order ${id} a moment ago. Refresh to see the latest, then try again.`, true);
    }
    return o;
  }
  function touch(o: Order) {
    o.version += 1;
    o.updatedAt = nowIso();
  }

  function validate(input: PlaceOrderInput) {
    const phone = input.phone.replace(/\D/g, "").slice(-11);
    if ((input.customerName ?? "").trim().length < 2) throw new OrdersError("Enter the recipient's name.");
    if (!isValidBdPhone(phone)) throw new OrdersError("Enter a valid 11-digit Bangladesh mobile number (01XXXXXXXXX).");
    if ((input.address ?? "").trim().length < 5) throw new OrdersError("Enter the full delivery address.");
    if (!input.items?.length) throw new OrdersError("Your bag is empty.");
    if (["bkash", "nagad"].includes(input.paymentMethod) && !input.paymentReference?.trim()) {
      throw new OrdersError(`Enter the transaction ID (TrxID) from your ${METHOD_LABEL[input.paymentMethod]} payment.`);
    }
    for (const i of input.items) {
      if (!(i.quantity >= 1 && i.quantity <= 20) || !(i.unitPrice >= 0) || !i.title?.trim()) {
        throw new OrdersError("One of the items in your bag isn't valid. Please remove it and add it again.");
      }
    }
    return phone;
  }

  function seed(): LocalDb {
    const db: LocalDb = { seq: 10000, orders: [] };
    const demo: Omit<PlaceOrderInput, "idempotencyKey">[] = [
      { customerName: "Farzana Yasmin", phone: "01712345678", district: "Dhaka", address: "House 24, Road 7A, Dhanmondi", paymentMethod: "cod", discount: 0, deliveryCharge: 80, items: [{ title: "Rawdah Draped Abaya", colorName: "Terracotta", size: "54", unitPrice: 6850, quantity: 1 }] },
      { customerName: "Nafisa Anjum", phone: "01844987654", district: "Chattogram", address: "Plot 12, Nasirabad Housing Society", paymentMethod: "bkash", paymentReference: "9J47KLP3Q", payerPhone: "01844987654", discount: 0, deliveryCharge: 130, items: [{ title: "Layla Monochrome Ensemble", colorName: "Sage Olive", size: "56", unitPrice: 9800, quantity: 1 }, { title: "Safia Structured Corset", colorName: "Oat", size: "M", unitPrice: 3450, quantity: 1 }] },
      { customerName: "Taslima Begum", phone: "01911223344", district: "Sylhet", address: "Mirboxtula, Zindabazar", paymentMethod: "cod", discount: 0, deliveryCharge: 130, items: [{ title: "Qamar Crinkle Silk Abaya", colorName: "Oat", size: "54", unitPrice: 7400, quantity: 1 }] },
    ];
    for (const d of demo) placeInto(db, { ...d, idempotencyKey: newIdempotencyKey() });
    const [a, , c] = db.orders.slice().reverse();
    // a: confirmed; c: shipped
    a.status = "confirmed"; a.confirmedAt = nowIso(); a.version++; event(a, "status", "confirmed", "Order confirmed", true, "pending");
    c.status = "shipped"; c.confirmedAt = c.packedAt = c.shippedAt = nowIso(); c.courier = "Steadfast"; c.trackingNumber = "ST-8829104"; c.version += 3;
    event(c, "status", "confirmed", "Order confirmed", true, "pending");
    event(c, "status", "packed", "Packed and ready for the courier", true, "confirmed");
    event(c, "status", "shipped", "On its way with Steadfast · tracking ST-8829104", true, "packed");
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); } catch {}
    return db;
  }

  function placeInto(db: LocalDb, input: PlaceOrderInput): PlacedOrder {
    const existing = db.orders.find((o) => o.idempotencyKey === input.idempotencyKey);
    if (existing) {
      return { orderId: existing.id, total: existing.total, status: existing.status, paymentStatus: existing.paymentStatus, createdAt: existing.createdAt };
    }
    const phone = validate(input);
    const subtotal = input.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
    const discount = Math.min(Math.max(0, input.discount || 0), Math.floor(subtotal * 0.3));
    const deliveryCharge = Math.min(Math.max(0, input.deliveryCharge || 0), 1000);
    const paymentStatus: PaymentStatus = input.paymentMethod === "cod" ? "unpaid" : "awaiting_verification";
    const o: Order & { idempotencyKey?: string } = {
      id: nextId(db),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      version: 1,
      customerName: input.customerName.trim(),
      phone,
      email: input.email || null,
      district: input.district,
      address: input.address.trim(),
      customerNote: input.note || null,
      subtotal,
      discount,
      deliveryCharge,
      total: Math.max(0, subtotal - discount + deliveryCharge),
      couponCode: input.couponCode?.toUpperCase() || null,
      status: "pending",
      paymentMethod: input.paymentMethod,
      paymentStatus,
      paymentReference: input.paymentReference?.toUpperCase() || null,
      payerPhone: input.payerPhone?.replace(/\D/g, "") || null,
      source: input.source ?? "website",
      items: input.items.map((i, idx) => ({ lineNo: idx + 1, ...i, lineTotal: i.unitPrice * i.quantity })),
      events: [],
      idempotencyKey: input.idempotencyKey,
    };
    event(o, "placed", "pending", input.source && input.source !== "website" ? `Order taken by ${input.source}` : "Order received", true);
    if (paymentStatus === "awaiting_verification") event(o, "payment", paymentStatus, `Checking your ${METHOD_LABEL[o.paymentMethod]} payment`, true);
    db.orders.unshift(o);
    return { orderId: o.id, total: o.total, status: o.status, paymentStatus: o.paymentStatus, createdAt: o.createdAt };
  }

  return {
    async placeOrder(input: PlaceOrderInput) {
      const db = load();
      const r = placeInto(db, input);
      save(db);
      return r;
    },
    async trackOrder(id: string, phone: string): Promise<TrackedOrder | null> {
      const p = phone.replace(/\D/g, "").slice(-11);
      const o = load().orders.find((x) => x.id.toUpperCase() === id.trim().toUpperCase() && x.phone === p && !x.deletedAt);
      if (!o) return null;
      return {
        id: o.id, createdAt: o.createdAt, status: o.status, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus,
        district: o.district, subtotal: o.subtotal, discount: o.discount, deliveryCharge: o.deliveryCharge, total: o.total,
        courier: o.courier, trackingNumber: o.trackingNumber,
        items: o.items.map((i) => ({ title: i.title, colorName: i.colorName, size: i.size, quantity: i.quantity, unitPrice: i.unitPrice })),
        timeline: (o.events ?? []).filter((e) => e.customerVisible).map((e) => ({ at: e.at, kind: e.kind, status: e.to, message: e.message })),
      };
    },
    async listOrders() {
      return load().orders.filter((o) => !o.deletedAt).map(({ events, ...o }) => o as Order);
    },
    async getOrder(id: string) {
      return load().orders.find((o) => o.id === id && !o.deletedAt) ?? null;
    },
    async setOrderStatus(ref: Pick<Order, "id" | "version">, status: FulfilmentStatus, opts: { reason?: string; courier?: string; trackingNumber?: string }) {
      const db = load();
      const o = find(db, ref.id, ref.version);
      if (!allowedNextStatus(o.status).includes(status)) {
        throw new OrdersError(`An order that is ${o.status} can't be marked ${status}. Next step: ${allowedNextStatus(o.status).join(" or ") || "none"}.`);
      }
      if ((status === "cancelled" || status === "returned") && (opts.reason ?? "").trim().length < 3) throw new OrdersError("Add a reason.");
      const courier = opts.courier?.trim() || o.courier;
      if (status === "shipped" && !courier) throw new OrdersError("Add the courier before marking the order shipped.");
      if (status === "confirmed" && ["awaiting_verification", "rejected"].includes(o.paymentStatus)) {
        throw new OrdersError(`Confirm the ${METHOD_LABEL[o.paymentMethod]} payment first.`);
      }
      const from = o.status;
      o.status = status;
      const stamp = nowIso();
      if (status === "confirmed") o.confirmedAt = stamp;
      if (status === "packed") o.packedAt = stamp;
      if (status === "shipped") o.shippedAt = stamp;
      if (status === "delivered") o.deliveredAt = stamp;
      if (status === "cancelled") { o.cancelledAt = stamp; o.cancelReason = opts.reason!.trim(); }
      if (status === "returned") o.returnedAt = stamp;
      o.courier = courier ?? null;
      if (opts.trackingNumber?.trim()) o.trackingNumber = opts.trackingNumber.trim();
      const msg: Record<string, string> = { confirmed: "Order confirmed", packed: "Packed and ready for the courier", shipped: "On its way", delivered: "Delivered", cancelled: "Order cancelled", returned: "Returned" };
      event(o, "status", status,
        msg[status] + (status === "shipped" ? ` with ${o.courier}${o.trackingNumber ? ` · tracking ${o.trackingNumber}` : ""}` : "") +
          (status === "cancelled" || status === "returned" ? `: ${opts.reason!.trim()}` : ""), true, from);
      if (status === "delivered" && o.paymentMethod === "cod" && o.paymentStatus === "unpaid") {
        o.paymentStatus = "verified";
        o.paymentVerifiedAt = stamp;
        event(o, "payment", "verified", "Cash collected on delivery", false, "unpaid");
      }
      touch(o);
      save(db);
    },
    async setPaymentStatus(ref: Pick<Order, "id" | "version">, status: PaymentStatus, note?: string) {
      const db = load();
      const o = find(db, ref.id, ref.version);
      if (!allowedNextPayment(o.paymentStatus).includes(status)) throw new OrdersError(`A payment that is ${o.paymentStatus.replace(/_/g, " ")} can't be marked ${status.replace(/_/g, " ")}.`);
      if ((status === "rejected" || status === "refunded") && (note ?? "").trim().length < 3) throw new OrdersError("Add a note explaining why.");
      const from = o.paymentStatus;
      o.paymentStatus = status;
      if (status === "verified") o.paymentVerifiedAt = nowIso();
      if (note?.trim()) o.paymentNote = note.trim();
      const msg: Record<string, string> = { verified: "Payment confirmed", rejected: "We couldn't confirm your payment. We'll contact you.", refunded: "Payment refunded", awaiting_verification: "Checking your payment" };
      event(o, "payment", status, msg[status], true, from);
      touch(o);
      save(db);
    },
    async updateOrderDetails(ref: Pick<Order, "id" | "version">, changes: EditableOrderFields) {
      const db = load();
      const o = find(db, ref.id, ref.version);
      if (changes.phone !== undefined && !isValidBdPhone(changes.phone)) throw new OrdersError("Enter a valid 11-digit Bangladesh mobile number.");
      Object.assign(o, changes);
      if (changes.phone) o.phone = changes.phone.replace(/\D/g, "").slice(-11);
      event(o, "edit", null, "Updated " + Object.keys(changes).join(", "), false);
      if ("courier" in changes || "trackingNumber" in changes) {
        event(o, "courier", null, `Courier: ${o.courier || "—"}${o.trackingNumber ? ` · tracking ${o.trackingNumber}` : ""}`, true);
      }
      touch(o);
      save(db);
    },
    async addOrderNote(id: string, note: string) {
      const db = load();
      const o = db.orders.find((x) => x.id === id && !x.deletedAt);
      if (!o) throw new OrdersError(`Order ${id} wasn't found.`);
      if (note.trim().length < 2) throw new OrdersError("Write a note first.");
      event(o, "note", null, note.trim().slice(0, 500), false);
      save(db);
    },
    async archiveOrder(ref: Pick<Order, "id" | "version">, reason: string) {
      const db = load();
      const o = find(db, ref.id, ref.version);
      if (reason.trim().length < 3) throw new OrdersError("Add a reason for archiving.");
      o.deletedAt = nowIso();
      event(o, "note", null, `Archived: ${reason.trim()}`, false);
      save(db);
    },
  };
})();
