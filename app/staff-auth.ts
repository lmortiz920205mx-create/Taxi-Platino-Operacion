import { and, eq, gt, sql } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { getDb } from "../db";
import { staffSessions, staffUsers } from "../db/schema";

const COOKIE = "tp_staff_session";
const encoder = new TextEncoder();

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

async function derivePassword(password: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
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

export function normalizePhone(value: string) {
  return value.replace(/\D/g, "");
}

export function validateStaffInput(name: string, phone: string, password?: string) {
  if (name.trim().length < 3) return "Escribe el nombre completo";
  const normalized = normalizePhone(phone);
  if (normalized.length < 10 || normalized.length > 15) return "El teléfono debe tener entre 10 y 15 dígitos";
  if (password !== undefined && password.length < 8) return "La contraseña debe tener al menos 8 caracteres";
  return "";
}

export async function ensureStaffSchema() {
  const d1 = env.DB;
  await d1.batch([
    d1.prepare("CREATE TABLE IF NOT EXISTS staff_users (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, name text NOT NULL, phone text NOT NULL, role text NOT NULL, password_hash text NOT NULL, password_salt text NOT NULL, active integer DEFAULT true NOT NULL, failed_attempts integer DEFAULT 0 NOT NULL, locked_until text DEFAULT '' NOT NULL, created_at text NOT NULL, updated_at text NOT NULL)"),
    d1.prepare("CREATE UNIQUE INDEX IF NOT EXISTS staff_users_phone_unique ON staff_users (phone)"),
    d1.prepare("CREATE TABLE IF NOT EXISTS staff_sessions (id text PRIMARY KEY NOT NULL, staff_user_id integer NOT NULL, expires_at text NOT NULL, created_at text NOT NULL)"),
  ]);
}

async function passwordValues(password: string) {
  const salt = new Uint8Array(16); crypto.getRandomValues(salt);
  return { passwordHash: await derivePassword(password, salt), passwordSalt: hex(salt) };
}

async function createStaffSession(user: typeof staffUsers.$inferSelect) {
  const token = randomHex(32), expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
  await getDb().insert(staffSessions).values({ id: await tokenHash(token), staffUserId: user.id, expiresAt, createdAt: new Date().toISOString() });
  return { user, token, expiresAt };
}

export async function staffCount() {
  await ensureStaffSchema();
  const [{ n }] = await getDb().select({ n: sql<number>`count(*)` }).from(staffUsers);
  return Number(n);
}

export async function createFirstAdmin(name: string, phone: string, password: string) {
  await ensureStaffSchema();
  if (await staffCount()) throw new Error("SETUP_COMPLETE");
  const stamp = new Date().toISOString();
  const values = await passwordValues(password);
  const [user] = await getDb().insert(staffUsers).values({ name: name.trim(), phone: normalizePhone(phone), role: "admin", ...values, createdAt: stamp, updatedAt: stamp }).returning();
  if (!user) throw new Error("ADMIN_INSERT_FAILED");
  return createStaffSession(user);
}

export async function createStaff(name: string, phone: string, role: "operador" | "admin", password: string) {
  await ensureStaffSchema();
  const stamp = new Date().toISOString(), values = await passwordValues(password);
  await getDb().insert(staffUsers).values({ name: name.trim(), phone: normalizePhone(phone), role, ...values, createdAt: stamp, updatedAt: stamp });
}

export async function updateStaff(id: number, name: string, phone: string, role: "operador" | "admin", password?: string) {
  await ensureStaffSchema();
  const values = password ? await passwordValues(password) : {};
  await getDb().update(staffUsers).set({ name: name.trim(), phone: normalizePhone(phone), role, ...values, failedAttempts: 0, lockedUntil: "", updatedAt: new Date().toISOString() }).where(eq(staffUsers.id, id));
  if (password) await getDb().delete(staffSessions).where(eq(staffSessions.staffUserId, id));
}

export async function loginStaff(phone: string, password: string) {
  await ensureStaffSchema();
  const db = getDb(), normalized = normalizePhone(phone);
  const [user] = await db.select().from(staffUsers).where(eq(staffUsers.phone, normalized)).limit(1);
  if (!user?.active) return null;
  if (user.lockedUntil && user.lockedUntil > new Date().toISOString()) throw new Error("LOCKED");
  const candidate = await derivePassword(password, fromHex(user.passwordSalt));
  if (candidate !== user.passwordHash) {
    const attempts = user.failedAttempts + 1;
    const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : "";
    await db.update(staffUsers).set({ failedAttempts: attempts >= 5 ? 0 : attempts, lockedUntil }).where(eq(staffUsers.id, user.id));
    return null;
  }
  await db.update(staffUsers).set({ failedAttempts: 0, lockedUntil: "" }).where(eq(staffUsers.id, user.id));
  return createStaffSession(user);
}

export async function getStaffFromRequest(request: Request) {
  await ensureStaffSchema();
  const token = cookieValue(request); if (!token) return null;
  const db = getDb(), id = await tokenHash(token);
  const [session] = await db.select().from(staffSessions).where(and(eq(staffSessions.id, id), gt(staffSessions.expiresAt, new Date().toISOString()))).limit(1);
  if (!session) return null;
  const [user] = await db.select().from(staffUsers).where(and(eq(staffUsers.id, session.staffUserId), eq(staffUsers.active, true))).limit(1);
  return user ?? null;
}

export async function logoutStaff(request: Request) {
  const token = cookieValue(request); if (!token) return;
  await ensureStaffSchema();
  await getDb().delete(staffSessions).where(eq(staffSessions.id, await tokenHash(token)));
}

export function staffSessionCookie(request: Request, token: string, maxAge = 7 * 24 * 60 * 60) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}
