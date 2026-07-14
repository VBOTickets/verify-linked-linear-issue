export type Source = "title" | "body" | "branch" | "comments";

export const ALL_SOURCES: readonly Source[] = [
	"title",
	"body",
	"branch",
	"comments",
];

export interface PullRequestData {
	number: number;
	headSha: string;
	title: string;
	body: string;
	branch: string;
	comments: string[];
}

export interface ExtractOptions {
	searchIn: Source[];
	teamKeys: string[];
	minTeamKeyLength: number;
}

export type ExtractResult =
	| { found: true; issueId: string; source: Source }
	| { found: false };

export interface ActionInputs {
	githubToken: string;
	pullRequestNumber?: number;
	linearApiKey: string;
	searchIn: Source[];
	teamKeys: string[];
	minTeamKeyLength: number;
	failIfNotFound: boolean;
	failOnVerificationError: boolean;
	commentOnFailure: boolean;
	updateCommitStatus: boolean;
	statusContext: string;
}
