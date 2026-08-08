import { and, eq, gt } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { getDb } from "../db";
import { drivers, driverSessions } from "../db/schema";

const COOKIE = "tp_driver_session";
const encoder = new TextEncoder();

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

async function derivePin(pin: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  return hex(new Uint8Array(bits));
}

async function tokenHash(token: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

function randomHex(size: number) {
  const bytes = new Uint8Array(size); crypto.getRandomValues(bytes); return hex(bytes);
}

function cookieValue(request: Request) {
  const cookie = request.headers.get("cookie") ?? "";
  return cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
}

export async function ensureDriverAuthSchema() {
  const d1 = env.DB;
  await d1.batch([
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
}

export async function resetDriverPin(driverId: number) {
  await ensureDriverAuthSchema();
  const values = new Uint32Array(1); crypto.getRandomValues(values);
  const pin = String(values[0] % 1_000_000).padStart(6, "0");
  const salt = new Uint8Array(16); crypto.getRandomValues(salt);
  const db = getDb();
  await db.update(drivers).set({ pinHash: await derivePin(pin, salt), pinSalt: hex(salt), failedAttempts: 0, lockedUntil: "", pinUpdatedAt: new Date().toISOString() }).where(eq(drivers.id, driverId));
  await db.delete(driverSessions).where(eq(driverSessions.driverId, driverId));
  return pin;
}

export async function loginDriver(unit: string, pin: string) {
  await ensureDriverAuthSchema();
  const db = getDb();
  const normalized = unit.trim().toUpperCase();
  const [driver] = await db.select().from(drivers).where(eq(drivers.unit, normalized)).limit(1);
  if (!driver?.active || !driver.pinHash || !driver.pinSalt) return null;
  if (driver.lockedUntil && driver.lockedUntil > new Date().toISOString()) throw new Error("LOCKED");
  const candidate = await derivePin(pin, fromHex(driver.pinSalt));
  if (candidate !== driver.pinHash) {
    const attempts = driver.failedAttempts + 1;
    const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : "";
    await db.update(drivers).set({ failedAttempts: attempts >= 5 ? 0 : attempts, lockedUntil }).where(eq(drivers.id, driver.id));
    return null;
  }
  await db.update(drivers).set({ failedAttempts: 0, lockedUntil: "" }).where(eq(drivers.id, driver.id));
  const token = randomHex(32), expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString();
  await db.insert(driverSessions).values({ id: await tokenHash(token), driverId: driver.id, expiresAt, createdAt: new Date().toISOString() });
  return { driver, token, expiresAt };
}

export async function getDriverFromRequest(request: Request) {
  await ensureDriverAuthSchema();
  const token = cookieValue(request); if (!token) return null;
  const db = getDb(), id = await tokenHash(token);
  const [session] = await db.select().from(driverSessions).where(and(eq(driverSessions.id, id), gt(driverSessions.expiresAt, new Date().toISOString()))).limit(1);
  if (!session) return null;
  const [driver] = await db.select().from(drivers).where(and(eq(drivers.id, session.driverId), eq(drivers.active, true))).limit(1);
  return driver ?? null;
}

export async function logoutDriver(request: Request) {
  await ensureDriverAuthSchema();
  const token = cookieValue(request); if (!token) return;
  await getDb().delete(driverSessions).where(eq(driverSessions.id, await tokenHash(token)));
}

export function sessionCookie(request: Request, token: string, maxAge = 30 * 24 * 60 * 60) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}
