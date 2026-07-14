import * as core from "@actions/core";
import * as github from "@actions/github";
import { LinearClient } from "@linear/sdk";
import {
	buildNotExistMessage,
	buildNotFoundMessage,
	deleteMarkerCommentIfExists,
	isOwnMarkerComment,
	upsertFailureComment,
} from "./comment";
import { extractLinearIssue } from "./extract-issue";
import { parseInputs } from "./inputs";
import { LinearApiError, verifyLinearIssue } from "./linear-client";
import { type CommitStatusState, setCommitStatus } from "./status";
import type { ActionInputs, PullRequestData } from "./types";

type Octokit = ReturnType<typeof github.getOctokit>;

async function resolvePullRequestData(
	octokit: Octokit,
	inputs: ActionInputs,
): Promise<PullRequestData | null> {
	const { owner, repo } = github.context.repo;
	const eventPullRequest = github.context.payload.pull_request;

	let title: string;
	let body: string;
	let branch: string;
	let number: number;
	let headSha: string;

	if (eventPullRequest) {
		title = eventPullRequest.title ?? "";
		body = eventPullRequest.body ?? "";
		branch = eventPullRequest.head?.ref ?? "";
		number = eventPullRequest.number;
		headSha = eventPullRequest.head?.sha ?? "";
	} else {
		// Not a pull_request event (e.g. issue_comment) — resolve the PR number from
		// the explicit input if given, otherwise from the triggering event itself via
		// @actions/github's own context.issue helper (works for issue_comment too).
		const pullRequestNumber =
			inputs.pullRequestNumber ?? github.context.issue.number;
		if (!pullRequestNumber) {
			return null;
		}
		const response = await octokit.rest.pulls.get({
			owner,
			repo,
			pull_number: pullRequestNumber,
		});
		title = response.data.title ?? "";
		body = response.data.body ?? "";
		branch = response.data.head.ref ?? "";
		number = pullRequestNumber;
		headSha = response.data.head.sha ?? "";
	}

	let comments: string[] = [];
	if (inputs.searchIn.includes("comments")) {
		const commentList = await octokit.paginate(
			octokit.rest.issues.listComments,
			{
				owner,
				repo,
				issue_number: number,
				per_page: 100,
			},
		);
		comments = commentList
			.filter((comment) => !isOwnMarkerComment(comment.body))
			.map((comment) => comment.body ?? "");
	}

	return { number, headSha, title, body, branch, comments };
}

