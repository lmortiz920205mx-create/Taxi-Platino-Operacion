import { asc, desc, eq, sql } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { getDb } from "../../../db";
import { drivers, partners, services, settings, staffSessions, staffUsers } from "../../../db/schema";
import { getDriverFromRequest, resetDriverPin } from "../../driver-auth";
import { createStaff, ensureStaffSchema, getStaffFromRequest, updateStaff, validateStaffInput } from "../../staff-auth";

const now = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);

async function ensureSchema() {
  const d1 = env.DB;
  await d1.batch([
    d1.prepare("CREATE TABLE IF NOT EXISTS drivers (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, name text NOT NULL, unit text NOT NULL, phone text DEFAULT '' NOT NULL, available integer DEFAULT true NOT NULL, active integer DEFAULT true NOT NULL, pin_hash text DEFAULT '' NOT NULL, pin_salt text DEFAULT '' NOT NULL, failed_attempts integer DEFAULT 0 NOT NULL, locked_until text DEFAULT '' NOT NULL, pin_updated_at text DEFAULT '' NOT NULL, created_at text NOT NULL)"),
    d1.prepare("CREATE TABLE IF NOT EXISTS partners (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, name text NOT NULL, type text NOT NULL, active integer DEFAULT true NOT NULL, created_at text NOT NULL)"),
    d1.prepare("CREATE TABLE IF NOT EXISTS services (id text PRIMARY KEY NOT NULL, kind text NOT NULL, partner_id integer NOT NULL, driver_id integer NOT NULL, service_date text NOT NULL, service_time text NOT NULL, origin text NOT NULL, destination text NOT NULL, passenger text DEFAULT '' NOT NULL, amount real DEFAULT 0 NOT NULL, notes text DEFAULT '' NOT NULL, status text NOT NULL, credit_delta integer DEFAULT 0 NOT NULL, captured_by text NOT NULL, validated_by text DEFAULT '' NOT NULL, validation_note text DEFAULT '' NOT NULL, created_at text NOT NULL, updated_at text NOT NULL)"),
    d1.prepare("CREATE TABLE IF NOT EXISTS settings (id integer PRIMARY KEY NOT NULL, personal_credit integer DEFAULT 1 NOT NULL, client_cost integer DEFAULT 1 NOT NULL, updated_at text NOT NULL)"),
    d1.prepare("CREATE TABLE IF NOT EXISTS driver_sessions (id text PRIMARY KEY NOT NULL, driver_id integer NOT NULL, expires_at text NOT NULL, created_at text NOT NULL)"),
  ]);
  const info = await d1.prepare("PRAGMA table_info(drivers)").all<{ name: string }>();
  const columns = new Set((info.results ?? []).map((column) => column.name));
  const upgrades = [];
  if (!columns.has("pin_hash")) upgrades.push(d1.prepare("ALTER TABLE drivers ADD COLUMN pin_hash text DEFAULT '' NOT NULL"));
  if (!columns.has("pin_salt")) upgrades.push(d1.prepare("ALTER TABLE drivers ADD COLUMN pin_salt text DEFAULT '' NOT NULL"));
  if (!columns.has("failed_attempts")) upgrades.push(d1.prepare("ALTER TABLE drivers ADD COLUMN failed_attempts integer DEFAULT 0 NOT NULL"));
  if (!columns.has("locked_until")) upgrades.push(d1.prepare("ALTER TABLE drivers ADD COLUMN locked_until text DEFAULT '' NOT NULL"));
  if (!columns.has("pin_updated_at")) upgrades.push(d1.prepare("ALTER TABLE drivers ADD COLUMN pin_updated_at text DEFAULT '' NOT NULL"));
  if (upgrades.length) await d1.batch(upgrades);
  await ensureStaffSchema();
}

