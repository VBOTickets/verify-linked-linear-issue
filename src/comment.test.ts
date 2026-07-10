import { describe, expect, it, vi } from "vitest";
import {
	buildNotExistMessage,
	buildNotFoundMessage,
	type CommentTarget,
	deleteMarkerCommentIfExists,
	isOwnMarkerComment,
	upsertFailureComment,
} from "./comment";

const TARGET: CommentTarget = {
	owner: "acme",
	repo: "widgets",
	issueNumber: 42,
};

function fakeOctokit(
	existingComments: Array<{ id: number; body: string }> = [],
) {
	return {
		rest: {
			issues: {
				listComments: vi.fn(),
				createComment: vi.fn().mockResolvedValue({}),
				updateComment: vi.fn().mockResolvedValue({}),
				deleteComment: vi.fn().mockResolvedValue({}),
			},
		},
		paginate: vi.fn().mockResolvedValue(existingComments),
	};
}

describe("upsertFailureComment", () => {
	it("creates a new comment when no marker comment exists", async () => {
		const octokit = fakeOctokit([{ id: 1, body: "an unrelated comment" }]);

		await upsertFailureComment(octokit as never, TARGET, "some message");

		expect(octokit.rest.issues.createComment).toHaveBeenCalledWith({
			owner: "acme",
			repo: "widgets",
			issue_number: 42,
			body: "some message\n\n<!-- verify-linked-linear-issue -->",
		});
		expect(octokit.rest.issues.updateComment).not.toHaveBeenCalled();
	});

	it("updates the existing marker comment rather than creating a new one", async () => {
		const octokit = fakeOctokit([
			{ id: 1, body: "an unrelated comment" },
			{
				id: 7,
				body: "previous failure\n\n<!-- verify-linked-linear-issue -->",
			},
		]);

		await upsertFailureComment(octokit as never, TARGET, "new message");

		expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith({
			owner: "acme",
			repo: "widgets",
			comment_id: 7,
			body: "new message\n\n<!-- verify-linked-linear-issue -->",
		});
		expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
	});
});

describe("deleteMarkerCommentIfExists", () => {
	it("deletes the marker comment when one exists", async () => {
		const octokit = fakeOctokit([
			{ id: 7, body: "old\n\n<!-- verify-linked-linear-issue -->" },
		]);

		await deleteMarkerCommentIfExists(octokit as never, TARGET);

		expect(octokit.rest.issues.deleteComment).toHaveBeenCalledWith({
			owner: "acme",
			repo: "widgets",
			comment_id: 7,
		});
	});

	it("does nothing when no marker comment exists", async () => {
		const octokit = fakeOctokit([{ id: 1, body: "an unrelated comment" }]);

		await deleteMarkerCommentIfExists(octokit as never, TARGET);

		expect(octokit.rest.issues.deleteComment).not.toHaveBeenCalled();
	});
});

describe("message builders", () => {
	it("builds a not-found message", () => {
		expect(buildNotFoundMessage()).toMatch(/No linked Linear issue found/);
	});

	it("builds a not-exist message including the issue id and source", () => {
		const message = buildNotExistMessage("ENG-123", "title");
		expect(message).toMatch(/ENG-123/);
		expect(message).toMatch(/title/);
	});
});

describe("isOwnMarkerComment", () => {
	it("is true for a comment carrying the marker", () => {
		expect(
			isOwnMarkerComment("some message\n\n<!-- verify-linked-linear-issue -->"),
		).toBe(true);
	});

	it("is false for an unrelated comment", () => {
		expect(isOwnMarkerComment("just a regular comment")).toBe(false);
	});

	it("is false for undefined/null bodies", () => {
		expect(isOwnMarkerComment(undefined)).toBe(false);
		expect(isOwnMarkerComment(null)).toBe(false);
	});
});
