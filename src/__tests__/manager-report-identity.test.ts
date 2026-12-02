import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
import { actorReportIdentity, resolveReportIdentity } from "@/server/services/manager-report-identity";

// AI 數位店長日報 is authorised by the person who turns it on; that identity is re-checked before every send.
type Staff = { id: string; storeId: string; userId: string; status: string; displayName: string };
type User = { id: string; role: string; status: string; name: string };
function fakeDb(data: { staff?: Staff[]; users?: User[] }) {
  const users = data.users ?? [], staff = data.staff ?? [];
  const userOf = (id: string) => users.find((u) => u.id === id);
  return {
    staff: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const s = staff.find((row) => row.id === where.id && row.storeId === where.storeId && row.status === where.status
        && (!where.user || userOf(row.userId)?.status === "ACTIVE"));
      return s ? { id: s.id, displayName: s.displayName, user: { role: userOf(s.userId)!.role } } : null;
    } },
    user: { findFirst: async ({ where }: { where: { id: string; role: string; status: string } }) => {
      const u = users.find((row) => row.id === where.id && row.role === where.role && row.status === where.status);
      return u ? { id: u.id, name: u.name } : null;
    } },
  } as never;
}
const owner: User = { id: "u-owner", role: "OWNER", status: "ACTIVE", name: "店主" };
const ownerStaff: Staff = { id: "st-owner", storeId: "s", userId: "u-owner", status: "ACTIVE", displayName: "店主" };
const admin: User = { id: "u-admin", role: "ADMIN", status: "ACTIVE", name: "System Admin" };


describe("report authoriser identity", () => {
  it("the acting person authorises as their own staff record here, or as themselves when an HQ administrator", async () => {
    const db = fakeDb({ users: [owner, admin], staff: [ownerStaff] });
    expect(await actorReportIdentity("s", { id: "u-owner", role: "OWNER", staffId: "st-owner" }, db)).toBe("st-owner");
    expect(await actorReportIdentity("s", { id: "u-admin", role: "ADMIN", staffId: null }, db)).toBe("hq:u-admin");
    // Another store's staff, or a store role without a staff record here, has no identity to authorise with.
    expect(await actorReportIdentity("other", { id: "u-owner", role: "OWNER", staffId: "st-owner" }, db)).toBeNull();
    expect(await actorReportIdentity("s", { id: "u-x", role: "MANAGER", staffId: null }, db)).toBeNull();
  });

  it("is resolved again each time: stopped, disabled or demoted accounts no longer count", async () => {
    expect(await resolveReportIdentity("s", "st-owner", fakeDb({ users: [owner], staff: [ownerStaff] })))
      .toMatchObject({ staffId: "st-owner", role: "OWNER", name: "店主" });
    expect(await resolveReportIdentity("s", "st-owner", fakeDb({ users: [owner], staff: [{ ...ownerStaff, status: "INACTIVE" }] }))).toBeNull();
    expect(await resolveReportIdentity("s", "st-owner", fakeDb({ users: [{ ...owner, status: "DISABLED" }], staff: [ownerStaff] }))).toBeNull();
    expect(await resolveReportIdentity("other", "st-owner", fakeDb({ users: [owner], staff: [ownerStaff] }))).toBeNull();
    expect(await resolveReportIdentity("s", "hq:u-admin", fakeDb({ users: [admin] }))).toMatchObject({ staffId: null, role: "ADMIN" });
    expect(await resolveReportIdentity("s", "hq:u-admin", fakeDb({ users: [{ ...admin, role: "MANAGER" }] }))).toBeNull();
    expect(await resolveReportIdentity("s", null, fakeDb({}))).toBeNull();
  });
});
