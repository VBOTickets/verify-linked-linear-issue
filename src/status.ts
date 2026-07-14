import type * as github from "@actions/github";

type Octokit = ReturnType<typeof github.getOctokit>;

export interface StatusTarget {
	owner: string;
	repo: string;
	sha: string;
}

export type CommitStatusState = "success" | "failure" | "error" | "pending";

const MAX_DESCRIPTION_LENGTH = 140;

function truncate(description: string): string {
	return description.length > MAX_DESCRIPTION_LENGTH
		? `${description.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`
		: description;
}

/**
 * Sets a commit status on the PR's actual head SHA, using the classic Statuses API.
 *
 * This exists because GitHub Actions' own implicit "job result -> check on the PR"
 * behavior only works when the triggering event carries a head SHA (pull_request,
 * push). Events like issue_comment don't, so a job triggered that way gets an
 * unrelated check run attached to the default branch instead of the PR. Explicitly
 * targeting the PR's real head SHA here keeps one consistent, correctly-attached
 * status across every trigger type.
 */
export async function setCommitStatus(
	octokit: Octokit,
	target: StatusTarget,
	state: CommitStatusState,
	description: string,
	context: string,
	targetUrl?: string,
): Promise<void> {
	await octokit.rest.repos.createCommitStatus({
		owner: target.owner,
		repo: target.repo,
		sha: target.sha,
		state,
		description: truncate(description),
		context,
		target_url: targetUrl,
	});
}
