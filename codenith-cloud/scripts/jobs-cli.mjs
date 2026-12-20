// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import { createJobsClient } from './jobs-client.mjs';

export async function cli(args,env,transport) {
	const [command,target,key]=args;
	const client=createJobsClient(env.CODENITH_API_ORIGIN,env.CODENITH_API_TOKEN,transport);
	if (command==='start' && args.length===3) { return client.start(target,key); }
	if (command==='status' && args.length===2) { return client.status(target); }
	throw Error('Use start <audit|tidy> <stable-key> or status <job-id>.');
}
if (import.meta.main) {
	try { console.log(JSON.stringify(await cli(process.argv.slice(2),process.env))); }
	catch(error) { console.error(error.message); process.exitCode=1; }
}
