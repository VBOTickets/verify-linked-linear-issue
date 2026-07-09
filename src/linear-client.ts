import { type LinearClient, LinearError, LinearErrorType } from "@linear/sdk";

export interface VerifyResult {
	exists: boolean;
	title?: string;
	stateName?: string;
	stateType?: string;
	url?: string;
}

export type LinearApiErrorKind =
	| "auth"
	| "network"
	| "timeout"
	| "rate-limit"
	| "unknown";

export class LinearApiError extends Error {
	kind: LinearApiErrorKind;

	constructor(kind: LinearApiErrorKind, message: string) {
		super(message);
		this.name = "LinearApiError";
		this.kind = kind;
	}
}

export type IssueClient = Pick<LinearClient, "issue">;

const VERIFY_TIMEOUT_MS = 10_000;

class VerifyTimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new VerifyTimeoutError(`Timed out after ${ms}ms`)),
			ms,
		);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

function classifyErrorType(
	type: LinearErrorType | undefined,
): LinearApiErrorKind {
	switch (type) {
		case LinearErrorType.AuthenticationError:
		case LinearErrorType.Forbidden:
			return "auth";
		case LinearErrorType.Ratelimited:
			return "rate-limit";
		case LinearErrorType.NetworkError:
			return "network";
		default:
			return "unknown";
	}
}

/**
 * Verifies a Linear issue identifier exists via the official @linear/sdk.
 *
 * Not-found detection is inferred from reading the SDK's internals rather than
 * documented behavior (Linear's GraphQL not-found response shape is unconfirmed):
 * a GraphQL-level "no such issue" error surfaces as a `LinearError` (most likely
 * typed `InvalidInput`), while a `{ issue: null }` response with no GraphQL errors
 * makes the SDK throw an unwrapped TypeError while building the Issue object from
 * null data. Both are treated as "not found" here. Confirm with a live smoke test
 * against a real API key and adjust if Linear's actual behavior differs.
 */
export async function verifyLinearIssue(
	identifier: string,
	client: IssueClient,
): Promise<VerifyResult> {
	try {
		const issue = await withTimeout(
			client.issue(identifier),
			VERIFY_TIMEOUT_MS,
		);
		if (!issue?.id) {
			return { exists: false };
		}
		const state = await issue.state;
		return {
			exists: true,
			title: issue.title,
			stateName: state?.name,
			stateType: state?.type,
			url: issue.url,
		};
	} catch (error) {
		if (error instanceof VerifyTimeoutError) {
			throw new LinearApiError("timeout", error.message);
		}
		if (error instanceof LinearError) {
			if (error.type === LinearErrorType.InvalidInput) {
				return { exists: false };
			}
			throw new LinearApiError(classifyErrorType(error.type), error.message);
		}
		if (error instanceof TypeError) {
			// Unwrapped null-data construction failure — see doc comment above.
			return { exists: false };
		}
		throw new LinearApiError(
			"unknown",
			error instanceof Error ? error.message : String(error),
		);
	}
}
