import { describe, it, expect, vi, beforeEach } from "vitest";

/** Who may erase a client, and what the request has to carry. */

const deleteClient = vi.fn();
const currentAdmin = vi.fn();

vi.mock("@/lib/auth", () => ({ currentAdmin: () => currentAdmin() }));
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  dbConfigured: () => true,
}));
vi.mock("@/lib/practice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/practice")>()),
  deleteClient: (...a: unknown[]) => deleteClient(...a),
}));

const { DELETE } = await import("@/app/api/admin/clients/route");

const id = "3f1c2a9e-5b7d-4c1a-9f3e-2b8d6a4c1e70";
const remove = (body: unknown) =>
  DELETE(
    new Request("https://samvritispace.com/api/admin/clients", {
      method: "DELETE",
      body: JSON.stringify(body),
    })
  );

beforeEach(() => {
  currentAdmin.mockReset().mockResolvedValue({ userId: "u1", role: "owner" });
  deleteClient.mockReset().mockResolvedValue({ submissions: 1, sessions: 0 });
});

describe("DELETE /api/admin/clients", () => {
  it("needs a signed-in owner", async () => {
    currentAdmin.mockResolvedValue(null);
    expect((await remove({ id, email: "a@b.co" })).status).toBe(401);
    currentAdmin.mockResolvedValue({ userId: "u2", role: "member" });
    expect((await remove({ id, email: "a@b.co" })).status).toBe(403);
    expect(deleteClient).not.toHaveBeenCalled();
  });

  it("refuses a request without a real id and an email", async () => {
    for (const body of [null, {}, { id }, { id: "1 or 1=1", email: "a@b.co" }]) {
      expect((await remove(body)).status).toBe(400);
    }
    expect(deleteClient).not.toHaveBeenCalled();
  });

  it("deletes, and says so when nothing matched", async () => {
    expect((await remove({ id, email: "a@b.co" })).status).toBe(200);
    expect(deleteClient).toHaveBeenCalledWith(id, "a@b.co");
    deleteClient.mockResolvedValue(null);
    expect((await remove({ id, email: "a@b.co" })).status).toBe(404);
  });
});
