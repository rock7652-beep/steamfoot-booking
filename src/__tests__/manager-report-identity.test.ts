import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
import { resolveRecipientIdentity } from "@/server/services/manager-report-identity";

// Issue #1662: one trusted-identity rule for the recipient list, the report switch and the delivery.
type Staff = { id: string; storeId: string; userId: string; status: string; displayName: string };
type User = { id: string; role: string; status: string; name: string };
function fakeDb(data: { staff?: Staff[]; users?: User[]; accounts?: { userId: string; providerAccountId: string; provider?: string }[] }) {
  const users = data.users ?? [], staff = data.staff ?? [], accounts = data.accounts ?? [];
  const userOf = (id: string) => users.find((u) => u.id === id);
  return {
    staff: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      const s = staff.find((row) => (!where.id || row.id === where.id) && (!where.userId || row.userId === where.userId) && row.storeId === where.storeId
        && row.status === where.status && (!where.user || userOf(row.userId)?.status === "ACTIVE"));
      return s ? { id: s.id, displayName: s.displayName, user: { role: userOf(s.userId)!.role } } : null;
    } },
    user: { findFirst: async ({ where }: { where: { id: string; role: string; status: string } }) => {
      const u = users.find((row) => row.id === where.id && row.role === where.role && row.status === where.status);
      return u ? { name: u.name } : null;
    } },
    account: { findFirst: async ({ where }: { where: { provider: string; providerAccountId: string } }) => {
      const a = accounts.find((row) => (row.provider ?? "line") === where.provider && row.providerAccountId === where.providerAccountId);
      const u = a && userOf(a.userId);
      return u ? { user: { id: u.id, role: u.role, status: u.status } } : null;
    } },
  } as never;
}
const owner: User = { id: "u-owner", role: "OWNER", status: "ACTIVE", name: "店主" };
const ownerStaff: Staff = { id: "st-owner", storeId: "s", userId: "u-owner", status: "ACTIVE", displayName: "店主" };
const mgr: User = { id: "u-mgr", role: "MANAGER", status: "ACTIVE", name: "店長" };
const mgrStaff: Staff = { id: "st-mgr", storeId: "s", userId: "u-mgr", status: "ACTIVE", displayName: "店長" };
const r = (fields: Partial<{ staffId: string | null; legacyStaffId: string | null; lineUserId: string | null }>) =>
  ({ staffId: null, legacyStaffId: null, lineUserId: null, ...fields });

describe("trusted recipient identity", () => {
  it("an existing LINE that is a staff member's own LINE login is recognised without confirmation", async () => {
    const db = fakeDb({ users: [owner], staff: [ownerStaff], accounts: [{ userId: "u-owner", providerAccountId: "U-owner" }] });
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-owner" }), db)).toMatchObject({ staffId: "st-owner", role: "OWNER", name: "店主" });
  });

  it("legacy recipients keep their staff member; confirmed recipients keep theirs", async () => {
    const db = fakeDb({ users: [owner, mgr], staff: [ownerStaff, mgrStaff] });
    expect(await resolveRecipientIdentity("s", r({ legacyStaffId: "st-owner" }), db)).toMatchObject({ staffId: "st-owner" });
    expect(await resolveRecipientIdentity("s", r({ staffId: "st-mgr" }), db)).toMatchObject({ staffId: "st-mgr", role: "MANAGER" });
  });

  it("HQ administrators are recognised from their own LINE login", async () => {
    const admin: User = { id: "u-admin", role: "ADMIN", status: "ACTIVE", name: "System Admin" };
    const db = fakeDb({ users: [admin], accounts: [{ userId: "u-admin", providerAccountId: "U-admin" }] });
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-admin" }), db)).toMatchObject({ staffId: null, role: "ADMIN", key: "hq:u-admin" });
  });

  it("a member (customer) account, another store's staff, or a different provider's id is not evidence", async () => {
    const customer: User = { id: "u-cust", role: "CUSTOMER", status: "ACTIVE", name: "會員" };
    const other: Staff = { ...mgrStaff, storeId: "other" };
    const db = fakeDb({ users: [customer, mgr], staff: [other],
      accounts: [{ userId: "u-cust", providerAccountId: "U-cust" }, { userId: "u-mgr", providerAccountId: "U-mgr" },
        { userId: "u-mgr", providerAccountId: "U-google", provider: "google" }] });
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-cust" }), db)).toBeNull();
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-mgr" }), db)).toBeNull();
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-google" }), db)).toBeNull();
    expect(await resolveRecipientIdentity("s", r({}), db)).toBeNull();
  });

  it("stopped, disabled or demoted accounts are not recognised, and never fall back to other evidence", async () => {
    const stopped = { ...ownerStaff, status: "INACTIVE" };
    const accounts = [{ userId: "u-owner", providerAccountId: "U-owner" }];
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-owner" }), fakeDb({ users: [owner], staff: [stopped], accounts }))).toBeNull();
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-owner" }),
      fakeDb({ users: [{ ...owner, status: "DISABLED" }], staff: [ownerStaff], accounts }))).toBeNull();
    // A confirmed account that stopped does not fall back to the legacy or LINE evidence.
    const db = fakeDb({ users: [owner, mgr], staff: [ownerStaff, { ...mgrStaff, status: "INACTIVE" }], accounts });
    expect(await resolveRecipientIdentity("s", r({ staffId: "st-mgr", legacyStaffId: "st-owner", lineUserId: "U-owner" }), db)).toBeNull();
    // A stale legacy staff member does not fall back to the LINE evidence.
    expect(await resolveRecipientIdentity("s", r({ legacyStaffId: "st-mgr", lineUserId: "U-owner" }), db)).toBeNull();
    // An HQ administrator demoted to a store role is no longer recognised as HQ.
    expect(await resolveRecipientIdentity("s", r({ lineUserId: "U-x" }),
      fakeDb({ users: [{ id: "u-x", role: "MANAGER", status: "ACTIVE", name: "前總部" }], accounts: [{ userId: "u-x", providerAccountId: "U-x" }] }))).toBeNull();
  });

  it("conflicting evidence is never resolved by choosing one", async () => {
    const db = fakeDb({ users: [owner, mgr], staff: [ownerStaff, mgrStaff], accounts: [{ userId: "u-mgr", providerAccountId: "U-mgr" }] });
    expect(await resolveRecipientIdentity("s", r({ legacyStaffId: "st-owner", lineUserId: "U-mgr" }), db)).toBeNull();
    // Agreeing evidence is fine.
    expect(await resolveRecipientIdentity("s", r({ legacyStaffId: "st-mgr", lineUserId: "U-mgr" }), db)).toMatchObject({ staffId: "st-mgr" });
  });
});
