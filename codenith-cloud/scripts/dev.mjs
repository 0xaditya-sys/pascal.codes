// Local-only browser fixture. No production DB, user credentials or API keys.
import { createServer } from 'node:http';
import { database } from './test-db.mjs';
import app from '../worker/index.js';
const db = database();
const port = Number(process.env.PORT || process.argv[process.argv.indexOf('--port') + 1] || 5173) || 5173;
// Static GitHub responses for local interaction tests only. No provider connection.
const preview = { async invoke(_,action,input) {
	const content='export const greeting = "hello";';
	const data={
		get_user_login:{id:42,login:'preview-user'},
		list_repositories:{repositories:[{repository_full_name:'preview/example',visibility:'private',default_branch:'main'}]},
		search_branches:{branches:[{branch:'main'}]},
		fetch_file:input.path==='example.js'?{encoding:'base64',content:btoa(content),sha:'f'.repeat(40)}:null
	};
	return data[action] ? {status:'success',result:{structuredContent:data[action]}} : {status:'tool_error'};
} };
const server = createServer(async (req, res) => {
	try {
		const input = [];
		for await (const chunk of req) { input.push(chunk); }
		const origin = 'http://127.0.0.1:' + port;
		const request = new Request(new URL(req.url,origin), {
			method:req.method, headers:{ 'x-codenith-epoch':req.headers['x-codenith-epoch']||'', 'x-codenith-reopen':req.headers['x-codenith-reopen']||'',cookie:req.headers.cookie || '', 'oai-authenticated-user-id':'local-test','oai-authenticated-user-email':'local@preview.test',
				'content-type':req.headers['content-type'] || '', origin },body:req.method==='POST'?Buffer.concat(input):undefined
		});
		const response = await app.fetch(request,{DB:db},{props:{CONNECTORS:preview},waitUntil:job=>job.catch(console.error)});
		res.writeHead(response.status,Object.fromEntries(response.headers));
		res.end(await response.text());
	} catch { res.writeHead(500); res.end(); }
});
server.listen(port,'127.0.0.1',()=>console.log('Local browser fixture on http://127.0.0.1:' + port));
