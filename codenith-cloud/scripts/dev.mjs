// Local-only browser fixture. No production DB, user credentials or API keys.
import { createServer } from 'node:http';
import { database } from './test-db.mjs';
import app from '../worker/index.js';
const db = database();
const port = Number(process.env.PORT || process.argv[process.argv.indexOf('--port') + 1] || 5173) || 5173;
const server = createServer(async (req, res) => {
	try {
		const input = [];
		for await (const chunk of req) { input.push(chunk); }
		const origin = 'http://127.0.0.1:' + port;
		const request = new Request(new URL(req.url,origin), {
			method:req.method, headers:{ 'oai-authenticated-user-id':'local-test','oai-authenticated-user-email':'local@preview.test',
				'content-type':req.headers['content-type'] || '', origin },body:req.method==='POST'?Buffer.concat(input):undefined
		});
		const response = await app.fetch(request,{DB:db},{waitUntil:job=>job.catch(console.error)});
		res.writeHead(response.status,Object.fromEntries(response.headers));
		res.end(await response.text());
	} catch { res.writeHead(500); res.end(); }
});
server.listen(port,'127.0.0.1',()=>console.log('Local browser fixture on http://127.0.0.1:' + port));
