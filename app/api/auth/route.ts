import { getChatGPTUser } from "../../chatgpt-auth";
import { getDriverFromRequest, loginDriver, logoutDriver, sessionCookie } from "../../driver-auth";
import { createFirstAdmin, getStaffFromRequest, loginStaff, logoutStaff, staffCount, staffSessionCookie, validateStaffInput } from "../../staff-auth";

function publicStaff(user: { id: number; name: string; phone: string; role: "operador" | "admin" }) {
  return { id: user.id, name: user.name, phone: user.phone, role: user.role };
}

async function setupAllowed(request: Request) {
  if (new URL(request.url).hostname === "terminal.local") return true;
  return Boolean(await getChatGPTUser());
}

export async function GET(request: Request) {
  try {
    const staff = await getStaffFromRequest(request);
    if (staff) return Response.json({ authenticated: true, accountType: "staff", user: publicStaff(staff) });
    const driver = await getDriverFromRequest(request);
    if (driver) return Response.json({ authenticated: true, accountType: "driver", driver: { id: driver.id, name: driver.name, unit: driver.unit } });
    const needsSetup = (await staffCount()) === 0;
    return Response.json({ authenticated: false, needsSetup, canSetup: needsSetup && await setupAllowed(request) });
  } catch (error) {
    console.error("AUTH_STATUS_FAILURE", error);
    return Response.json({ error: "No fue posible revisar el acceso" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const payload = await request.json() as { action?: string; unit?: string; pin?: string; phone?: string; password?: string; name?: string };
  if (payload.action === "logout") {
    await Promise.all([logoutDriver(request), logoutStaff(request)]);
    const headers = new Headers();
    headers.append("set-cookie", sessionCookie(request, "", 0));
    headers.append("set-cookie", staffSessionCookie(request, "", 0));
    return Response.json({ ok: true }, { headers });
  }
  try {
    if (payload.action === "setup") {
      if (!(await setupAllowed(request))) return Response.json({ error: "Solo el propietario puede crear la primera cuenta" }, { status: 403 });
      const name = payload.name?.trim() ?? "", phone = payload.phone ?? "", password = payload.password ?? "";
      const error = validateStaffInput(name, phone, password); if (error) return Response.json({ error }, { status: 400 });
      const result = await createFirstAdmin(name, phone, password);
      if (!result) throw new Error("No fue posible crear la cuenta");
      return Response.json({ ok: true, accountType: "staff", user: publicStaff(result.user) }, { headers: { "set-cookie": staffSessionCookie(request, result.token) } });
    }
    if (payload.action === "staffLogin") {
      const phone = payload.phone ?? "", password = payload.password ?? "";
      if (!phone || !password) return Response.json({ error: "Teléfono o contraseña incorrectos" }, { status: 401 });
      const result = await loginStaff(phone, password);
      if (!result) return Response.json({ error: "Teléfono o contraseña incorrectos" }, { status: 401 });
      return Response.json({ ok: true, accountType: "staff", user: publicStaff(result.user) }, { headers: { "set-cookie": staffSessionCookie(request, result.token) } });
    }
    const unit = payload.unit?.trim() ?? "", pin = payload.pin?.trim() ?? "";
    if (!unit || !/^\d{6}$/.test(pin)) return Response.json({ error: "Unidad o PIN incorrectos" }, { status: 401 });
    const result = await loginDriver(unit, pin);
    if (!result) return Response.json({ error: "Unidad o PIN incorrectos" }, { status: 401 });
    return Response.json({ ok: true, accountType: "driver", driver: { id: result.driver.id, name: result.driver.name, unit: result.driver.unit } }, { headers: { "set-cookie": sessionCookie(request, result.token) } });
  } catch (error) {
    console.error("AUTH_ACTION_FAILURE", error);
    if (error instanceof Error && error.message === "LOCKED") return Response.json({ error: "Acceso bloqueado durante 15 minutos por varios intentos fallidos" }, { status: 423 });
    if (error instanceof Error && error.message === "SETUP_COMPLETE") return Response.json({ error: "La cuenta administrativa inicial ya fue creada" }, { status: 409 });
    return Response.json({ error: "No fue posible iniciar sesión" }, { status: 500 });
  }
}