async function seed() {
  await ensureSchema();
  const db = getDb();
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(drivers);
  if (Number(n)) return;
  const stamp = now();
  await db.insert(settings).values({ id: 1, personalCredit: 1, clientCost: 1, updatedAt: stamp }).onConflictDoNothing();
  await db.insert(drivers).values([
    { name: "Chofer Demo 1", unit: "TP-001", phone: "", createdAt: stamp },
    { name: "Chofer Demo 2", unit: "TP-002", phone: "", createdAt: stamp },
    { name: "Chofer Demo 3", unit: "TP-003", phone: "", available: false, createdAt: stamp },
    { name: "Chofer Demo 4", unit: "TP-004", phone: "", createdAt: stamp },
  ]);
  await db.insert(partners).values([
    { name: "Hotel Gran Plaza", type: "hotel", createdAt: stamp }, { name: "Hotel Alameda", type: "hotel", createdAt: stamp },
    { name: "Agencia RutaCar", type: "agencia", createdAt: stamp },
  ]);
}

async function snapshot(includeStaff = false) {
  await seed(); const db = getDb();
  const [ds, ps, ss, cfg, users] = await Promise.all([
    db.select().from(drivers).orderBy(desc(drivers.active), asc(drivers.name)),
    db.select().from(partners).orderBy(desc(partners.active), asc(partners.name)),
    db.select().from(services).orderBy(desc(services.createdAt)),
    db.select().from(settings).where(eq(settings.id, 1)),
    includeStaff ? db.select().from(staffUsers).orderBy(desc(staffUsers.active), asc(staffUsers.name)) : Promise.resolve([]),
  ]);
  const balance = new Map<number, number>(); ss.forEach((service) => balance.set(service.driverId, (balance.get(service.driverId) || 0) + service.creditDelta));
  return {
    drivers: ds.map((driver) => ({ id: driver.id, name: driver.name, unit: driver.unit, phone: driver.phone, available: driver.available, active: driver.active, createdAt: driver.createdAt, balance: balance.get(driver.id) || 0, pinConfigured: Boolean(driver.pinHash) })),
    partners: ps,
    services: ss.map((service) => ({ ...service, driver: ds.find((driver) => driver.id === service.driverId)?.name || "Chofer", unit: ds.find((driver) => driver.id === service.driverId)?.unit || "—", partner: ps.find((partner) => partner.id === service.partnerId)?.name || "Socio" })),
    settings: cfg[0] || { id: 1, personalCredit: 1, clientCost: 1 },
    staffUsers: users.map((user) => ({ id: user.id, name: user.name, phone: user.phone, role: user.role, active: user.active })),
  };
}

type Access = { role: "admin" | "operador"; staff: Awaited<ReturnType<typeof getStaffFromRequest>>; driver: null } | { role: "driver"; staff: null; driver: NonNullable<Awaited<ReturnType<typeof getDriverFromRequest>>> } | { role: "anonymous"; staff: null; driver: null };

async function access(request: Request): Promise<Access> {
  const staff = await getStaffFromRequest(request);
  if (staff) return { role: staff.role, staff, driver: null };
  const driver = await getDriverFromRequest(request);
  return driver ? { role: "driver", staff: null, driver } : { role: "anonymous", staff: null, driver: null };
}

async function present(auth: Exclude<Access, { role: "anonymous" }>) {
  const data = await snapshot(auth.role === "admin");
  if (auth.role === "driver") return { ...data, staffUsers: [], drivers: data.drivers.filter((driver) => driver.id === auth.driver.id), partners: data.partners.filter((partner) => partner.active), services: data.services.filter((service) => service.driverId === auth.driver.id), accessRole: "driver", account: { name: auth.driver.name, unit: auth.driver.unit } };
  return { ...data, accessRole: auth.role, account: { id: auth.staff!.id, name: auth.staff!.name, phone: auth.staff!.phone, role: auth.staff!.role } };
}

