import { describe, expect, it, vi } from "vitest";
import { type StatusTarget, setCommitStatus } from "./status";

const TARGET: StatusTarget = { owner: "acme", repo: "widgets", sha: "abc123" };

function fakeOctokit() {
	return {
		rest: {
			repos: {
				createCommitStatus: vi.fn().mockResolvedValue({}),
			},
		},
	};
}

describe("setCommitStatus", () => {
	it("creates a commit status with the given state, description, and context", async () => {
		const octokit = fakeOctokit();

		await setCommitStatus(
			octokit as never,
			TARGET,
			"success",
			"Linear issue ENG-1 verified.",
			"My Context",
		);

		expect(octokit.rest.repos.createCommitStatus).toHaveBeenCalledWith({
			owner: "acme",
			repo: "widgets",
			sha: "abc123",
			state: "success",
			description: "Linear issue ENG-1 verified.",
			context: "My Context",
			target_url: undefined,
		});
	});

	it("passes through an optional target url", async () => {
		const octokit = fakeOctokit();

		await setCommitStatus(
			octokit as never,
			TARGET,
			"success",
			"verified",
			"My Context",
			"https://linear.app/acme/issue/ENG-1",
		);

		expect(octokit.rest.repos.createCommitStatus).toHaveBeenCalledWith(
			expect.objectContaining({
				target_url: "https://linear.app/acme/issue/ENG-1",
			}),
		);
	});

	it("truncates an overly long description", async () => {
		const octokit = fakeOctokit();
		const longDescription = "a".repeat(200);

		await setCommitStatus(
			octokit as never,
			TARGET,
			"failure",
			longDescription,
			"My Context",
		);

		const sentDescription =
			octokit.rest.repos.createCommitStatus.mock.calls[0][0].description;
		expect(sentDescription.length).toBe(140);
		expect(sentDescription.endsWith("…")).toBe(true);
	});
});
