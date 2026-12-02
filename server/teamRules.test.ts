import { describe, expect, it } from "vitest";
import { accessChangeProblem, roleChangeProblem } from "./teamRules";

describe("role changes", () => {
  it("only an owner can grant owner access", () => {
    const problem = roleChangeProblem({ actorRole: "admin", targetRole: "staff", nextRole: "owner", ownerCount: 1 });
    expect(problem?.code).toBe("FORBIDDEN");
    expect(problem?.message).toBe("Only an owner can grant owner access");
    expect(
      roleChangeProblem({ actorRole: "owner", targetRole: "staff", nextRole: "owner", ownerCount: 1 })
    ).toBeNull();
  });

  it("an administrator cannot demote an owner, even with a second owner present", () => {
    const problem = roleChangeProblem({ actorRole: "admin", targetRole: "owner", nextRole: "staff", ownerCount: 2 });
    expect(problem?.code).toBe("FORBIDDEN");
    expect(problem?.message).toBe("Only an owner can change another owner's role");
  });

  it("the workspace keeps at least one owner", () => {
    const problem = roleChangeProblem({ actorRole: "owner", targetRole: "owner", nextRole: "admin", ownerCount: 1 });
    expect(problem?.code).toBe("BAD_REQUEST");
    expect(problem?.message).toBe("The workspace needs at least one owner");
    expect(
      roleChangeProblem({ actorRole: "owner", targetRole: "owner", nextRole: "admin", ownerCount: 2 })
    ).toBeNull();
  });

  it("allows titles and ordinary role changes to pass", () => {
    expect(
      roleChangeProblem({ actorRole: "admin", targetRole: "staff", nextRole: "finance", ownerCount: 1 })
    ).toBeNull();
    // Editing only the title sends no next role.
    expect(
      roleChangeProblem({ actorRole: "admin", targetRole: "owner", nextRole: undefined, ownerCount: 2 })
    ).toBeNull();
  });
});

describe("module access changes", () => {
  const base = { actorUserId: 1, targetUserId: 2, module: "finance", allowed: false };

  it("keeps an owner's full access", () => {
    const problem = accessChangeProblem({ ...base, actorRole: "owner", targetRole: "owner" });
    expect(problem?.code).toBe("BAD_REQUEST");
    expect(problem?.message).toBe("Owners always keep full access");
  });

  it("stops an administrator cutting off another administrator", () => {
    const problem = accessChangeProblem({ ...base, actorRole: "admin", targetRole: "admin" });
    expect(problem?.code).toBe("FORBIDDEN");
    expect(problem?.message).toBe("Only an owner can change another administrator's access");
    expect(
      accessChangeProblem({ ...base, actorRole: "owner", targetRole: "admin" })
    ).toBeNull();
  });

  it("lets an administrator manage staff modules", () => {
    expect(accessChangeProblem({ ...base, actorRole: "admin", targetRole: "staff" })).toBeNull();
  });

  it("stops a member removing their own team access", () => {
    const problem = accessChangeProblem({
      actorUserId: 5,
      targetUserId: 5,
      module: "team",
      allowed: false,
      actorRole: "admin",
      targetRole: "admin",
    });
    expect(problem?.message).toBe("You cannot remove your own access to team settings");
  });
});
