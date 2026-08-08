import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const drivers = sqliteTable("drivers", {
  id: integer("id").primaryKey({ autoIncrement: true }), name: text("name").notNull(),
  unit: text("unit").notNull(), phone: text("phone").notNull().default(""),
  available: integer("available", { mode: "boolean" }).notNull().default(true),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  pinHash: text("pin_hash").notNull().default(""), pinSalt: text("pin_salt").notNull().default(""),
  failedAttempts: integer("failed_attempts").notNull().default(0), lockedUntil: text("locked_until").notNull().default(""),
  pinUpdatedAt: text("pin_updated_at").notNull().default(""), createdAt: text("created_at").notNull(),
});
export const partners = sqliteTable("partners", {
  id: integer("id").primaryKey({ autoIncrement: true }), name: text("name").notNull(),
  type: text("type", { enum: ["hotel", "agencia"] }).notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true), createdAt: text("created_at").notNull(),
});
export const services = sqliteTable("services", {
  id: text("id").primaryKey(), kind: text("kind", { enum: ["personal", "cliente"] }).notNull(),
  partnerId: integer("partner_id").notNull(), driverId: integer("driver_id").notNull(),
  serviceDate: text("service_date").notNull(), serviceTime: text("service_time").notNull(),
  origin: text("origin").notNull(), destination: text("destination").notNull(), passenger: text("passenger").notNull().default(""),
  amount: real("amount").notNull().default(0), notes: text("notes").notNull().default(""),
  status: text("status", { enum: ["pendiente", "aprobado", "rechazado", "completado"] }).notNull(),
  creditDelta: integer("credit_delta").notNull().default(0), capturedBy: text("captured_by").notNull(),
  validatedBy: text("validated_by").notNull().default(""), validationNote: text("validation_note").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
});
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(), personalCredit: integer("personal_credit").notNull().default(1),
  clientCost: integer("client_cost").notNull().default(1), updatedAt: text("updated_at").notNull(),
});
export const driverSessions = sqliteTable("driver_sessions", {
  id: text("id").primaryKey(), driverId: integer("driver_id").notNull(),
  expiresAt: text("expires_at").notNull(), createdAt: text("created_at").notNull(),
});
export const staffUsers = sqliteTable("staff_users", {
  id: integer("id").primaryKey({ autoIncrement: true }), name: text("name").notNull(),
  phone: text("phone").notNull(), role: text("role", { enum: ["operador", "admin"] }).notNull(),
  passwordHash: text("password_hash").notNull(), passwordSalt: text("password_salt").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  failedAttempts: integer("failed_attempts").notNull().default(0), lockedUntil: text("locked_until").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
});
export const staffSessions = sqliteTable("staff_sessions", {
  id: text("id").primaryKey(), staffUserId: integer("staff_user_id").notNull(),
  expiresAt: text("expires_at").notNull(), createdAt: text("created_at").notNull(),
});