export async function GET(request: Request) {
  try {
    await ensureSchema();
    const auth = await access(request); if (auth.role === "anonymous") return Response.json({ error: "Inicia sesión" }, { status: 401 });
    return Response.json(await present(auth));
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Error de lectura" }, { status: 500 }); }
}

export async function POST(request: Request) {
  try {
    await seed(); const auth = await access(request); if (auth.role === "anonymous") return Response.json({ error: "Inicia sesión" }, { status: 401 });
    const db = getDb(), payload = await request.json() as Record<string, unknown>, action = String(payload.action || ""), stamp = now();
    const operatorActions = ["createPersonal", "availability", "validate", "createClient"];
    const adminActions = [...operatorActions, "settings", "addDriver", "addPartner", "updateDriver", "updatePartner", "toggleDriver", "togglePartner", "resetPin", "addStaff", "updateStaff", "toggleStaff"];
    if (auth.role === "driver" && (!operatorActions.slice(0, 2).includes(action) || Number(payload.driverId) !== auth.driver.id)) return Response.json({ error: "No tienes permiso para esta acción" }, { status: 403 });
    if (auth.role === "operador" && !operatorActions.includes(action)) return Response.json({ error: "Esta acción requiere una cuenta administradora" }, { status: 403 });
    if (auth.role === "admin" && !adminActions.includes(action)) return Response.json({ error: "Acción no reconocida" }, { status: 400 });

    if (action === "createPersonal") {
      const driverId = Number(payload.driverId), partnerId = Number(payload.partnerId), driver = (await db.select().from(drivers).where(eq(drivers.id, driverId)))[0], partner = (await db.select().from(partners).where(eq(partners.id, partnerId)))[0];
      if (!driver?.active || !partner?.active || !payload.origin || !payload.destination) return Response.json({ error: "El chofer y el socio deben estar activos" }, { status: 400 });
      await db.insert(services).values({ id: `SP-${Date.now().toString().slice(-7)}`, kind: "personal", partnerId, driverId, serviceDate: String(payload.serviceDate || today()), serviceTime: String(payload.serviceTime || "00:00"), origin: String(payload.origin), destination: String(payload.destination), passenger: String(payload.passenger || ""), notes: String(payload.notes || ""), status: "pendiente", creditDelta: 0, capturedBy: auth.role === "driver" ? driver.name : auth.staff!.name, createdAt: stamp, updatedAt: stamp });
    } else if (action === "validate") {
      const decision = payload.decision === "aprobado" ? "aprobado" : "rechazado", cfg = (await db.select().from(settings).where(eq(settings.id, 1)))[0];
      await db.update(services).set({ status: decision, creditDelta: decision === "aprobado" ? cfg.personalCredit : 0, validatedBy: auth.staff!.name, validationNote: String(payload.validationNote || ""), updatedAt: stamp }).where(eq(services.id, String(payload.id)));
    } else if (action === "createClient") {
      const driverId = Number(payload.driverId), partnerId = Number(payload.partnerId), snap = await snapshot(), driver = snap.drivers.find((item) => item.id === driverId), partner = snap.partners.find((item) => item.id === partnerId);
      if (!driver?.active || !partner?.active || driver.balance < snap.settings.clientCost) return Response.json({ error: "El chofer y el socio deben estar activos y con derechos suficientes" }, { status: 400 });
      await db.insert(services).values({ id: `SC-${Date.now().toString().slice(-7)}`, kind: "cliente", partnerId, driverId, serviceDate: String(payload.serviceDate || today()), serviceTime: String(payload.serviceTime || "00:00"), origin: String(payload.origin || "Por confirmar"), destination: String(payload.destination || "Por confirmar"), passenger: String(payload.passenger || "Cliente"), amount: Number(payload.amount || 0), status: "completado", creditDelta: -snap.settings.clientCost, capturedBy: auth.staff!.name, validatedBy: auth.staff!.name, createdAt: stamp, updatedAt: stamp });
    } else if (action === "availability") await db.update(drivers).set({ available: Boolean(payload.available) }).where(eq(drivers.id, Number(payload.driverId)));
    else if (action === "settings") await db.update(settings).set({ personalCredit: Math.max(1, Number(payload.personalCredit)), clientCost: Math.max(1, Number(payload.clientCost)), updatedAt: stamp }).where(eq(settings.id, 1));
    else if (action === "addDriver") { if (!payload.name || !payload.unit) return Response.json({ error: "Nombre y unidad son obligatorios" }, { status: 400 }); await db.insert(drivers).values({ name: String(payload.name), unit: String(payload.unit).trim().toUpperCase(), phone: String(payload.phone || ""), createdAt: stamp }); }
    else if (action === "addPartner") { if (!payload.name) return Response.json({ error: "El nombre es obligatorio" }, { status: 400 }); await db.insert(partners).values({ name: String(payload.name), type: payload.type === "agencia" ? "agencia" : "hotel", createdAt: stamp }); }
    else if (action === "updateDriver") { if (!payload.name || !payload.unit) return Response.json({ error: "Nombre y unidad son obligatorios" }, { status: 400 }); await db.update(drivers).set({ name: String(payload.name), unit: String(payload.unit).trim().toUpperCase(), phone: String(payload.phone || "") }).where(eq(drivers.id, Number(payload.id))); }
    else if (action === "updatePartner") { if (!payload.name) return Response.json({ error: "El nombre es obligatorio" }, { status: 400 }); await db.update(partners).set({ name: String(payload.name), type: payload.type === "agencia" ? "agencia" : "hotel" }).where(eq(partners.id, Number(payload.id))); }
    else if (action === "toggleDriver") { const active = Boolean(payload.active); await db.update(drivers).set({ active, available: active }).where(eq(drivers.id, Number(payload.id))); }
    else if (action === "togglePartner") await db.update(partners).set({ active: Boolean(payload.active) }).where(eq(partners.id, Number(payload.id)));
    else if (action === "resetPin") {
      const driverId = Number(payload.id), driver = (await db.select().from(drivers).where(eq(drivers.id, driverId)))[0];
      if (!driver) return Response.json({ error: "Chofer no encontrado" }, { status: 404 });
      const temporaryPin = await resetDriverPin(driverId);
      return Response.json({ ...await present(auth), temporaryPin, pinUnit: driver.unit });
    } else if (action === "addStaff") {
      const name = String(payload.name || ""), phone = String(payload.phone || ""), password = String(payload.password || ""), role = payload.role === "admin" ? "admin" : "operador";
      const error = validateStaffInput(name, phone, password); if (error) return Response.json({ error }, { status: 400 });
      await createStaff(name, phone, role, password);
    } else if (action === "updateStaff") {
      const id = Number(payload.id), name = String(payload.name || ""), phone = String(payload.phone || ""), password = String(payload.password || ""), role = payload.role === "admin" ? "admin" : "operador";
      if (id === auth.staff!.id && role !== "admin") return Response.json({ error: "No puedes quitarte tu propio permiso de administrador" }, { status: 400 });
      const error = validateStaffInput(name, phone, password || undefined); if (error) return Response.json({ error }, { status: 400 });
      await updateStaff(id, name, phone, role, password || undefined);
    } else if (action === "toggleStaff") {
      const id = Number(payload.id), active = Boolean(payload.active);
      if (id === auth.staff!.id && !active) return Response.json({ error: "No puedes desactivar tu propia cuenta" }, { status: 400 });
      await db.update(staffUsers).set({ active, updatedAt: stamp }).where(eq(staffUsers.id, id));
      if (!active) await db.delete(staffSessions).where(eq(staffSessions.staffUserId, id));
    }
    return Response.json(await present(auth));
  } catch (error) {
    const message = error instanceof Error ? error.message : "No fue posible guardar";
    if (message.includes("UNIQUE") || message.includes("unique")) return Response.json({ error: "Ese teléfono ya está registrado" }, { status: 409 });
    return Response.json({ error: message }, { status: 500 });
  }
}