export async function run(): Promise<void> {
	try {
		if (github.context.eventName === "issue_comment") {
			if (!github.context.payload.issue?.pull_request) {
				core.info("Skipping: issue_comment event is not on a pull request.");
				return;
			}
			if (isOwnMarkerComment(github.context.payload.comment?.body)) {
				core.info("Skipping: triggered by this action's own comment.");
				return;
			}
		}

		const inputs = parseInputs({
			githubToken: core.getInput("github-token"),
			pullRequestNumber: core.getInput("pull-request-number"),
			linearApiKey: core.getInput("linear-api-key"),
			searchIn: core.getInput("search-in"),
			teamKeys: core.getInput("team-keys"),
			minTeamKeyLength: core.getInput("min-team-key-length"),
			failIfNotFound: core.getInput("fail-if-not-found"),
			failOnVerificationError: core.getInput("fail-on-verification-error"),
			commentOnFailure: core.getInput("comment-on-failure"),
			updateCommitStatus: core.getInput("update-commit-status"),
			statusContext: core.getInput("status-context"),
		});

		if (inputs.linearApiKey) {
			core.setSecret(inputs.linearApiKey);
		}

		const octokit = github.getOctokit(inputs.githubToken);
		const pullRequest = await resolvePullRequestData(octokit, inputs);

		if (!pullRequest) {
			core.setFailed(
				"No pull request found: this action must run on a pull_request event, or pull-request-number must be provided.",
			);
			return;
		}

		const commentTarget = {
			...github.context.repo,
			issueNumber: pullRequest.number,
		};
		const safeComment = async (action: () => Promise<void>): Promise<void> => {
			if (!inputs.commentOnFailure) {
				return;
			}
			try {
				await action();
			} catch (error) {
				core.warning(
					`Failed to update PR comment: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		};

		// Explicitly set a commit status on the PR's real head SHA. GitHub Actions'
		// own implicit "job result -> check on the PR" behavior only attaches
		// correctly when the triggering event carries a head SHA (pull_request,
		// push) — issue_comment doesn't, so relying on that alone leaves the PR's
		// check stuck on a stale result. This keeps one consistent status across
		// every trigger type.
		const reportStatus = async (
			state: CommitStatusState,
			description: string,
			targetUrl?: string,
		): Promise<void> => {
			if (!inputs.updateCommitStatus || !pullRequest.headSha) {
				return;
			}
			try {
				await setCommitStatus(
					octokit,
					{ ...github.context.repo, sha: pullRequest.headSha },
					state,
					description,
					inputs.statusContext,
					targetUrl,
				);
			} catch (error) {
				core.warning(
					`Failed to update commit status: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		};

		const extraction = extractLinearIssue(pullRequest, {
			searchIn: inputs.searchIn,
			teamKeys: inputs.teamKeys,
			minTeamKeyLength: inputs.minTeamKeyLength,
		});

		core.setOutput("found", extraction.found);
		core.setOutput("verified", false);
		core.setOutput("issue-url", "");

		if (!extraction.found) {
			core.setOutput("issue-id", "");
			core.setOutput("source", "");
			const message =
				"No Linear issue reference found in the pull request's title, body, branch name, or comments.";
			if (inputs.failIfNotFound) {
				core.setFailed(message);
			} else {
				core.warning(message);
			}
			await safeComment(() =>
				upsertFailureComment(octokit, commentTarget, buildNotFoundMessage()),
			);
			await reportStatus(
				inputs.failIfNotFound ? "failure" : "success",
				message,
			);
			return;
		}

		core.setOutput("issue-id", extraction.issueId);
		core.setOutput("source", extraction.source);
		core.info(
			`Found Linear issue reference ${extraction.issueId} in ${extraction.source}.`,
		);

		if (!inputs.linearApiKey) {
			await safeComment(() =>
				deleteMarkerCommentIfExists(octokit, commentTarget),
			);
			await reportStatus(
				"success",
				`Linear issue ${extraction.issueId} referenced in ${extraction.source}.`,
			);
			return;
		}

		const linearClient = new LinearClient({ apiKey: inputs.linearApiKey });

		try {
			const verification = await verifyLinearIssue(
				extraction.issueId,
				linearClient,
			);
			if (!verification.exists) {
				const notExistMessage = `Linear issue ${extraction.issueId} was matched in the pull request's ${extraction.source} but does not exist in Linear.`;
				core.setFailed(notExistMessage);
				await safeComment(() =>
					upsertFailureComment(
						octokit,
						commentTarget,
						buildNotExistMessage(extraction.issueId, extraction.source),
					),
				);
				await reportStatus("failure", notExistMessage);
				return;
			}
			core.setOutput("verified", true);
			core.setOutput("issue-url", verification.url ?? "");
			core.info(
				`Verified Linear issue ${extraction.issueId}: ${verification.title ?? ""}`,
			);
			await safeComment(() =>
				deleteMarkerCommentIfExists(octokit, commentTarget),
			);
			await reportStatus(
				"success",
				`Linear issue ${extraction.issueId} verified.`,
				verification.url,
			);
		} catch (error) {
			if (error instanceof LinearApiError) {
				const message = `Failed to verify Linear issue ${extraction.issueId} via the Linear API (${error.kind}): ${error.message}`;
				if (inputs.failOnVerificationError) {
					core.setFailed(message);
					await reportStatus("failure", message);
				} else {
					core.warning(message);
					// An identifier was found, so reconcile the visible PR state with
					// this green result instead of leaving a stale failure behind.
					await safeComment(() =>
						deleteMarkerCommentIfExists(octokit, commentTarget),
					);
					await reportStatus(
						"success",
						`Linear issue ${extraction.issueId} referenced in ${extraction.source} (verification inconclusive: ${error.kind}).`,
					);
				}
				return;
			}
			throw error;
		}
	} catch (error) {
		core.setFailed(error instanceof Error ? error.message : String(error));
	}
}
