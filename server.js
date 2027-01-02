// MCP Server
'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { ExtensionBridge } = require('./bridge.js');
const { listTools, callTool } = require('./tools.js');
const { configureAgents } = require('./agents.js');

const HOST = '127.0.0.1';
const PORT = 3210;
const ENDPOINT = `http://${HOST}:${PORT}`;
const TOKEN_PATH = path.join(os.homedir(), '.ceres-hosts', 'ceres-voice', 'token');
const SERVER_INFO = { name: 'browser-mcp-server', version: '0.1.0' };
const PROTOCOL_VERSION = '2025-03-26';

// Keep MCP credentials separate from the IDE's project access permission.
function mcpKey(token) {
	return crypto.createHmac('sha256', token).update('browser-use/mcp').digest('hex');
}

function readJsonBody(request) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		request.on('data', chunk => chunks.push(chunk));
		request.on('error', reject);
		request.on('end', () => {
			if (chunks.length === 0) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
			} catch {
				reject(new Error('Invalid JSON body.'));
			}
		});
	});
}

function sendJson(response, statusCode, payload) {
	response.writeHead(statusCode, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store'
	});
	response.end(JSON.stringify(payload));
}

function isAllowedExtensionOrigin(origin) {
	return origin === 'chrome-extension://aihinngjfokcpfnlndlpdhgmibohknaf';
}

async function handleJsonRpc(message, bridge) {
	if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
		return {
			jsonrpc: '2.0',
			id: message?.id ?? null,
			error: { code: -32600, message: 'Invalid Request' }
		};
	}

	const { id, method, params } = message;

	if (method === 'notifications/initialized') {
		return null;
	}

	try {
		if (method === 'initialize') {
			return {
				jsonrpc: '2.0',
				id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: { tools: {} },
					serverInfo: SERVER_INFO
				}
			};
		}

		if (method === 'ping') {
			return { jsonrpc: '2.0', id, result: {} };
		}

		if (method === 'tools/list') {
			return {
				jsonrpc: '2.0',
				id,
				result: { tools: listTools() }
			};
		}

		if (method === 'tools/call') {
			const toolName = params?.name;
			const toolArgs = params?.arguments || {};
			// Chrome reconnects on its next poll after a listener handoff.
			for (let i = 0; i < 40 && !bridge.isConnected(); i++) await delay(100);
			const result = await callTool(toolName, toolArgs, bridge);
			return { jsonrpc: '2.0', id, result };
		}

		return {
			jsonrpc: '2.0',
			id,
			error: { code: -32601, message: `Method not found: ${method}` }
		};
	} catch (error) {
		return {
			jsonrpc: '2.0',
			id,
			error: { code: -32603, message: error.message || 'Internal error' }
		};
	}
}

function createMcpHost(mode) {
	const bridge = new ExtensionBridge();
	let active = 0;
	let draining = false;
	let resume;
	let key;
	return {
		setToken(token) { key = mcpKey(token); },
		dispose() { bridge.dispose(); },
		beginHandoff() {
			draining = true;
			clearTimeout(resume);
			// A closing IDE must not leave the standalone listener unusable.
			if (active) resume = setTimeout(() => { draining = false; }, 3000);
			return active === 0;
		},
		async handle(request, response) {
			const rpc = request.url.split('?', 1)[0] === '/mcp';
			if (!key || (draining && rpc)) {
				response.writeHead(503);
				response.end();
				return;
			}
			if (rpc) active++;
			try {
				await handleHttp(request, response, bridge, key, mode, draining);
			} catch (error) {
				if (!response.headersSent) sendJson(response, 500, { error: error.message });
				else response.destroy(error);
			} finally {
				if (rpc) active--;
			}
		}
	};
}

