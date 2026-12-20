// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Dependency-free Node 24 client for the public automation worker.
export function createJobsClient(origin,token,transport=fetch) {
	const url=new URL(origin);
	if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash || url.pathname!=='/') {
		throw Error('Use the HTTPS origin of your Codenith automation worker.');
	}
	if (!/^cn_[A-Za-z0-9_-]{43}$/.test(token)) { throw Error('Set a valid Codenith API token.'); }
	async function request(target,key) {
		const headers={Authorization:'Bearer '+token};
		if (key) { headers['Idempotency-Key']=key; }
		const response=await transport(new URL('/v1/jobs/'+target,url),{
			method:key?'POST':'GET',headers,redirect:'error',signal:AbortSignal.timeout(15000)
		});
		if (!response.ok) { throw Object.assign(Error('Job API returned HTTP '+response.status),{status:response.status}); }
		return response.json();
	}
	return {
		async start(kind,key) {
			if (!['audit','tidy'].includes(kind) || typeof key!=='string' || !/^[a-zA-Z0-9_.:-]{1,96}$/.test(key)) {
				throw Error('Provide audit or tidy and a stable request key.');
			}
			return request(kind,key);
		},
		async status(id) {
			if (!/^[a-f0-9-]{36}$/.test(id)) { throw Error('Provide a job ID.'); }
			return request(id);
		}
	};
}
