import { LinearError, LinearErrorType } from "@linear/sdk";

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

export interface IssueQueryData {
	issue: {
		identifier: string;
		title: string;
		url: string;
		state: { name: string; type: string } | null;
	} | null;
}

export type RawRequester = {
	client: {
		rawRequest<Data, Vars extends Record<string, unknown>>(
			document: string,
			variables?: Vars,
		): Promise<{ data?: Data }>;
	};
};

const VERIFY_TIMEOUT_MS = 10_000;

const ISSUE_QUERY = /* GraphQL */ `
	query VerifyIssue($id: String!) {
		issue(id: $id) {
			identifier
			title
			url
			state {
				name
				type
			}
		}
	}
`;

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
 * Not-found detection is deterministic: a raw GraphQL response with
 * `data.issue === null`, or an explicit not-found GraphQL error, is reported as
 * not found. The manually dispatched Linear API smoke-test workflow is the living
 * confirmation of the API's behavior.
 */
export async function verifyLinearIssue(
	identifier: string,
	requester: RawRequester,
): Promise<VerifyResult> {
	try {
		const response = await withTimeout(
			requester.client.rawRequest<IssueQueryData, { id: string }>(ISSUE_QUERY, {
				id: identifier,
			}),
			VERIFY_TIMEOUT_MS,
		);
		const issue = response.data?.issue;
		if (!issue) {
			return { exists: false };
		}
		return {
			exists: true,
			title: issue.title,
			stateName: issue.state?.name,
			stateType: issue.state?.type,
			url: issue.url,
		};
	} catch (error) {
		if (error instanceof VerifyTimeoutError) {
			throw new LinearApiError("timeout", error.message);
		}
		if (error instanceof LinearError) {
			const kind = classifyErrorType(error.type);
			if (
				(error.type === LinearErrorType.InvalidInput || kind === "unknown") &&
				/not found|could not find|entity not found/i.test(error.message)
			) {
				return { exists: false };
			}
			if (error.type === LinearErrorType.InvalidInput) {
				return { exists: false };
			}
			throw new LinearApiError(kind, error.message);
		}
		throw new LinearApiError(
			"unknown",
			error instanceof Error ? error.message : String(error),
		);
	}
}
