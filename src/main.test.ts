import { beforeEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({
	getInput: vi.fn(),
	setOutput: vi.fn(),
	setFailed: vi.fn(),
	warning: vi.fn(),
	info: vi.fn(),
	debug: vi.fn(),
	setSecret: vi.fn(),
}));
vi.mock("@actions/core", () => core);

const githubState = vi.hoisted(() => ({
	context: {
		repo: { owner: "acme", repo: "widgets" },
		payload: {} as Record<string, unknown>,
		eventName: "pull_request",
		// Mirrors @actions/github's real Context.issue getter:
		// (payload.issue || payload.pull_request || payload).number
		get issue() {
			const payload = this.payload as {
				issue?: { number: number };
				pull_request?: { number: number };
				number?: number;
			};
			const source = payload.issue ?? payload.pull_request ?? payload;
			return { owner: "acme", repo: "widgets", number: source.number };
		},
	},
	getOctokit: vi.fn(),
}));
vi.mock("@actions/github", () => githubState);

const linearClientCtor = vi.hoisted(() => vi.fn());
vi.mock("@linear/sdk", () => ({ LinearClient: linearClientCtor }));

const extractLinearIssueMock = vi.hoisted(() => vi.fn());
vi.mock("./extract-issue", () => ({
	extractLinearIssue: extractLinearIssueMock,
}));

class FakeLinearApiError extends Error {
	kind: string;
	constructor(kind: string, message: string) {
		super(message);
		this.kind = kind;
	}
}
const verifyLinearIssueMock = vi.hoisted(() => vi.fn());
vi.mock("./linear-client", () => ({
	verifyLinearIssue: verifyLinearIssueMock,
	LinearApiError: FakeLinearApiError,
}));

const { run } = await import("./main");

const DEFAULT_INPUTS: Record<string, string> = {
	"github-token": "token-123",
	"pull-request-number": "",
	"linear-api-key": "",
	"search-in": "",
	"team-keys": "",
	"min-team-key-length": "",
	"fail-if-not-found": "",
	"fail-on-verification-error": "",
	"update-commit-status": "",
	"status-context": "",
};

function setInputs(overrides: Record<string, string> = {}) {
	const merged = { ...DEFAULT_INPUTS, ...overrides };
	core.getInput.mockImplementation((name: string) => merged[name] ?? "");
}

function fakeOctokit() {
	return {
		rest: {
			pulls: { get: vi.fn() },
			issues: {
				listComments: vi.fn(),
				createComment: vi.fn().mockResolvedValue({}),
				updateComment: vi.fn().mockResolvedValue({}),
				deleteComment: vi.fn().mockResolvedValue({}),
			},
			repos: {
				createCommitStatus: vi.fn().mockResolvedValue({}),
			},
		},
		paginate: vi.fn().mockResolvedValue([]),
	};
}

function statusCalls(octokit: ReturnType<typeof fakeOctokit>) {
	return octokit.rest.repos.createCommitStatus.mock.calls.map(
		(call) => call[0],
	);
}

function outputCalls(name: string) {
	return core.setOutput.mock.calls
		.filter((call) => call[0] === name)
		.map((call) => call[1]);
}

beforeEach(() => {
	vi.clearAllMocks();
	setInputs();
	githubState.context.eventName = "pull_request";
	githubState.context.payload = {
		pull_request: {
			title: "default title",
			body: "default body",
			head: { ref: "default-branch", sha: "sha-default" },
			number: 42,
		},
	};
	githubState.getOctokit.mockReturnValue(fakeOctokit());
	extractLinearIssueMock.mockReturnValue({ found: false });
});

