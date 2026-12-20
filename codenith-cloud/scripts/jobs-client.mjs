// Copyright (c) Microsoft Corporation. Licensed under the MIT License.
// Dependency-free Node 24 client for the public automation worker.
function job(id) {
	if (typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id)) { throw Error('Provide a job ID.'); }
	return id;
}

async function* frames(body) {
	let buffer='';
	const decoder=new TextDecoder();
	for await (const bytes of body) {
		buffer=(buffer+decoder.decode(bytes,{stream:true})).replaceAll('\r\n','\n');
		let end;
		while ((end=buffer.indexOf('\n\n'))!==-1) {
			const lines=buffer.slice(0,end).split('\n');
			buffer=buffer.slice(end+2);
			const data=lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n');
			if (data) { yield JSON.parse(data); }
		}
		if (buffer.length>16384) { throw Error('Oversized job event.'); }
	}
}

export function createJobsClient(origin,token,transport=fetch) {
	const url=new URL(origin);
	if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash || url.pathname!=='/') {
		throw Error('Use the HTTPS origin of your Codenith automation worker.');
	}
	if (!/^cn_[A-Za-z0-9_-]{43}$/.test(token)) { throw Error('Set a valid Codenith API token.'); }
	async function request(target,{key,post=false,cursor,signal}={}) {
		const headers={Authorization:'Bearer '+token};
		if (key) { headers['Idempotency-Key']=key; }
		if (cursor!==undefined) { headers.Accept='text/event-stream';headers['Last-Event-ID']=String(cursor); }
		const timeout=AbortSignal.timeout(15000);
		const response=await transport(new URL('/v1/jobs/'+target,url),{
			method:post?'POST':'GET',headers,redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout
		});
		if (!response.ok) { throw Object.assign(Error('Job API returned HTTP '+response.status),{status:response.status}); }
		if (cursor===undefined) { return response.json(); }
		if (!response.headers.get('content-type')?.startsWith('text/event-stream')) { throw Error('Expected an event stream.'); }
		return response.body;
	}
	return {
		async start(kind,key) {
			if (!['audit','tidy'].includes(kind) || typeof key!=='string' || !/^[a-zA-Z0-9_.:-]{1,96}$/.test(key)) {
				throw Error('Provide audit or tidy and a stable request key.');
			}
			return request(kind,{key,post:true});
		},
		async status(id) { return request(job(id)); },
		async cancel(id) { return request(job(id)+'/cancel',{post:true}); },
		async artifact(id) { return request(job(id)+'/artifact'); },
		async *events(id,{after=0,signal}={}) {
			if (!Number.isSafeInteger(after) || after<0 || after>999999999) { throw Error('Invalid event cursor.'); }
			const timeout=AbortSignal.timeout(90000);
			const stop=signal?AbortSignal.any([signal,timeout]):timeout;
			let cursor=after;
			while (true) {
				stop.throwIfAborted();
				const body=await request(job(id)+'/events',{cursor,signal:stop});
				let received=false;
				for await (const event of frames(body)) {
					if (event.id!==id || event.seq!==cursor+1) { throw Error('Unexpected job event.'); }
					cursor=event.seq;
					received=true;
					yield event;
					if (['completed','failed','cancelled'].includes(event.status)) { return; }
				}
				if (!received) {
					const info=await request(job(id),{signal:stop});
					if (!['queued','running'].includes(info.status)) {
						// Reconnect once to catch a completion between stream close and status read.
						const last=await request(job(id)+'/events',{cursor,signal:stop});
						for await (const event of frames(last)) {
							if (event.id!==id || event.seq!==cursor+1) { throw Error('Unexpected job event.'); }
							cursor=event.seq;
							yield event;
						}
						return;
					}
				}
			}
		}
	};
}