async function handleHttp(request, response, bridge, key, mode, draining) {
	if (request.headers.host !== `${HOST}:${PORT}`) {
		response.writeHead(403);
		response.end();
		return;
	}

	const url = new URL(request.url, ENDPOINT);
	const origin = request.headers.origin;

	if (url.pathname === '/bridge/agents') {
		if (!origin || !/^vscode-webview:\/\/[a-z0-9-]+$/i.test(origin)) {
			response.writeHead(403);
			response.end();
			return;
		}
		response.setHeader('Access-Control-Allow-Origin', origin);
		response.setHeader('Vary', 'Origin');
		response.setHeader('Cache-Control', 'no-store');
		if (request.method === 'OPTIONS') {
			response.setHeader('Access-Control-Allow-Methods', 'POST');
			response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
			response.writeHead(204);
			response.end();
			return;
		}
		if (request.method !== 'POST') {
			sendJson(response, 405, { error: 'Method not allowed.' });
			return;
		}
		try {
			const body = await readJsonBody(request);
			const action = body.action || 'connect';
			const names = Array.isArray(body.names) ? body.names : [];
			const agents = await configureAgents(action, names, async () => true);
			sendJson(response, 200, { available: true, agents });
		} catch (error) {
			sendJson(response, 400, { error: error.message });
		}
		return;
	}

	if (url.pathname.startsWith('/bridge/')) {
		if (!isAllowedExtensionOrigin(origin)) {
			response.writeHead(403);
			response.end();
			return;
		}
		response.setHeader('Access-Control-Allow-Origin', origin);
		response.setHeader('Vary', 'Origin');
		response.setHeader('Cache-Control', 'no-store');

		if (request.method === 'OPTIONS') {
			response.setHeader('Access-Control-Allow-Methods', 'GET, POST');
			response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
			response.writeHead(204);
			response.end();
			return;
		}

		if (request.method === 'POST' && url.pathname === '/bridge/poll') {
			bridge.handlePoll(request, response);
			return;
		}

		if (request.method === 'POST' && url.pathname === '/bridge/result') {
			try {
				const body = await readJsonBody(request);
				const matched = bridge.handleResult(body);
				sendJson(response, matched ? 200 : 404, { ok: matched });
			} catch (error) {
				sendJson(response, 400, { ok: false, error: error.message });
			}
			return;
		}

		response.writeHead(404);
		response.end();
		return;
	}

	if (request.method === 'GET' && url.pathname === '/health') {
		sendJson(response, draining ? 503 : 200, {
			ok: !draining,
			mode,
			server: SERVER_INFO,
			endpoint: `http://${HOST}:${PORT}/mcp`,
			extensionConnected: bridge.isConnected()
		});
		return;
	}

	if (url.pathname === '/mcp') {
		// Browser pages must not be able to submit commands to the local MCP server.
		if (origin || request.headers.authorization !== `Bearer ${key}`) {
			response.writeHead(403);
			response.end();
			return;
		}
		if (request.method === 'POST') {
			try {
				const body = await readJsonBody(request);
				const reply = await handleJsonRpc(body, bridge);
				if (reply === null) {
					response.writeHead(202);
					response.end();
					return;
				}
				sendJson(response, 200, reply);
			} catch (error) {
				sendJson(response, 400, {
					jsonrpc: '2.0',
					id: null,
					error: { code: -32700, message: error.message }
				});
			}
			return;
		}

		response.writeHead(405, { Allow: 'POST' });
		response.end();
		return;
	}

	response.writeHead(404);
	response.end();
}

async function startStandalone() {
	const host = createMcpHost('standalone');
	const token = crypto.randomBytes(32).toString('hex');
	let ready = false;
	let closing = false;
	const server = http.createServer(async (request, response) => {
		if (!ready) return sendJson(response, 503, { ok: false });
		if (request.url !== '/ceres-control') return host.handle(request, response);
		const provided = request.headers['x-ceres-server-token'];
		if (request.method !== 'POST' || request.headers.origin || request.headers.host !== `${HOST}:${PORT}` ||
			typeof provided !== 'string' || !/^[a-f0-9]{64}$/.test(provided) ||
			!crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(token))) {
			return sendJson(response, 403, { ok: false });
		}
		try {
			const { operation } = await readJsonBody(request);
			if (operation === 'identify') {
				return sendJson(response, 200, { application: 'ceres-voice', protocol: 1, mode: 'standalone' });
			}
			if (operation !== 'handoff') return sendJson(response, 400, { error: 'Unknown operation' });
			const released = host.beginHandoff();
			if (released) {
				response.setHeader('Connection', 'close');
				response.once('finish', close);
			}
			sendJson(response, 200, { released });
		} catch (error) {
			sendJson(response, 400, { error: error.message });
		}
	});
	function close() {
		if (closing) return;
		closing = true;
		server.close();
		host.dispose();
		server.closeIdleConnections?.();
	}
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(PORT, HOST, resolve);
	});
	try {
		await fs.mkdir(path.dirname(TOKEN_PATH), { recursive: true, mode: 0o700 });
		await fs.writeFile(TOKEN_PATH, token, { mode: 0o600 });
		host.setToken(token);
		ready = true;
	} catch (error) {
		close();
		throw error;
	}
	return { close, get closing() { return closing; } };
}

module.exports = { createMcpHost, startStandalone, ENDPOINT, TOKEN_PATH, mcpKey };

if (require.main === module) {
	startStandalone().then(host => {
		console.log(`[MCP Server] Listening on ${ENDPOINT}/mcp`);
		for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, host.close);
	}).catch(error => {
		console.error(error);
		process.exitCode = 1;
	});
}
