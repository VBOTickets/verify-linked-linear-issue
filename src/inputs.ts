import type { ActionInputs, Source } from "./types";
import { ALL_SOURCES } from "./types";

export interface RawInputs {
	githubToken: string;
	pullRequestNumber: string;
	linearApiKey: string;
	searchIn: string;
	teamKeys: string;
	minTeamKeyLength: string;
	failIfNotFound: string;
	failOnVerificationError: string;
	commentOnFailure: string;
	updateCommitStatus: string;
	statusContext: string;
}

function parseCommaList(value: string): string[] {
	return value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
}

function isSource(value: string): value is Source {
	return (ALL_SOURCES as readonly string[]).includes(value);
}

function parseSearchIn(value: string): Source[] {
	const sources = parseCommaList(value).filter(isSource);
	return sources.length > 0 ? sources : [...ALL_SOURCES];
}

function parseBoolean(value: string, defaultValue: boolean): boolean {
	const normalized = value.trim().toLowerCase();
	return normalized === "" ? defaultValue : normalized === "true";
}

function parsePositiveInt(value: string, defaultValue: number): number {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}

export function parseInputs(raw: RawInputs): ActionInputs {
	const trimmedNumber = raw.pullRequestNumber.trim();
	return {
		githubToken: raw.githubToken,
		pullRequestNumber: trimmedNumber
			? Number.parseInt(trimmedNumber, 10)
			: undefined,
		linearApiKey: raw.linearApiKey.trim(),
		searchIn: parseSearchIn(raw.searchIn),
		teamKeys: parseCommaList(raw.teamKeys).map((key) => key.toUpperCase()),
		minTeamKeyLength: parsePositiveInt(raw.minTeamKeyLength, 2),
		failIfNotFound: parseBoolean(raw.failIfNotFound, true),
		failOnVerificationError: parseBoolean(raw.failOnVerificationError, false),
		commentOnFailure: parseBoolean(raw.commentOnFailure, true),
		updateCommitStatus: parseBoolean(raw.updateCommitStatus, true),
		statusContext: raw.statusContext.trim() || "Verify Linked Linear Issue",
	};
}
