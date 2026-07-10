import type * as github from "@actions/github";

type Octokit = ReturnType<typeof github.getOctokit>;

export interface CommentTarget {
	owner: string;
	repo: string;
	issueNumber: number;
}

export const MARKER = "<!-- verify-linked-linear-issue -->";

/** True when `body` is a comment this action itself posted (carries its own marker). */
export function isOwnMarkerComment(body: string | undefined | null): boolean {
	return !!body?.includes(MARKER);
}

async function findMarkerComment(octokit: Octokit, target: CommentTarget) {
	const comments = await octokit.paginate(octokit.rest.issues.listComments, {
		owner: target.owner,
		repo: target.repo,
		issue_number: target.issueNumber,
		per_page: 100,
	});
	return comments.find((comment) => comment.body?.includes(MARKER)) ?? null;
}

export function buildNotFoundMessage(): string {
	return [
		"❌ **No linked Linear issue found**",
		"",
		"This pull request doesn't reference a Linear issue in its title, description, branch name, or comments.",
		"",
		"Add an identifier like `ENG-123` — for example in the title (`ENG-123: your PR title`) — or link the issue directly in Linear.",
	].join("\n");
}

export function buildNotExistMessage(issueId: string, source: string): string {
	return [
		"❌ **Linked Linear issue not found**",
		"",
		`\`${issueId}\` was matched in this pull request's ${source}, but no issue with that identifier exists in Linear. Double-check the identifier and update it if needed.`,
	].join("\n");
}

export async function upsertFailureComment(
	octokit: Octokit,
	target: CommentTarget,
	message: string,
): Promise<void> {
	const body = `${message}\n\n${MARKER}`;
	const existing = await findMarkerComment(octokit, target);
	if (existing) {
		await octokit.rest.issues.updateComment({
			owner: target.owner,
			repo: target.repo,
			comment_id: existing.id,
			body,
		});
	} else {
		await octokit.rest.issues.createComment({
			owner: target.owner,
			repo: target.repo,
			issue_number: target.issueNumber,
			body,
		});
	}
}

export async function deleteMarkerCommentIfExists(
	octokit: Octokit,
	target: CommentTarget,
): Promise<void> {
	const existing = await findMarkerComment(octokit, target);
	if (existing) {
		await octokit.rest.issues.deleteComment({
			owner: target.owner,
			repo: target.repo,
			comment_id: existing.id,
		});
	}
}
