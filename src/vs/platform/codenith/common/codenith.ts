/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type Provider = 'local' | 'openai' | 'ollama' | 'anthropic' | 'gemini' | 'custom';
export type Translate = (text: string, ...values: (string | number)[]) => string;
export interface ModelOptions {
	context?: number;
	effort?: 'low' | 'medium' | 'high';
	specialty?: 'speed' | 'quality';
	textOnly?: boolean;
}
export interface Model {
	provider: Provider;
	name: string;
	key?: string;
	endpoint?: string;
	options?: ModelOptions;
	routes?: Model[];
	strategy?: 'speed' | 'quality';
}
export interface TokenMeter {
	input: number;
	output: number;
	estimated: boolean;
	micros?: number;
}
export interface Assignment { prompt: string; readOnly: boolean }
export interface PlanningRequest { goal: string; files: string[]; researchOnly: boolean; model: Model; root: string }
export interface Edit {
	path: string;
	before: string | null;
	after: string;
	state: 'pending' | 'applied' | 'rejected' | 'restored';
}

export const checks = ['npm test', 'npm run lint', 'npm run typecheck', 'npm run build', 'node --test', 'node --test --experimental-test-coverage', 'python -m pytest', 'python3 -m pytest', 'cargo test', 'go test ./...'] as const;
export type CheckCommand = typeof checks[number];
export type AgentMode = 'agent' | 'ask' | 'plan' | 'debug';

export function canRunChecks(mode: AgentMode): boolean {
	return mode === 'agent' || mode === 'debug';
}

export interface CheckResult {
	isolated?: boolean;
	trial?: boolean;
	command: CheckCommand;
	exitCode: number | null;
	output: string;
}

export interface Reference { path: string; line: number; image?: boolean }
export interface ContextItem {
	symbol?: string;
	line?: number;
	sources?: Reference[];
	kind: 'symbol' | 'folder' | 'docs' | 'git' | 'problems' | 'image' | 'thread' | 'mcp' | 'plugin';
	name: string;
	path?: string;
	text?: string;
	problems?: (Reference & { message: string })[];
}
export interface IndexHealth {
	files: number;
	symbols: number;
	refreshed: number;
	skipped: number;
	limited: boolean;
	dense: boolean;
}
export interface RequestUsage { used: number; limit: number }
export function validRequestLimit(value: number): boolean {
	return Number.isInteger(value) && value >= 1 && value <= 12;
}

export interface Turn {
	interrupted?: boolean;
	/** In-flight, review-only changes. Only the local recovery snapshot may expose these as pending. */
	journal?: Edit[];
	checkpoint?: string;
	workerOutcome?: 'completed' | 'failed' | 'stopped';
	limitReached?: boolean;
	comparison?: string[];
	usage?: RequestUsage;
	meter?: TokenMeter;
	expired?: boolean;
	sources?: Reference[];
	context?: string[];
	contextSize?: number;
	index?: IndexHealth;
	draft?: string;
	mode?: AgentMode;
	check?: CheckResult;
	recommendation?: CheckCommand;
	prompt: string;
	steps: string[];
	answer: string;
	edits: Edit[];
}
export interface Session {
	parentId?: string;
	id: string;
	root: string;
	title: string;
	when: number;
	turns: Turn[];
}


export const codenithChannel = 'codenith';
export interface AgentTool { server: string; name: string; description: string; schema: string }
export interface ToolCall { id: string; index: number; input: string }
export interface ToolReply { replyId: string; text?: string }
export interface AgentRequest {
	userRules?: string;
	maxCalls?: number;
	tools?: AgentTool[];
	skill?: { name: string; instructions: string };
	context?: ContextItem[];
	root: string;
	requestId: string;
	prompt: string;
	history: Pick<Turn, 'prompt' | 'answer' | 'sources'>[];
	attachments: string[];
	selection: string;
	editOffset?: number;
	editFiles?: boolean;
	plan: boolean;
	ask?: boolean;
	debug?: boolean;
	check?: CheckResult;
	model: Model;
}

export interface AgentProgress {
	journal?: Edit[];
	usage?: RequestUsage;
	meter?: TokenMeter;
	call?: ToolCall;
	requestId: string;
	step: string;
	draft?: string;
}

export interface InlineRequest {
	recentRename?: { from: string; to: string };
	diagnostics?: string[];
	fast?: boolean;
	root: string;
	path: string;
	model: Model;
	before: string;
	after: string;
}

const excluded = /^(?:\.|node_modules$|vendor$|target$|build$|out$|dist$|coverage$|__pycache__$|credentials\b|secrets?\b|id_(rsa|ed25519)\b|service[-_]account\b)|\.(?:pem|pfx|key|p12|der|crt|jpe?g|png|gif|webp|woff2?|mp[34]|ico|zip|pdf|lock|db|sqlite|exe|dll|node|wasm|map)$/i;

/** Use the same portable, relative file names for suggestions, preview and apply. */
export function allowed(path: string): boolean {
	return typeof path === 'string' && path.length > 0 && path.length <= 512 && path.split('/').every(part =>
		part.length > 0 && !excluded.test(part) && !/[\x00-\x1f\\<>:"|?*]|[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part));
}

/** Permit restoration only while the accepted content remains intact. */
export function canRestore(edit: Edit, disk: string | null, buffer: string | undefined, dirty: boolean): boolean {
	if (edit.state !== 'applied' || disk === null) { return false; }
	const after = edit.after.replace(/^\uFEFF/, '');
	if (buffer !== undefined && buffer !== after) { return false; }
	if (edit.before === null) { return !dirty && disk === edit.after; }
	return disk.replace(/^\uFEFF/, '') === after || (dirty && buffer === after && disk === edit.before);
}

/** Count changed lines after trimming identical boundaries, bounding the diff cost. */
export function lineStats(edit: Edit): { added: number; removed: number } {
	const lines = (text: string | null) => text ? text.replace(/\n$/, '').split(/\r?\n/) : [];
	const a = lines(edit.before), b = lines(edit.after);
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) { start++; }
	while (a.length > start && b.length > start && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
	const n = a.length - start, m = b.length - start;
	if (n * m > 1000000) { return { added: m, removed: n }; }
	const matches = new Uint32Array(m + 1);
	for (let i = start; i < a.length; ++i) {
		let prev = 0;
		for (let j = 1; j <= m; ++j) {
			const above = matches[j];
			matches[j] = a[i] === b[start + j - 1] ? prev + 1 : Math.max(above, matches[j - 1]);
			prev = above;
		}
	}
	return { added: m - matches[m], removed: n - matches[m] };
}