describe("run", () => {
	it("succeeds without verification when found and no linear-api-key is set", async () => {
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-1",
			source: "title",
		});

		await run();

		expect(core.setFailed).not.toHaveBeenCalled();
		expect(outputCalls("found")).toEqual([true]);
		expect(outputCalls("issue-id")).toEqual(["ENG-1"]);
		expect(outputCalls("source")).toEqual(["title"]);
		expect(outputCalls("verified")).toEqual([false]);
		expect(verifyLinearIssueMock).not.toHaveBeenCalled();
	});

	it("fails when not found and fail-if-not-found is true (default)", async () => {
		extractLinearIssueMock.mockReturnValue({ found: false });

		await run();

		expect(core.setFailed).toHaveBeenCalledTimes(1);
		expect(core.setFailed.mock.calls[0][0]).toMatch(
			/No Linear issue reference found/,
		);
	});

	it("only warns when not found and fail-if-not-found is false", async () => {
		setInputs({ "fail-if-not-found": "false" });
		extractLinearIssueMock.mockReturnValue({ found: false });

		await run();

		expect(core.setFailed).not.toHaveBeenCalled();
		expect(core.warning).toHaveBeenCalledTimes(1);
	});

	it("verifies via the Linear API and reports success", async () => {
		setInputs({ "linear-api-key": "lin_api_test" });
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-1",
			source: "title",
		});
		verifyLinearIssueMock.mockResolvedValue({
			exists: true,
			title: "Fix login bug",
			url: "https://linear.app/acme/issue/ENG-1/fix-login-bug",
		});

		await run();

		expect(core.setFailed).not.toHaveBeenCalled();
		expect(core.setSecret).toHaveBeenCalledWith("lin_api_test");
		expect(linearClientCtor).toHaveBeenCalledWith({ apiKey: "lin_api_test" });
		expect(outputCalls("verified")).toEqual([false, true]);
		expect(outputCalls("issue-url")).toEqual([
			"",
			"https://linear.app/acme/issue/ENG-1/fix-login-bug",
		]);
	});

	it("fails when the matched issue is confirmed not to exist", async () => {
		setInputs({ "linear-api-key": "lin_api_test" });
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-1",
			source: "title",
		});
		verifyLinearIssueMock.mockResolvedValue({ exists: false });

		await run();

		expect(core.setFailed).toHaveBeenCalledTimes(1);
		expect(core.setFailed.mock.calls[0][0]).toMatch(/does not exist in Linear/);
	});

	it("warns (not fails) on a verification error by default", async () => {
		setInputs({ "linear-api-key": "lin_api_test" });
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-1",
			source: "title",
		});
		verifyLinearIssueMock.mockRejectedValue(
			new FakeLinearApiError("network", "offline"),
		);

		await run();

		expect(core.setFailed).not.toHaveBeenCalled();
		expect(core.warning).toHaveBeenCalledTimes(1);
	});

	it("fails on a verification error when fail-on-verification-error is true", async () => {
		setInputs({
			"linear-api-key": "lin_api_test",
			"fail-on-verification-error": "true",
		});
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-1",
			source: "title",
		});
		verifyLinearIssueMock.mockRejectedValue(
			new FakeLinearApiError("network", "offline"),
		);

		await run();

		expect(core.setFailed).toHaveBeenCalledTimes(1);
	});

	it("falls back to the REST API when no pull_request payload is present", async () => {
		githubState.context.payload = {};
		setInputs({ "pull-request-number": "77" });
		const octokit = fakeOctokit();
		octokit.rest.pulls.get.mockResolvedValue({
			data: {
				title: "ENG-9 fix",
				body: "desc",
				head: { ref: "eng-9", sha: "sha-eng-9" },
			},
		});
		githubState.getOctokit.mockReturnValue(octokit);
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-9",
			source: "title",
		});

		await run();

		expect(octokit.rest.pulls.get).toHaveBeenCalledWith({
			owner: "acme",
			repo: "widgets",
			pull_number: 77,
		});
		expect(core.setFailed).not.toHaveBeenCalled();
	});

	it("fails gracefully when no pull request can be resolved", async () => {
		githubState.context.payload = {};

		await run();

		expect(core.setFailed).toHaveBeenCalledTimes(1);
		expect(core.setFailed.mock.calls[0][0]).toMatch(/No pull request found/);
		expect(extractLinearIssueMock).not.toHaveBeenCalled();
	});

	it("fetches PR comments only when comments is in search-in", async () => {
		const octokit = fakeOctokit();
		githubState.getOctokit.mockReturnValue(octokit);
		extractLinearIssueMock.mockReturnValue({
			found: true,
			issueId: "ENG-1",
			source: "title",
		});

		setInputs({ "search-in": "title,comments", "comment-on-failure": "false" });
		await run();
		expect(octokit.paginate).toHaveBeenCalledWith(
			octokit.rest.issues.listComments,
			expect.objectContaining({
				owner: "acme",
				repo: "widgets",
				issue_number: 42,
			}),
		);

		octokit.paginate.mockClear();
		setInputs({ "search-in": "title,body", "comment-on-failure": "false" });
		await run();
		expect(octokit.paginate).not.toHaveBeenCalled();
	});

	it("excludes this action's marker comment from issue extraction", async () => {
		const octokit = fakeOctokit();
		octokit.paginate.mockResolvedValue([
			{
				id: 99,
				body: "Add an identifier like `ENG-123` — for example in the title (`ENG-123: your PR title`) — or link the issue directly in Linear.\n\n<!-- verify-linked-linear-issue -->",
			},
			{ id: 100, body: "Linked to ENG-456" },
		]);
		githubState.getOctokit.mockReturnValue(octokit);
		extractLinearIssueMock.mockReturnValue({ found: false });
		setInputs({ "search-in": "comments", "comment-on-failure": "false" });

		await run();

		expect(extractLinearIssueMock).toHaveBeenCalledWith(
			expect.objectContaining({ comments: ["Linked to ENG-456"] }),
			expect.anything(),
		);
	});

	describe("issue_comment events", () => {
		it("skips (no-op) when the comment is on a plain issue, not a pull request", async () => {
			githubState.context.eventName = "issue_comment";
			githubState.context.payload = {
				issue: { number: 5 },
				comment: { body: "just a regular comment" },
			};

			await run();

			expect(core.setFailed).not.toHaveBeenCalled();
			expect(core.info).toHaveBeenCalledWith(
				expect.stringMatching(/not on a pull request/),
			);
			expect(extractLinearIssueMock).not.toHaveBeenCalled();
		});

		it("skips (no-op) when the triggering comment is this action's own", async () => {
			githubState.context.eventName = "issue_comment";
			githubState.context.payload = {
				issue: { number: 5, pull_request: { url: "..." } },
				comment: { body: "old message\n\n<!-- verify-linked-linear-issue -->" },
			};

			await run();

			expect(core.setFailed).not.toHaveBeenCalled();
			expect(core.info).toHaveBeenCalledWith(
				expect.stringMatching(/this action's own comment/),
			);
			expect(extractLinearIssueMock).not.toHaveBeenCalled();
		});

		it("resolves the PR via the REST API using context.issue.number when triggered by a real comment", async () => {
			githubState.context.eventName = "issue_comment";
			githubState.context.payload = {
				issue: { number: 5, pull_request: { url: "..." } },
				comment: { body: "Linked to ENG-1" },
			};
			const octokit = fakeOctokit();
			octokit.rest.pulls.get.mockResolvedValue({
				data: {
					title: "ENG-1 fix",
					body: "desc",
					head: { ref: "eng-1", sha: "sha-eng-1" },
				},
			});
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "comments",
			});

			await run();

			expect(octokit.rest.pulls.get).toHaveBeenCalledWith({
				owner: "acme",
				repo: "widgets",
				pull_number: 5,
			});
			expect(core.setFailed).not.toHaveBeenCalled();
		});
	});

	describe("PR comments", () => {
		it("posts a new comment explaining the missing issue when not found", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });

			await run();

			expect(octokit.rest.issues.createComment).toHaveBeenCalledTimes(1);
			const body = octokit.rest.issues.createComment.mock.calls[0][0].body;
			expect(body).toMatch(/No linked Linear issue found/);
			expect(body).toMatch(/verify-linked-linear-issue/);
			expect(octokit.rest.issues.updateComment).not.toHaveBeenCalled();
		});

		it("updates the existing marker comment instead of creating a new one", async () => {
			const octokit = fakeOctokit();
			octokit.paginate.mockResolvedValue([
				{ id: 99, body: "old message\n\n<!-- verify-linked-linear-issue -->" },
			]);
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });

			await run();

			expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith(
				expect.objectContaining({ comment_id: 99 }),
			);
			expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
		});

		it("deletes the marker comment once the issue is found (resolved)", async () => {
			const octokit = fakeOctokit();
			octokit.paginate.mockResolvedValue([
				{ id: 99, body: "old message\n\n<!-- verify-linked-linear-issue -->" },
			]);
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});

			await run();

			expect(octokit.rest.issues.deleteComment).toHaveBeenCalledWith(
				expect.objectContaining({ comment_id: 99 }),
			);
		});

		it("deletes the marker comment on an inconclusive verification error by default", async () => {
			const octokit = fakeOctokit();
			octokit.paginate.mockResolvedValue([
				{ id: 99, body: "old message\n\n<!-- verify-linked-linear-issue -->" },
			]);
			githubState.getOctokit.mockReturnValue(octokit);
			setInputs({ "linear-api-key": "lin_api_test" });
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});
			verifyLinearIssueMock.mockRejectedValue(
				new FakeLinearApiError("network", "offline"),
			);

			await run();

			expect(octokit.rest.issues.deleteComment).toHaveBeenCalledWith(
				expect.objectContaining({ comment_id: 99 }),
			);
			expect(core.setFailed).not.toHaveBeenCalled();
		});

		it("does not touch PR comments when comment-on-failure is false", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });
			setInputs({ "comment-on-failure": "false" });

			await run();

			expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
			expect(octokit.rest.issues.updateComment).not.toHaveBeenCalled();
			expect(octokit.rest.issues.deleteComment).not.toHaveBeenCalled();
		});

		it("does not let a comment-posting failure override the actual check result", async () => {
			const octokit = fakeOctokit();
			octokit.rest.issues.createComment.mockRejectedValue(
				new Error("no permission"),
			);
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });

			await run();

			expect(core.setFailed).toHaveBeenCalledTimes(1);
			expect(core.setFailed.mock.calls[0][0]).toMatch(
				/No Linear issue reference found/,
			);
			expect(core.warning).toHaveBeenCalledWith(
				expect.stringMatching(/Failed to update PR comment/),
			);
		});
	});

	describe("commit status", () => {
		it("sets a failure status when not found and fail-if-not-found is true", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({
					owner: "acme",
					repo: "widgets",
					sha: "sha-default",
					state: "failure",
					context: "Verify Linked Linear Issue",
				}),
			]);
		});

		it("sets a success status when not found but fail-if-not-found is false", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });
			setInputs({ "fail-if-not-found": "false" });

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({ state: "success" }),
			]);
		});

		it("sets a success status when found and no linear-api-key is set", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({ state: "success" }),
			]);
		});

		it("sets a failure status when the matched issue is confirmed not to exist", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			setInputs({ "linear-api-key": "lin_api_test" });
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});
			verifyLinearIssueMock.mockResolvedValue({ exists: false });

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({ state: "failure" }),
			]);
		});

		it("sets a success status with the issue url as target_url once verified", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			setInputs({ "linear-api-key": "lin_api_test" });
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});
			verifyLinearIssueMock.mockResolvedValue({
				exists: true,
				url: "https://linear.app/acme/issue/ENG-1/fix",
			});

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({
					state: "success",
					target_url: "https://linear.app/acme/issue/ENG-1/fix",
				}),
			]);
		});

		it("sets a success status with an inconclusive note on a verification error by default", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			setInputs({ "linear-api-key": "lin_api_test" });
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});
			verifyLinearIssueMock.mockRejectedValue(
				new FakeLinearApiError("network", "offline"),
			);

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({
					state: "success",
					description: expect.stringMatching(
						/verification inconclusive: network/,
					),
				}),
			]);
		});

		it("sets a failure status on a verification error when fail-on-verification-error is true", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			setInputs({
				"linear-api-key": "lin_api_test",
				"fail-on-verification-error": "true",
			});
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});
			verifyLinearIssueMock.mockRejectedValue(
				new FakeLinearApiError("network", "offline"),
			);

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({ state: "failure" }),
			]);
		});

		it("does not set a status when update-commit-status is false", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });
			setInputs({ "update-commit-status": "false" });

			await run();

			expect(octokit.rest.repos.createCommitStatus).not.toHaveBeenCalled();
		});

		it("respects a custom status-context", async () => {
			const octokit = fakeOctokit();
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "title",
			});
			setInputs({ "status-context": "My Custom Context" });

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({ context: "My Custom Context" }),
			]);
		});

		it("does not let a status-setting failure override the actual check result", async () => {
			const octokit = fakeOctokit();
			octokit.rest.repos.createCommitStatus.mockRejectedValue(
				new Error("no permission"),
			);
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({ found: false });

			await run();

			expect(core.setFailed).toHaveBeenCalledTimes(1);
			expect(core.setFailed.mock.calls[0][0]).toMatch(
				/No Linear issue reference found/,
			);
			expect(core.warning).toHaveBeenCalledWith(
				expect.stringMatching(/Failed to update commit status/),
			);
		});

		it("uses the head sha resolved via the REST API fallback for issue_comment events", async () => {
			githubState.context.eventName = "issue_comment";
			githubState.context.payload = {
				issue: { number: 5, pull_request: { url: "..." } },
				comment: { body: "Linked to ENG-1" },
			};
			const octokit = fakeOctokit();
			octokit.rest.pulls.get.mockResolvedValue({
				data: {
					title: "ENG-1 fix",
					body: "desc",
					head: { ref: "eng-1", sha: "sha-eng-1" },
				},
			});
			githubState.getOctokit.mockReturnValue(octokit);
			extractLinearIssueMock.mockReturnValue({
				found: true,
				issueId: "ENG-1",
				source: "comments",
			});

			await run();

			expect(statusCalls(octokit)).toEqual([
				expect.objectContaining({ sha: "sha-eng-1", state: "success" }),
			]);
		});
	});
});
