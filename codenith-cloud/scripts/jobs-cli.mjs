// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
import { writeFile } from 'node:fs/promises';
import { createJobsClient } from './jobs-client.mjs';

export async function cli(args,env,transport,emit=value=>console.log(JSON.stringify(value))) {
	const [command,target,key]=args;
	const client=createJobsClient(env.CODENITH_API_ORIGIN,env.CODENITH_API_TOKEN,transport);
	if (command==='start' && args.length===3) { return client.start(target,key); }
	if (command==='status' && args.length===2) { return client.status(target); }
	if (command==='cancel' && args.length===2) { return client.cancel(target); }
	if (command==='follow' && args.length===2) {
		let status;
		for await (const event of client.events(target)) { emit(event);status=event.status; }
		if (status!=='completed') { throw Error('Job did not complete successfully.'); }
		return;
	}
	if (command==='download' && args.length===3) {
		const artifact=await client.artifact(target);
		await writeFile(key,JSON.stringify(artifact,null,2)+'\n',{flag:'wx',mode:0o600});
		return {id:target,path:key};
	}
	throw Error('Use start <audit|tidy> <stable-key>, status|follow|cancel <job-id> or download <job-id> <new-file>.');
}
if (import.meta.main) {
	try {
		const result=await cli(process.argv.slice(2),process.env);
		if (result) { console.log(JSON.stringify(result)); }
	} catch(error) { console.error(error.message); process.exitCode=1; }
}
