/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Worker } from 'node:worker_threads';
import { t } from '../common/labels.js';

export interface PluginRequest {
	wasm: string;
	input: string;
}

// Only this fixed program is evaluated. Third-party bytes pass through structured clone.
// The ABI imports a single 64 KiB memory. No WASI, JavaScript callbacks or user paths.
const runner = `
const { workerData, parentPort } = require('node:worker_threads');
const bytes = workerData.bytes;
let offset = 8;
while (offset < bytes.length) {
	const id = bytes[offset++];
	if (id === 4 || id === 5 || id === 8) throw Error();
	let length = 0, shift = 0, byte;
	do {
		if (offset >= bytes.length || shift > 28) throw Error();
		byte = bytes[offset++];
		length += (byte & 127) * 2 ** shift;
		shift += 7;
	} while (byte & 128);
	offset += length;
	if (offset > bytes.length) throw Error();
}
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 1 || imports[0].kind !== 'memory' || imports[0].module !== 'env' || imports[0].name !== 'memory') throw Error();
const memory = new WebAssembly.Memory({initial:1,maximum:1});
const instance = new WebAssembly.Instance(mod, {env:{memory}});
const view = new Uint8Array(memory.buffer);
view.set(workerData.input);
const size = instance.exports.run(workerData.input.length);
if (!Number.isInteger(size) || size < 0 || size > 4000) throw Error();
parentPort.postMessage(new TextDecoder('utf-8', {fatal:true}).decode(view.subarray(0,size)));
`;

export async function runPlugin(data: PluginRequest, signal: AbortSignal): Promise<string> {
	signal.throwIfAborted();
	const failed = () => Error(t("The plugin must import only env.memory, export run and return at most 4,000 UTF-8 bytes."));
	if (typeof data.wasm !== 'string' || data.wasm.length > 24000 || typeof data.input !== 'string' || Buffer.byteLength(data.input) > 4000) { throw failed(); }
	const bytes = Buffer.from(data.wasm, 'base64');
	if (bytes.toString('base64') !== data.wasm || !bytes.length) { throw failed(); }
	return new Promise<string>((resolve, reject) => {
		const worker = new Worker(runner, {
			eval: true, workerData: { bytes, input: Buffer.from(data.input) }, env: {}, execArgv: [],
			resourceLimits: { maxOldGenerationSizeMb: 24, maxYoungGenerationSizeMb: 4, stackSizeMb: 2 }
		});
		let done = false;
		const cancel = () => finish(undefined, signal.reason);
		const timer = setTimeout(() => finish(undefined, Error(t("Plugin exceeded the two-second limit."))), 2000);
		const finish = (text?: string, error?: Error) => {
			if (done) { return; }
			done = true;
			clearTimeout(timer);
			signal.removeEventListener('abort', cancel);
			void worker.terminate();
			if (typeof text === 'string') { resolve(text); } else { reject(error ?? failed()); }
		};
		worker.once('message', value => finish(value));
		worker.once('error', () => finish());
		worker.once('exit', () => finish());
		signal.addEventListener('abort', cancel, { once: true });
	});
}
